/**
 * AlExcelExporter — dual-format Excel export for AL Translation Manager (Pro).
 *
 * Produces a single .xlsx file with:
 *   Sheet 1: Summary (one row per language)
 *   Sheets 2–N: Per-language (ID | Source | Target | State | Note)
 *   Sheet N+1: All-in-One (ID | Source | de-DE | fr-FR | ...)
 *
 * Missing target cells: yellow fill (#FFF2CC)
 * Needs-adaptation cells: orange fill (#FCE4D6)
 *
 * See .claude/specs/al-translation-manager.md for full format spec.
 */

import * as XLSX from 'xlsx';
import { XliffUnit } from './XliffDocument';

export interface LocaleData {
  locale: string;
  units: XliffUnit[];
  total: number;
  translated: number;
  missing: number;
  needsReview: number;
  pct: number;
}

const YELLOW_FILL = { patternType: 'solid', fgColor: { rgb: 'FFF2CC' } };
const ORANGE_FILL = { patternType: 'solid', fgColor: { rgb: 'FCE4D6' } };

/** Export all locale data to a dual-format .xlsx buffer. */
export function exportAllToExcel(appName: string, locales: LocaleData[], date: string): Buffer {
  const wb = XLSX.utils.book_new();

  // ── Sheet 1: Summary ─────────────────────────────────────────────────────────
  const summaryRows = locales.map(l => ({
    Language: l.locale,
    Complete: l.translated,
    Missing: l.missing,
    'Needs Review': l.needsReview,
    '% Done': `${l.pct}%`,
  }));
  const summaryWs = XLSX.utils.json_to_sheet(summaryRows, {
    header: ['Language', 'Complete', 'Missing', 'Needs Review', '% Done'],
  });
  setColumnWidths(summaryWs, [15, 12, 12, 15, 10]);
  XLSX.utils.book_append_sheet(wb, summaryWs, 'Summary');

  // ── Sheets 2–N: Per-language ──────────────────────────────────────────────────
  for (const localeData of locales) {
    const rows = localeData.units.map(u => ({
      ID: u.id,
      Source: u.source,
      Target: u.target,
      State: u.state,
      Note: u.note,
    }));
    const ws = XLSX.utils.json_to_sheet(rows, {
      header: ['ID', 'Source', 'Target', 'State', 'Note'],
    });
    setColumnWidths(ws, [30, 50, 50, 20, 40]);

    // Highlight missing and needs-adaptation cells in the Target column (col index 2)
    applyPerLanguageHighlights(ws, localeData.units);

    // Sheet tab named by locale (max 31 chars per Excel spec)
    XLSX.utils.book_append_sheet(wb, ws, localeData.locale.slice(0, 31));
  }

  // ── Sheet N+1: All-in-One ────────────────────────────────────────────────────
  if (locales.length > 0) {
    const allInOneWs = buildAllInOneSheet(locales);
    XLSX.utils.book_append_sheet(wb, allInOneWs, 'All-in-One');
  }

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', cellStyles: true }) as Buffer;
}

function buildAllInOneSheet(locales: LocaleData[]): XLSX.WorkSheet {
  // Collect all source units from the first locale as the master list
  const firstLocale = locales[0];
  const sourceIds = firstLocale.units.map(u => u.id);
  const sourcesMap = new Map(firstLocale.units.map(u => [u.id, u.source]));

  // Build a map of locale → unit map for quick lookups
  const localeMaps = locales.map(l => ({
    locale: l.locale,
    units: new Map(l.units.map(u => [u.id, u])),
  }));

  const headers = ['ID', 'Source', ...locales.map(l => l.locale)];
  const rows = sourceIds.map(id => {
    const row: Record<string, string> = {
      ID: id,
      Source: sourcesMap.get(id) ?? '',
    };
    for (const lm of localeMaps) {
      row[lm.locale] = lm.units.get(id)?.target ?? '';
    }
    return row;
  });

  const ws = XLSX.utils.json_to_sheet(rows, { header: headers });

  // Column widths: ID=30, Source=50, each locale=40
  const colWidths = [30, 50, ...locales.map(() => 40)];
  setColumnWidths(ws, colWidths);

  // Highlight missing cells in locale columns
  applyAllInOneHighlights(ws, sourceIds, localeMaps, headers);

  return ws;
}

function applyPerLanguageHighlights(ws: XLSX.WorkSheet, units: XliffUnit[]): void {
  // Data rows start at row index 2 (1-indexed: row 1 = header, row 2 = first data)
  for (let i = 0; i < units.length; i++) {
    const unit = units[i];
    const rowIndex = i + 2; // 1-based, +1 for header
    const targetCellAddr = XLSX.utils.encode_cell({ r: rowIndex - 1, c: 2 });

    if (!ws[targetCellAddr]) { continue; }

    if (!unit.target || unit.state === 'new' || unit.state === 'needs-translation') {
      ws[targetCellAddr].s = { fill: YELLOW_FILL };
    } else if (unit.state === 'needs-adaptation' || unit.state === 'needs-review-translation') {
      ws[targetCellAddr].s = { fill: ORANGE_FILL };
    }
  }
}

function applyAllInOneHighlights(
  ws: XLSX.WorkSheet,
  sourceIds: string[],
  localeMaps: Array<{ locale: string; units: Map<string, XliffUnit> }>,
  headers: string[]
): void {
  for (let rowIdx = 0; rowIdx < sourceIds.length; rowIdx++) {
    const id = sourceIds[rowIdx];
    for (let colIdx = 2; colIdx < headers.length; colIdx++) {
      const locale = headers[colIdx];
      const localeMap = localeMaps.find(lm => lm.locale === locale);
      const unit = localeMap?.units.get(id);
      const cellAddr = XLSX.utils.encode_cell({ r: rowIdx + 1, c: colIdx });

      if (!ws[cellAddr]) { continue; }

      if (!unit || !unit.target || unit.state === 'new' || unit.state === 'needs-translation') {
        ws[cellAddr].s = { fill: YELLOW_FILL };
      } else if (unit.state === 'needs-adaptation' || unit.state === 'needs-review-translation') {
        ws[cellAddr].s = { fill: ORANGE_FILL };
      }
    }
  }
}

function setColumnWidths(ws: XLSX.WorkSheet, widths: number[]): void {
  ws['!cols'] = widths.map(w => ({ wch: w }));
}
