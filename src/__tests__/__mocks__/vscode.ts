/**
 * Minimal VS Code API mock for Jest tests.
 * Extend as needed when new VS Code APIs are used.
 */

const vscode = {
  window: {
    showInformationMessage: jest.fn(),
    showErrorMessage: jest.fn(),
    showWarningMessage: jest.fn(),
    showInputBox: jest.fn(),
    showQuickPick: jest.fn(),
    showSaveDialog: jest.fn(),
    createOutputChannel: jest.fn(() => ({
      appendLine: jest.fn(),
      show: jest.fn(),
      dispose: jest.fn(),
    })),
    createWebviewPanel: jest.fn(() => ({
      webview: {
        html: '',
        postMessage: jest.fn(),
        onDidReceiveMessage: jest.fn(),
        asWebviewUri: jest.fn((uri: unknown) => uri),
        cspSource: 'vscode-resource:',
      },
      onDidDispose: jest.fn(),
      onDidChangeViewState: jest.fn(),
      reveal: jest.fn(),
    })),
    registerTreeDataProvider: jest.fn(() => ({ dispose: jest.fn() })),
    registerWebviewViewProvider: jest.fn(() => ({ dispose: jest.fn() })),
  },
  workspace: {
    applyEdit: jest.fn(),
    onDidChangeTextDocument: jest.fn(() => ({ dispose: jest.fn() })),
    getConfiguration: jest.fn(() => ({ get: jest.fn() })),
    openTextDocument: jest.fn(),
    findFiles: jest.fn(() => Promise.resolve([])),
    createFileSystemWatcher: jest.fn(() => ({
      onDidChange: jest.fn(() => ({ dispose: jest.fn() })),
      onDidCreate: jest.fn(() => ({ dispose: jest.fn() })),
      onDidDelete: jest.fn(() => ({ dispose: jest.fn() })),
      dispose: jest.fn(),
    })),
  },
  commands: {
    registerCommand: jest.fn(),
    executeCommand: jest.fn(),
  },
  env: {
    openExternal: jest.fn(),
  },
  Uri: {
    parse: jest.fn((s: string) => ({ toString: () => s })),
    joinPath: jest.fn(),
    file: jest.fn((s: string) => ({ fsPath: s, toString: () => s })),
  },
  Range: jest.fn(),
  WorkspaceEdit: jest.fn(() => ({
    replace: jest.fn(),
  })),
  ViewColumn: { One: 1 },
  ExtensionContext: jest.fn(),
  TreeItem: class TreeItem {
    label: string;
    collapsibleState: number;
    constructor(label: string, collapsibleState: number) {
      this.label = label;
      this.collapsibleState = collapsibleState;
    }
  },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ThemeIcon: jest.fn((id: string) => ({ id })),
  FileDecoration: jest.fn((badge: string, tooltip: string, color: unknown) => ({ badge, tooltip, color })),
  ThemeColor: jest.fn((id: string) => ({ id })),
  EventEmitter: jest.fn(() => ({
    event: jest.fn(),
    fire: jest.fn(),
    dispose: jest.fn(),
  })),
  CancellationToken: jest.fn(),
};

module.exports = vscode;
