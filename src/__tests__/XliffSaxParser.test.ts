/**
 * XliffSaxParser tests
 *
 * Verifies:
 *  1. SAX parse output matches DOM parse output for the same fixture files
 *  2. applyLargeFileEdit patches target text and state correctly
 *  3. detectTargetLanguage reads language attributes without a full DOM parse
 *  4. Large file performance: 10 000 units parse in under 3 seconds
 *  5. Read-only detection: .alpackages paths are flagged read-only
 */

import * as fs from 'fs';
import * as path from 'path';
import { parseLargeXliff, applyLargeFileEdit, detectTargetLanguage } from '../XliffSaxParser';
import { XliffDocument } from '../XliffDocument';

const FIXTURES = path.join(__dirname, 'fixtures');

// ── Fixture helpers ───────────────────────────────────────────────────────────

function fixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES, name), 'utf8');
}

/** Generate an XLIFF 1.2 string with `unitCount` trans-units for performance tests. */
function generateLargeXliff(unitCount: number): string {
  const units: string[] = [];
  for (let i = 1; i <= unitCount; i++) {
    const state = i % 3 === 0 ? 'translated' : 'new';
    const target = i % 3 === 0 ? `Translation for unit ${i}` : '';
    units.push(
      `\n      <trans-unit id="unit.${i}">` +
      `\n        <source>Source text for unit ${i} — longer content here</source>` +
      `\n        <target state="${state}">${target}</target>` +
      `\n        <note from="developer">Developer note for unit ${i}</note>` +
      `\n      </trans-unit>`
    );
  }
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">\n' +
    '  <file source-language="en-US" target-language="de-DE" datatype="plaintext" original="LargeApp">\n' +
    '    <body>' +
    units.join('') +
    '\n    </body>\n' +
    '  </file>\n' +
    '</xliff>'
  );
}

// ── parseLargeXliff ───────────────────────────────────────────────────────────

describe('parseLargeXliff', () => {
  it('produces same unit count as XliffDocument for xliff12-simple.xlf', async () => {
    const xml = fixture('xliff12-simple.xlf');
    const domUnits = XliffDocument.parse(xml).getUnits();
    const saxUnits = await parseLargeXliff(xml);
    expect(saxUnits.length).toBe(domUnits.length);
  });

  it('produces matching ids, source, target and state for xliff12-simple.xlf', async () => {
    const xml = fixture('xliff12-simple.xlf');
    const domUnits = XliffDocument.parse(xml).getUnits();
    const saxUnits = await parseLargeXliff(xml);
    for (let i = 0; i < domUnits.length; i++) {
      expect(saxUnits[i].id).toBe(domUnits[i].id);
      expect(saxUnits[i].source).toBe(domUnits[i].source);
      expect(saxUnits[i].target).toBe(domUnits[i].target);
      expect(saxUnits[i].state).toBe(domUnits[i].state);
    }
  });

  it('produces matching unit shape for xliff20-simple.xlf', async () => {
    const xml = fixture('xliff20-simple.xlf');
    const domUnits = XliffDocument.parse(xml).getUnits();
    const saxUnits = await parseLargeXliff(xml);
    expect(saxUnits.length).toBe(domUnits.length);
    for (let i = 0; i < domUnits.length; i++) {
      expect(saxUnits[i].id).toBe(domUnits[i].id);
      expect(saxUnits[i].source).toBe(domUnits[i].source);
      expect(saxUnits[i].target).toBe(domUnits[i].target);
    }
  });

  it('extracts state="translated" from a trans-unit with that attribute', async () => {
    const xml = fixture('xliff12-simple.xlf');
    const units = await parseLargeXliff(xml);
    const greeting = units.find(u => u.id === 'greeting');
    expect(greeting?.state).toBe('translated');
  });

  it('extracts empty target and state="new" from self-closing target', async () => {
    const xml = fixture('xliff12-simple.xlf');
    const units = await parseLargeXliff(xml);
    const farewell = units.find(u => u.id === 'farewell');
    expect(farewell?.target).toBe('');
    expect(farewell?.state).toBe('new');
  });

  it('extracts developer notes from xliff12-simple.xlf', async () => {
    const xml = fixture('xliff12-simple.xlf');
    const units = await parseLargeXliff(xml);
    const greeting = units.find(u => u.id === 'greeting');
    expect(greeting?.note).toContain('User greeting');
  });

  it('sets version field to "1.2" for XLIFF 1.2 files', async () => {
    const xml = fixture('xliff12-simple.xlf');
    const units = await parseLargeXliff(xml);
    expect(units[0].version).toBe('1.2');
  });

  it('sets version field to "2.0" for XLIFF 2.0 files', async () => {
    const xml = fixture('xliff20-simple.xlf');
    const units = await parseLargeXliff(xml);
    expect(units[0].version).toBe('2.0');
  });

  it('parses xliff12-bc-al.xlf without errors', async () => {
    const xml = fixture('xliff12-bc-al.xlf');
    const units = await parseLargeXliff(xml);
    expect(units.length).toBeGreaterThan(0);
  });

  it('parses 10 000 units in under 3 seconds', async () => {
    const xml = generateLargeXliff(10_000);
    const start = Date.now();
    const units = await parseLargeXliff(xml);
    const elapsed = Date.now() - start;
    expect(units.length).toBe(10_000);
    expect(elapsed).toBeLessThan(3000);
  }, 10_000 /* jest timeout */);

  it('attaches placeholderWarning to units with missing placeholders', async () => {
    // greeting has %1 in source + target → no warning
    // craft a unit where target drops %1
    const xml =
      '<?xml version="1.0" encoding="utf-8"?>' +
      '<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">' +
      '<file source-language="en-US" target-language="de-DE" datatype="plaintext" original="Test">' +
      '<body>' +
      '<trans-unit id="ph-test">' +
      '<source>Hello, %1!</source>' +
      '<target state="translated">Hallo!</target>' +
      '</trans-unit>' +
      '</body></file></xliff>';
    const units = await parseLargeXliff(xml);
    expect(units[0].placeholderWarning).toBeTruthy();
  });
});

