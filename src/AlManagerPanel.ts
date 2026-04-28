/**
 * AlManagerPanel — Activity Bar entry point for AL Translation Manager.
 *
 * Contains:
 *   AlManagerTreeView  — TreeDataProvider showing AL projects + language files
 *   AlManagerDashboard — WebviewViewProvider showing completion table + actions
 *
 * Registration (in extension.ts):
 *   vscode.window.registerTreeDataProvider('xliffEditorPro.alManagerTree', treeView)
 *   vscode.window.registerWebviewViewProvider('xliffEditorPro.alManagerDashboard', dashboard)
 *
 * Pro gate: all action buttons (sync, add language, translate, export, remove orphans)
 * are gated. Free users see a locked view with upgrade prompts.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { AlTranslationWorkspace, AlProject, AlProjectSummary, AlLanguageSummary } from './AlTranslationWorkspace';
import { AlSyncEngine, SyncResult } from './AlSyncEngine';
import { exportAllToExcel, LocaleData } from './AlExcelExporter';
import { XliffDocument } from './XliffDocument';
import { LicenceManager } from './LicenceManager';

// ─── Tree items ───────────────────────────────────────────────────────────────

type AlTreeItem = AlProjectTreeItem | AlLanguageTreeItem;

class AlProjectTreeItem extends vscode.TreeItem {
  constructor(
    public readonly project: AlProjectSummary
  ) {
    super(project.name, vscode.TreeItemCollapsibleState.Expanded);
    this.description = `${project.totalStrings} strings · ${project.languages.length} languages`;
    this.contextValue = 'alProject';
    this.iconPath = new vscode.ThemeIcon('project');
    this.tooltip = project.sourceFile;
  }
}

class AlLanguageTreeItem extends vscode.TreeItem {
  constructor(
    public readonly summary: AlLanguageSummary,
    public readonly projectName: string
  ) {
    super(summary.locale, vscode.TreeItemCollapsibleState.None);
    this.description = `${summary.pct}%  (${summary.missing} missing)`;
    this.contextValue = 'alLanguage';
    this.tooltip = summary.filePath;
    this.iconPath = _tierIcon(summary.pct);
    // Decode file path in case it contains URL-encoded characters (e.g. spaces as %20)
    const decodedPath = decodeURIComponent(summary.filePath);
    this.command = {
      command: 'vscode.open',
      title: 'Open in XLIFF Editor',
      arguments: [vscode.Uri.file(decodedPath)],
    };
    this.resourceUri = vscode.Uri.file(decodedPath);
  }
}

function _tierIcon(pct: number): vscode.ThemeIcon {
  if (pct === 100) { return new vscode.ThemeIcon('pass-filled'); }
  if (pct >= 90)   { return new vscode.ThemeIcon('pass'); }
  if (pct >= 50)   { return new vscode.ThemeIcon('warning'); }
  return new vscode.ThemeIcon('error');
}

// ─── TreeDataProvider ─────────────────────────────────────────────────────────

export class AlManagerTreeView implements vscode.TreeDataProvider<AlTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<AlTreeItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private _projects: AlProjectSummary[] = [];

  constructor(private readonly _workspace: AlTranslationWorkspace) {}

  refresh(projects: AlProjectSummary[]): void {
    this._projects = projects;
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: AlTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: AlTreeItem): AlTreeItem[] {
    if (!element) {
      return this._projects.map(p => new AlProjectTreeItem(p));
    }
    if (element instanceof AlProjectTreeItem) {
      return element.project.languages
        .sort((a, b) => a.locale.localeCompare(b.locale))
        .map(l => new AlLanguageTreeItem(l, element.project.name));
    }
    return [];
  }
}

// ─── WebviewViewProvider (Dashboard) ─────────────────────────────────────────

export class AlManagerDashboard implements vscode.WebviewViewProvider {
  private _view?: vscode.WebviewView;
  private _projects: AlProjectSummary[] = [];
  private _lastSync: string | null = null;
  private _isPro = false;

  constructor(
    private readonly _context: vscode.ExtensionContext,
    private readonly _workspace: AlTranslationWorkspace
  ) {}

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _ctx: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this._view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this._buildHtml([]);

    webviewView.webview.onDidReceiveMessage(
      (msg: DashboardAction) => this._handleMessage(msg),
      undefined,
      this._context.subscriptions
    );
  }

  async update(projects: AlProjectSummary[], isPro: boolean): Promise<void> {
    this._projects = projects;
    this._isPro = isPro;
    if (this._view) {
      this._view.webview.html = this._buildHtml(projects);
    }
  }

  setLastSync(iso: string): void {
    this._lastSync = iso;
    if (this._view) {
      this._view.webview.html = this._buildHtml(this._projects);
    }
  }

  private async _handleMessage(msg: DashboardAction): Promise<void> {
    switch (msg.type) {
      case 'sync':
        await vscode.commands.executeCommand('xliffEditorPro.syncFromGXlf', msg.projectName);
        break;
      case 'addLanguage':
        await vscode.commands.executeCommand('xliffEditorPro.addLanguage', msg.projectName);
        break;
      case 'openLanguage': {
        // Decode in case the path arrived URL-encoded (spaces as %20) from the
        // webview postMessage round-trip or from a URI-derived source.
        const fsPath = decodeURIComponent(msg.filePath);
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(fsPath));
        break;
      }
      case 'translateMissing':
        await vscode.commands.executeCommand('xliffEditorPro.translateLanguage', msg.filePath, msg.locale);
        break;
      case 'translateAllMissing':
        await vscode.commands.executeCommand('xliffEditorPro.translateAllLanguages', msg.projectName);
        break;
      case 'exportExcel':
        await vscode.commands.executeCommand('xliffEditorPro.exportAllToExcel', msg.projectName);
        break;
      case 'removeOrphans':
        await vscode.commands.executeCommand('xliffEditorPro.removeOrphans', msg.filePath, msg.ids);
        break;
    }
  }

  private _buildHtml(projects: AlProjectSummary[]): string {
    const totalStrings = projects.reduce((s, p) => s + p.totalStrings, 0);
    const totalLanguages = projects.reduce((s, p) => s + p.languages.length, 0);
    const allLangs = projects.flatMap(p => p.languages);
    const overallPct = allLangs.length > 0
      ? Math.round(allLangs.reduce((s, l) => s + l.pct, 0) / allLangs.length)
      : 0;
    const lastSyncText = this._lastSync
      ? `Last sync: ${new Date(this._lastSync).toLocaleString()}`
      : 'Not yet synced';
    const lockNote = this._isPro ? '' :
      `<div class="pro-notice">
        <span>Pro required for sync, translate, and export actions.</span>
        <button onclick="vscodeApi.postMessage({type:'upgradePro'})">Upgrade to Pro</button>
       </div>`;

    const projectRows = projects.map(p => {
      const langRows = p.languages
        .sort((a, b) => a.locale.localeCompare(b.locale))
        .map(l => this._langRow(l, p.name))
        .join('');
      return `
        <div class="project">
          <div class="project-header">
            <span class="project-name">${escapeHtml(p.name)}</span>
            <span class="project-meta">${p.totalStrings} strings &middot; ${p.languages.length} languages</span>
            <div class="project-actions">
              ${this._proBtn('Sync from .g.xlf', `syncProject('${escapeJs(p.name)}')`)}
              ${this._proBtn('Add Language', `addLanguage('${escapeJs(p.name)}')`)}
              ${this._proBtn('Translate All Missing', `translateAll('${escapeJs(p.name)}')`)}
              ${this._proBtn('Export All to Excel', `exportExcel('${escapeJs(p.name)}')`)}
            </div>
          </div>
          <table class="lang-table">
            <thead>
              <tr>
                <th>Language</th><th>Complete</th><th>Missing</th><th>Needs Review</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>${langRows}</tbody>
          </table>
        </div>`;
    }).join('');

    const emptyState = projects.length === 0
      ? `<div class="empty">No BC AL projects detected in this workspace.<br>Open a folder containing a <code>.g.xlf</code> file.</div>`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 8px; }
  .summary { display: flex; gap: 16px; margin-bottom: 12px; padding: 8px; background: var(--vscode-editor-inactiveSelectionBackground); border-radius: 4px; }
  .summary-item { display: flex; flex-direction: column; }
  .summary-value { font-size: 1.4em; font-weight: bold; }
  .summary-label { font-size: 0.85em; opacity: 0.7; }
  .project { margin-bottom: 20px; }
  .project-header { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
  .project-name { font-weight: bold; font-size: 1.05em; }
  .project-meta { opacity: 0.6; font-size: 0.85em; }
  .project-actions { display: flex; gap: 4px; flex-wrap: wrap; margin-left: auto; }
  .lang-table { width: 100%; border-collapse: collapse; font-size: 0.9em; }
  .lang-table th { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--vscode-panel-border); opacity: 0.7; }
  .lang-table td { padding: 4px 6px; border-bottom: 1px solid var(--vscode-panel-border); }
  .pct-badge { font-weight: bold; }
  .pct-red   { color: var(--vscode-list-errorForeground, #f48771); }
  .pct-yellow{ color: var(--vscode-list-warningForeground, #cca700); }
  .pct-green { color: var(--vscode-charts-green, #89d185); }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 3px 8px; cursor: pointer; border-radius: 2px; font-size: 0.85em; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.locked { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); cursor: default; opacity: 0.6; }
  .sync-ts { opacity: 0.6; font-size: 0.8em; margin-bottom: 10px; }
  .pro-notice { background: var(--vscode-inputValidation-infoBackground); border: 1px solid var(--vscode-inputValidation-infoBorder); padding: 6px 8px; margin-bottom: 10px; border-radius: 4px; font-size: 0.85em; display: flex; align-items: center; gap: 8px; }
  .empty { opacity: 0.6; font-style: italic; margin-top: 20px; text-align: center; }
  code { font-family: var(--vscode-editor-font-family); background: var(--vscode-textBlockQuote-background); padding: 1px 4px; border-radius: 3px; }
</style>
</head>
<body>
<div class="summary">
  <div class="summary-item"><span class="summary-value">${totalStrings}</span><span class="summary-label">Total strings</span></div>
  <div class="summary-item"><span class="summary-value">${totalLanguages}</span><span class="summary-label">Languages</span></div>
  <div class="summary-item"><span class="summary-value">${overallPct}%</span><span class="summary-label">Overall</span></div>
</div>
<div class="sync-ts">${escapeHtml(lastSyncText)}</div>
${lockNote}
${projectRows}
${emptyState}
<script>
  const vscodeApi = acquireVsCodeApi();
  function syncProject(n)      { vscodeApi.postMessage({type:'sync', projectName:n}); }
  function addLanguage(n)      { vscodeApi.postMessage({type:'addLanguage', projectName:n}); }
  function translateAll(n)     { vscodeApi.postMessage({type:'translateAllMissing', projectName:n}); }
  function exportExcel(n)      { vscodeApi.postMessage({type:'exportExcel', projectName:n}); }
  function openLang(f)         { vscodeApi.postMessage({type:'openLanguage', filePath:f}); }
  function translateLang(f, l) { vscodeApi.postMessage({type:'translateMissing', filePath:f, locale:l}); }
</script>
</body>
</html>`;
  }

  private _langRow(l: AlLanguageSummary, projectName: string): string {
    const pctClass = l.pct === 100 ? 'pct-green' : l.pct >= 90 ? 'pct-green' : l.pct >= 50 ? 'pct-yellow' : 'pct-red';
    const mark = l.pct === 100 ? ' ✓' : '';
    return `<tr>
      <td>${escapeHtml(l.locale)}</td>
      <td><span class="pct-badge ${pctClass}">${l.translated} (${l.pct}%${mark})</span></td>
      <td>${l.missing}</td>
      <td>${l.needsReview}</td>
      <td style="display:flex;gap:4px">
        <button onclick="openLang('${escapeJs(l.filePath)}')">Open</button>
        ${this._proBtn('Translate Missing', `translateLang('${escapeJs(l.filePath)}','${escapeJs(l.locale)}')`)}
      </td>
    </tr>`;
  }

  private _proBtn(label: string, onclick: string): string {
    if (this._isPro) {
      return `<button onclick="${onclick}">${escapeHtml(label)}</button>`;
    }
    return `<button class="locked" title="Pro required — click to upgrade" onclick="vscodeApi.postMessage({type:'upgradePro'})">\uD83D\uDD12 ${escapeHtml(label)}</button>`;
  }
}

// ─── Command implementations ──────────────────────────────────────────────────

/**
 * Locale picker constants for Add Language command.
 */
