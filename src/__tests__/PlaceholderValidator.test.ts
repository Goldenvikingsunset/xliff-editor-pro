import {
  extractTextPlaceholders,
  validatePlaceholders,
  warningsToString,
  PlaceholderWarning,
} from '../PlaceholderValidator';

describe('extractTextPlaceholders', () => {
  it('extracts printf positional placeholders', () => {
    expect(extractTextPlaceholders('Hello %1, you have %2 messages')).toEqual(['%1', '%2']);
  });

  it('extracts printf type placeholders', () => {
    expect(extractTextPlaceholders('Count: %d items, name: %s')).toEqual(['%d', '%s']);
  });

  it('extracts .NET format placeholders', () => {
    expect(extractTextPlaceholders('Hello {0}, you have {1} items')).toEqual(['{0}', '{1}']);
  });

  it('extracts named format placeholders', () => {
    expect(extractTextPlaceholders('Hello {name}, welcome to {app}')).toEqual(['{name}', '{app}']);
  });

  it('extracts double-brace interpolations', () => {
    expect(extractTextPlaceholders('Hello {{name}}, total: {{count}}')).toEqual(['{{name}}', '{{count}}']);
  });

  it('returns empty array for plain text', () => {
    expect(extractTextPlaceholders('Hello world')).toEqual([]);
  });

  it('extracts multiple occurrences', () => {
    const result = extractTextPlaceholders('%1 and %1 again');
    expect(result).toEqual(['%1', '%1']);
  });
});

describe('validatePlaceholders', () => {
  it('returns no warnings when source and target match', () => {
    const unit = { source: 'Hello, %1!', target: 'Hallo, %1!' };
    expect(validatePlaceholders(unit)).toHaveLength(0);
  });

  it('detects missing placeholder in target', () => {
    const unit = { source: 'Hello, %1!', target: 'Hallo!' };
    const warnings = validatePlaceholders(unit);
    expect(warnings).toContainEqual<PlaceholderWarning>({ type: 'missing-placeholder', placeholder: '%1' });
  });

  it('detects extra placeholder in target', () => {
    const unit = { source: 'Hello!', target: 'Hallo, %1!' };
    const warnings = validatePlaceholders(unit);
    expect(warnings).toContainEqual<PlaceholderWarning>({ type: 'extra-placeholder', placeholder: '%1' });
  });

  it('returns no warnings when target is empty (untranslated)', () => {
    const unit = { source: 'Hello, %1!', target: '' };
    expect(validatePlaceholders(unit)).toHaveLength(0);
  });

  it('detects missing {0} placeholder', () => {
    const unit = { source: 'You have {0} items', target: 'Sie haben Artikel' };
    const warnings = validatePlaceholders(unit);
    expect(warnings).toContainEqual<PlaceholderWarning>({ type: 'missing-placeholder', placeholder: '{0}' });
  });

  it('detects missing {{interpolation}} placeholder', () => {
    const unit = { source: 'Hello {{name}}', target: 'Hallo' };
    const warnings = validatePlaceholders(unit);
    expect(warnings).toContainEqual<PlaceholderWarning>({ type: 'missing-placeholder', placeholder: '{{name}}' });
  });

  it('returns no warnings for source with no placeholders', () => {
    const unit = { source: 'Hello world', target: 'Hallo Welt' };
    expect(validatePlaceholders(unit)).toHaveLength(0);
  });

  it('handles repeated placeholders — warns if count differs', () => {
    const unit = { source: '%1 and %1', target: '%1 only' };
    const warnings = validatePlaceholders(unit);
    expect(warnings).toContainEqual<PlaceholderWarning>({ type: 'missing-placeholder', placeholder: '%1' });
  });

  it('handles repeated placeholders — no warning when counts match', () => {
    const unit = { source: '%1 and %1', target: '%1 und %1' };
    expect(validatePlaceholders(unit)).toHaveLength(0);
  });

  describe('XML inline elements', () => {
    it('detects missing <x> element in target', () => {
      const unit = {
        source: 'Hello name!',
        target: 'Hallo!',
        sourceInlineElements: { x: 1 },
        targetInlineElements: {},
      };
      const warnings = validatePlaceholders(unit);
      expect(warnings).toContainEqual<PlaceholderWarning>({ type: 'missing-placeholder', placeholder: '<x>' });
    });

    it('detects missing <ph> element in target', () => {
      const unit = {
        source: 'Count: %1',
        target: 'Anzahl:',
        sourceInlineElements: { ph: 2 },
        targetInlineElements: { ph: 1 },
      };
      const warnings = validatePlaceholders(unit);
      expect(warnings).toContainEqual<PlaceholderWarning>({ type: 'missing-placeholder', placeholder: '<ph>' });
    });

    it('returns no warning when inline element counts match', () => {
      const unit = {
        source: 'Hello name!',
        target: 'Hallo name!',
        sourceInlineElements: { x: 1 },
        targetInlineElements: { x: 1 },
      };
      expect(validatePlaceholders(unit)).toHaveLength(0);
    });

    it('returns no warning when target has no inline elements (undefined)', () => {
      // No inline element info provided — skip XML check
      const unit = { source: 'Hello', target: 'Hallo' };
      expect(validatePlaceholders(unit)).toHaveLength(0);
    });
  });
});

describe('warningsToString', () => {
  it('formats missing placeholder warning', () => {
    const warnings: PlaceholderWarning[] = [{ type: 'missing-placeholder', placeholder: '%1' }];
    expect(warningsToString(warnings)).toBe('Missing: %1');
  });

  it('formats extra placeholder warning', () => {
    const warnings: PlaceholderWarning[] = [{ type: 'extra-placeholder', placeholder: '{0}' }];
    expect(warningsToString(warnings)).toBe('Extra: {0}');
  });

  it('joins multiple warnings with semicolons', () => {
    const warnings: PlaceholderWarning[] = [
      { type: 'missing-placeholder', placeholder: '%1' },
      { type: 'missing-placeholder', placeholder: '%2' },
    ];
    expect(warningsToString(warnings)).toBe('Missing: %1; Missing: %2');
  });

  it('returns empty string for no warnings', () => {
    expect(warningsToString([])).toBe('');
  });
});
