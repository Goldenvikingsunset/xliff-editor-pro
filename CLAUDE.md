# XLIFF Editor Pro — Claude Context

## Project
VS Code extension (Ginger Turtle) for visual editing of `.xlf` and `.xliff` files.
Freemium: free grid editor + Pro features (£29.99/year | £79.99 lifetime) via LemonSqueezy.
Positioned as: **the Poedit replacement that lives inside VS Code**.

## Stack
- TypeScript + esbuild (no webpack)
- VS Code CustomEditor API (`vscode.CustomTextEditorProvider`)
- Webview UI (vanilla JS/CSS — no framework, VS Code CSS variables throughout)
- Jest for unit tests
- LemonSqueezy licence validation (REST API + offline grace period)

## Key Directories
- `src/` — all TypeScript source
- `src/webview/` — webview grid UI (bundled separately by esbuild)
- `media/` — walkthrough assets, icons
- `.claude/rules/` — modular coding rules (read when relevant)
- `.claude/skills/` — domain knowledge packages
- `.claude/agents/` — specialist subagents
- `.claude/commands/` — slash command workflows

## Critical Invariant — Lossless XML
XLIFF files MUST be edited without any data loss. See `.claude/rules/xml-safety.md`.
This is the #1 differentiator vs competitors. Never violate it.

## Dev Commands
```bash
npm run compile      # esbuild one-shot
npm run watch        # esbuild watch mode
npm run test         # Jest
npm run package      # vsce package → .vsix
```

## Architecture
```
XliffEditorProvider (CustomTextEditorProvider)
  └── XliffDocument        ← lossless DOM-based XML engine
        ├── parseXliff()   ← XLIFF 1.2 + 2.0 unified read
        ├── applyEdit()    ← mutate DOM node directly
        └── serialize()    ← back to XML string, byte-identical structure
  └── WebviewPanel         ← grid UI
        ├── grid.ts        ← renders trans-units as editable table
        └── grid.css       ← VS Code CSS var theming
LicenceManager             ← LemonSqueezy key validation + Pro gate
```

## Freemium Gate
- **Free:** open/edit/save .xlf + .xliff, XLIFF 1.2 + 2.0, state badges, placeholder validation
- **Pro:** DeepL/Google translate, translation memory, Excel round-trip, multi-culture view, BC AL integration
- Gate via `LicenceManager.requiresPro()` — show lock icon + upgrade tooltip, never throw

## XLIFF Versions Supported
- XLIFF 1.2: `<trans-unit>` with `<source>`, `<target state="...">`, `<note>`
- XLIFF 2.0: `<unit>` with `<segment>`, `<source>`, `<target>`, `<note>`
- BC `.g.xlf`: XLIFF 1.2, auto-detected by presence of `datatype="plaintext"` + AL note format

## Sprint Log
See `SPRINT_LOG.md` for completed and queued sprints.

## Monetisation
- LemonSqueezy store: **live** — https://app.lemonsqueezy.com/share/1007892
- Product ID: **1007892**
- Variant IDs: **1581419** (£29.99/year annual) · **1581427** (£79.99 lifetime)
- Pricing: £29.99/year | £79.99 lifetime
- Licence key validated against LemonSqueezy `/v1/licenses/validate` endpoint
- Offline grace: 7 days cached validation
