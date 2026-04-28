/**
 * AlTranslationWorkspace — discovers and manages BC AL XLIFF projects.
 *
 * Scans the workspace for .g.xlf files (AL build output) and discovers
 * associated language files by naming convention.
 * Supports three folder patterns:
 *   1. Same folder as .g.xlf
 *   2. Translations/ subfolder
 *   3. Mixed (g.xlf in root, targets in Translations/)
 *
 * IMPORTANT: All file paths stored in AlProject/AlLanguageFile are ALWAYS
 * decoded filesystem paths (via uri.fsPath), never URI-encoded strings.
 * This prevents the %20-in-filename bug when app names contain spaces.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { XliffDocument } from './XliffDocument';

export interface AlLanguageFile {
  locale: string;
  /** Decoded filesystem path — always use this, never URI.path. */
  filePath: string;
}

export interface AlProject {
  /** App name derived from the .g.xlf filename (may contain spaces). */
  name: string;
  /** Absolute decoded filesystem path to the .g.xlf source file. */
  sourceFile: string;
  /** Map of locale code → language file descriptor. */
  languages: Map<string, AlLanguageFile>;
}

export interface AlLanguageSummary {
  locale: string;
  /** Absolute decoded filesystem path. */
  filePath: string;
  total: number;
  translated: number;
  missing: number;
  needsReview: number;
  pct: number;
}

export interface AlProjectSummary {
  name: string;
  /** Absolute decoded filesystem path. */
  sourceFile: string;
  totalStrings: number;
  languages: AlLanguageSummary[];
}

/** Locale regex: two lowercase letters, hyphen, two uppercase letters (.xx-XX.xlf) */
const LOCALE_RE = /\.([a-z]{2}-[A-Z]{2})\.xlf$/;

export class AlTranslationWorkspace {
  /**
   * Scan the workspace for all .g.xlf files and build AlProject models for each.
   */
  async discoverProjects(): Promise<AlProject[]> {
    const sourceUris = await vscode.workspace.findFiles(
      '**/*.g.xlf',
      // Exclude common non-user folders — .alpackages contains readonly BC runtime
      // reference files (e.g. Base Application) that should never be synced or edited.
      '{**/node_modules/**,**/.alpackages/**,**/bin/**,**/obj/**}'
    );

    const projects: AlProject[] = [];
    for (const sourceUri of sourceUris) {
      const project = await this._buildProject(sourceUri);
      projects.push(project);
    }
    return projects;
  }

  private async _buildProject(sourceUri: vscode.Uri): Promise<AlProject> {
    // ALWAYS use .fsPath (decoded) — never .path (URI-encoded).
    // This is the root fix for the Base%20Application bug.
    const sourcePath = sourceUri.fsPath;
    const appName = path.basename(sourcePath, '.g.xlf');

    // Find language files by scanning the folder(s) directly rather than using
    // findFiles with a glob containing the app name. This avoids glob/space issues
    // on Windows (vscode.workspace.findFiles handles spaces inconsistently in glob patterns).
    const languages = new Map<string, AlLanguageFile>();
    const sourceDir = path.dirname(sourcePath);

    const dirsToScan = [sourceDir, path.join(sourceDir, 'Translations')];
    for (const dir of dirsToScan) {
      // Never scan .alpackages — these are readonly BC runtime reference folders.
      if (dir.includes('.alpackages')) { continue; }
      if (!fs.existsSync(dir)) { continue; }
      let entries: string[];
      try {
        entries = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const entry of entries) {
        // Must start with the app name (exact match, case-sensitive)
        if (!entry.startsWith(appName + '.')) { continue; }
        // Must end with a locale pattern and .xlf
        const match = entry.match(LOCALE_RE);
        if (!match) { continue; }
        const locale = match[1];
        const filePath = path.join(dir, entry);
        // Don't add if already found (same locale in both dirs — prefer Translations/)
        if (!languages.has(locale)) {
          languages.set(locale, { locale, filePath });
        }
      }
    }

    return { name: appName, sourceFile: sourcePath, languages };
  }

