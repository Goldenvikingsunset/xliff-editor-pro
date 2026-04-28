import { TranslationMemory } from '../TranslationMemory';
import * as vscode from 'vscode';

// Build a minimal mock ExtensionContext with workspaceState
function makeMockContext(initial: Record<string, unknown> = {}): vscode.ExtensionContext {
  const store: Record<string, unknown> = { ...initial };
  return {
    workspaceState: {
      get: jest.fn((key: string, defaultValue?: unknown) => store[key] ?? defaultValue),
      update: jest.fn((key: string, value: unknown) => {
        store[key] = value;
        return Promise.resolve();
      }),
      keys: jest.fn(() => Object.keys(store)),
    },
  } as unknown as vscode.ExtensionContext;
}

beforeEach(() => {
  TranslationMemory._resetInstance();
});

describe('TranslationMemory', () => {
  it('add and find exact match', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('Hello', 'Hallo', 'de-DE');
    expect(tm.find('Hello', 'de-DE')).toBe('Hallo');
  });

  it('returns null for unknown source', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('Hello', 'Hallo', 'de-DE');
    expect(tm.find('Goodbye', 'de-DE')).toBeNull();
  });

  it('returns null for unknown target language', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('Hello', 'Hallo', 'de-DE');
    expect(tm.find('Hello', 'fr-FR')).toBeNull();
  });

  it('returns null when source is empty', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    expect(tm.find('', 'de-DE')).toBeNull();
  });

  it('returns null when targetLang is empty', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    expect(tm.find('Hello', '')).toBeNull();
  });

  it('does not add entry with empty source', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('   ', 'Hallo', 'de-DE');
    expect(tm.sizeForLang('de-DE')).toBe(0);
  });

  it('does not add entry with empty target', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('Hello', '', 'de-DE');
    expect(tm.sizeForLang('de-DE')).toBe(0);
  });

  it('overwrites existing entry with same source', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('Hello', 'Hallo', 'de-DE');
    tm.add('Hello', 'Servus', 'de-DE');
    expect(tm.find('Hello', 'de-DE')).toBe('Servus');
  });

  it('stores separate entries for different target languages', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('Hello', 'Hallo', 'de-DE');
    tm.add('Hello', 'Bonjour', 'fr-FR');

    expect(tm.find('Hello', 'de-DE')).toBe('Hallo');
    expect(tm.find('Hello', 'fr-FR')).toBe('Bonjour');
  });

  it('harvestUnits populates TM from document units', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.harvestUnits([
      { source: 'Hello', target: 'Hallo', state: 'translated' },
      { source: 'Goodbye', target: 'Auf Wiedersehen', state: 'final' },
    ], 'de-DE');

    expect(tm.find('Hello', 'de-DE')).toBe('Hallo');
    expect(tm.find('Goodbye', 'de-DE')).toBe('Auf Wiedersehen');
  });

  it('harvestUnits skips units with empty target', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.harvestUnits([
      { source: 'Hello', target: '', state: 'new' },
    ], 'de-DE');

    expect(tm.sizeForLang('de-DE')).toBe(0);
  });

  it('harvestUnits skips units with state "new"', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.harvestUnits([
      { source: 'Hello', target: 'Hallo', state: 'new' },
    ], 'de-DE');

    expect(tm.sizeForLang('de-DE')).toBe(0);
  });

  it('harvestUnits skips units with state "needs-translation"', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.harvestUnits([
      { source: 'Hello', target: 'Hallo', state: 'needs-translation' },
    ], 'de-DE');

    expect(tm.sizeForLang('de-DE')).toBe(0);
  });

  it('clear removes all entries', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('Hello', 'Hallo', 'de-DE');
    tm.add('Goodbye', 'Au revoir', 'fr-FR');
    tm.clear();

    expect(tm.sizeForLang('de-DE')).toBe(0);
    expect(tm.sizeForLang('fr-FR')).toBe(0);
  });

  it('persists store to workspaceState on add', () => {
    const ctx = makeMockContext();
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    tm.add('Hello', 'Hallo', 'de-DE');

    expect(ctx.workspaceState.update).toHaveBeenCalled();
  });

  it('loads existing store from workspaceState on init', () => {
    const initial = {
      'xliffEditorPro.tm': { 'de-DE': { 'Hello': 'Hallo' } },
    };
    const ctx = makeMockContext(initial);
    TranslationMemory.init(ctx);
    const tm = TranslationMemory.getInstance();

    expect(tm.find('Hello', 'de-DE')).toBe('Hallo');
  });

  it('getInstance throws if not initialized', () => {
    expect(() => TranslationMemory.getInstance()).toThrow('TranslationMemory not initialized');
  });
});