export const BC_LOCALES: Array<{ label: string; locale: string }> = [
  { label: 'German (Germany)',        locale: 'de-DE' },
  { label: 'French (France)',         locale: 'fr-FR' },
  { label: 'Dutch (Netherlands)',     locale: 'nl-NL' },
  { label: 'Spanish (Spain)',         locale: 'es-ES' },
  { label: 'Danish (Denmark)',        locale: 'da-DK' },
  { label: 'Swedish (Sweden)',        locale: 'sv-SE' },
  { label: 'Norwegian (Norway)',      locale: 'nb-NO' },
  { label: 'Finnish (Finland)',       locale: 'fi-FI' },
  { label: 'Italian (Italy)',         locale: 'it-IT' },
  { label: 'Portuguese (Portugal)',   locale: 'pt-PT' },
  { label: 'Polish (Poland)',         locale: 'pl-PL' },
  { label: 'Czech (Czech Republic)',  locale: 'cs-CZ' },
  { label: 'Hungarian (Hungary)',     locale: 'hu-HU' },
  { label: 'Chinese (Simplified)',    locale: 'zh-CN' },
  { label: 'Japanese (Japan)',        locale: 'ja-JP' },
  { label: 'Korean (Korea)',          locale: 'ko-KR' },
  { label: 'Enter custom locale...', locale: '__custom__' },
];

