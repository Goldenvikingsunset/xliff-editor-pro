# /project:sprint

Start the next queued sprint from SPRINT_LOG.md.

## Steps
1. Read SPRINT_LOG.md — find the first sprint with status ⬜ Queued
2. Read CLAUDE.md for architecture context
3. If the sprint references a spec file under `.claude/specs/` — read it in full before writing any code
4. Read the relevant rules files for the sprint's domain:
   - Always: `.claude/rules/xml-safety.md`, `.claude/rules/code-style.md`
   - If licence/Pro features: `.claude/rules/licence-gate.md`
   - If tests: `.claude/rules/testing.md`
5. Read the relevant skill files:
   - `.claude/skills/xliff-format/SKILL.md` for any XML/XLIFF work
   - `.claude/skills/vscode-extension/SKILL.md` for any VS Code API work
6. Spawn specialist subagents where appropriate:
   - `xliff-specialist` for XliffDocument changes
   - `vscode-api` for provider/webview/command registration
   - `licence-guard` for Pro gating
   - `store-manager` for LemonSqueezy setup (Sprint 8 only)
7. Implement ALL deliverables listed under that sprint
8. Write/update tests for any new logic
9. Run `npm run compile` — fix all TypeScript errors before finishing
10. Run `npm run test` — all tests must pass
11. Update the sprint status in SPRINT_LOG.md to ✅ Complete with a one-line summary

## Rules
- Complete the entire sprint in one session — no partial sprints
- If a deliverable is ambiguous, resolve it using the spec file first, then decide and note it
- Never break the lossless XML invariant (see `.claude/rules/xml-safety.md`)
- Pro features must always be gated correctly (see `.claude/rules/licence-gate.md`)
- Never auto-delete user data — orphan removal always requires explicit confirmation