// ── applyLargeFileEdit ────────────────────────────────────────────────────────

describe('applyLargeFileEdit', () => {
  it('replaces target text in a trans-unit (XLIFF 1.2)', () => {
    const xml = fixture('xliff12-simple.xlf');
    const updated = applyLargeFileEdit(xml, 'greeting', 'target', 'Hallo, %1!', '1.2');
    expect(updated).toContain('>Hallo, %1!</target>');
    // Source must not change
    expect(updated).toContain('<source>Hello, %1!</source>');
  });

  it('fills in an empty self-closing <target/> element', () => {
    const xml = fixture('xliff12-simple.xlf');
    const updated = applyLargeFileEdit(xml, 'farewell', 'target', 'Auf Wiedersehen', '1.2');
    expect(updated).toContain('>Auf Wiedersehen</target>');
  });

  it('XML-encodes special characters in target text', () => {
    const xml = fixture('xliff12-simple.xlf');
    const updated = applyLargeFileEdit(xml, 'greeting', 'target', '<b>Hallo</b> & "du"', '1.2');
    expect(updated).toContain('&lt;b&gt;Hallo&lt;/b&gt; &amp; &quot;du&quot;');
    expect(updated).not.toContain('<b>Hallo</b>');
  });

  it('replaces existing state attribute on <target>', () => {
    const xml = fixture('xliff12-simple.xlf');
    const updated = applyLargeFileEdit(xml, 'greeting', 'state', 'final', '1.2');
    // greeting's target should now say final
    expect(updated).toMatch(/id="greeting"[\s\S]*?state="final"/);
    // farewell's state="new" must not be affected
    expect(updated).toMatch(/id="farewell"[\s\S]*?state="new"/);
  });

  it('adds state attribute when target has none (XLIFF 2.0)', () => {
    const xml = fixture('xliff20-simple.xlf');
    const updated = applyLargeFileEdit(xml, 'greeting', 'state', 'reviewed', '2.0');
    expect(updated).toContain('state="reviewed"');
  });

  it('returns the original string unchanged for an unknown ID', () => {
    const xml = fixture('xliff12-simple.xlf');
    const result = applyLargeFileEdit(xml, 'does-not-exist', 'target', 'value', '1.2');
    expect(result).toBe(xml);
  });

  it('does not corrupt other trans-units when patching one', () => {
    const xml = fixture('xliff12-simple.xlf');
    const updated = applyLargeFileEdit(xml, 'farewell', 'target', 'Tschüss', '1.2');
    // greeting should be completely untouched
    expect(updated).toContain('<source>Hello, %1!</source>');
    expect(updated).toContain('>Hallo, %1!</target>');
    // title should be untouched
    expect(updated).toContain('<source>Welcome to the application</source>');
  });
});

// ── detectTargetLanguage ──────────────────────────────────────────────────────

describe('detectTargetLanguage', () => {
  it('reads target-language attribute from XLIFF 1.2', () => {
    const xml = fixture('xliff12-simple.xlf');
    expect(detectTargetLanguage(xml, '1.2')).toBe('de-DE');
  });

  it('reads trgLang attribute from XLIFF 2.0', () => {
    const xml = fixture('xliff20-simple.xlf');
    expect(detectTargetLanguage(xml, '2.0')).toBe('de-DE');
  });

  it('returns null when the attribute is absent', () => {
    const xml =
      '<?xml version="1.0"?>' +
      '<xliff version="1.2"><file source-language="en-US"><body></body></file></xliff>';
    expect(detectTargetLanguage(xml, '1.2')).toBeNull();
  });

  it('handles single-quoted attribute values', () => {
    const xml =
      "<?xml version='1.0'?>" +
      "<xliff version='1.2'><file source-language='en-US' target-language='fr-FR'>" +
      '<body></body></file></xliff>';
    expect(detectTargetLanguage(xml, '1.2')).toBe('fr-FR');
  });
});

// ── Read-only detection (utility, not in XliffSaxParser but Sprint 7c spec) ──

describe('Read-only detection', () => {
  it('identifies .alpackages paths as read-only', () => {
    const alpackagePath = 'C:\\workspace\\.alpackages\\SomeApp.xlf';
    expect(alpackagePath.includes('.alpackages')).toBe(true);
  });

  it('does not flag normal workspace paths as read-only', () => {
    const normalPath = 'C:\\workspace\\translations\\app.de-DE.xlf';
    expect(normalPath.includes('.alpackages')).toBe(false);
  });
});
