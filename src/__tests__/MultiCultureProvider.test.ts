import { buildMultiCultureUnits } from '../MultiCultureProvider';
import { XliffUnit } from '../XliffDocument';

/** Helper: create a minimal XliffUnit */
function unit(id: string, source: string, target = '', state = 'translated', note = ''): XliffUnit {
  return { id, source, target, state, note, version: '1.2' };
}

const FILE_DE = '/workspace/App.de-DE.xlf';
const FILE_FR = '/workspace/App.fr-FR.xlf';

describe('buildMultiCultureUnits', () => {
  it('merges matching units from base and translation files', () => {
    const base = [unit('unit1', 'Hello'), unit('unit2', 'Goodbye')];
    const translations = [
      { filePath: FILE_DE, units: [unit('unit1', '', 'Hallo'), unit('unit2', '', 'Auf Wiedersehen')] },
    ];

    const result = buildMultiCultureUnits(base, translations);

    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('unit1');
    expect(result[0].source).toBe('Hello');
    expect(result[0].targets[FILE_DE].target).toBe('Hallo');
    expect(result[0].targets[FILE_DE].isOrphaned).toBe(false);
  });

  it('marks orphaned key when ID is in base but not in translation file', () => {
    const base = [unit('unit1', 'Hello'), unit('unit2', 'Goodbye')];
    const translations = [
      { filePath: FILE_DE, units: [unit('unit1', '', 'Hallo')] }, // unit2 missing
    ];

    const result = buildMultiCultureUnits(base, translations);

    const unit2 = result.find(u => u.id === 'unit2');
    expect(unit2).toBeDefined();
    expect(unit2!.targets[FILE_DE].isOrphaned).toBe(true);
    expect(unit2!.targets[FILE_DE].target).toBe('');
  });

  it('marks orphaned key when ID is in translation file but not in base', () => {
    const base = [unit('unit1', 'Hello')];
    const translations = [
      { filePath: FILE_DE, units: [unit('unit1', '', 'Hallo'), unit('unit2', '', 'Extra')] },
    ];

    const result = buildMultiCultureUnits(base, translations);

    const orphanRow = result.find(u => u.id === 'unit2');
    expect(orphanRow).toBeDefined();
    // Source is empty because it's not in the base file
    expect(orphanRow!.source).toBe('');
    expect(orphanRow!.targets[FILE_DE].isOrphaned).toBe(true);
  });

  it('handles multiple translation language files', () => {
    const base = [unit('greeting', 'Hello')];
    const translations = [
      { filePath: FILE_DE, units: [unit('greeting', '', 'Hallo')] },
      { filePath: FILE_FR, units: [unit('greeting', '', 'Bonjour')] },
    ];

    const result = buildMultiCultureUnits(base, translations);

    expect(result).toHaveLength(1);
    expect(result[0].targets[FILE_DE].target).toBe('Hallo');
    expect(result[0].targets[FILE_FR].target).toBe('Bonjour');
    expect(result[0].targets[FILE_DE].isOrphaned).toBe(false);
    expect(result[0].targets[FILE_FR].isOrphaned).toBe(false);
  });

  it('handles empty translation files (all units orphaned)', () => {
    const base = [unit('unit1', 'Hello'), unit('unit2', 'World')];
    const translations = [
      { filePath: FILE_DE, units: [] },
    ];

    const result = buildMultiCultureUnits(base, translations);

    expect(result).toHaveLength(2);
    expect(result[0].targets[FILE_DE].isOrphaned).toBe(true);
    expect(result[1].targets[FILE_DE].isOrphaned).toBe(true);
  });

  it('handles empty base file', () => {
    const base: XliffUnit[] = [];
    const translations = [
      { filePath: FILE_DE, units: [unit('unit1', '', 'Hallo')] },
    ];

    const result = buildMultiCultureUnits(base, translations);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('unit1');
    expect(result[0].source).toBe(''); // No source since not in base
    expect(result[0].targets[FILE_DE].isOrphaned).toBe(true); // Orphaned (not in base)
  });

  it('preserves note from base file', () => {
    const base = [unit('unit1', 'Hello', '', 'translated', 'Developer note')];
    const translations = [
      { filePath: FILE_DE, units: [unit('unit1', '', 'Hallo')] },
    ];

    const result = buildMultiCultureUnits(base, translations);

    expect(result[0].note).toBe('Developer note');
  });

  it('preserves state from translation file', () => {
    const base = [unit('unit1', 'Hello')];
    const translations = [
      { filePath: FILE_DE, units: [unit('unit1', '', 'Hallo', 'final')] },
    ];

    const result = buildMultiCultureUnits(base, translations);

    expect(result[0].targets[FILE_DE].state).toBe('final');
  });

  it('returns empty array when both base and translations are empty', () => {
    const result = buildMultiCultureUnits([], []);
    expect(result).toHaveLength(0);
  });

  it('all units from a matched file have correct isOrphaned=false', () => {
    const base = [unit('a', 'A'), unit('b', 'B'), unit('c', 'C')];
    const translations = [
      { filePath: FILE_DE, units: [unit('a', '', 'A_de'), unit('b', '', 'B_de'), unit('c', '', 'C_de')] },
    ];

    const result = buildMultiCultureUnits(base, translations);

    expect(result.every(r => !r.targets[FILE_DE].isOrphaned)).toBe(true);
  });
});
