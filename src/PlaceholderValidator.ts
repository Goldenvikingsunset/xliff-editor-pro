/**
 * PlaceholderValidator — detects placeholder mismatches between source and target.
 *
 * Supports:
 *   - Printf positional: %1, %2
 *   - Printf type:       %d, %s, %f
 *   - .NET format:       {0}, {1}, {name}
 *   - Double-brace:      {{interpolation}}
 *   - XLIFF inline:      <ph>, <x/>, <bx>, <ex> (via inline element counts)
 */

export interface PlaceholderWarning {
  type: 'missing-placeholder' | 'extra-placeholder';
  placeholder: string;
}

export interface ValidatableUnit {
  source: string;
  target: string;
  /** Counts of XLIFF inline elements in the source (e.g. {x: 1, ph: 2}) */
  sourceInlineElements?: Record<string, number>;
  /** Counts of XLIFF inline elements in the target */
  targetInlineElements?: Record<string, number>;
}

const TEXT_PATTERNS: RegExp[] = [
  /%\d+/g,                              // %1, %2, %10
  /%[dsfgioxXeEcpn]/g,                  // %d, %s, %f, etc.
  /\{\{[^{}]+\}\}|\{[^{}]+\}/g,        // {{interpolation}} OR {0}/{name} (double-brace checked first)
];

/** Extract all text-based placeholder tokens from a string. */
export function extractTextPlaceholders(text: string): string[] {
  const found: string[] = [];
  for (const pattern of TEXT_PATTERNS) {
    const matches = text.match(pattern);
    if (matches) { found.push(...matches); }
  }
  return found;
}

/**
 * Validate that placeholders in source also appear in target.
 * Returns an empty array when there are no mismatches.
 * Returns an empty array when target is empty (use getMissingCount for that).
 */
export function validatePlaceholders(unit: ValidatableUnit): PlaceholderWarning[] {
  const warnings: PlaceholderWarning[] = [];

  // Don't warn on untranslated units — missing-translation is a separate concern
  const hasTargetText = unit.target !== '';
  const hasTargetInline =
    unit.targetInlineElements !== undefined &&
    Object.keys(unit.targetInlineElements).length > 0;

  if (!hasTargetText && !hasTargetInline) {
    return warnings;
  }

  // ── Text-based placeholder check ─────────────────────────────────
  if (hasTargetText) {
    const srcPHs = extractTextPlaceholders(unit.source);
    const tgtPHs = extractTextPlaceholders(unit.target);
    const srcMap = buildCountMap(srcPHs);
    const tgtMap = buildCountMap(tgtPHs);

    for (const [p, count] of Object.entries(srcMap)) {
      if ((tgtMap[p] ?? 0) < count) {
        warnings.push({ type: 'missing-placeholder', placeholder: p });
      }
    }
    for (const [p, count] of Object.entries(tgtMap)) {
      if ((srcMap[p] ?? 0) < count) {
        warnings.push({ type: 'extra-placeholder', placeholder: p });
      }
    }
  }

  // ── XML inline element check ──────────────────────────────────────
  if (
    unit.sourceInlineElements !== undefined &&
    unit.targetInlineElements !== undefined
  ) {
    const src = unit.sourceInlineElements;
    const tgt = unit.targetInlineElements;
    const allTags = new Set([...Object.keys(src), ...Object.keys(tgt)]);

    for (const tag of allTags) {
      const srcCount = src[tag] ?? 0;
      const tgtCount = tgt[tag] ?? 0;
      if (tgtCount < srcCount) {
        warnings.push({ type: 'missing-placeholder', placeholder: `<${tag}>` });
      } else if (tgtCount > srcCount) {
        warnings.push({ type: 'extra-placeholder', placeholder: `<${tag}>` });
      }
    }
  }

  return warnings;
}

/** Convert warnings array to a human-readable string for display in the grid. */
export function warningsToString(warnings: PlaceholderWarning[]): string {
  return warnings
    .map(w =>
      `${w.type === 'missing-placeholder' ? 'Missing' : 'Extra'}: ${w.placeholder}`
    )
    .join('; ');
}

function buildCountMap(items: string[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const item of items) {
    map[item] = (map[item] ?? 0) + 1;
  }
  return map;
}
