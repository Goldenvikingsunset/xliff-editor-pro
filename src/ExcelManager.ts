/**
 * ExcelManager — Excel round-trip for XLIFF units (Pro feature).
 *
 * Export: XliffUnit[] → .xlsx buffer with columns: ID | Source | Target | State | Note
 * Import: .xlsx buffer → ExcelRow[], caller matches by ID and applies edits via XliffDocument
 */

import * as XLSX from 'xlsx';
import { XliffUnit } from './XliffDocument';

export interface ExcelRow {
  ID: string;
  Source: string;
  Target: string;
  State: string;
  Note: string;
}

export interface ImportResult {
  /** Number of units whose Target/State were updated in the XLIFF. */
  applied: number;
  /** IDs present in the Excel file but not found in the XLIFF document. */
  skipped: string[];
}

const HEADERS: (keyof ExcelRow)[] = ['ID', 'Source', 'Target', 'State', 'Note'];

/**
 * Serialise XLIFF units to an Excel (.xlsx) buffer.
 * One sheet called "Translations" with a header row + one row per unit.
 */
export function exportToExcel(units: XliffUnit[]): Buffer {
  const rows: ExcelRow[] = units.map(u => ({
    ID: u.id,
    Source: u.source,
    Target: u.target,
    State: u.state,
    Note: u.note,
  }));

  const ws = XLSX.utils.json_to_sheet(rows, { header: HEADERS });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Translations');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/**
 * Parse an Excel (.xlsx) buffer and return raw rows from the first sheet.
 * Returns an empty array if the buffer is empty or cannot be parsed.
 */
export function parseExcel(data: Buffer): ExcelRow[] {
  const wb = XLSX.read(data, { type: 'buffer' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) { return []; }
  const ws = wb.Sheets[sheetName];
  return XLSX.utils.sheet_to_json<ExcelRow>(ws, { defval: '' });
}

/**
 * Compute which rows can be applied to the XLIFF and which are unknown.
 * Does NOT mutate anything — the caller applies edits via XliffDocument.applyEdit().
 */
export function computeImportResult(
  xliffUnits: XliffUnit[],
  excelRows: ExcelRow[]
): ImportResult {
  const knownIds = new Set(xliffUnits.map(u => u.id));
  const skipped: string[] = [];
  let applied = 0;

  for (const row of excelRows) {
    const id = (row.ID ?? '').trim();
    if (!id) { continue; }
    if (knownIds.has(id)) {
      applied++;
    } else {
      skipped.push(id);
    }
  }

  return { applied, skipped };
}
