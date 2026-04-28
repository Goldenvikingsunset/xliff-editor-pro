# Sprint Log — XLIFF Editor Pro

## Sprint 1 — Core XML Engine + Custom Editor Shell
**Status:** ✅ Complete

## Sprint 2 — Translation Grid UI
**Status:** ✅ Complete

## Sprint 3 — Placeholder Validation + Filters
**Status:** ✅ Complete

## Sprint 4 — LicenceManager + Pro Gate
**Status:** ✅ Complete

## Sprint 5 — DeepL/Google Translate (Pro)
**Status:** ✅ Complete

## Sprint 6 — Excel Round-Trip (Pro)
**Status:** ✅ Complete

## Sprint 7 — Multi-Culture View + Translation Memory (Pro)
**Status:** ✅ Complete

---

## Sprint 7b — AL Translation Manager (Pro)
**Status:** ✅ Complete — AlTranslationWorkspace, AlSyncEngine, AlManagerPanel (tree + dashboard webview), AlDecorationProvider, AlExcelExporter (dual-format), XliffDocument.addUnit/appendNote/scaffoldFrom, 172 tests passing.
**Spec:** `.claude/specs/al-translation-manager.md` — read this before starting
**Goal:** Full Business Central AL multi-language workflow inside VS Code. Detect all
language XLIFF files for a BC extension, show an AL Translation Manager panel in the
Activity Bar, sync language files from the `.g.xlf` when it changes, scaffold new
language files, auto-translate missing strings per language, and export all languages
to Excel (one sheet per language AND all-in-one).

**Deliverables:**

### 1. Workspace Scanner (`AlTranslationWorkspace.ts`)
- Scan workspace for `.g.xlf` files (BC AL source file indicator)
- Auto-discover associated language files by convention:
  - Same folder: `AppName.de-DE.xlf`, `AppName.fr-FR.xlf` etc.
  - `Translations/` subfolder (common AL project layout)
- Return structured `AlProject` with source file + language file map
- Watch `.g.xlf` for changes (fs.watch) → trigger sync prompt

### 2. Sync Engine (`AlSyncEngine.ts`)
- Compare `.g.xlf` trans-units against each language file
- **New units** (in `.g.xlf`, not in lang file) → add with `state="new"`, empty target
- **Changed source** (same ID, different source text) → flag as `state="needs-adaptation"`
  with a note recording the old source text
- **Orphaned units** (in lang file, not in `.g.xlf`) → surface in UI, offer to remove
  (confirmation required — never auto-delete)
- **Unchanged units** → leave completely untouched (lossless invariant applies)
- Generates a `SyncReport` (counts of each category) shown as VS Code notification

### 3. Activity Bar Panel — AL Translation Manager (`AlManagerPanel.ts`)
- VS Code TreeView registered in Activity Bar (Ginger Turtle icon)
- Shows all detected AL projects in the workspace
- Per project, shows each language file as a tree node with:
  - Locale label (e.g. `de-DE`)
  - Completion % badge (e.g. `88%`)
  - Missing count (e.g. `89 missing`)
  - Colour indicator: 🔴 <50% · 🟡 50–90% · 🟢 >90% · ✅ 100%
- Tree node context menu:
  - Open in XLIFF Editor (opens grid)
  - Translate Missing (Pro — triggers DeepL/Google for this language)
  - Remove Orphans
- Project-level actions (shown as buttons at top of panel via WebviewView):
  - **Sync from .g.xlf** — run AlSyncEngine across all language files
  - **Add Language** — scaffold a new language file (see below)
  - **Translate All Missing** — batch translate all languages (Pro)
  - **Export All to Excel** — triggers dual export (see below)

### 4. Dashboard WebviewView (inside Activity Bar panel)
- Summary row: Total strings · Languages · Overall completion %
- Per-language table:
  ```
  Language  | Complete | Missing | Needs Review | Actions
  de-DE     | 743 88%  |      89 |           15 | [Open] [Translate Missing]
  fr-FR     | 612 72%  |     201 |           34 | [Open] [Translate Missing]
  nl-NL     | 847 100% |       0 |            0 | [Open] ✅
  ```
