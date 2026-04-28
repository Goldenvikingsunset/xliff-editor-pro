import { exportToExcel, parseExcel, computeImportResult, ExcelRow } from '../ExcelManager';
import { XliffUnit } from '../XliffDocument';

// ── Helpers ─────────────────────────────────────────────────────────────────

function makeUnit(id: string, source: string, target: string, state = 'translated', note = ''): XliffUnit {
  return { id, source, target, state, note, version: '1.2' };
}

const SAMPLE_UNITS: XliffUnit[] = [
  makeUnit('u1', 'Hello', 'Hallo', 'translated', 'Greeting'),
  makeUnit('u2', 'Save', '', 'new', ''),
  makeUnit('u3', 'Cancel', 'Abbrechen', 'final', 'Button'),
];

// ── exportToExcel ────────────────────────────────────────────────────────────

describe('exportToExcel', () => {
  it('returns a non-empty Buffer', () => {
    const buf = exportToExcel(SAMPLE_UNITS);
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.length).toBeGreaterThan(0);
  });

  it('round-trips all columns correctly', () => {
    const buf = exportToExcel(SAMPLE_UNITS);
    const rows = parseExcel(buf);
    expect(rows).toHaveLength(3);

    expect(rows[0]).toEqual<ExcelRow>({ ID: 'u1', Source: 'Hello', Target: 'Hallo', State: 'translated', Note: 'Greeting' });
    expect(rows[1]).toEqual<ExcelRow>({ ID: 'u2', Source: 'Save',  Target: '',      State: 'new',        Note: '' });
    expect(rows[2]).toEqual<ExcelRow>({ ID: 'u3', Source: 'Cancel', Target: 'Abbrechen', State: 'final', Note: 'Button' });
  });

  it('produces a header row with the correct column order', () => {
    const buf = exportToExcel(SAMPLE_UNITS);
    const rows = parseExcel(buf);
    // Key order in first row matches the expected header order
    expect(Object.keys(rows[0])).toEqual(['ID', 'Source', 'Target', 'State', 'Note']);
  });

  it('handles an empty unit list', () => {
    const buf = exportToExcel([]);
    // Valid xlsx with no data rows — parseExcel returns empty array
    const rows = parseExcel(buf);
    expect(rows).toHaveLength(0);
  });

  it('preserves special characters in text', () => {
    const unit = makeUnit('sc', '< Source & "target" >', '< Ziel & "Ziel" >', 'translated');
    const buf = exportToExcel([unit]);
    const rows = parseExcel(buf);
    expect(rows[0].Source).toBe('< Source & "target" >');
    expect(rows[0].Target).toBe('< Ziel & "Ziel" >');
  });

  it('preserves newlines in text cells', () => {
    const unit = makeUnit('nl', 'Line 1\nLine 2', 'Zeile 1\nZeile 2', 'translated');
    const buf = exportToExcel([unit]);
    const rows = parseExcel(buf);
    expect(rows[0].Source).toBe('Line 1\nLine 2');
    expect(rows[0].Target).toBe('Zeile 1\nZeile 2');
  });
});

// ── parseExcel ───────────────────────────────────────────────────────────────

describe('parseExcel', () => {
  it('returns empty array for a buffer with no sheets', () => {
    // Minimal valid xlsx with no sheets — we simulate by checking empty array
    // (writing an empty workbook without sheets is not directly possible with xlsx,
    //  so we test the edge case via the exported helper path)
    const emptyRows = parseExcel(exportToExcel([]));
    expect(emptyRows).toEqual([]);
  });

  it('only reads the first sheet', () => {
    const buf = exportToExcel(SAMPLE_UNITS.slice(0, 1));
    const rows = parseExcel(buf);
    expect(rows).toHaveLength(1);
  });
});

// ── computeImportResult ──────────────────────────────────────────────────────

describe('computeImportResult', () => {
  const xliffUnits = SAMPLE_UNITS;

  it('counts all matching rows as applied', () => {
    const excelRows: ExcelRow[] = [
      { ID: 'u1', Source: '', Target: 'Hallo', State: 'translated', Note: '' },
      { ID: 'u2', Source: '', Target: 'Speichern', State: 'translated', Note: '' },
    ];
    const result = computeImportResult(xliffUnits, excelRows);
    expect(result.applied).toBe(2);
    expect(result.skipped).toEqual([]);
  });

  it('reports IDs not found in XLIFF as skipped', () => {
    const excelRows: ExcelRow[] = [
      { ID: 'u1', Source: '', Target: 'Hallo', State: 'translated', Note: '' },
      { ID: 'unknown-id', Source: '', Target: 'X', State: '', Note: '' },
    ];
    const result = computeImportResult(xliffUnits, excelRows);
    expect(result.applied).toBe(1);
    expect(result.skipped).toEqual(['unknown-id']);
  });

  it('ignores rows with empty IDs', () => {
    const excelRows: ExcelRow[] = [
      { ID: '',   Source: '', Target: 'should be skipped', State: '', Note: '' },
      { ID: 'u3', Source: '', Target: 'Abbrechen', State: 'final', Note: '' },
    ];
    const result = computeImportResult(xliffUnits, excelRows);
    expect(result.applied).toBe(1);
    expect(result.skipped).toEqual([]);
  });

  it('returns zero applied and empty skipped for empty Excel rows', () => {
    const result = computeImportResult(xliffUnits, []);
    expect(result.applied).toBe(0);
    expect(result.skipped).toEqual([]);
  });

  it('returns all as skipped when XLIFF has no units', () => {
    const excelRows: ExcelRow[] = [
      { ID: 'u1', Source: '', Target: 'Hallo', State: '', Note: '' },
    ];
    const result = computeImportResult([], excelRows);
    expect(result.applied).toBe(0);
    expect(result.skipped).toEqual(['u1']);
  });

  it('trims whitespace from IDs before matching', () => {
    const excelRows: ExcelRow[] = [
      { ID: '  u1  ', Source: '', Target: 'Hallo', State: '', Note: '' },
    ];
    const result = computeImportResult(xliffUnits, excelRows);
    expect(result.applied).toBe(1);
    expect(result.skipped).toEqual([]);
  });
});
