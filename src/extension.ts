import * as vscode from 'vscode';
import * as path from 'path';
import { XliffEditorProvider } from './XliffEditorProvider';
import { LicenceManager } from './LicenceManager';
import { TranslationMemory } from './TranslationMemory';
import { MultiCultureProvider } from './MultiCultureProvider';
import { AlTranslationWorkspace } from './AlTranslationWorkspace';
import { AlSyncEngine } from './AlSyncEngine';
import { AlManagerTreeView, AlManagerDashboard, AlCommandHandler } from './AlManagerPanel';
import { AlDecorationProvider } from './AlDecorationProvider';

export function activate(context: vscode.ExtensionContext): void {
  // Initialise licence manager and translation memory with extension context
  LicenceManager.init(context);
  TranslationMemory.init(context);

  // Status bar item: shows missing count for the active XLIFF editor
  const missingStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  missingStatusBar.command = 'xliffEditorPro.jumpToNextMissing';
  context.subscriptions.push(missingStatusBar);
  XliffEditorProvider.setStatusBar(missingStatusBar);

  // Register the custom editor provider for .xlf and .xliff files
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      'xliffEditorPro.editor',
      new XliffEditorProvider(context),
      { supportsMultipleEditorsPerDocument: false }
    )
  );

  // ── AL Translation Manager (Sprint 7b) ────────────────────────────────────

  const alWorkspace = new AlTranslationWorkspace();
  const alSyncEngine = new AlSyncEngine();
  const alTreeView = new AlManagerTreeView(alWorkspace);
  const alDashboard = new AlManagerDashboard(context, alWorkspace);
  const alCmdHandler = new AlCommandHandler(alWorkspace, alSyncEngine, alTreeView, alDashboard);
  const alDecorations = new AlDecorationProvider();

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider(
      'xliffEditorPro.alManagerTree',
      alTreeView
    ),
    vscode.window.registerWebviewViewProvider(
      'xliffEditorPro.alManagerDashboard',
      alDashboard
    ),
    vscode.window.registerFileDecorationProvider(alDecorations)
  );

  // Watch .g.xlf for changes and prompt to sync
  const gXlfWatcher = vscode.workspace.createFileSystemWatcher('**/*.g.xlf');
  context.subscriptions.push(
    gXlfWatcher,
    gXlfWatcher.onDidChange(uri => {
      void vscode.window.showInformationMessage(
        `${path.basename(uri.fsPath)} has changed. Sync language files?`,
        'Sync Now',
        'Later'
      ).then(choice => {
        if (choice === 'Sync Now') {
          void vscode.commands.executeCommand('xliffEditorPro.syncFromGXlf');
        }
      });
    })
  );

  // Kick off initial discovery and populate the panel
  void (async () => {
    const isPro = await LicenceManager.getInstance().isProActivated();
    const projects = await alWorkspace.discoverProjects();
    const summaries = projects.map(p => alWorkspace.buildProjectSummary(p));
    alTreeView.refresh(summaries);
    await alDashboard.update(summaries, isPro);
  })();

  // ── AL Commands ─────────────────────────────────────────────────────────────

  context.subscriptions.push(
    vscode.commands.registerCommand('xliffEditorPro.syncFromGXlf',
      (projectName?: string) => alCmdHandler.syncFromGXlf(projectName)
    ),
    vscode.commands.registerCommand('xliffEditorPro.addLanguage',
      (projectName?: string) => alCmdHandler.addLanguage(projectName)
    ),
    vscode.commands.registerCommand('xliffEditorPro.translateLanguage',
      (_filePath: string, _locale: string) => {
        // Delegated to XliffEditorProvider translate flow (Pro)
        void vscode.commands.executeCommand('xliffEditorPro.translateMissing');
      }
    ),
    vscode.commands.registerCommand('xliffEditorPro.translateAllLanguages',
      (_projectName: string) => {
        LicenceManager.getInstance().showUpgradePrompt('Translate All Languages');
      }
    ),
    vscode.commands.registerCommand('xliffEditorPro.exportAllToExcel',
      (projectName?: string) => alCmdHandler.exportAllToExcel(projectName)
    ),
    vscode.commands.registerCommand('xliffEditorPro.removeOrphans',
      (filePath: string, ids: string[]) => alCmdHandler.removeOrphans(filePath, ids)
    )
  );

  // ── Existing commands ────────────────────────────────────────────────────────

  context.subscriptions.push(
    vscode.commands.registerCommand('xliffEditorPro.enterLicenceKey', () =>
      LicenceManager.getInstance().promptEnterKey()
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('xliffEditorPro.jumpToNextMissing', () =>
      XliffEditorProvider.jumpToNextMissing()
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('xliffEditorPro.translateMissing', () =>
      vscode.commands.executeCommand('xliffEditorPro.editor.translateMissing')
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('xliffEditorPro.exportExcel', () =>
      XliffEditorProvider.triggerExportExcel()
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('xliffEditorPro.importExcel', () =>
      XliffEditorProvider.triggerImportExcel()
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('xliffEditorPro.showMultiCulture', () => {
      const activeDoc = XliffEditorProvider.getActiveDocument();
      return MultiCultureProvider.show(context, activeDoc?.uri ?? null);
    })
  );
}

export function deactivate(): void {
  // Cleanup handled via context.subscriptions disposables
}
