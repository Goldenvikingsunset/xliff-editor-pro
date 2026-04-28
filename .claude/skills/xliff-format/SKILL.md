---
name: xliff-format
description: >
  XLIFF 1.2 and 2.0 XML format knowledge. Use when parsing, editing, or
  serializing .xlf or .xliff files, handling trans-unit state machines,
  detecting placeholders, or working with BC AL .g.xlf files.
---

# XLIFF Format Reference

## XLIFF 1.2 Structure
```xml
<?xml version="1.0" encoding="utf-8"?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en-US" target-language="de-DE"
        datatype="plaintext" original="MyApp">
    <body>
      <trans-unit id="greeting">
        <source>Hello, %1!</source>
        <target state="translated">Hallo, %1!</target>
        <note from="developer">User greeting. %1 = username.</note>
      </trans-unit>
      <trans-unit id="farewell">
        <source>Goodbye</source>
        <target state="new"/>
      </trans-unit>
    </body>
  </file>
</xliff>
```

## XLIFF 2.0 Structure
```xml
<?xml version="1.0" encoding="utf-8"?>
<xliff version="2.0"
       xmlns="urn:oasis:names:tc:xliff:document:2.0"
       srcLang="en-US" trgLang="de-DE">
  <file id="f1" original="MyApp">
    <unit id="greeting">
      <notes>
        <note category="developer">User greeting.</note>
      </notes>
      <segment>
        <source>Hello</source>
        <target>Hallo</target>
      </segment>
    </unit>
  </file>
</xliff>
```

## State Machine — XLIFF 1.2
| State | Meaning | Grid badge colour |
|---|---|---|
| `new` | Untouched, no translation | 🔴 Red |
| `needs-translation` | Explicit "needs translating" flag | 🟠 Orange |
| `needs-l10n` | Needs localisation (BC AL common) | 🟠 Orange |
| `needs-adaptation` | Translated but needs cultural adaptation | 🟡 Yellow |
| `translated` | Human translated | 🟢 Green |
| `signed-off` | Reviewed and approved | 🔵 Blue |
| `final` | Locked, do not edit | ⚫ Grey |

## State Machine — XLIFF 2.0
`initial` → `translated` → `reviewed` → `final`

## Placeholder Types (all must be preserved and validated)
| Syntax | Framework | Example |
|---|---|---|
| `%1`, `%2` | .NET / BC AL | `Hello, %1!` |
| `{0}`, `{1}` | .NET string.Format | `Hello, {0}!` |
| `{{name}}` | Angular interpolation | `Hello, {{name}}!` |
| `<ph id="1"/>` | XLIFF inline `<ph>` element | CAT tool placeholder |
| `<x id="INTERPOLATION"/>` | Angular XLIFF export | Angular-specific |

## BC AL `.g.xlf` Specifics
- Always XLIFF 1.2
- `datatype="plaintext"` on `<file>` element
- trans-unit IDs follow pattern: `Table 18 - FieldCaption - Name`
- Developer notes contain: `Table 18 - FieldCaption - Name - Comment`
- `<target>` element may be absent in generated `.g.xlf` (source-only)
- Target files are named `<AppName>.<lang>.xlf`

## Angular XLIFF Specifics
- ICU plurals: separate `<trans-unit>` per plural category
- Interpolations: `<x id="INTERPOLATION" equiv-text="{{ value }}"/>`
- `<source>` may contain mixed content: text + `<x/>` + text
- Mixed content must be preserved exactly — never flatten to plain text

## Namespace Handling
- XLIFF 1.2 default namespace: `urn:oasis:names:tc:xliff:document:1.2`
- XLIFF 2.0 default namespace: `urn:oasis:names:tc:xliff:document:2.0`
- Use `getElementsByTagNameNS('*', 'trans-unit')` to be namespace-safe
- Or strip default namespace for simpler querying (write back with namespace)

## Detection Logic
```typescript
function detectVersion(xmlString: string): '1.2' | '2.0' {
  // Check xliff[version] attribute
  const match = xmlString.match(/xliff[^>]+version="([^"]+)"/);
  return match?.[1] === '2.0' ? '2.0' : '1.2';
}
```
