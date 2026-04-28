#!/usr/bin/env node
/**
 * Post-edit hook — runs after Claude writes or edits any file.
 * If the file is a TypeScript source file, triggers an incremental compile
 * and pipes the last 15 lines of output back so Claude sees errors immediately.
 *
 * Claude Code passes the edited file path via CLAUDE_TOOL_INPUT_PATH env var.
 * Exit 0 always — errors are informational, not blocking.
 */

const { execSync } = require('child_process');
const path = require('path');

const editedPath = process.env.CLAUDE_TOOL_INPUT_PATH || '';

// Only compile when a TS source file changes (not tests, not webview for now)
const isSrcTs =
  editedPath.startsWith('src/') &&
  editedPath.endsWith('.ts') &&
  !editedPath.includes('__tests__');

if (!isSrcTs) {
  process.exit(0);
}

console.log(`[post-edit] TypeScript file changed: ${editedPath} — compiling...`);

try {
  const output = execSync('npm run compile 2>&1', {
    cwd: path.resolve(__dirname, '../..'),
    encoding: 'utf8',
    timeout: 30_000,
  });
  // Print last 15 lines — enough to see errors without flooding context
  const lines = output.trim().split('\n');
  const tail = lines.slice(-15).join('\n');
  console.log(tail);
} catch (err) {
  // execSync throws on non-zero exit — print stderr so Claude sees TS errors
  const output = err.stdout || err.stderr || String(err);
  const lines = output.trim().split('\n');
  console.error(lines.slice(-20).join('\n'));
}

process.exit(0);
