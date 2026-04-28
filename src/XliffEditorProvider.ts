import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { XliffDocument } from './XliffDocument';
import { LicenceManager } from './LicenceManager';
import { TranslationMemory } from './TranslationMemory';
import { translateBatch, TranslationConfig } from './TranslationProvider';
import { exportToExcel, parseExcel, computeImportResult } from './ExcelManager';
import { parseLargeXliff, applyLargeFileEdit, detectTargetLanguage } from './XliffSaxParser';

/** Files larger than this (in MB) use the SAX parser + paginated protocol. */
const LARGE_FILE_THRESHOLD_MB = 5;

/** Discriminated union for all messages webview → extension */
type WebviewMessage =
  | { type: 'ready' }
  | { type: 'edit'; id: string; field: 'target' | 'state'; value: string }
  | { type: 'save' }
  | { type: 'requestPage'; page: number }
  | { type: 'search'; query: string }
  | { type: 'requestFilter'; filter: string; stateFilter?: string }
  | { type: 'requestTranslate'; id: string }
  | { type: 'requestTranslateMissing' }
  | { type: 'requestExportExcel' }
  | { type: 'requestImportExcel' }
  | { type: 'requestUpgrade'; feature: string };

/**
 * Custom document for XLIFF files.
 *
 * Holds the raw XML string so edits can be applied directly without going
 * through VS Code's TextDocument model. This allows opening files of any size
 * because VS Code never needs to parse or store the file as a TextDocument.
 */
export class XliffCustomDocument implements vscode.CustomDocument {
  /** Current raw XML content — mutated in-place by edits. */
  public currentXml: string;
  /** True for .alpackages files and non-writable files. */
  readonly isReadOnly: boolean;
  /** Human-readable file size string (e.g. "74.2"). */
  readonly fileSizeMb: string;
  /** True when the file exceeds LARGE_FILE_THRESHOLD_MB. */
  readonly isLarge: boolean;

  constructor(
    readonly uri: vscode.Uri,
    initialXml: string,
    isReadOnly: boolean,
    sizeBytes: number,
  ) {
    this.currentXml = initialXml;
    this.isReadOnly = isReadOnly;
    this.fileSizeMb = (sizeBytes / (1024 * 1024)).toFixed(1);
    this.isLarge = sizeBytes / (1024 * 1024) > LARGE_FILE_THRESHOLD_MB;
  }

  dispose(): void {
    // Lifetime managed by VS Code — nothing extra to clean up.
  }
}

export class XliffEditorProvider implements vscode.CustomEditorProvider<XliffCustomDocument> {

  // ── VS Code CustomEditorProvider requirement ─────────────────────────────────

  /**
   * Fires whenever the document content changes (an edit is applied).
   * Uses ContentChangeEvent (no undo/redo) — sufficient for a translation editor.
   */
  private readonly _onDidChangeCustomDocument =
    new vscode.EventEmitter<vscode.CustomDocumentContentChangeEvent<XliffCustomDocument>>();
  readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

  // ── Static cross-panel state ─────────────────────────────────────────────────

  /** Webview of the most recently active XLIFF editor panel. */
  private static _activeWebview: vscode.Webview | null = null;
  /** Document open in the most recently active XLIFF editor panel. */
  private static _activeDocument: XliffCustomDocument | null = null;
  /** Provider instance for the active panel (needed by static trigger methods). */
  private static _activeProvider: XliffEditorProvider | null = null;
  /** Cached parsed units (full list — pagination + server-side search/filter). */
  private static _cachedUnits: import('./XliffDocument').XliffUnit[] = [];
  /**
   * Active filter/search result set. Non-null when a filter or search is applied;
   * null means "show all units". Stored server-side so pagination works within results.
   */
  private static _cachedFilteredUnits: import('./XliffDocument').XliffUnit[] | null = null;
  /** XLIFF version of the cached document. */
  private static _cachedVersion: '1.2' | '2.0' = '1.2';
  /** Target language of the cached document (for TM). */
  private static _cachedTargetLang: string | null = null;
  /** Whether the cached document used the SAX parser. */
  private static _cachedIsLarge = false;
  /** Units per page for large-file pagination. */
  private static readonly PAGE_SIZE = 200;
  /** Status bar item — wired up from extension.ts. */
  private static _statusBar: vscode.StatusBarItem | null = null;

