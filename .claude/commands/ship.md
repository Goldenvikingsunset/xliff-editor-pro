# /project:ship

Package the extension as a VSIX ready for marketplace submission.

## Pre-flight Checks
1. Confirm `XLIFF_PRO_DEV` is hardcoded to `"false"` in esbuild prod config
2. Confirm no `console.log` statements in `src/` (grep and fix)
3. Confirm version in `package.json` is bumped appropriately
4. Run `npm run test` — all pass
5. Run `npm run compile` — no errors

## Build Steps
1. `npm run compile` — production esbuild (minified, no source maps)
2. `npx vsce package` — produces `.vsix` file
3. Verify VSIX size is reasonable (< 5MB typically)
4. Test the VSIX: install locally with `code --install-extension *.vsix`
5. Open a sample .xlf file and confirm editor activates

## Checklist Output
Print a checklist at the end:
- [ ] VSIX produced: `xliff-editor-pro-{version}.vsix`
- [ ] Dev bypass disabled
- [ ] Version bumped
- [ ] All tests pass
- [ ] Manually tested VSIX install
- [ ] README updated with latest feature list
- [ ] CHANGELOG entry added
