---
name: vscode-extension
description: >
  VS Code extension API patterns: CustomTextEditorProvider, webview lifecycle,
  esbuild bundling, VSIX packaging, CSP, command registration, and
  ExtensionContext usage. Use when building or debugging any part of the extension host.
---

# VS Code Extension Patterns

## CustomTextEditorProvider (the right API for XLIFF files)
```typescript
// package.json contribution:
"customEditors": [{
  "viewType": "xliffEditorPro.editor",
  "displayName": "XLIFF Editor Pro",
  "selector": [
    { "filenamePattern": "*.xlf" },
    { "filenamePattern": "*.xliff" }
  ],
  "priority": "default"
}]

// Extension registration:
context.subscriptions.push(
  vscode.window.registerCustomEditorProvider(
    'xliffEditorPro.editor',
    new XliffEditorProvider(context),
    { supportsMultipleEditorsPerDocument: false }
  )
);
```

## Webview Lifecycle
```typescript
async resolveCustomTextEditor(
  document: vscode.TextDocument,
  webviewPanel: vscode.WebviewPanel,
  _token: vscode.CancellationToken
): Promise<void> {
  webviewPanel.webview.options = { enableScripts: true };
  webviewPanel.webview.html = this.getHtml(webviewPanel.webview);

  // Listen for document changes (external edits)
  const changeDisposable = vscode.workspace.onDidChangeTextDocument(e => {
    if (e.document.uri.toString() === document.uri.toString()) {
      this.updateWebview(webviewPanel.webview, document);
    }
  });

  // Message from webview → extension
  webviewPanel.webview.onDidReceiveMessage(msg => this.handleMessage(msg, document));

  webviewPanel.onDidDispose(() => changeDisposable.dispose());
}
```

## Webview CSP (critical — blank screen without this)
```typescript
private getHtml(webview: vscode.Webview): string {
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(this._context.extensionUri, 'dist', 'grid.js')
  );
  const nonce = getNonce(); // crypto.randomBytes(16).toString('base64')
  return `<!DOCTYPE html>
<html>
<head>
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none';
             script-src 'nonce-${nonce}';
             style-src ${webview.cspSource} 'unsafe-inline';">
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
```

## Applying Edits to Document (correct VS Code way)
```typescript
private async applyEdit(
  document: vscode.TextDocument,
  id: string,
  field: string,
  value: string
): Promise<void> {
  const xliffDoc = XliffDocument.parse(document.getText());
  xliffDoc.applyEdit({ id, field, value });
  const newText = xliffDoc.serialize();

  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    document.uri,
    new vscode.Range(0, 0, document.lineCount, 0),
    newText
  );
  await vscode.workspace.applyEdit(edit);
}
```

## esbuild Config
```javascript
// esbuild.mjs
import * as esbuild from 'esbuild';

const isProd = process.argv.includes('--prod');

// Extension host bundle (Node.js)
await esbuild.build({
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  sourcemap: !isProd,
  minify: isProd,
  define: { 'process.env.XLIFF_PRO_DEV': isProd ? '"false"' : '"false"' }
});

// Webview bundle (browser)
await esbuild.build({
  entryPoints: ['src/webview/grid.ts'],
  bundle: true,
  outfile: 'dist/grid.js',
  format: 'iife',
  platform: 'browser',
  sourcemap: !isProd,
  minify: isProd
});
```

## .vscodeignore (keep VSIX lean)
```
.claude/
src/
node_modules/
.vscode/
*.test.ts
tsconfig.json
esbuild.mjs
SPRINT_LOG.md
.gitignore
```

## Output Channel (instead of console.log)
```typescript
const outputChannel = vscode.window.createOutputChannel('XLIFF Editor Pro');
outputChannel.appendLine(`[XliffDocument] Parsed ${units.length} units`);
```

## keytar (secure licence storage)
```typescript
import * as keytar from 'keytar';
const SERVICE = 'xliff-editor-pro';
const ACCOUNT = 'licence-key';
await keytar.setPassword(SERVICE, ACCOUNT, licenceKey);
const key = await keytar.getPassword(SERVICE, ACCOUNT);
```
Note: keytar requires native rebuild — add to `dependencies` not `devDependencies`,
and add `"@vscode/vsce-package" : { "nativeModules": ["keytar"] }` to package.json.
