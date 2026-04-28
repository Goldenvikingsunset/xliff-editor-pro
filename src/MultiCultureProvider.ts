/**
 * MultiCultureProvider — shows all sibling XLIFF files in a side-by-side webview panel.
 *
 * Pro feature. Scans the active file's directory for related .xlf/.xliff files,
 * merges them by unit ID, and renders a cross-language edit grid.
 *
 * BC AL .g.xlf awareness:
 *  - Detects the base file via datatype="plaintext".
 *  - Marks orphaned keys (IDs present in one file but not another).
 */

import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { XliffDocument, XliffUnit } from './XliffDocument';
import { LicenceManager } from './LicenceManager';

/** One row in the merged cross-language table. */
export interface MultiCultureUnit {
  id: string;
  source: string;
  note: string;
  /** Per-file translation data; keyed by absolute filePath. */
  targets: Record<string, { target: string; state: string; isOrphaned: boolean }>;
}

/** Payload sent to the multi-culture webview. */
export interface MultiCulturePayload {
  units: MultiCultureUnit[];
  /** Ordered list of translation-file absolute paths (one column each). */
  filePaths: string[];
  /** Display label for each file path (target language or filename). */
  fileLabels: Record<string, string>;
  proActivated: boolean;
  isBcAl: boolean;
}

/** Messages from the multi-culture webview to the extension. */
type MultiCultureMessage =
  | { type: 'ready' }
  | { type: 'editLang'; unitId: string; filePath: string; field: 'target' | 'state'; value: string }
  | { type: 'save' }
  | { type: 'requestUpgrade'; feature: string };

/**
 * Merge units from a base file and translation files into a cross-language table.
 * Exported for unit testing.
 */
export function buildMultiCultureUnits(
  baseUnits: XliffUnit[],
  translationDocs: ReadonlyArray<{ filePath: string; units: XliffUnit[] }>
): MultiCultureUnit[] {
  // Collect all unit IDs across all files
  const allIds = new Set<string>(baseUnits.map(u => u.id));
  for (const td of translationDocs) {
    for (const u of td.units) { allIds.add(u.id); }
  }

  const baseUnitMap = new Map<string, XliffUnit>(baseUnits.map(u => [u.id, u]));

  const result: MultiCultureUnit[] = [];
  for (const id of allIds) {
    const baseUnit = baseUnitMap.get(id);
    const mcUnit: MultiCultureUnit = {
      id,
      source: baseUnit?.source ?? '',
      note: baseUnit?.note ?? '',
      targets: {},
    };

    for (const td of translationDocs) {
      const tdUnitMap = new Map<string, XliffUnit>(td.units.map(u => [u.id, u]));
      const tdUnit = tdUnitMap.get(id);
      mcUnit.targets[td.filePath] = {
        target: tdUnit?.target ?? '',
        state: tdUnit?.state ?? '',
        // Orphaned if ID is missing from this translation file,
        // OR if the ID is not in the base file (was deleted from base).
        isOrphaned: !tdUnit || !baseUnit,
      };
    }

    result.push(mcUnit);
  }

  return result;
}

export class MultiCultureProvider {
  private static _panel: vscode.WebviewPanel | null = null;
  private static _lastPayload: MultiCulturePayload | null = null;