  /**
   * Compute completion stats for a language file relative to the source.
   * Reads and parses the language file from disk using its filesystem path.
   */
  computeLanguageSummary(
    langFile: AlLanguageFile,
    sourceDoc: XliffDocument
  ): AlLanguageSummary {
    let langDoc: XliffDocument;
    try {
      const xml = fs.readFileSync(langFile.filePath, { encoding: 'utf8' });
      langDoc = XliffDocument.parse(xml);
    } catch {
      // File unreadable — show as all missing
      const total = sourceDoc.getUnits().length;
      return {
        locale: langFile.locale,
        filePath: langFile.filePath,
        total,
        translated: 0,
        missing: total,
        needsReview: 0,
        pct: 0,
      };
    }

    const sourceUnits = sourceDoc.getUnits();
    const total = sourceUnits.length;
    const langMap = new Map(langDoc.getUnits().map(u => [u.id, u]));

    let translated = 0;
    let missing = 0;
    let needsReview = 0;

    for (const su of sourceUnits) {
      const lu = langMap.get(su.id);
      if (!lu || !lu.target || lu.state === 'new' || lu.state === 'needs-translation') {
        missing++;
      } else if (lu.state === 'needs-review-translation' || lu.state === 'needs-adaptation') {
        needsReview++;
      } else {
        translated++;
      }
    }

    const pct = total > 0 ? Math.round(100 * translated / total) : 100;
    return {
      locale: langFile.locale,
      filePath: langFile.filePath,
      total,
      translated,
      missing,
      needsReview,
      pct,
    };
  }

  /**
   * Build a full AlProjectSummary (with per-language stats) for a project.
   */
  buildProjectSummary(project: AlProject): AlProjectSummary {
    let sourceDoc: XliffDocument | null = null;
    let totalStrings = 0;
    try {
      const xml = fs.readFileSync(project.sourceFile, { encoding: 'utf8' });
      sourceDoc = XliffDocument.parse(xml);
      totalStrings = sourceDoc.getUnits().length;
    } catch {
      // Source unreadable
    }

    const languages: AlLanguageSummary[] = [];
    for (const langFile of project.languages.values()) {
      if (sourceDoc) {
        languages.push(this.computeLanguageSummary(langFile, sourceDoc));
      } else {
        languages.push({
          locale: langFile.locale,
          filePath: langFile.filePath,
          total: 0,
          translated: 0,
          missing: 0,
          needsReview: 0,
          pct: 0,
        });
      }
    }

    return { name: project.name, sourceFile: project.sourceFile, totalStrings, languages };
  }

  /**
   * Watch the .g.xlf source file for changes (AL build output).
   * Returns a disposable to stop watching.
   */
  watchProject(
    project: AlProject,
    onChange: (project: AlProject) => void
  ): vscode.Disposable {
    // Use a RelativePattern so VS Code doesn't have to glob across the whole workspace
    const sourceDir = path.dirname(project.sourceFile);
    const pattern = new vscode.RelativePattern(sourceDir, `${project.name}.g.xlf`);
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const disposable = watcher.onDidChange(() => onChange(project));
    return { dispose: () => { disposable.dispose(); watcher.dispose(); } };
  }

  /**
   * Determine the output path for a new language file.
   * Priority: Translations/ subfolder if it exists, else same folder as .g.xlf.
   */
  resolveOutputPath(project: AlProject, locale: string): string {
    const sourceDir = path.dirname(project.sourceFile);
    const translationsDir = path.join(sourceDir, 'Translations');
    if (fs.existsSync(translationsDir)) {
      return path.join(translationsDir, `${project.name}.${locale}.xlf`);
    }
    return path.join(sourceDir, `${project.name}.${locale}.xlf`);
  }
}
