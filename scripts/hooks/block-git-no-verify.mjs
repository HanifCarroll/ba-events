#!/usr/bin/env node
/**
 * Harness hook entrypoint for Claude Code and Cursor.
 * Reads JSON tool input from stdin and denies hook-bypassing git commands.
 */
import { readFileSync } from "node:fs";

import { evaluateVcsCommand } from "../vcs-command-policy.js";

const raw = readFileSync(0, "utf8").trim();
if (!raw) process.exit(0);

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const command =
  payload?.tool_input?.command ??
  payload?.input?.command ??
  payload?.command ??
  "";

const verdict = evaluateVcsCommand(command);
if (!verdict.allowed) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: verdict.reason,
      },
      decision: "deny",
      reason: verdict.reason,
    }) + "\n"
  );
  process.exit(2);
}
