import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { evaluateVcsCommand } from "../scripts/vcs-command-policy.js";

describe("vcs-command-policy hook bypass fence", () => {
  it.each([
    "git commit --no-verify -m 'skip'",
    "git commit --no-v -m 'skip'",
    "git commit -n -m 'skip'",
    "git commit -nm 'skip'",
    "git commit -an -m 'skip'",
    "git push --no-verify",
    "LEFTHOOK=0 git commit -m 'skip'",
    "env LEFTHOOK=0 git commit -m 'skip'",
    "LEFTHOOK_EXCLUDE=oxlint git commit -m 'skip'",
    "HUSKY=0 git commit -m 'skip'",
    "git -c core.hooksPath=/dev/null commit -m 'skip'",
    "git config core.hooksPath /tmp/empty",
    "bunx lefthook uninstall",
    "rm -f .git/hooks/pre-commit",
    "bash -c 'git commit --no-verify -m nested'",
    'sh -lc "LEFTHOOK=0 git commit -m nested"',
  ])("blocks bypass command: %s", (command) => {
    const verdict = evaluateVcsCommand(command);
    expect(verdict.allowed).toBe(false);
  });

  it.each([
    "git commit -m 'document --no-verify and -n policy'",
    'git commit -m "never pass -n or LEFTHOOK=0"',
    "git status -sb",
    "git diff --cached",
    "ls -la .git/hooks",
    "git commit -am 'normal commit'",
    "git commit -m-n",
  ])("allows safe command: %s", (command) => {
    expect(evaluateVcsCommand(command)).toEqual({ allowed: true });
  });

  it("denies --no-verify via the standalone CLI hook entrypoint", () => {
    let stdout = "";
    let exitCode = 0;
    try {
      execFileSync("node", ["scripts/hooks/block-git-no-verify.mjs"], {
        input: JSON.stringify({
          tool_name: "Bash",
          tool_input: { command: "git commit --no-verify -m 'bypass'" },
        }),
        encoding: "utf8",
      });
    } catch (error) {
      const execErr = error as { status?: number; stdout?: string };
      exitCode = execErr.status ?? 1;
      stdout = execErr.stdout ?? "";
    }
    expect(exitCode).toBe(2);
    expect(JSON.parse(stdout)).toMatchObject({ decision: "deny" });
  });
});
