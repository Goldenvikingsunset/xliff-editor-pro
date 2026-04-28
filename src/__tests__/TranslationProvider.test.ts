import {
  wrapPlaceholders,
  unwrapPlaceholders,
} from '../TranslationProvider';

// ── wrapPlaceholders ──────────────────────────────────────────────────────────

describe('wrapPlaceholders', () => {
  it('wraps a single %N placeholder', () => {
    const { wrapped, map } = wrapPlaceholders('Hello %1!');
    expect(wrapped).toBe('Hello <x id="0"/>!');
    expect(map).toEqual(['%1']);
  });

  it('wraps a single {N} placeholder', () => {
    const { wrapped, map } = wrapPlaceholders('You have {0} messages.');
    expect(wrapped).toBe('You have <x id="0"/> messages.');
    expect(map).toEqual(['{0}']);
  });

  it('wraps a {{name}} double-brace placeholder', () => {
    const { wrapped, map } = wrapPlaceholders('Hello {{username}}!');
    expect(wrapped).toBe('Hello <x id="0"/>!');
    expect(map).toEqual(['{{username}}']);
  });

  it('wraps multiple different placeholders with sequential IDs', () => {
    const { wrapped, map } = wrapPlaceholders('%1 has {0} items in {{basket}}.');
    expect(wrapped).toBe('<x id="0"/> has <x id="1"/> items in <x id="2"/>.');
    expect(map).toEqual(['%1', '{0}', '{{basket}}']);
  });

  it('does not wrap text with no placeholders', () => {
    const { wrapped, map } = wrapPlaceholders('No placeholders here.');
    expect(wrapped).toBe('No placeholders here.');
    expect(map).toEqual([]);
  });

  it('wraps two identical placeholders as separate entries', () => {
    const { wrapped, map } = wrapPlaceholders('%1 and %1');
    expect(wrapped).toBe('<x id="0"/> and <x id="1"/>');
    expect(map).toEqual(['%1', '%1']);
  });

  it('handles empty string', () => {
    const { wrapped, map } = wrapPlaceholders('');
    expect(wrapped).toBe('');
    expect(map).toEqual([]);
  });

  it('does not match {{name}} as also {name}', () => {
    const { wrapped, map } = wrapPlaceholders('{{name}}');
    expect(wrapped).toBe('<x id="0"/>');
    expect(map).toEqual(['{{name}}']);
    expect(map.length).toBe(1);
  });
});

// ── unwrapPlaceholders ────────────────────────────────────────────────────────

describe('unwrapPlaceholders', () => {
  it('restores a single placeholder from self-closing tag', () => {
    const result = unwrapPlaceholders('Hallo <x id="0"/>!', ['%1']);
    expect(result).toBe('Hallo %1!');
  });

  it('restores a placeholder from spaced self-closing tag', () => {
    const result = unwrapPlaceholders('Hallo <x id="0" />!', ['%1']);
    expect(result).toBe('Hallo %1!');
  });

  it('restores a placeholder from paired open/close tags', () => {
    const result = unwrapPlaceholders('Hallo <x id="0"></x>!', ['%1']);
    expect(result).toBe('Hallo %1!');
  });

  it('restores multiple placeholders by ID', () => {
    const result = unwrapPlaceholders(
      '<x id="0"/> hat <x id="1"/> Nachrichten.',
      ['%1', '{0}']
    );
    expect(result).toBe('%1 hat {0} Nachrichten.');
  });

  it('returns empty string for unknown index in map', () => {
    const result = unwrapPlaceholders('<x id="5"/>', ['%1']);
    expect(result).toBe('');
  });

  it('leaves text unchanged when no <x> tags are present', () => {
    const result = unwrapPlaceholders('Hallo Welt.', []);
    expect(result).toBe('Hallo Welt.');
  });
});

// ── Round-trip ────────────────────────────────────────────────────────────────

describe('wrapPlaceholders / unwrapPlaceholders round-trip', () => {
  const cases = [
    'Hello %1!',
    'You have {0} new messages.',
    'Welcome, {{username}}!',
    '%1 has {0} items in {{basket}}.',
    'No placeholders.',
    '',
    '%1 and %2 and %3',
    'Start {0} middle {{name}} end %1.',
  ];

  it.each(cases)('round-trips: %s', (original) => {
    const { wrapped, map } = wrapPlaceholders(original);
    const restored = unwrapPlaceholders(wrapped, map);
    expect(restored).toBe(original);
  });
});