export class AlCommandHandler {
  constructor(
    private readonly _workspace: AlTranslationWorkspace,
    private readonly _syncEngine: AlSyncEngine,
    private readonly _treeView: AlManagerTreeView,
    private readonly _dashboard: AlManagerDashboard
  ) {}

  async syncFromGXlf(projectName?: string): Promise<void> {
    if (!await LicenceManager.getInstance().isProActivated()) {
      LicenceManager.getInstance().showUpgradePrompt('AL Sync from .g.xlf');
      return;
    }

    const projects = await this._workspace.discoverProjects();
    const target = projectName
      ? projects.find(p => p.name === projectName)
      : projects[0];

    if (!target) {
      vscode.window.showWarningMessage('No AL project found to sync.');
      return;
    }

    await this._runSync(target);
  }

  private async _runSync(project: AlProject): Promise<void> {
    // project.sourceFile and langFile.filePath are always decoded filesystem paths
    // (set from uri.fsPath in AlTranslationWorkspace) — safe to use directly.
    let sourceXml: string;
    try {
      sourceXml = fs.readFileSync(project.sourceFile, { encoding: 'utf8' });
    } catch {
      vscode.window.showErrorMessage(`Cannot read source file: ${project.sourceFile}`);
      return;
    }
    const sourceDoc = XliffDocument.parse(sourceXml);
    const results: SyncResult[] = [];

    for (const langFile of project.languages.values()) {
      let langXml: string;
      try {
        langXml = fs.readFileSync(langFile.filePath, { encoding: 'utf8' });
      } catch {
        continue;
      }
      const langDoc = XliffDocument.parse(langXml);
      const result = this._syncEngine.sync(sourceDoc, langDoc, langFile.locale);
      results.push(result);

      // Persist only if changes were made
      if (result.added.length > 0 || result.changed.length > 0) {
        fs.writeFileSync(langFile.filePath, langDoc.serialize(), { encoding: 'utf8' });
      }

      // Surface orphans (never auto-delete)
      if (result.orphaned.length > 0) {
        void vscode.window.showWarningMessage(
          `${langFile.locale}: ${result.orphaned.length} orphaned unit(s) found: ${result.orphaned.slice(0, 3).join(', ')}${result.orphaned.length > 3 ? '...' : ''}`,
          'Remove Orphans'
        ).then(choice => {
          if (choice === 'Remove Orphans') {
            void vscode.commands.executeCommand(
              'xliffEditorPro.removeOrphans',
              langFile.filePath,
              result.orphaned
            );
          }
        });
      }
    }

    const summaries = results.map(r => this._syncEngine.formatSyncSummary(r)).join('\n');
    vscode.window.showInformationMessage(`Sync complete:\n${summaries}`);

    const iso = new Date().toISOString();
    this._dashboard.setLastSync(iso);
    await this._refreshPanel();
  }