  // ── Public static API (called from extension.ts commands) ────────────────────

  static setStatusBar(sb: vscode.StatusBarItem): void {
    XliffEditorProvider._statusBar = sb;
  }

  /** Returns the XliffCustomDocument open in the most recently active editor. */
  static getActiveDocument(): XliffCustomDocument | null {
    return XliffEditorProvider._activeDocument;
  }

  static jumpToNextMissing(): void {
    void XliffEditorProvider._activeWebview?.postMessage({ type: 'jumpToNextMissing' });
  }

  static async triggerExportExcel(): Promise<void> {
    const doc = XliffEditorProvider._activeDocument;
    if (!doc) {
      void vscode.window.showInformationMessage('Open an XLIFF file first.');
      return;
    }
    if (!await LicenceManager.getInstance().isProActivated()) {
      LicenceManager.getInstance().showUpgradePrompt('Excel Export');
      return;
    }
    await XliffEditorProvider._doExportExcel(doc);
  }

  static async triggerImportExcel(): Promise<void> {
    const provider = XliffEditorProvider._activeProvider;
    const doc = XliffEditorProvider._activeDocument;
    const webview = XliffEditorProvider._activeWebview;
    if (!provider || !doc || !webview) {
      void vscode.window.showInformationMessage('Open an XLIFF file first.');
      return;
    }
    if (!await LicenceManager.getInstance().isProActivated()) {
      LicenceManager.getInstance().showUpgradePrompt('Excel Import');
      return;
    }
    await provider._doImportExcel(doc, webview);
  }

  // ── CustomEditorProvider implementation ──────────────────────────────────────

  constructor(private readonly _context: vscode.ExtensionContext) {}

  /**
   * Called once per URI when VS Code first needs to open the file.
   * We read the raw XML here so the webview can be shown immediately.
   * VS Code does NOT try to open the file as a TextDocument — this is
   * the key fix for "Unable to retrieve document" on large files.
   */
  async openCustomDocument(
    uri: vscode.Uri,
    _openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken
  ): Promise<XliffCustomDocument> {
    const fsPath = uri.fsPath;
    const isAlPackage = fsPath.includes('.alpackages');
    const isReadOnly = isAlPackage || !this._isWritable(fsPath);

    let sizeBytes = 0;
    try { sizeBytes = (await fs.promises.stat(fsPath)).size; } catch { /* unknown size */ }

    let xml = '';
    try {
      xml = await fs.promises.readFile(fsPath, { encoding: 'utf8' });
    } catch {
      // File unreadable — document will show a parse error in the webview
    }

    return new XliffCustomDocument(uri, xml, isReadOnly, sizeBytes);
  }

