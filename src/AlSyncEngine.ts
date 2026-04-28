/**
 * AlSyncEngine — synchronises BC AL language XLIFF files against the .g.xlf source.
 *
 * Rules:
 *   NEW units    (in source, not in lang) → added with state="new", empty target
 *   CHANGED src  (same ID, different source text) → flagged needs-adaptation + note
 *   ORPHANED     (in lang, not in source) → surfaced in report, NEVER auto-deleted
 *   UNCHANGED    → left completely untouched (lossless invariant)
 *
 * See .claude/rules/xml-safety.md — all mutations go through XliffDocument methods.
 */

import { XliffDocument, XliffUnit } from './XliffDocument';

export interface SyncResult {
  locale: string;
  /** IDs of trans-units added to the language file. */
  added: string[];
  /** IDs of trans-units whose source changed and were flagged needs-adaptation. */
  changed: string[];
  /** IDs of trans-units present in the language file but absent from the source. */
  orphaned: string[];
  /** Count of unchanged units (not listed individually — could be thousands). */
  unchanged: number;
}

export interface SyncReport {
  results: SyncResult[];
  /** ISO timestamp of when the sync was performed. */
  timestamp: string;
}

export class AlSyncEngine {
  /**
   * Synchronise a language document against the source document.
   * Mutates langDoc in place — caller must persist changes to disk.
   * Never removes units; orphans are reported only.
   */
  sync(
    sourceDoc: XliffDocument,
    langDoc: XliffDocument,
    locale: string
  ): SyncResult {
    const result: SyncResult = {
      locale,
      added: [],
      changed: [],
      orphaned: [],
      unchanged: 0,
    };

    const sourceUnits: Map<string, XliffUnit> = new Map(
      sourceDoc.getUnits().map(u => [u.id, u])
    );
    const langUnits: Map<string, XliffUnit> = new Map(
      langDoc.getUnits().map(u => [u.id, u])
    );

    // Process source units in order — maintains source ordering for appended units
    for (const [id, sourceUnit] of sourceUnits) {
      if (!langUnits.has(id)) {
        // NEW — add with empty target and state="new"
        langDoc.addUnit(id, sourceUnit.source, '', 'new', sourceUnit.note);
        result.added.push(id);
      } else {
        const langUnit = langUnits.get(id)!;
        if (langUnit.source !== sourceUnit.source) {
          // CHANGED SOURCE — flag and record old source in a note
          langDoc.applyEdit({ id, field: 'state', value: 'needs-adaptation' });
          langDoc.appendNote(id, `[Source changed] Was: "${langUnit.source}"`);
          result.changed.push(id);
        } else {
          // UNCHANGED — touch nothing
          result.unchanged++;
        }
      }
    }

    // Collect orphaned units (present in lang, absent from source)
    for (const [id] of langUnits) {
      if (!sourceUnits.has(id)) {
        result.orphaned.push(id);
      }
    }

    return result;
  }

  /**
   * Build a human-readable summary string from a SyncResult.
   */
  formatSyncSummary(result: SyncResult): string {
    const parts: string[] = [];
    if (result.added.length > 0) {
      parts.push(`${result.added.length} new`);
    }
    if (result.changed.length > 0) {
      parts.push(`${result.changed.length} changed`);
    }
    if (result.orphaned.length > 0) {
      parts.push(`${result.orphaned.length} orphaned`);
    }
    if (parts.length === 0) {
      return `${result.locale}: up to date (${result.unchanged} unchanged)`;
    }
    return `${result.locale}: ${parts.join(', ')} (${result.unchanged} unchanged)`;
  }
}