  async addLanguage(projectName?: string): Promise<void> {
    if (!await LicenceManager.getInstance().isProActivated()) {
      LicenceManager.getInstance().showUpgradePrompt('Add Language');
      return;
    }

    const projects = await this._workspace.discoverProjects();
    const target = projectName
      ? projects.find(p => p.name === projectName)
      : projects.length === 1 ? projects[0] : undefined;

    if (!target) {
      vscode.window.showWarningMessage('Could not find target AL project.');
      return;
    }

    const pick = await vscode.window.showQuickPick(
      BC_LOCALES.map(l => ({ label: l.label, description: l.locale, locale: l.locale })),
      { placeHolder: 'Select a locale to add' }
    );
    if (!pick) { return; }

    let locale = pick.locale;
    if (locale === '__custom__') {
      const custom = await vscode.window.showInputBox({
        prompt: 'Enter locale code (e.g. pt-BR)',
        placeHolder: 'xx-XX',
        validateInput: v => /^[a-z]{2}-[A-Z]{2}$/.test(v) ? null : 'Format: xx-XX (e.g. de-DE)',
      });
      if (!custom) { return; }
      locale = custom;
    }

    if (target.languages.has(locale)) {
      vscode.window.showWarningMessage(`Language file for ${locale} already exists.`);
      return;
    }

    const outputPath = this._workspace.resolveOutputPath(target, locale);
    let sourceXml: string;
    try {
      sourceXml = fs.readFileSync(target.sourceFile, { encoding: 'utf8' });
    } catch {
      vscode.window.showErrorMessage(`Cannot read source file: ${target.sourceFile}`);
      return;
    }

    const sourceDoc = XliffDocument.parse(sourceXml);
    const newDoc = XliffDocument.scaffoldFrom(sourceDoc, locale);
    fs.writeFileSync(outputPath, newDoc.serialize(), { encoding: 'utf8' });
    vscode.window.showInformationMessage(`Created ${path.basename(outputPath)}`);
    await this._refreshPanel();
  }

