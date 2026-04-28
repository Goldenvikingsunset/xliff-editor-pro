import * as XLSX from 'xlsx';
import { exportAllToExcel, LocaleData } from '../AlExcelExporter';
import { XliffUnit } from '../XliffDocument';

// Helper to build minimal XliffUnit
function makeUnit(id: string, source: string, target: string, state: string): XliffUnit {
  return { id, source, target, state, note: '', version: '1.2' };
}

function makeLocale(locale: string, units: XliffUnit[]): LocaleData {
  const translated = units.filter(u => u.target && u.state !== 'new' && u.state !== 'needs-translation').length;
  const missing    = units.filter(u => !u.target || u.state === 'new').length;
  const needsReview = units.filter(u => u.state === 'needs-adaptation' || u.state === 'needs-review-translation').length;
  const pct = units.length > 0 ? Math.round(100 * translated / units.length) : 100;
  return { locale, units, total: units.length, translated, missing, needsReview, pct };
}

describe('AlExcelExporter', () => {
  const deUnits: XliffUnit[] = [
    makeUnit('unit1', 'Customer Name',    'Kundenname',     'translated'),
    makeUnit('unit2', 'Customer Address', 'Kundenadresse',  'translated'),
    makeUnit('unit3', 'Invoice Number',   '',               'new'),
  ];

  const frUnits: XliffUnit[] = [
    makeUnit('unit1', 'Customer Name',    'Nom du client',  'translated'),
    makeUnit('unit2', 'Customer Address', '',               'new'),
    makeUnit('unit3', 'Invoice Number',   '',               'new'),
  ];

  const locales: LocaleData[] = [
    makeLocale('de-DE', deUnits),
    makeLocale('fr-FR', frUnits),
  ];

  let wb: XLSX.WorkBook;

  beforeAll(() => {
    const buffer = exportAllToExcel('MyApp', locales, '2026-04-26');
    wb = XLSX.read(buffer, { type: 'buffer' });
  });

  // ─── Sheet structure ─────────────────────────────────────────────────────────

  it('produces correct number of sheets: Summary + per-locale + All-in-One', () => {
    // Summary + de-DE + fr-FR + All-in-One = 4
    expect(wb.SheetNames).toHaveLength(4);
  });

  it('first sheet is Summary', () => {
    expect(wb.SheetNames[0]).toBe('Summary');
  });

  it('locale sheets are named by locale code', () => {
    expect(wb.SheetNames).toContain('de-DE');
    expect(wb.SheetNames).toContain('fr-FR');
  });

  it('last sheet is All-in-One', () => {
    expect(wb.SheetNames[wb.SheetNames.length - 1]).toBe('All-in-One');
  });

  // ─── Summary sheet ──────────────────────────────────────────────────────────

  describe('Summary sheet', () => {
    let rows: Record<string, string>[];

    beforeAll(() => {
      const ws = wb.Sheets['Summary'];
      rows = XLSX.utils.sheet_to_json<Record<string, string>>(ws);
    });

    it('has one row per locale', () => {
      expect(rows).toHaveLength(2);
    });

    it('contains Language, Complete, Missing, Needs Review, % Done columns', () => {
      const keys = Object.keys(rows[0]);
      expect(keys).toContain('Language');
      expect(keys).toContain('Complete');
      expect(keys).toContain('Missing');
      expect(keys).toContain('Needs Review');
      expect(keys).toContain('% Done');
    });

    it('shows correct locale names', () => {
      const localeNames = rows.map(r => r.Language);
      expect(localeNames).toContain('de-DE');
      expect(localeNames).toContain('fr-FR');
    });

    it('shows correct missing count for de-DE (1 missing)', () => {
      const deRow = rows.find(r => r.Language === 'de-DE')!;
      expect(Number(deRow.Missing)).toBe(1);
    });
  });

  // ─── Per-language sheet ──────────────────────────────────────────────────────

  describe('de-DE per-language sheet', () => {
    let rows: Record<string, string>[];

    beforeAll(() => {
      const ws = wb.Sheets['de-DE'];
      rows = XLSX.utils.sheet_to_json<Record<string, string>>(ws);
    });

    it('has one row per unit', () => {
      expect(rows).toHaveLength(3);
    });

    it('contains ID, Source, Target, State, Note columns', () => {
      const keys = Object.keys(rows[0]);
      expect(keys).toContain('ID');
      expect(keys).toContain('Source');
      expect(keys).toContain('Target');
      expect(keys).toContain('State');
      expect(keys).toContain('Note');
    });

    it('has correct data in first row', () => {
      const row = rows[0];
      expect(row.ID).toBe('unit1');
      expect(row.Source).toBe('Customer Name');
      expect(row.Target).toBe('Kundenname');
      expect(row.State).toBe('translated');
    });

    it('shows empty target for new unit', () => {
      const row = rows.find(r => r.ID === 'unit3')!;
      expect(row.Target ?? '').toBe('');
    });
  });

  // ─── All-in-One sheet ───────────────────────────────────────────────────────

  describe('All-in-One sheet', () => {
    let rows: Record<string, string>[];

    beforeAll(() => {
      const ws = wb.Sheets['All-in-One'];
      rows = XLSX.utils.sheet_to_json<Record<string, string>>(ws);
    });

    it('has correct headers: ID, Source, plus one column per locale', () => {
      const keys = Object.keys(rows[0]);
      expect(keys).toContain('ID');
      expect(keys).toContain('Source');
      expect(keys).toContain('de-DE');
      expect(keys).toContain('fr-FR');
    });

    it('has one row per source unit', () => {
      expect(rows).toHaveLength(3);
    });

    it('shows correct translations in locale columns', () => {
      const unit1 = rows.find(r => r.ID === 'unit1')!;
      expect(unit1['de-DE']).toBe('Kundenname');
      expect(unit1['fr-FR']).toBe('Nom du client');
    });

    it('shows empty cells for missing translations', () => {
      const unit3 = rows.find(r => r.ID === 'unit3')!;
      expect(unit3['de-DE'] ?? '').toBe('');
      expect(unit3['fr-FR'] ?? '').toBe('');
    });
  });

  // ─── Edge cases ──────────────────────────────────────────────────────────────

  describe('edge cases', () => {
    it('handles a single locale with no missing units', () => {
      const units = [makeUnit('a', 'Hello', 'Hola', 'translated')];
      const buffer = exportAllToExcel('App', [makeLocale('es-ES', units)], '2026-01-01');
      const wb2 = XLSX.read(buffer, { type: 'buffer' });
      // Summary + es-ES + All-in-One = 3
      expect(wb2.SheetNames).toHaveLength(3);
    });

    it('returns a non-empty buffer', () => {
      const buffer = exportAllToExcel('MyApp', locales, '2026-04-26');
      expect(buffer.byteLength).toBeGreaterThan(0);
    });
  });
});
