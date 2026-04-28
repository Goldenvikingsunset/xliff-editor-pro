# /project:validate

Run all quality checks and report status.

## Steps
1. `npm run compile` — report TypeScript errors
2. `npm run test` — report test failures with details
3. Grep `src/` for `console.log` — report any found
4. Grep `src/` for `TESTING_MODE` or hardcoded `true` Pro bypass — report if found
5. Check `package.json` — confirm `main` points to `dist/extension.js`
6. Check `.vscodeignore` — confirm `src/`, `node_modules/`, `.claude/` are excluded
7. Check SPRINT_LOG.md — summarise what's done and what's next

## Output Format
```
✅ TypeScript: no errors
✅ Tests: 24 passed
✅ No console.log leaks
✅ No hardcoded Pro bypass
✅ package.json main: dist/extension.js
⚠️  .vscodeignore: missing node_modules entry
✅ Sprint: 3 complete, Sprint 4 next
```
