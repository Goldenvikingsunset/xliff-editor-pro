import * as fs from 'fs';
import * as path from 'path';
import { XliffDocument } from '../XliffDocument';

const fixturesDir = path.join(__dirname, 'fixtures');

function readFixture(name: string): string {
  return fs.readFileSync(path.join(fixturesDir, name), 'utf8');
}

// ─── Sprint 1 gate: these tests define the contract for XliffDocument ─────────
// All will throw "Not implemented" until Sprint 1 is complete.
// Run /project:sprint to implement them.

describe('XliffDocument', () => {

  describe('XLIFF 1.2 parsing', () => {
    it('parses trans-units from a simple XLIFF 1.2 file', () => {
      const xml = readFixture('xliff12-simple.xlf');
      const doc = XliffDocument.parse(xml);
      const units = doc.getUnits();

      expect(units).toHaveLength(3);
      expect(units[0].id).toBe('greeting');
      expect(units[0].source).toBe('Hello, %1!');
      expect(units[0].target).toBe('Hallo, %1!');
      expect(units[0].state).toBe('translated');
      expect(units[0].note).toBe('User greeting. %1 = username.');
      expect(units[0].version).toBe('1.2');
    });

    it('parses empty target correctly', () => {
      const xml = readFixture('xliff12-simple.xlf');
      const doc = XliffDocument.parse(xml);
      const farewell = doc.getUnits().find(u => u.id === 'farewell')!;

      expect(farewell.target).toBe('');
      expect(farewell.state).toBe('new');
    });
  });

  describe('XLIFF 2.0 parsing', () => {
    it('parses units from a simple XLIFF 2.0 file', () => {
      const xml = readFixture('xliff20-simple.xlf');
      const doc = XliffDocument.parse(xml);
      const units = doc.getUnits();

      expect(units).toHaveLength(3);
      expect(units[0].id).toBe('greeting');
      expect(units[0].source).toBe('Hello');
      expect(units[0].target).toBe('Hallo');
      expect(units[0].version).toBe('2.0');
    });
  });

  describe('Round-trip invariant (THE core contract)', () => {
    it('XLIFF 1.2: serialize() is identical to input', () => {
      const original = readFixture('xliff12-simple.xlf');
      const doc = XliffDocument.parse(original);
      expect(doc.serialize()).toBe(original);
    });

    it('XLIFF 2.0: serialize() is identical to input', () => {
      const original = readFixture('xliff20-simple.xlf');
      const doc = XliffDocument.parse(original);
      expect(doc.serialize()).toBe(original);
    });

    it('BC AL .g.xlf: serialize() is identical to input', () => {
      const original = readFixture('xliff12-bc-al.xlf');
      const doc = XliffDocument.parse(original);
      expect(doc.serialize()).toBe(original);
    });

    it('Angular XLIFF: serialize() preserves <x/> inline elements', () => {
      const original = readFixture('xliff12-angular.xlf');
      const doc = XliffDocument.parse(original);
      expect(doc.serialize()).toBe(original);
    });
  });

  describe('applyEdit', () => {
    it('edits only the target of the specified unit', () => {
      const original = readFixture('xliff12-simple.xlf');
      const doc = XliffDocument.parse(original);

      doc.applyEdit({ id: 'farewell', field: 'target', value: 'Auf Wiedersehen' });
      const result = doc.serialize();

      // Edited unit has new value
      expect(result).toContain('Auf Wiedersehen');
      // Other units untouched
      expect(result).toContain('Hallo, %1!');
      expect(result).toContain('Willkommen in der Anwendung');
      // Notes preserved
      expect(result).toContain('User greeting. %1 = username.');
    });

    it('edits state without touching target text', () => {
      const original = readFixture('xliff12-simple.xlf');
      const doc = XliffDocument.parse(original);

      doc.applyEdit({ id: 'greeting', field: 'state', value: 'final' });
      const result = doc.serialize();

      expect(result).toContain('state="final"');
      expect(result).toContain('Hallo, %1!');
    });

    it('round-trip holds after edit — only changed unit differs', () => {
      const original = readFixture('xliff12-simple.xlf');
      const doc = XliffDocument.parse(original);

      doc.applyEdit({ id: 'farewell', field: 'target', value: 'Tschüss' });
      const result = doc.serialize();

      // Everything except farewell target should be identical
      const originalWithoutEdit = original.replace(
        '<target state="new"/>',
        '<target state="new">Tschüss</target>'
      );
      expect(result).toBe(originalWithoutEdit);
    });
  });

  describe('getMissingCount', () => {
    it('counts units with no target or state=new', () => {
      const doc = XliffDocument.parse(readFixture('xliff12-simple.xlf'));
      // "farewell" has state="new" → 1 missing
      expect(doc.getMissingCount()).toBe(1);
    });
  });

  describe('getTargetLanguage', () => {
    it('returns target-language from XLIFF 1.2 <file> element', () => {
      const doc = XliffDocument.parse(readFixture('xliff12-simple.xlf'));
      expect(doc.getTargetLanguage()).toBe('de-DE');
    });

    it('returns trgLang from XLIFF 2.0 root element', () => {
      const doc = XliffDocument.parse(readFixture('xliff20-simple.xlf'));
      expect(doc.getTargetLanguage()).toBe('de-DE');
    });

    it('returns null when no target language is declared', () => {
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en" datatype="plaintext" original="x">
    <body><trans-unit id="a"><source>A</source><target>B</target></trans-unit></body>
  </file>
</xliff>`;
      const doc = XliffDocument.parse(xml);
      expect(doc.getTargetLanguage()).toBeNull();
    });
  });

  describe('getSourceLanguage', () => {
    it('returns source-language from XLIFF 1.2 <file> element', () => {
      const doc = XliffDocument.parse(readFixture('xliff12-simple.xlf'));
      expect(doc.getSourceLanguage()).toBe('en-US');
    });

    it('returns srcLang from XLIFF 2.0 root element', () => {
      const doc = XliffDocument.parse(readFixture('xliff20-simple.xlf'));
      expect(doc.getSourceLanguage()).toBe('en-US');
    });

    it('returns null when no source language is declared', () => {
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file original="x" datatype="plaintext">
    <body><trans-unit id="a"><source>A</source><target>B</target></trans-unit></body>
  </file>
</xliff>`;
      const doc = XliffDocument.parse(xml);
      expect(doc.getSourceLanguage()).toBeNull();
    });
  });

  describe('isBcAlFile', () => {
    it('returns true for BC AL .g.xlf file (original attribute ends with .g.xlf)', () => {
      const doc = XliffDocument.parse(readFixture('xliff12-bc-al.xlf'));
      expect(doc.isBcAlFile()).toBe(true);
    });

    it('returns false for a standard XLIFF 1.2 file (original="MyApp")', () => {
      const doc = XliffDocument.parse(readFixture('xliff12-simple.xlf'));
      expect(doc.isBcAlFile()).toBe(false);
    });

    it('returns false for XLIFF 2.0 files', () => {
      const doc = XliffDocument.parse(readFixture('xliff20-simple.xlf'));
      expect(doc.isBcAlFile()).toBe(false);
    });

    it('returns false when there is no <file> element', () => {
      const xml = `<?xml version="1.0" encoding="utf-8"?><xliff version="1.2"/>`;
      const doc = XliffDocument.parse(xml);
      expect(doc.isBcAlFile()).toBe(false);
    });
  });

});
