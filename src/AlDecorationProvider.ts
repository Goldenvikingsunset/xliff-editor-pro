/**
 * AlDecorationProvider — adds completion-% badges to .xlf files in the Explorer.
 *
 * Free feature: all users see completion badges in the file explorer.
 * Badge format: "88%" coloured by completion tier:
 *   🔴 <50%   → errorForeground
 *   🟡 50–90% → warningForeground
 *   🟢 >90%   → charts.green (or default foreground)
 *   ✅ 100%   → charts.green
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { XliffDocument } from './XliffDocument';

export class AlDecorationProvider implements vscode.FileDecorationProvider {
  private readonly _onDidChangeFileDecorations = new vscode.EventEmitter<vscode.Uri | vscode.Uri[]>();
  readonly onDidChangeFileDecorations = this._onDidChangeFileDecorations.event;

  /** Map of fsPath → cached completion percentage. */
  private _cache = new Map<string, number | null>();

  /** Notify VS Code to refresh decorations for the given URIs. */
  refresh(uris?: vscode.Uri[]): void {
    this._cache.clear();
    this._onDidChangeFileDecorations.fire(uris ?? []);
  }

  provideFileDecoration(
    uri: vscode.Uri
  ): vscode.FileDecoration | undefined {
    const fsPath = uri.fsPath;

    // Only decorate .xlf files that are language files (match locale pattern)
    const basename = path.basename(fsPath);
    if (!basename.endsWith('.xlf')) { return undefined; }
    if (!basename.match(/\.[a-z]{2}-[A-Z]{2}\.xlf$/)) { return undefined; }

    // Use cached value if available
    if (this._cache.has(fsPath)) {
      const pct = this._cache.get(fsPath);
      if (pct === null || pct === undefined) { return undefined; }
      return this._buildDecoration(pct);
    }

    // Compute synchronously (files are typically small)
    const pct = this._computePct(fsPath);
    this._cache.set(fsPath, pct);
    if (pct === null) { return undefined; }
    return this._buildDecoration(pct);
  }

  private _computePct(filePath: string): number | null {
    try {
      const xml = fs.readFileSync(filePath, { encoding: 'utf8' });
      const doc = XliffDocument.parse(xml);
      const units = doc.getUnits();
      if (units.length === 0) { return null; }
      const translated = units.filter(
        u => u.target && u.state !== 'new' && u.state !== 'needs-translation'
      ).length;
      return Math.round(100 * translated / units.length);
    } catch {
      return null;
    }
  }

  private _buildDecoration(pct: number): vscode.FileDecoration {
    let color: vscode.ThemeColor;
    if (pct === 100) {
      color = new vscode.ThemeColor('charts.green');
    } else if (pct >= 90) {
      color = new vscode.ThemeColor('charts.green');
    } else if (pct >= 50) {
      color = new vscode.ThemeColor('list.warningForeground');
    } else {
      color = new vscode.ThemeColor('list.errorForeground');
    }

    return new vscode.FileDecoration(
      `${pct}%`,
      `Translation: ${pct}% complete`,
      color
    );
  }

  dispose(): void {
    this._onDidChangeFileDecorations.dispose();
  }
}