  /** Called once per WebviewPanel for a given document. */
  async resolveCustomEditor(
    document: XliffCustomDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    webviewPanel.webview.options = { enableScripts: true };
    webviewPanel.webview.html = this._getHtml(webviewPanel.webview);

    // Watch for external file changes (e.g. AlSyncEngine writing language files)
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        vscode.Uri.file(path.dirname(document.uri.fsPath)),
        path.basename(document.uri.fsPath)
      )
    );
    const fileChangeDisposable = watcher.onDidChange(async () => {
      if (!document.isReadOnly) {
        try {
          document.currentXml = await fs.promises.readFile(document.uri.fsPath, { encoding: 'utf8' });
          this._pushState(webviewPanel.webview, document);
        } catch { /* ignore read errors */ }
      }
    });

    // Handle messages from the webview
    webviewPanel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this._handleMessage(msg, document, webviewPanel.webview),
      undefined,
      this._context.subscriptions
    );

    // Track which panel is active for cross-command access
    webviewPanel.onDidChangeViewState(e => {
      if (e.webviewPanel.active) {
        XliffEditorProvider._activeWebview = webviewPanel.webview;
        XliffEditorProvider._activeDocument = document;
        XliffEditorProvider._activeProvider = this;
        this._pushState(webviewPanel.webview, document);
      }
    });

    webviewPanel.onDidDispose(() => {
      watcher.dispose();
      fileChangeDisposable.dispose();
      if (XliffEditorProvider._activeWebview === webviewPanel.webview) {
        XliffEditorProvider._activeWebview = null;
        XliffEditorProvider._activeDocument = null;
        XliffEditorProvider._activeProvider = null;
        this._updateStatusBar(0);
      }
    });

    // Set as active immediately and push initial state
    XliffEditorProvider._activeWebview = webviewPanel.webview;
    XliffEditorProvider._activeDocument = document;
    XliffEditorProvider._activeProvider = this;
    this._pushState(webviewPanel.webview, document);
  }

  /** VS Code calls this when the user saves the file (Ctrl+S). */
  async saveCustomDocument(
    document: XliffCustomDocument,
    _cancellation: vscode.CancellationToken
  ): Promise<void> {
    await fs.promises.writeFile(document.uri.fsPath, document.currentXml, { encoding: 'utf8' });
  }

  /** VS Code calls this for "Save As…". */
  async saveCustomDocumentAs(
    document: XliffCustomDocument,
    destination: vscode.Uri,
    _cancellation: vscode.CancellationToken
  ): Promise<void> {
    await fs.promises.writeFile(destination.fsPath, document.currentXml, { encoding: 'utf8' });
  }

  /** VS Code calls this when the user reverts the file. */
  async revertCustomDocument(
    document: XliffCustomDocument,
    _cancellation: vscode.CancellationToken
  ): Promise<void> {
    try {
      document.currentXml = await fs.promises.readFile(document.uri.fsPath, { encoding: 'utf8' });
    } catch { /* leave currentXml as-is */ }

    // Re-push state to the webview showing this document (if active)
    if (XliffEditorProvider._activeDocument === document && XliffEditorProvider._activeWebview) {
      this._pushState(XliffEditorProvider._activeWebview, document);
    }
  }

  /** VS Code calls this for hot-exit backup. */
  async backupCustomDocument(
    document: XliffCustomDocument,
    context: vscode.CustomDocumentBackupContext,
    _cancellation: vscode.CancellationToken
  ): Promise<vscode.CustomDocumentBackup> {
    const backupPath = context.destination.fsPath;
    await fs.promises.writeFile(backupPath, document.currentXml, { encoding: 'utf8' });
    return {
      id: context.destination.toString(),
      delete: async () => {
        try { await fs.promises.unlink(backupPath); } catch { /* ignore */ }
      },
    };
  }

  // ── State push ───────────────────────────────────────────────────────────────

  private _pushState(webview: vscode.Webview, document: XliffCustomDocument): void {
    void this._pushStateAsync(webview, document);
  }

  private async _pushStateAsync(webview: vscode.Webview, document: XliffCustomDocument): Promise<void> {
    try {
      const isReadOnly = document.isReadOnly;
      const isLarge = document.isLarge;
      const fileSizeMb = document.fileSizeMb;
      const xmlText = document.currentXml;

      const proActivated = await LicenceManager.getInstance().isProActivated();

      let allUnits: import('./XliffDocument').XliffUnit[];
      let version: '1.2' | '2.0';
      let missingCount: number;
      let targetLang: string | null;

      if (isLarge) {
        // SAX parse — async, chunked (16 KB chunks with setImmediate yields)
        allUnits = await parseLargeXliff(xmlText);
        version = xmlText.includes('version="2.0"') || xmlText.includes("version='2.0'") ? '2.0' : '1.2';
        targetLang = detectTargetLanguage(xmlText, version);
        missingCount = allUnits.filter(
          u => !u.target || u.state === 'new' || u.state === 'needs-translation'
        ).length;
      } else {
        const xliffDoc = XliffDocument.parse(xmlText);
        allUnits = xliffDoc.getUnits();
        version = xliffDoc.version;
        targetLang = xliffDoc.getTargetLanguage();
        missingCount = xliffDoc.getMissingCount();
      }

      XliffEditorProvider._cachedVersion = version;
      XliffEditorProvider._cachedIsLarge = isLarge;
      XliffEditorProvider._cachedTargetLang = targetLang;
      XliffEditorProvider._cachedFilteredUnits = null; // clear any active filter on reload

      // TM harvest: Pro only, small files only (large file harvest is O(n) synchronous work)
      if (proActivated && targetLang && !isReadOnly && !isLarge) {
        try {
          TranslationMemory.getInstance().harvestUnits(allUnits, targetLang);
        } catch { /* TM not initialized */ }
      }

      // TM suggestions: Pro only, small files only
      const unitsWithTm = isLarge ? allUnits : allUnits.map(u => {
        if (proActivated && targetLang && !isReadOnly &&
            (!u.target || u.state === 'new' || u.state === 'needs-translation')) {
          try {
            const suggestion = TranslationMemory.getInstance().find(u.source, targetLang);
            if (suggestion) { return { ...u, tmSuggestion: suggestion }; }
          } catch { /* TM not initialized */ }
        }
        return u;
      });

      this._updateStatusBar(missingCount, isReadOnly, fileSizeMb);

      XliffEditorProvider._cachedUnits = unitsWithTm;

      const PAGE_SIZE = XliffEditorProvider.PAGE_SIZE;
      const totalUnits = unitsWithTm.length;
      const totalPages = Math.max(1, Math.ceil(totalUnits / PAGE_SIZE));
      const firstPage  = unitsWithTm.slice(0, PAGE_SIZE);

      void webview.postMessage({
        type: 'setState',
        payload: {
          units: firstPage,
          version,
          missingCount,
          proActivated,
          isReadOnly,
          totalUnits,
          totalPages,
          page: 1,
          pageSize: PAGE_SIZE,
          fileSizeMb,
        },
      });
    } catch (err) {
      this._updateStatusBar(0);
      void webview.postMessage({
        type: 'parseError',
        payload: { message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  private _updateStatusBar(missingCount: number, isReadOnly = false, fileSizeMb = ''): void {
    const sb = XliffEditorProvider._statusBar;
    if (!sb) { return; }
    if (isReadOnly) {
      const sizeStr = fileSizeMb && fileSizeMb !== '?' ? ` · ${fileSizeMb} MB` : '';
      sb.text = `$(book) Read-only${sizeStr}`;
      sb.tooltip = 'Read-only — editing disabled (BC reference file)';
      sb.show();
      return;
    }
    if (missingCount > 0) {
      sb.text = `$(warning) ${missingCount} missing`;
      sb.tooltip = `${missingCount} untranslated unit${missingCount === 1 ? '' : 's'} — click to jump to next`;
      sb.show();
    } else {
      sb.hide();
    }
  }

  // ── Message handling ─────────────────────────────────────────────────────────

  private async _handleMessage(
    msg: WebviewMessage,
    document: XliffCustomDocument,
    webview: vscode.Webview
  ): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this._pushState(webview, document);
        break;

      case 'requestPage': {
        const ps = XliffEditorProvider.PAGE_SIZE;
        const start = (msg.page - 1) * ps;
        // Page through filtered set if active, otherwise the full unit list
        const source = XliffEditorProvider._cachedFilteredUnits ?? XliffEditorProvider._cachedUnits;
        const pageUnits = source.slice(start, start + ps);
        const totalPages = Math.max(1, Math.ceil(source.length / ps));
        void webview.postMessage({
          type: 'pageData',
          units: pageUnits,
          page: msg.page,
          totalPages,
          totalUnits: source.length,
        });
        break;
      }

      case 'search': {
        const query = msg.query.toLowerCase().trim();
        const all = XliffEditorProvider._cachedUnits;
        const ps = XliffEditorProvider.PAGE_SIZE;
        if (!query) {
          XliffEditorProvider._cachedFilteredUnits = null;
          void webview.postMessage({
            type: 'searchResults',
            units: all.slice(0, ps),
            totalMatches: all.length,
            totalPages: Math.max(1, Math.ceil(all.length / ps)),
            isSearch: false,
          });
          return;
        }
        const matches = all.filter(u =>
          u.source.toLowerCase().includes(query) ||
          u.target.toLowerCase().includes(query) ||
          u.id.toLowerCase().includes(query)
        );
        XliffEditorProvider._cachedFilteredUnits = matches;
        void webview.postMessage({
          type: 'searchResults',
          units: matches.slice(0, ps),
          totalMatches: matches.length,
          totalPages: Math.max(1, Math.ceil(matches.length / ps)),
          isSearch: true,
        });
        break;
      }

      case 'requestFilter': {
        // Filter ALL cached units server-side, store result, send first page only.
        const all = XliffEditorProvider._cachedUnits;
        const ps = XliffEditorProvider.PAGE_SIZE;
        let filtered: import('./XliffDocument').XliffUnit[];
        switch (msg.filter) {
          case 'missing':
            filtered = all.filter(u => !u.target || u.state === 'new' || u.state === 'needs-translation');
            break;
          case 'needs-work':
            filtered = all.filter(u =>
              ['new', 'needs-translation', 'needs-review-translation', 'initial', ''].includes(u.state)
            );
            break;
          case 'warnings':
            filtered = all.filter(u => !!u.placeholderWarning);
            break;
          case 'state':
            filtered = all.filter(u => u.state === (msg.stateFilter ?? ''));
            break;
          default:
            filtered = all;
        }
        if (msg.filter === 'all') {
          XliffEditorProvider._cachedFilteredUnits = null;
        } else {
          XliffEditorProvider._cachedFilteredUnits = filtered;
        }
        void webview.postMessage({
          type: 'filterResults',
          units: filtered.slice(0, ps),
          totalMatches: filtered.length,
          totalPages: Math.max(1, Math.ceil(filtered.length / ps)),
          page: 1,
          filter: msg.filter,
          stateFilter: msg.stateFilter ?? '',
        });
        break;
      }

      case 'edit':
        await this._applyEditWithTm(document, msg.id, msg.field, msg.value);
        break;

      case 'save':
        // Ctrl+S from webview — ask VS Code to save (routes to saveCustomDocument)
        await vscode.workspace.save(document.uri);
        break;

      case 'requestTranslateMissing':
        if (!await LicenceManager.getInstance().isProActivated()) {
          LicenceManager.getInstance().showUpgradePrompt('Auto-Translate');
          return;
        }
        await this._handleTranslateMissing(document, webview);
        break;

      case 'requestExportExcel':
        if (!await LicenceManager.getInstance().isProActivated()) {
          LicenceManager.getInstance().showUpgradePrompt('Excel Export');
          return;
        }
        await XliffEditorProvider._doExportExcel(document);
        break;

      case 'requestImportExcel':
        if (!await LicenceManager.getInstance().isProActivated()) {
          LicenceManager.getInstance().showUpgradePrompt('Excel Import');
          return;
        }
        await this._doImportExcel(document, webview);
        break;

      case 'requestUpgrade':
        LicenceManager.getInstance().showUpgradePrompt(msg.feature);
        break;
    }
  }

  // ── Excel export / import ────────────────────────────────────────────────────

  private static async _doExportExcel(document: XliffCustomDocument): Promise<void> {
    const xliffDoc = XliffDocument.parse(document.currentXml);
    const units = xliffDoc.getUnits();

    const defaultUri = vscode.Uri.file(
      path.join(
        path.dirname(document.uri.fsPath),
        path.basename(document.uri.fsPath, path.extname(document.uri.fsPath)) + '.xlsx'
      )
    );

    const saveUri = await vscode.window.showSaveDialog({
      defaultUri,
      filters: { 'Excel Workbook': ['xlsx'] },
      title: 'Export XLIFF to Excel',
    });

    if (!saveUri) { return; }

    const buf = exportToExcel(units);
    fs.writeFileSync(saveUri.fsPath, buf);
    void vscode.window.showInformationMessage(
      `Exported ${units.length} unit${units.length === 1 ? '' : 's'} to ${path.basename(saveUri.fsPath)}`
    );
  }

  private async _doImportExcel(
    document: XliffCustomDocument,
    webview: vscode.Webview
  ): Promise<void> {
    const openUris = await vscode.window.showOpenDialog({
      filters: { 'Excel Workbook': ['xlsx'] },
      canSelectMany: false,
      title: 'Import Excel into XLIFF',
    });

    if (!openUris || openUris.length === 0) { return; }

    const buf = fs.readFileSync(openUris[0].fsPath);
    const excelRows = parseExcel(buf);

    if (excelRows.length === 0) {
      void vscode.window.showWarningMessage('No data rows found in the selected Excel file.');
      return;
    }

    const xliffDoc = XliffDocument.parse(document.currentXml);
    const units = xliffDoc.getUnits();
    const { applied, skipped } = computeImportResult(units, excelRows);

    if (applied === 0) {
      const msg = skipped.length > 0
        ? `No matching IDs found. Unknown IDs: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ` (+${skipped.length - 5} more)` : ''}`
        : 'The Excel file contains no translatable rows.';
      void vscode.window.showWarningMessage(msg);
      return;
    }

    // Apply all edits to a fresh parse of currentXml
    const freshDoc = XliffDocument.parse(document.currentXml);
    for (const row of excelRows) {
      const id = (row.ID ?? '').trim();
      if (!id) { continue; }
      if (row.Target !== undefined) {
        freshDoc.applyEdit({ id, field: 'target', value: row.Target });
      }
      if (row.State !== undefined && row.State !== '') {
        freshDoc.applyEdit({ id, field: 'state', value: row.State });
      }
    }

    document.currentXml = freshDoc.serialize();
    this._onDidChangeCustomDocument.fire({ document });

    // Refresh webview
    this._pushState(webview, document);

    let resultMsg = `Imported ${applied} unit${applied === 1 ? '' : 's'}.`;
    if (skipped.length > 0) {
      const preview = skipped.slice(0, 5).join(', ');
      const extra = skipped.length > 5 ? ` (+${skipped.length - 5} more)` : '';
      resultMsg += ` ${skipped.length} unknown ID${skipped.length === 1 ? '' : 's'} skipped: ${preview}${extra}`;
    }
    void vscode.window.showInformationMessage(resultMsg);
  }

  // ── Auto-translate ───────────────────────────────────────────────────────────

  private async _handleTranslateMissing(
    document: XliffCustomDocument,
    webview: vscode.Webview
  ): Promise<void> {
    const config = vscode.workspace.getConfiguration('xliffEditorPro');
    const provider = config.get<'deepl' | 'google'>('translationProvider', 'deepl');
    const apiKey = provider === 'deepl'
      ? config.get<string>('deeplApiKey', '')
      : config.get<string>('googleApiKey', '');

    if (!apiKey) {
      const keyName = provider === 'deepl' ? 'xliffEditorPro.deeplApiKey' : 'xliffEditorPro.googleApiKey';
      void vscode.window.showErrorMessage(
        `No API key configured for ${provider === 'deepl' ? 'DeepL' : 'Google Translate'}. ` +
        `Set ${keyName} in VS Code settings.`
      );
      return;
    }

    const xliffDoc = XliffDocument.parse(document.currentXml);
    const targetLang = xliffDoc.getTargetLanguage();

    if (!targetLang) {
      void vscode.window.showErrorMessage(
        'Could not detect target language from XLIFF file. ' +
        'Ensure the file has a target-language (XLIFF 1.2) or trgLang (XLIFF 2.0) attribute.'
      );
      return;
    }

    const missingUnits = xliffDoc.getUnits().filter(
      u => !u.target || u.state === 'new' || u.state === 'needs-translation'
    );

    if (missingUnits.length === 0) {
      void vscode.window.showInformationMessage('No missing translations found.');
      return;
    }

    const defaultTargetState = config.get<string>('defaultTargetState', 'translated');
    const total = missingUnits.length;

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Translating ${total} missing string${total === 1 ? '' : 's'}`,
        cancellable: true,
      },
      async (progress, token) => {
        const BATCH_SIZE = 50;
        let done = 0;

        for (let i = 0; i < missingUnits.length; i += BATCH_SIZE) {
          if (token.isCancellationRequested) { break; }

          const batch = missingUnits.slice(i, i + BATCH_SIZE);
          const translationConfig: TranslationConfig = { provider, apiKey, targetLang };

          try {
            const results = await translateBatch(
              batch.map(u => u.source),
              translationConfig,
              token
            );

            if (token.isCancellationRequested) { break; }

            // Apply batch to a fresh parse of currentXml to avoid overwriting concurrent edits
            const batchDoc = XliffDocument.parse(document.currentXml);
            for (let j = 0; j < batch.length; j++) {
              batchDoc.applyEdit({ id: batch[j].id, field: 'target', value: results[j] });
              batchDoc.applyEdit({ id: batch[j].id, field: 'state', value: defaultTargetState });
            }
            document.currentXml = batchDoc.serialize();
            this._onDidChangeCustomDocument.fire({ document });

            done += batch.length;
            progress.report({
              increment: (batch.length / total) * 100,
              message: `${done} / ${total}`,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            void vscode.window.showErrorMessage(`Translation failed: ${msg}`);
            break;
          }
        }

        this._pushState(webview, document);
      }
    );
  }

  // ── Edit application ─────────────────────────────────────────────────────────

  private async _applyEditWithTm(
    document: XliffCustomDocument,
    id: string,
    field: 'target' | 'state',
    value: string
  ): Promise<void> {
    // TM harvest for target edits on small files only (large files skip TM)
    if (field === 'target' && value && !XliffEditorProvider._cachedIsLarge) {
      try {
        const xliffDoc = XliffDocument.parse(document.currentXml);
        const unit = xliffDoc.getUnits().find(u => u.id === id);
        const targetLang = xliffDoc.getTargetLanguage();
        if (unit && targetLang) {
          TranslationMemory.getInstance().add(unit.source, value, targetLang);
        }
      } catch { /* TM not initialized */ }
    }
    this._applyEdit(document, id, field, value);
  }

  private _applyEdit(
    document: XliffCustomDocument,
    id: string,
    field: 'target' | 'state',
    value: string
  ): void {
    if (XliffEditorProvider._cachedIsLarge) {
      // Large file: targeted string replacement — the approved exception to the DOM rule.
      // See .claude/rules/xml-safety.md.
      document.currentXml = applyLargeFileEdit(
        document.currentXml,
        id,
        field,
        value,
        XliffEditorProvider._cachedVersion
      );
    } else {
      const xliffDoc = XliffDocument.parse(document.currentXml);
      xliffDoc.applyEdit({ id, field, value });
      document.currentXml = xliffDoc.serialize();
    }
    // Mark document dirty so VS Code shows the unsaved-changes indicator
    this._onDidChangeCustomDocument.fire({ document });
  }

  // ── Utilities ────────────────────────────────────────────────────────────────

  private _isWritable(fsPath: string): boolean {
    try {
      fs.accessSync(fsPath, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  private _getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._context.extensionUri, 'dist', 'grid.js')
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._context.extensionUri, 'dist', 'grid.css')
    );
    const nonce = crypto.randomBytes(16).toString('base64');

    return /* html */`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none';
             script-src 'nonce-${nonce}';
             style-src ${webview.cspSource} 'unsafe-inline';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>XLIFF Editor Pro</title>
  <link rel="stylesheet" href="${styleUri}">
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
