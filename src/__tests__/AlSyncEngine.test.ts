import * as fs from 'fs';
import * as path from 'path';
import { XliffDocument } from '../XliffDocument';
import { AlSyncEngine } from '../AlSyncEngine';

const fixturesDir = path.join(__dirname, 'fixtures', 'al-project');

function readFixture(name: string): string {
  return fs.readFileSync(path.join(fixturesDir, name), 'utf8');
}

describe('AlSyncEngine', () => {
  let engine: AlSyncEngine;

  beforeEach(() => {
    engine = new AlSyncEngine();
  });

  // ─── New units ──────────────────────────────────────────────────────────────

  describe('new units (in source, not in lang)', () => {
    it('adds missing units with state="new" and empty target', () => {
      // de-DE is missing unit9 and unit10 from source
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const langDoc   = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      const result = engine.sync(sourceDoc, langDoc, 'de-DE');

      expect(result.added).toContain('unit9');
      expect(result.added).toContain('unit10');
      expect(result.added).toHaveLength(2);

      const units = langDoc.getUnits();
      const unit9 = units.find(u => u.id === 'unit9');
      expect(unit9).toBeDefined();
      expect(unit9!.target).toBe('');
      expect(unit9!.state).toBe('new');
    });

    it('preserves source text in newly added units', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const langDoc   = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      engine.sync(sourceDoc, langDoc, 'de-DE');

      const unit10 = langDoc.getUnits().find(u => u.id === 'unit10')!;
      expect(unit10.source).toBe('Comments');
    });

    it('serializes successfully after adding new units', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const langDoc   = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      engine.sync(sourceDoc, langDoc, 'de-DE');

      // Must not throw and must produce parseable XML
      const serialized = langDoc.serialize();
      expect(serialized).toContain('unit9');
      expect(serialized).toContain('unit10');
      const reparsed = XliffDocument.parse(serialized);
      expect(reparsed.getUnits().find(u => u.id === 'unit9')).toBeDefined();
    });
  });

  // ─── Changed source ─────────────────────────────────────────────────────────

  describe('changed source (same ID, different source text)', () => {
    it('flags changed units as needs-adaptation', () => {
      // g-updated.xlf has unit2 and unit4 with changed source text
      const updatedSourceDoc = XliffDocument.parse(readFixture('MyApp.g-updated.xlf'));
      const langDoc          = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      const result = engine.sync(updatedSourceDoc, langDoc, 'de-DE');

      expect(result.changed).toContain('unit2');
      expect(result.changed).toContain('unit4');

      const unit2 = langDoc.getUnits().find(u => u.id === 'unit2')!;
      expect(unit2.state).toBe('needs-adaptation');
    });

    it('appends a note recording the old source text', () => {
      const updatedSourceDoc = XliffDocument.parse(readFixture('MyApp.g-updated.xlf'));
      const langDoc          = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      engine.sync(updatedSourceDoc, langDoc, 'de-DE');

      const serialized = langDoc.serialize();
      // Note should contain the old source text of unit2
      expect(serialized).toContain('Customer Address');
      expect(serialized).toContain('[Source changed] Was:');
    });

    it('does not modify target text when flagging change', () => {
      const updatedSourceDoc = XliffDocument.parse(readFixture('MyApp.g-updated.xlf'));
      const langDoc          = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      engine.sync(updatedSourceDoc, langDoc, 'de-DE');

      const unit2 = langDoc.getUnits().find(u => u.id === 'unit2')!;
      // Target should still be the German translation
      expect(unit2.target).toBe('Kundenadresse');
    });
  });

  // ─── Orphaned units ────────────────────────────────────────────────────────

  describe('orphaned units (in lang, not in source)', () => {
    it('reports orphaned units in the result', () => {
      // de-DE has orphan1 which does not exist in the source
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const langDoc   = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      const result = engine.sync(sourceDoc, langDoc, 'de-DE');

      expect(result.orphaned).toContain('orphan1');
    });

    it('never auto-deletes orphaned units from the document', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const langDoc   = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      engine.sync(sourceDoc, langDoc, 'de-DE');

      // orphan1 must still be present in the serialized output
      const serialized = langDoc.serialize();
      expect(serialized).toContain('orphan1');
      expect(serialized).toContain('Deleted Unit');
    });
  });

  // ─── Unchanged units (lossless invariant) ────────────────────────────────────

  describe('unchanged units — lossless invariant', () => {
    it('leaves all translated units completely untouched', () => {
      const sourceDoc  = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const originalXml = readFixture('MyApp.de-DE.xlf');
      const langDoc    = XliffDocument.parse(originalXml);

      engine.sync(sourceDoc, langDoc, 'de-DE');

      // Units 1–8 exist in both with same source → must be unchanged
      // Their translated values must still be present in output
      const serialized = langDoc.serialize();
      expect(serialized).toContain('Kundenname');
      expect(serialized).toContain('Rechnungsnummer');
      expect(serialized).toContain('Beschreibung');
    });

    it('counts unchanged units correctly', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const langDoc   = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      const result = engine.sync(sourceDoc, langDoc, 'de-DE');

      // de-DE has 8 units matching the source (units 1–8)
      expect(result.unchanged).toBe(8);
    });

    it('fr-FR sync produces correct counts', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const langDoc   = XliffDocument.parse(readFixture('MyApp.fr-FR.xlf'));

      const result = engine.sync(sourceDoc, langDoc, 'fr-FR');

      // fr-FR has all 10 units — no new to add, no orphans
      expect(result.added).toHaveLength(0);
      expect(result.orphaned).toHaveLength(0);
      // All 10 match same source → unchanged
      expect(result.unchanged).toBe(10);
    });

    it('nl-NL sync (Translations subfolder) — all complete, no changes', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const nlXml     = fs.readFileSync(
        path.join(fixturesDir, 'Translations', 'MyApp.nl-NL.xlf'),
        'utf8'
      );
      const langDoc   = XliffDocument.parse(nlXml);

      const result = engine.sync(sourceDoc, langDoc, 'nl-NL');

      expect(result.added).toHaveLength(0);
      expect(result.changed).toHaveLength(0);
      expect(result.orphaned).toHaveLength(0);
      expect(result.unchanged).toBe(10);
    });
  });

  // ─── Result counts ──────────────────────────────────────────────────────────

  describe('SyncResult counts', () => {
    it('returns correct locale in result', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const langDoc   = XliffDocument.parse(readFixture('MyApp.de-DE.xlf'));

      const result = engine.sync(sourceDoc, langDoc, 'de-DE');
      expect(result.locale).toBe('de-DE');
    });
  });

  // ─── XliffDocument.addUnit standalone tests ──────────────────────────────────

  describe('XliffDocument.addUnit', () => {
    it('addUnit inserts a parseable trans-unit', () => {
      const xml = readFixture('MyApp.g.xlf');
      const doc = XliffDocument.parse(xml);

      doc.addUnit('newUnit', 'New Source Text', '', 'new', 'A test note');
      const serialized = doc.serialize();

      expect(serialized).toContain('newUnit');
      expect(serialized).toContain('New Source Text');

      const reparsed = XliffDocument.parse(serialized);
      const unit = reparsed.getUnits().find(u => u.id === 'newUnit');
      expect(unit).toBeDefined();
      expect(unit!.source).toBe('New Source Text');
      expect(unit!.state).toBe('new');
      expect(unit!.target).toBe('');
    });

    it('addUnit does not corrupt existing units', () => {
      const original = readFixture('MyApp.de-DE.xlf');
      const doc = XliffDocument.parse(original);
      const before = doc.getUnits().find(u => u.id === 'unit1')!.target;

      doc.addUnit('extraUnit', 'Extra', '', 'new', '');

      const after = XliffDocument.parse(doc.serialize()).getUnits().find(u => u.id === 'unit1')!.target;
      expect(after).toBe(before);
    });
  });

  // ─── XliffDocument.scaffoldFrom ─────────────────────────────────────────────

  describe('XliffDocument.scaffoldFrom', () => {
    it('creates a new document with all units having empty target and state=new', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const scaffolded = XliffDocument.scaffoldFrom(sourceDoc, 'es-ES');

      const units = scaffolded.getUnits();
      expect(units).toHaveLength(10);
      for (const u of units) {
        expect(u.target).toBe('');
        expect(u.state).toBe('new');
      }
    });

    it('sets the target-language attribute to the given locale', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const scaffolded = XliffDocument.scaffoldFrom(sourceDoc, 'es-ES');
      expect(scaffolded.getTargetLanguage()).toBe('es-ES');
    });

    it('preserves source text in scaffolded document', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const scaffolded = XliffDocument.scaffoldFrom(sourceDoc, 'es-ES');

      const unit1 = scaffolded.getUnits().find(u => u.id === 'unit1')!;
      expect(unit1.source).toBe('Customer Name');
    });

    it('scaffolded document serializes to valid XML', () => {
      const sourceDoc = XliffDocument.parse(readFixture('MyApp.g.xlf'));
      const scaffolded = XliffDocument.scaffoldFrom(sourceDoc, 'es-ES');
      const xml = scaffolded.serialize();

      expect(xml).toContain('target-language="es-ES"');
      // Re-parse to verify it's valid XLIFF
      const reparsed = XliffDocument.parse(xml);
      expect(reparsed.getUnits()).toHaveLength(10);
    });
  });

  // ─── formatSyncSummary ────────────────────────────────────────────────────

  describe('formatSyncSummary', () => {
    it('returns up-to-date message when nothing changed', () => {
      const result = { locale: 'nl-NL', added: [], changed: [], orphaned: [], unchanged: 10 };
      const msg = engine.formatSyncSummary(result);
      expect(msg).toContain('up to date');
      expect(msg).toContain('10 unchanged');
    });

    it('lists all change types when present', () => {
      const result = { locale: 'de-DE', added: ['a', 'b'], changed: ['c'], orphaned: ['d', 'e'], unchanged: 5 };
      const msg = engine.formatSyncSummary(result);
      expect(msg).toContain('2 new');
      expect(msg).toContain('1 changed');
      expect(msg).toContain('2 orphaned');
    });
  });
});