- Last sync timestamp
- VS Code CSS variable theming (no hardcoded colours)

### 5. Add Language Command (`xliffEditorPro.addLanguage`)
- Command palette + button in dashboard
- Prompts: pick locale from a curated list of common BC locales
  (de-DE, fr-FR, nl-NL, es-ES, da-DK, sv-SE, nb-NO, fi-FI, it-IT, pt-PT,
   pl-PL, cs-CZ, hu-HU, zh-CN, ja-JP, ko-KR — plus free-text fallback)
- Scaffolds `AppName.{locale}.xlf` from the `.g.xlf`:
  - Copies all trans-units with `state="new"` and empty `<target/>`
  - Sets `target-language="{locale}"` on the `<file>` element
  - Saves next to the `.g.xlf` (or in `Translations/` if that folder exists)
- Immediately appears in the dashboard with 0% completion

### 6. Dual Excel Export (`AlExcelExporter.ts`) — extends Sprint 6 Excel work
- **Per-language sheets**: one sheet per locale with columns:
  `ID | Source | Target | State | Note`
  Sheet tabs named by locale (e.g. `de-DE`, `fr-FR`)
- **All-in-one sheet**: single sheet with columns:
  `ID | Source | de-DE | fr-FR | nl-NL | es-ES | da-DK`
  Missing cells highlighted yellow
- Both produced in a single `.xlsx` file with a `Summary` sheet showing
  completion % per language
- Export command: `xliffEditorPro.exportAllToExcel`

### 7. File Explorer Decorations (`AlDecorationProvider.ts`)
- `vscode.FileDecorationProvider` adds completion badge to `.xlf` files in Explorer
- Format: `88%` badge, colour matches completion tier
- Updates when underlying file changes

**Tests:**
- `AlTranslationWorkspace.test.ts` — discovery logic with fixture folder structures
- `AlSyncEngine.test.ts` — new/changed/orphan detection, lossless on untouched units
- `AlExcelExporter.test.ts` — sheet count, column headers, missing cell highlight

**Pro Gate:** All features except file explorer decorations and project detection are Pro.
Free users see the dashboard with lock icons on all action buttons.

## Sprint 7c — Large File Support + Read-Only Mode
**Status:** ✅ Complete — Full large-file pipeline working end-to-end on BC Base Application.en-GB.xlf (74 MB, 37 000+ units). Key fixes applied post-sprint:
- Migrated from `CustomTextEditorProvider` to `CustomEditorProvider<XliffCustomDocument>` — eliminates VS Code's internal `getDocument()` assertion failure on files too large for the TextDocument model
- All disk I/O converted to `fs.promises` (async) — no blocking reads on the extension host thread
- SAX chunk size reduced 64 KB → 16 KB for more frequent event-loop yields
- `TextDocument` frozen-proxy bug fixed — replaced `document.__xliffIsReadOnly` with `Map<string, DocMeta>` (VS Code objects are non-extensible)
- Filter results paginated (first 200 sent, rest on demand via `requestPage`) — prevents IPC crash when 2 700+ missing units sent in one postMessage
- `_cachedFilteredUnits` stored server-side so Prev/Next navigates within the active filter
- 196 tests passing.
**Goal:** Open large XLIFF files (including the 74MB BC Base Application) without
hanging VS Code. Read-only mode for .alpackages reference files. Virtual scrolling
for files with 10,000+ trans-units.

**Deliverables:**

### 1. SAX Streaming Parser (`XliffSaxParser.ts`)
- New parser using the `sax` npm package for files over 5MB
- Streams trans-units one at a time — never builds a full DOM for display
- `XliffEditorProvider` detects file size and routes to SAX vs DOM parser
- SAX parser extracts: id, source, target, state, note — same `XliffUnit` shape
- Units buffered in memory on the extension side, NOT in webview
- Round-trip lossless editing of large files: targeted string replacement
  (find `<trans-unit id="X">` block, replace `<target>` text only)
  — one exception to the DOM-mutation rule, safe because ID lookup is exact

