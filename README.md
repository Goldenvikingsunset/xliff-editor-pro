# XLIFF Editor Pro

> **The Poedit replacement that lives inside VS Code.**

Visual editor for `.xlf` and `.xliff` localisation files — edit translations inline, auto-translate with DeepL or Google, and manage all your Business Central AL language files from one panel.

---

## Features

### Grid Editor — free for everyone

Open any `.xlf` or `.xliff` file and it opens as a translation grid automatically.

<!-- TODO: replace with screen-recorded GIF before marketplace publish -->
<!-- ![Grid editor demo](media/demo-grid.gif) -->

- **Inline editing** — click any cell, Tab/Shift+Tab to move between fields
- **State badges** — 🔴 Missing · 🟡 Needs Review · 🟢 Translated · ✅ Signed-off
- **Filter toolbar** — show only Missing, Needs Work, or a specific state; filters work across the entire file, not just the visible page
- **Grid search** — search source, target, or ID across all units; results paginated so even large result sets render instantly
- **Lossless XML** — your file structure is preserved byte-for-byte; no reformatting, no attribute reordering
- **Large file support** — opens the BC Base Application (74 MB, 37 000+ units) without hanging VS Code; units streamed with a SAX parser and shown 200 per page
- **Read-only mode** — `.alpackages` BC reference files open in a read-only view with full search and filter; editing is disabled to prevent accidental changes
- **XLIFF 1.2 + 2.0** — Angular, .NET, Business Central AL (`.g.xlf`), and more
- **Placeholder validation** — warns when `%1`, `{0}`, or ICU placeholders are missing from the target

### AL Translation Manager — Pro

<!-- TODO: replace with screen-recorded GIF before marketplace publish -->
<!-- ![AL Translation Manager demo](media/demo-al-manager.gif) -->

Business Central developers get a dedicated Activity Bar panel:

- **Auto-discovers** all `.g.xlf` source files and associated language XLIFF files
- **Completion dashboard** — overall % per locale, missing count, needs-review count
- **Sync from `.g.xlf`** — adds new strings, flags changed sources, surfaces orphans (never auto-deletes)
- **Add Language** — scaffold a new locale file in one click from a curated BC locale list
- **Colour-coded badges** on files in the Explorer (🔴/🟡/🟢/✅)

### Pro features

| Feature | Free | Pro |
|---|:---:|:---:|
| Grid editor (all XLIFF formats) | ✅ | ✅ |
| State badges + placeholder validation | ✅ | ✅ |
| Large file support (74 MB+, 37 000+ units) | ✅ | ✅ |
| Read-only mode for `.alpackages` reference files | ✅ | ✅ |
| Paginated grid + search across entire file | ✅ | ✅ |
| AL Translation Manager panel | ✅ | ✅ |
| DeepL / Google auto-translate | | ✅ |
| Translation Memory | | ✅ |
| Excel round-trip (export + import) | | ✅ |
| Multi-culture side-by-side view | | ✅ |
| Translate Missing (per language) | | ✅ |
| Export All Languages to Excel | | ✅ |

**Pro licence: £29.99/year · £79.99 lifetime**

Run `XLIFF Editor Pro: Enter Licence Key` from the Command Palette to activate.

---

## Getting Started

1. Open any `.xlf` or `.xliff` file — the grid opens automatically
2. Use the **AL Translation Manager** icon in the Activity Bar for BC AL projects
3. Run **Ctrl+Shift+P** → `XLIFF Editor Pro: Enter Licence Key` to activate Pro

---

## Requirements

- VS Code 1.85 or later
- For auto-translate: a [DeepL API key](https://www.deepl.com/pro-api) or [Google Cloud Translate API key](https://cloud.google.com/translate)

---

## Extension Settings

| Setting | Default | Description |
|---|---|---|
| `xliffEditorPro.translationProvider` | `deepl` | `deepl` or `google` |
| `xliffEditorPro.deeplApiKey` | — | Your DeepL API key (Pro) |
| `xliffEditorPro.googleApiKey` | — | Your Google Translate API key (Pro) |
| `xliffEditorPro.defaultTargetState` | `translated` | State applied to auto-translated strings |
| `xliffEditorPro.preserveWhitespace` | `true` | Preserve leading/trailing whitespace in text nodes |

---

## Supported Formats

- **XLIFF 1.2** — Angular (`ng extract-i18n`), .NET, Business Central AL (`.g.xlf`)
- **XLIFF 2.0** — modern toolchains
- **BC `.g.xlf`** — auto-detected by `datatype="plaintext"` + AL note format

---

## Why lossless XML matters

Other XLIFF editors round-trip through JSON or rebuild the XML from scratch on save. This destroys:
- Custom attributes (`maxwidth`, `translate`, vendor extensions)
- `<note>`, `<alt-trans>`, `<ph>` child elements
- XML comments
- Whitespace in source/target text nodes

XLIFF Editor Pro mutates the DOM in-place and serialises back — your file is identical to the original except for the specific field you edited.

---

## Large File Support

XLIFF Editor Pro is the only VS Code XLIFF editor that can open the BC Base Application translation file (74 MB, 37 000+ units) without freezing the editor.

| File size | Parser | Behaviour |
|---|---|---|
| < 5 MB | DOM (xmldom) | Full in-memory parse, instant render |
| ≥ 5 MB | SAX streaming | 16 KB chunks with async yields; page 1 appears in ~1s |

Units are held server-side and sent to the grid 200 at a time. Filters and search run across the full cached set and return paginated results — no IPC size limit is ever hit.

Edits on large files use targeted string replacement (`applyLargeFileEdit`) rather than a full DOM round-trip, keeping each keystroke fast regardless of file size.

---

## Changelog

See [SPRINT_LOG.md](SPRINT_LOG.md) for the full development history.

---

## Licence

XLIFF Editor Pro is a commercial extension by [Ginger Turtle Apps](https://gingerturtleapps.com).
The grid editor is free. Pro features require a paid licence.
