# Rule: XML Safety (Lossless XLIFF Editing)

This is the core invariant of XLIFF Editor Pro. Every save must produce a file
that is structurally identical to the original except for the specific edit made.

## MUST DO

- Parse XLIFF with the browser's DOMParser or Node's `@xmldom/xmldom` — never with JSON
- Mutate DOM nodes in-place (`node.textContent = newValue`)
- Serialize back with XMLSerializer — preserve the original XML declaration
- Preserve ALL attributes on every element, even unknown ones
- Preserve `<note>`, `<alt-trans>`, `<ph>`, `<x/>`, and any custom child elements
- Preserve XML namespace declarations (`xmlns`, `xmlns:*`)
- Preserve whitespace in `<source>` and `<target>` text nodes exactly
- Preserve comments (`<!-- ... -->`)
- Preserve the original encoding declaration (`<?xml version="1.0" encoding="utf-8"?>`)

## MUST NOT DO

- Never round-trip through JSON (`JSON.parse` / `JSON.stringify` on XML content)
- Never use string replacement on raw XML to make edits
- Never strip or reorder attributes
- Never reformat/pretty-print unless the user explicitly requests it
- Never change `state` attribute values on unchanged units
- Never add or remove `<target>` elements except on explicit user action

## Serialization Pattern

```typescript
// CORRECT — mutate DOM, serialize in-place
const targetNode = unit.querySelector('target');
targetNode!.textContent = newValue;
const serialized = new XMLSerializer().serializeToString(doc);

// WRONG — never do this
const data = JSON.parse(JSON.stringify(parseResult));
data.units[0].target = newValue;
const xml = buildXmlFromScratch(data); // ← destroys structure
```

## XLIFF 1.2 vs 2.0 Node Paths
- 1.2 target: `trans-unit > target`
- 2.0 target: `unit > segment > target`
- Always detect version from `xliff[version]` attribute before querying.