### 2. Paginated Webview Protocol
- Extension holds full unit array in memory after SAX parse
- Sends 150 units per page to the webview
- New message types:
  - `{ type: 'setPage', payload: { units, page, totalPages, totalUnits } }`
  - `{ type: 'requestPage', page: number }` (webview → extension)
  - `{ type: 'search', query: string }` (webview → extension, filters on ext side)
  - `{ type: 'searchResults', payload: { units, totalMatches } }`
- Pagination controls in the grid toolbar: « Prev | Page 3 of 342 | Next »
- Search box filters across ALL units (not just current page)

### 3. Read-Only Mode for .alpackages
- Detect `.alpackages` in `document.uri.fsPath`
- Show a read-only banner: "📖 Read-only — BC reference file (.alpackages)"
- All `<input>` and `<select>` elements in grid are `disabled`
- Save, Import Excel, Translate buttons hidden
- Filter and Search still work (read-only doesn't mean unusable)
- Status bar shows file size instead of missing count for read-only files

### 4. Large File Banner (editable files >5MB)
- Yellow info banner: "⚠️ Large file (74.2 MB) — grid shows 150 units per page"
- Editing still works via targeted string replacement
- Export to Excel still works (reads full unit list already in memory)

### 5. Grid Search (works for all file sizes)
- Search input in toolbar — filters units by source OR target text
- Debounced 300ms — posts `search` message to extension
- Extension filters the in-memory unit list and returns matching units
- Clears current page, shows results with a "Clear search" button
- For .alpackages: essential for finding BC standard terminology

### 6. Performance
- SAX parse of 74MB file must complete in under 3 seconds
- Webview first paint (page 1 of 150 units) must appear within 1 second of
  SAX parse completing
- Extension host must not show UNRESPONSIVE warning during parse
  (achieved by chunking SAX events with setImmediate)

**Tests:**
- `XliffSaxParser.test.ts` — unit shape matches DOM parser output for same fixture
- Large file performance test: parse time under 3s for 10,000-unit fixture
- Read-only detection: correct for .alpackages paths, false for normal paths

**Note:** Revert the wrong bailouts added as a temporary fix:
- Remove `.alpackages` early-return from `XliffEditorProvider.resolveCustomTextEditor`
- Remove the 10MB size-limit bailout
- The `AlTranslationWorkspace` .alpackages exclusion is CORRECT and stays

---


**Status:** ✅ Complete — VSIX packaged (393 KB, 15 files), dev bypass fixed, walkthrough step 4 added, README + SEO keywords done. **Manual step remaining:** record GIF demos + LemonSqueezy store setup (MCP tools not configured — create product at app.lemonsqueezy.com, note store_id/product_id in CLAUDE.md, then run `npx vsce publish`).
**Goal:** Production-ready VSIX, marketplace listing, LemonSqueezy store live.
**Deliverables:**
- ✅ TESTING_MODE removed, dev bypass env-var only (esbuild.mjs: `XLIFF_PRO_DEV` omitted in dev builds so shell env is read; hardcoded `"false"` in prod)
- ✅ Walkthrough updated — step 4 added for AL Translation Manager (`media/walkthrough/step4.md`)
- ✅ README.md created with marketplace structure, feature table, SEO content (GIF placeholders — record before publish)
- ✅ `package.json` — 18 SEO keywords, `galleryBanner`, repository URL, `media/icon.png` placeholder
- ✅ `.vscodeignore` updated — source maps, dev files, CLAUDE.md excluded from VSIX
- ✅ `LICENSE` file added
- ✅ `xliff-editor-pro-0.1.0.vsix` packages cleanly (no warnings)
- ✅ LemonSqueezy store — product 1007892, variants 1581419 (annual) + 1581427 (lifetime); IDs in CLAUDE.md + LicenceManager.ts; upgrade prompt points to live checkout
- ⬜ Record GIF demos (`media/demo-grid.gif`, `media/demo-al-manager.gif`), un-comment in README
- ⬜ `npx vsce publish` — after store + GIFs done
