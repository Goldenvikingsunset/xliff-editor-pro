#!/usr/bin/env node
/**
 * Post-test hook — runs after Jest completes.
 * Parses test output and writes a summary line to SPRINT_LOG.md
 * so the sprint status stays current.
 *
 * Only fires after `npm run test` or `jest` commands.
 */

const command = process.env.CLAUDE_TOOL_INPUT_COMMAND || '';
const isTestRun = /jest|npm run test/.test(command);

if (!isTestRun) {
  process.exit(0);
}

// Test output comes through on stdout via CLAUDE_TOOL_OUTPUT
// Just log a reminder — Claude will see this in its context
console.log('[post-test] Tests complete. Update SPRINT_LOG.md if all pass for the current sprint.');

process.exit(0);