  async exportAllToExcel(projectName?: string): Promise<void> {
    if (!await LicenceManager.getInstance().isProActivated()) {
      LicenceManager.getInstance().showUpgradePrompt('Export All to Excel');
      return;
    }

    const projects = await this._workspace.discoverProjects();
    const target = projectName
      ? projects.find(p => p.name === projectName)
      : projects[0];

    if (!target || target.languages.size === 0) {
      vscode.window.showWarningMessage('No language files to export.');
      return;
    }

    let sourceXml: string;
    try {
      sourceXml = fs.readFileSync(target.sourceFile, { encoding: 'utf8' });
    } catch {
      vscode.window.showErrorMessage(`Cannot read source file: ${target.sourceFile}`);
      return;
    }
    const sourceDoc = XliffDocument.parse(sourceXml);
    const date = new Date().toISOString().slice(0, 10);

    const localeDataList: LocaleData[] = [];
    const summaries = this._workspace.buildProjectSummary(target);

    for (const langFile of target.languages.values()) {
      let langXml: string;
      try {
        langXml = fs.readFileSync(langFile.filePath, { encoding: 'utf8' });
      } catch { continue; }
      const langDoc = XliffDocument.parse(langXml);
      const summary = summaries.languages.find(l => l.locale === langFile.locale);

      localeDataList.push({
        locale: langFile.locale,
        units: langDoc.getUnits(),
        total: summary?.total ?? 0,
        translated: summary?.translated ?? 0,
        missing: summary?.missing ?? 0,
        needsReview: summary?.needsReview ?? 0,
        pct: summary?.pct ?? 0,
      });
    }

    const buffer = exportAllToExcel(target.name, localeDataList, date);

    const saveUri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(
        path.join(path.dirname(target.sourceFile), `${target.name}-translations-${date}.xlsx`)
      ),
      filters: { 'Excel Workbook': ['xlsx'] },
    });
    if (!saveUri) { return; }

    fs.writeFileSync(saveUri.fsPath, buffer);
    vscode.window.showInformationMessage(`Exported to ${path.basename(saveUri.fsPath)}`);
  }

  async removeOrphans(rawFilePath: string, orphanIds: string[]): Promise<void> {
    const filePath = decodeURIComponent(rawFilePath);
    if (!await LicenceManager.getInstance().isProActivated()) {
      LicenceManager.getInstance().showUpgradePrompt('Remove Orphans');
      return;
    }

    const confirm = await vscode.window.showWarningMessage(
      `Remove ${orphanIds.length} orphaned unit(s) from ${path.basename(filePath)}? This cannot be undone.`,
      { modal: true },
      'Remove'
    );
    if (confirm !== 'Remove') { return; }

    let xml: string;
    try {
      xml = fs.readFileSync(filePath, { encoding: 'utf8' });
    } catch {
      vscode.window.showErrorMessage(`Cannot read file: ${filePath}`);
      return;
    }

    // Remove orphan trans-units directly from DOM
    const { DOMParser, XMLSerializer } = require('@xmldom/xmldom') as typeof import('@xmldom/xmldom');
    const NOOP = (): void => undefined;
    const parser = new DOMParser({ errorHandler: { warning: NOOP, error: NOOP, fatalError: NOOP } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const doc: any = parser.parseFromString(xml, 'text/xml');
    const orphanSet = new Set(orphanIds);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const transUnits: any = doc.getElementsByTagName('trans-unit');
    const toRemove: unknown[] = [];
    for (let i = 0; i < transUnits.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tu: any = transUnits[i];
      if (orphanSet.has(tu.getAttribute('id'))) {
        toRemove.push(tu);
      }
    }
    for (const tu of toRemove) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const node = tu as any;
      if (node.parentNode) { node.parentNode.removeChild(node); }
    }

    const lastAngle = xml.lastIndexOf('>');
    const trailing = lastAngle >= 0 ? xml.slice(lastAngle + 1) : '';
    fs.writeFileSync(filePath, new XMLSerializer().serializeToString(doc) + trailing, { encoding: 'utf8' });
    vscode.window.showInformationMessage(`Removed ${toRemove.length} orphaned unit(s).`);
    await this._refreshPanel();
  }

  private async _refreshPanel(): Promise<void> {
    const projects = await this._workspace.discoverProjects();
    const isPro = await LicenceManager.getInstance().isProActivated();
    const summaries = projects.map(p => this._workspace.buildProjectSummary(p));
    this._treeView.refresh(summaries);
    await this._dashboard.update(summaries, isPro);
  }
}

// ─── Discriminated union types for webview messages ───────────────────────────

type DashboardAction =
  | { type: 'sync'; projectName: string }
  | { type: 'addLanguage'; projectName: string }
  | { type: 'openLanguage'; filePath: string }
  | { type: 'translateMissing'; filePath: string; locale: string }
  | { type: 'translateAllMissing'; projectName: string }
  | { type: 'exportExcel'; projectName: string }
  | { type: 'removeOrphans'; filePath: string; ids: string[] }
  | { type: 'upgradePro' };

// ─── HTML helpers ─────────────────────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escapeJs(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