  /** Open (or reveal) the multi-culture panel for the given active document URI. */
  static async show(
    context: vscode.ExtensionContext,
    activeUri: vscode.Uri | null
  ): Promise<void> {
    if (!activeUri) {
      void vscode.window.showInformationMessage('Open an XLIFF file first.');
      return;
    }

    if (!await LicenceManager.getInstance().isProActivated()) {
      LicenceManager.getInstance().showUpgradePrompt('Multi-Culture View');
      return;
    }

    const dir = path.dirname(activeUri.fsPath);
    let dirEntries: string[];
    try {
      dirEntries = fs.readdirSync(dir);
    } catch {
      void vscode.window.showInformationMessage('Could not read directory for XLIFF files.');
      return;
    }

    const siblings = dirEntries
      .filter(f => f.endsWith('.xlf') || f.endsWith('.xliff'))
      .map(f => path.join(dir, f));

    if (siblings.length === 0) {
      void vscode.window.showInformationMessage('No XLIFF files found in the current directory.');
      return;
    }

    // Parse all sibling files
    const parsed: Array<{ filePath: string; doc: XliffDocument; label: string }> = [];
    for (const fp of siblings) {
      try {
        const content = fs.readFileSync(fp, { encoding: 'utf8' });
        const doc = XliffDocument.parse(content);
        const targetLang = doc.getTargetLanguage() ?? path.basename(fp);
        parsed.push({ filePath: fp, doc, label: targetLang });
      } catch {
        // Skip files that fail to parse
      }
    }

    if (parsed.length === 0) {
      void vscode.window.showInformationMessage('Could not parse any XLIFF files in this directory.');
      return;
    }

    // Determine the base file:
    // 1. Prefer any file detected as BC AL (datatype="plaintext")
    // 2. Fall back to the currently active document
    // 3. Fall back to the first parsed file
    let baseIndex = parsed.findIndex(p => p.doc.isBcAlFile());
    if (baseIndex === -1) {
      baseIndex = parsed.findIndex(p => p.filePath === activeUri.fsPath);
    }
    if (baseIndex === -1) { baseIndex = 0; }

    const base = parsed[baseIndex];
    const isBcAl = base.doc.isBcAlFile();
    const translationFiles = parsed.filter((_, i) => i !== baseIndex);

    const mcUnits = buildMultiCultureUnits(
      base.doc.getUnits(),
      translationFiles.map(tf => ({ filePath: tf.filePath, units: tf.doc.getUnits() }))
    );

    const filePaths = translationFiles.map(tf => tf.filePath);
    const fileLabels: Record<string, string> = {};
    for (const tf of translationFiles) {
      fileLabels[tf.filePath] = tf.label;
    }

    const proActivated = await LicenceManager.getInstance().isProActivated();
    const payload: MultiCulturePayload = {
      units: mcUnits,
      filePaths,
      fileLabels,
      proActivated,
      isBcAl,
    };
    MultiCultureProvider._lastPayload = payload;

    if (MultiCultureProvider._panel) {
      MultiCultureProvider._panel.reveal();
      void MultiCultureProvider._panel.webview.postMessage({
        type: 'setMultiCultureState',
        payload,
      });
    } else {
      MultiCultureProvider._panel = vscode.window.createWebviewPanel(
        'xliffEditorPro.multiCulture',
        'XLIFF Multi-Culture View',
        vscode.ViewColumn.One,
        { enableScripts: true, retainContextWhenHidden: true }
      );

      MultiCultureProvider._panel.webview.html =
        MultiCultureProvider._getHtml(MultiCultureProvider._panel.webview, context);

      MultiCultureProvider._panel.webview.onDidReceiveMessage(
        (msg: MultiCultureMessage) => void MultiCultureProvider._handleMessage(msg),
        undefined,
        context.subscriptions
      );

      MultiCultureProvider._panel.onDidDispose(() => {
        MultiCultureProvider._panel = null;
        MultiCultureProvider._lastPayload = null;
      });
    }
  }

  private static async _handleMessage(msg: MultiCultureMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        if (MultiCultureProvider._lastPayload && MultiCultureProvider._panel) {
          void MultiCultureProvider._panel.webview.postMessage({
            type: 'setMultiCultureState',
            payload: MultiCultureProvider._lastPayload,
          });
        }
        break;

      case 'editLang': {
        const { unitId, filePath, field, value } = msg;
        const uri = vscode.Uri.file(filePath);
        let textDoc: vscode.TextDocument;
        try {
          textDoc = await vscode.workspace.openTextDocument(uri);
        } catch {
          return; // File may have been deleted — silently ignore
        }
        const freshDoc = XliffDocument.parse(textDoc.getText());
        freshDoc.applyEdit({ id: unitId, field, value });
        const wsEdit = new vscode.WorkspaceEdit();
        wsEdit.replace(uri, new vscode.Range(0, 0, textDoc.lineCount, 0), freshDoc.serialize());
        await vscode.workspace.applyEdit(wsEdit);
        break;
      }

      case 'requestUpgrade':
        LicenceManager.getInstance().showUpgradePrompt(msg.feature);
        break;

      case 'save':
        // No-op: edits in the multi-culture view are applied immediately
        break;
    }
  }

  private static _getHtml(webview: vscode.Webview, context: vscode.ExtensionContext): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(context.extensionUri, 'dist', 'multiCulture.js')
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(context.extensionUri, 'dist', 'grid.css')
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
  <title>XLIFF Multi-Culture View</title>
  <link rel="stylesheet" href="${styleUri}">
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
