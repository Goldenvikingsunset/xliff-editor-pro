# Rule: TypeScript Code Style

## General
- Strict TypeScript: `"strict": true` in tsconfig — no implicit any, no `any` type
- Use `unknown` instead of `any` for untyped inputs; narrow with type guards
- Prefer `interface` over `type` for object shapes; use `type` for unions/mapped types
- All functions must have explicit return types
- No `console.log` in production code — use the VS Code output channel

## Naming
- Files: `PascalCase.ts` for classes, `camelCase.ts` for modules
- Classes: `PascalCase`
- Functions/variables: `camelCase`
- Constants: `SCREAMING_SNAKE_CASE` for module-level constants
- VS Code commands: `xliffEditorPro.commandName` (camelCase after namespace)
- VS Code config keys: `xliffEditorPro.settingName`

## VS Code Extension Conventions
- All disposables pushed to `context.subscriptions` — never leak
- Webview messages typed with discriminated unions:
  ```typescript
  type WebviewMessage =
    | { type: 'edit'; id: string; field: 'target' | 'state'; value: string }
    | { type: 'ready' }
    | { type: 'requestTranslate'; id: string };
  ```
- Never use `vscode.window.showErrorMessage` for recoverable states — use status bar
- Pro-gated features: return early with `LicenceManager.showUpgradePrompt()`, never throw

## esbuild
- Entry points: `src/extension.ts` (Node target) and `src/webview/grid.ts` (browser target)
- Both bundled to `dist/` — never import node_modules in webview bundle
- Watch mode: `npm run watch` runs both entry points concurrently

## File Size Handling
- XLIFF files can be 30–50MB (known pain point in competitors)
- Use `fs.readFileSync` with `{ encoding: 'utf8' }` — never `workspace.openTextDocument`
  for the parse step, as VS Code's API has a 50MB limit that causes silent failures
- Stream large files through a SAX-style parser if >10MB

## Testing
- Jest, `@types/jest`
- Test files in `src/__tests__/`
- Name: `XliffDocument.test.ts` mirrors `XliffDocument.ts`
- See `.claude/rules/testing.md` for patterns
