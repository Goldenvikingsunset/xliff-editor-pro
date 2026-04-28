/**
 * AlTranslationWorkspace tests.
 *
 * vscode.workspace.findFiles is mocked via the vscode mock module.
 * We test the discovery logic and locale extraction.
 */

import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { AlTranslationWorkspace } from '../AlTranslationWorkspace';
import { XliffDocument } from '../XliffDocument';

// Jest automatically uses src/__tests__/__mocks__/vscode.ts
jest.mock('vscode');

const vscode = require('vscode') as {
  workspace: {
    findFiles: jest.Mock;
    createFileSystemWatcher: jest.Mock;
  };
  Uri: { file: jest.Mock };
};

const fixturesDir = path.join(__dirname, 'fixtures', 'al-project');

function uri(fsPath: string): { fsPath: string } {
  return { fsPath };
}

describe('AlTranslationWorkspace', () => {
  let workspace: AlTranslationWorkspace;

  beforeEach(() => {
    workspace = new AlTranslationWorkspace();
    jest.clearAllMocks();
    // Default: createFileSystemWatcher returns a disposable
    vscode.workspace.createFileSystemWatcher = jest.fn(() => ({
      onDidChange: jest.fn(() => ({ dispose: jest.fn() })),
      dispose: jest.fn(),
    }));
  });

  // ─── discoverProjects ────────────────────────────────────────────────────────

  describe('discoverProjects', () => {
    it('returns one project for each .g.xlf found', async () => {
      const gXlfPath = path.join(fixturesDir, 'MyApp.g.xlf');
      const deXlfPath = path.join(fixturesDir, 'MyApp.de-DE.xlf');
      const frXlfPath = path.join(fixturesDir, 'MyApp.fr-FR.xlf');

      vscode.workspace.findFiles = jest.fn()
        .mockResolvedValueOnce([uri(gXlfPath)])                   // first call: *.g.xlf
        .mockResolvedValueOnce([                                   // second call: MyApp.*.xlf
          uri(gXlfPath),
          uri(deXlfPath),
          uri(frXlfPath),
          uri(path.join(fixturesDir, 'Translations', 'MyApp.nl-NL.xlf')),
        ]);

      const projects = await workspace.discoverProjects();

      expect(projects).toHaveLength(1);
      expect(projects[0].name).toBe('MyApp');
      expect(projects[0].sourceFile).toBe(gXlfPath);
    });

    it('discovers all three language locales for MyApp', async () => {
      const gXlfPath = path.join(fixturesDir, 'MyApp.g.xlf');
      const deXlfPath = path.join(fixturesDir, 'MyApp.de-DE.xlf');
      const frXlfPath = path.join(fixturesDir, 'MyApp.fr-FR.xlf');
      const nlXlfPath = path.join(fixturesDir, 'Translations', 'MyApp.nl-NL.xlf');

      vscode.workspace.findFiles = jest.fn()
        .mockResolvedValueOnce([uri(gXlfPath)])
        .mockResolvedValueOnce([uri(gXlfPath), uri(deXlfPath), uri(frXlfPath), uri(nlXlfPath)]);

      const projects = await workspace.discoverProjects();
      const langs = projects[0].languages;

      expect(langs.has('de-DE')).toBe(true);
      expect(langs.has('fr-FR')).toBe(true);
      expect(langs.has('nl-NL')).toBe(true);
      expect(langs.size).toBe(3);
    });

    it('excludes the .g.xlf itself from language files', async () => {
      // Use a temp dir containing only the .g.xlf — the implementation uses
      // fs.readdirSync (not findFiles) for language discovery, so the mock only
      // controls which source files are returned by the initial scan.
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xliff-test-'));
      try {
        const gXlfPath = path.join(tmpDir, 'TestApp.g.xlf');
        fs.copyFileSync(path.join(fixturesDir, 'MyApp.g.xlf'), gXlfPath);

        vscode.workspace.findFiles = jest.fn()
          .mockResolvedValueOnce([uri(gXlfPath)]);

        const projects = await workspace.discoverProjects();
        expect(projects[0].languages.size).toBe(0);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('ignores files that do not match the locale pattern', async () => {
      // Use a temp dir with .g.xlf + a non-locale .xlf — should remain size 0.
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xliff-test-'));
      try {
        const gXlfPath   = path.join(tmpDir, 'TestApp.g.xlf');
        const badXlfPath = path.join(tmpDir, 'TestApp.backup.xlf');
        fs.copyFileSync(path.join(fixturesDir, 'MyApp.g.xlf'), gXlfPath);
        fs.writeFileSync(badXlfPath, '<xliff/>');

        vscode.workspace.findFiles = jest.fn()
          .mockResolvedValueOnce([uri(gXlfPath)]);

        const projects = await workspace.discoverProjects();
        expect(projects[0].languages.size).toBe(0);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('returns empty array when no .g.xlf files exist', async () => {
      vscode.workspace.findFiles = jest.fn().mockResolvedValue([]);
      const projects = await workspace.discoverProjects();
      expect(projects).toHaveLength(0);
    });

    it('handles multiple .g.xlf files (multi-project workspace)', async () => {
      const app1 = path.join(fixturesDir, 'MyApp.g.xlf');
      const app2 = path.join(fixturesDir, 'OtherApp.g.xlf');

      vscode.workspace.findFiles = jest.fn()
        .mockResolvedValueOnce([uri(app1), uri(app2)])
        // Each project gets a sibling call
        .mockResolvedValueOnce([uri(app1)])
        .mockResolvedValueOnce([uri(app2)]);

      const projects = await workspace.discoverProjects();
      expect(projects).toHaveLength(2);
      const names = projects.map(p => p.name).sort();
      expect(names).toEqual(['MyApp', 'OtherApp']);
    });
  });

  // ─── computeLanguageSummary ──────────────────────────────────────────────────

  describe('computeLanguageSummary', () => {
    it('computes correct stats for de-DE (8 translated, 0 missing in source range)', () => {
      const sourceXml  = fs.readFileSync(path.join(fixturesDir, 'MyApp.g.xlf'), 'utf8');
      const sourceDoc  = XliffDocument.parse(sourceXml);

      const summary = workspace.computeLanguageSummary(
        { locale: 'de-DE', filePath: path.join(fixturesDir, 'MyApp.de-DE.xlf') },
        sourceDoc
      );

      // 8 source units are translated, 2 (unit9, unit10) are absent = missing
      expect(summary.locale).toBe('de-DE');
      expect(summary.total).toBe(10);
      expect(summary.translated).toBe(8);
      expect(summary.missing).toBe(2);
      expect(summary.pct).toBe(80);
    });

    it('computes correct stats for fr-FR (5 translated, 5 missing)', () => {
      const sourceXml = fs.readFileSync(path.join(fixturesDir, 'MyApp.g.xlf'), 'utf8');
      const sourceDoc = XliffDocument.parse(sourceXml);

      const summary = workspace.computeLanguageSummary(
        { locale: 'fr-FR', filePath: path.join(fixturesDir, 'MyApp.fr-FR.xlf') },
        sourceDoc
      );

      expect(summary.translated).toBe(5);
      expect(summary.missing).toBe(5);
      expect(summary.pct).toBe(50);
    });

    it('computes 100% for nl-NL (all units translated)', () => {
      const sourceXml = fs.readFileSync(path.join(fixturesDir, 'MyApp.g.xlf'), 'utf8');
      const sourceDoc = XliffDocument.parse(sourceXml);

      const summary = workspace.computeLanguageSummary(
        { locale: 'nl-NL', filePath: path.join(fixturesDir, 'Translations', 'MyApp.nl-NL.xlf') },
        sourceDoc
      );

      expect(summary.translated).toBe(10);
      expect(summary.missing).toBe(0);
      expect(summary.pct).toBe(100);
    });

    it('returns all-missing summary when file cannot be read', () => {
      const sourceXml = fs.readFileSync(path.join(fixturesDir, 'MyApp.g.xlf'), 'utf8');
      const sourceDoc = XliffDocument.parse(sourceXml);

      const summary = workspace.computeLanguageSummary(
        { locale: 'es-ES', filePath: '/nonexistent/path/MyApp.es-ES.xlf' },
        sourceDoc
      );

      expect(summary.translated).toBe(0);
      expect(summary.missing).toBe(10);
      expect(summary.pct).toBe(0);
    });
  });

  // ─── resolveOutputPath ────────────────────────────────────────────────────────

  describe('resolveOutputPath', () => {
    it('places new lang file in same folder when no Translations/ subdir', () => {
      const project = {
        name: 'MyApp',
        sourceFile: path.join(fixturesDir, 'MyApp.g.xlf'),
        languages: new Map(),
      };

      // fixturesDir does NOT have a Translations/ subfolder at its root
      // (it does have al-project/Translations, but we test from the al-project root)
      // Create a temp project without Translations/
      const tempDir = path.join(fixturesDir, '..', 'temp-test');
      const outputPath = workspace.resolveOutputPath(
        { name: 'TestApp', sourceFile: path.join(tempDir, 'TestApp.g.xlf'), languages: new Map() },
        'es-ES'
      );
      // When Translations/ does not exist, output is next to source
      expect(outputPath).toContain('TestApp.es-ES.xlf');
    });

    it('places new lang file in Translations/ when that subfolder exists', () => {
      // fixturesDir/al-project has a Translations/ subfolder
      const project = {
        name: 'MyApp',
        sourceFile: path.join(fixturesDir, 'MyApp.g.xlf'),
        languages: new Map(),
      };
      const outputPath = workspace.resolveOutputPath(project, 'es-ES');
      // fixturesDir = .../fixtures/al-project which has Translations/
      expect(outputPath).toContain('Translations');
      expect(outputPath).toContain('MyApp.es-ES.xlf');
    });
  });
});
