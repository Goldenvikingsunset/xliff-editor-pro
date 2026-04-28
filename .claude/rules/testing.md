# Rule: Testing Patterns

## Framework
- Jest with ts-jest transformer
- Test files: `src/__tests__/*.test.ts`
- Run: `npm run test`

## Core Test: Round-Trip Invariant
Every XliffDocument test MUST include a round-trip assertion.
```typescript
it('preserves XML structure on round-trip', () => {
  const original = fs.readFileSync('fixtures/sample.xlf', 'utf8');
  const doc = XliffDocument.parse(original);
  const serialized = doc.serialize();
  // Structural equality — whitespace in text nodes preserved
  expect(serialized).toBe(original);
});
```

## Edit Tests
```typescript
it('edits only the target node, nothing else changes', () => {
  const doc = XliffDocument.parse(xliff12Sample);
  doc.applyEdit({ id: 'unit1', field: 'target', value: 'Hallo' });
  const result = doc.serialize();
  // Source unchanged
  expect(result).toContain('<source>Hello</source>');
  // Target updated
  expect(result).toContain('<target state="translated">Hallo</target>');
  // Notes preserved
  expect(result).toContain('<note from="developer">');
});
```

## Placeholder Validation Tests
```typescript
it('detects missing placeholder in target', () => {
  const warnings = validatePlaceholders(unit);
  expect(warnings).toContain({ type: 'missing-placeholder', placeholder: '%1' });
});
```

## Fixtures
- `src/__tests__/fixtures/xliff12-simple.xlf` — basic XLIFF 1.2
- `src/__tests__/fixtures/xliff20-simple.xlf` — basic XLIFF 2.0
- `src/__tests__/fixtures/xliff12-bc-al.xlf` — BC AL .g.xlf format
- `src/__tests__/fixtures/xliff12-angular.xlf` — Angular XLIFF with ICU + interpolations
- `src/__tests__/fixtures/xliff12-large.xlf` — 1000+ units performance test

## What NOT to Test
- Don't test VS Code API directly (mock with `jest.mock('vscode', ...)`)
- Don't test webview rendering (manual + screenshot testing)
- Don't test LemonSqueezy API calls (mock HTTP layer)
