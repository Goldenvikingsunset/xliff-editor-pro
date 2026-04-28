/**
 * TranslationMemory — workspace-scoped TM stored in ExtensionContext.workspaceState.
 *
 * Storage layout: Record<targetLang, Record<sourceText, targetText>>
 * Max entries per language: MAX_ENTRIES_PER_LANG (oldest pruned on overflow).
 */

import * as vscode from 'vscode';

const STORAGE_KEY = 'xliffEditorPro.tm';
const MAX_ENTRIES_PER_LANG = 10_000;

/** Raw persisted structure: targetLang → sourceText → targetText */
type TmStore = Record<string, Record<string, string>>;

export class TranslationMemory {
  private static _instance: TranslationMemory | null = null;
  private _context: vscode.ExtensionContext;
  private _store: TmStore = {};

  private constructor(context: vscode.ExtensionContext) {
    this._context = context;
    this._store = context.workspaceState.get<TmStore>(STORAGE_KEY, {});
  }

  static init(context: vscode.ExtensionContext): void {
    TranslationMemory._instance = new TranslationMemory(context);
  }

  static getInstance(): TranslationMemory {
    if (!TranslationMemory._instance) {
      throw new Error('TranslationMemory not initialized — call TranslationMemory.init(context) first');
    }
    return TranslationMemory._instance;
  }

  /** Record a source → target pair for the given target language. */
  add(source: string, target: string, targetLang: string): void {
    if (!source.trim() || !target.trim() || !targetLang) { return; }
    if (!this._store[targetLang]) {
      this._store[targetLang] = {};
    }
    const langStore = this._store[targetLang];
    langStore[source] = target;
    // Prune the oldest entry if we've exceeded the cap
    const keys = Object.keys(langStore);
    if (keys.length > MAX_ENTRIES_PER_LANG) {
      delete langStore[keys[0]];
    }
    void this._context.workspaceState.update(STORAGE_KEY, this._store);
  }

  /** Find an exact TM match for the given source text and target language. Returns null if not found. */
  find(source: string, targetLang: string): string | null {
    if (!source || !targetLang) { return null; }
    return this._store[targetLang]?.[source] ?? null;
  }

  /**
   * Bulk-harvest all translated units from an XLIFF document into the TM.
   * Units with empty target or state 'new'/'needs-translation' are skipped.
   */
  harvestUnits(
    units: ReadonlyArray<{ source: string; target: string; state: string }>,
    targetLang: string
  ): void {
    if (!targetLang) { return; }
    let changed = false;
    for (const unit of units) {
      if (
        unit.source &&
        unit.target &&
        unit.state !== 'new' &&
        unit.state !== 'needs-translation'
      ) {
        if (!this._store[targetLang]) { this._store[targetLang] = {}; }
        if (this._store[targetLang][unit.source] !== unit.target) {
          this._store[targetLang][unit.source] = unit.target;
          changed = true;
        }
      }
    }
    if (changed) {
      void this._context.workspaceState.update(STORAGE_KEY, this._store);
    }
  }

  /** Remove all TM entries. Useful for testing or user-initiated reset. */
  clear(): void {
    this._store = {};
    void this._context.workspaceState.update(STORAGE_KEY, {});
  }

  /** Expose the size of the TM for a given language (used in tests). */
  sizeForLang(targetLang: string): number {
    return Object.keys(this._store[targetLang] ?? {}).length;
  }

  /** Reset the singleton (used in tests). */
  static _resetInstance(): void {
    TranslationMemory._instance = null;
  }
}
