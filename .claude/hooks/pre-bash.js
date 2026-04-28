#!/usr/bin/env node
/**
 * Pre-bash hook — runs before Claude executes any shell command.
 * Blocks dangerous patterns: rm -rf, git push, vsce publish.
 *
 * Claude Code passes the command via CLAUDE_TOOL_INPUT_COMMAND env var.
 * Exit 2 with JSON on stderr to block. Exit 0 to allow.
 */

const command = process.env.CLAUDE_TOOL_INPUT_COMMAND || '';

const BLOCKED = [
  { pattern: /rm\s+-rf/, reason: 'Recursive delete blocked — do this manually' },
  { pattern: /git\s+push/, reason: 'git push blocked — push manually after review' },
  { pattern: /vsce\s+publish/, reason: 'vsce publish blocked — use /project:ship and publish manually' },
  { pattern: /npx\s+vsce\s+publish/, reason: 'vsce publish blocked — publish manually' },
];

for (const { pattern, reason } of BLOCKED) {
  if (pattern.test(command)) {
    process.stderr.write(JSON.stringify({
      block: true,
      message: `🚫 Blocked: ${reason}`,
    }));
    process.exit(2);
  }
}

process.exit(0);
