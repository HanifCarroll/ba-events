/**
 * Shared command policy blocking git hook bypasses across agent harnesses
 * (Pi, Claude Code, and Cursor).
 */

const SHELL_WRAPPERS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

/**
 * Tokenize a shell command line respecting single quotes, double quotes, and
 * backslash escapes without executing anything.
 * @param {string} command
 * @returns {string[]}
 */
export function tokenizeShell(command) {
  /** @type {string[]} */
  const tokens = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let hasToken = false;

  const pushCurrent = () => {
    if (hasToken) {
      tokens.push(current);
      current = "";
      hasToken = false;
    }
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (escaped) {
      current += ch;
      escaped = false;
      hasToken = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      hasToken = true;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      pushCurrent();
      continue;
    }
    if (ch === ";" || ch === "\n") {
      pushCurrent();
      tokens.push(";");
      continue;
    }
    if (ch === "&" || ch === "|") {
      pushCurrent();
      if (command[i + 1] === ch) {
        tokens.push(ch + ch);
        i++;
      } else {
        tokens.push(ch);
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  pushCurrent();
  return tokens;
}

/**
 * Split tokenized shell output into individual simple commands.
 * @param {string[]} tokens
 * @returns {string[][]}
 */
function splitCommands(tokens) {
  /** @type {string[][]} */
  const commands = [];
  /** @type {string[]} */
  let current = [];
  for (const token of tokens) {
    if (token === ";" || token === "&&" || token === "||" || token === "|") {
      if (current.length > 0) {
        commands.push(current);
        current = [];
      }
    } else {
      current.push(token);
    }
  }
  if (current.length > 0) commands.push(current);
  return commands;
}

/**
 * @param {string} token
 * @returns {string}
 */
function basename(token) {
  const parts = token.split("/");
  return parts[parts.length - 1] ?? token;
}

/**
 * Check a single command string (and recursively any `sh -c` / `bash -c` payload).
 * @param {string} command
 * @returns {{ allowed: true } | { allowed: false; reason: string }}
 */
export function evaluateVcsCommand(command) {
  if (typeof command !== "string" || command.trim().length === 0) {
    return { allowed: true };
  }

  const segments = splitCommands(tokenizeShell(command));
  for (const rawSegment of segments) {
    let idx = 0;

    // Inspect leading env assignments (e.g. LEFTHOOK=0 git commit ...).
    while (
      idx < rawSegment.length &&
      /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawSegment[idx])
    ) {
      const assignment = rawSegment[idx];
      if (/^LEFTHOOK=(0|false)$/i.test(assignment)) {
        return {
          allowed: false,
          reason:
            "Disabling Lefthook via LEFTHOOK=0 is blocked by repo policy.",
        };
      }
      if (/^LEFTHOOK_EXCLUDE=/.test(assignment)) {
        return {
          allowed: false,
          reason:
            "Bypassing Lefthook checks via LEFTHOOK_EXCLUDE is blocked by repo policy.",
        };
      }
      if (/^HUSKY=(0|false)$/i.test(assignment)) {
        return {
          allowed: false,
          reason: "Disabling hooks via HUSKY=0 is blocked by repo policy.",
        };
      }
      idx++;
    }

    // Handle `env VAR=val ...`
    if (idx < rawSegment.length && basename(rawSegment[idx]) === "env") {
      idx++;
      while (idx < rawSegment.length && rawSegment[idx].startsWith("-")) {
        if (rawSegment[idx] === "-u" && idx + 1 < rawSegment.length) idx++;
        idx++;
      }
      while (
        idx < rawSegment.length &&
        /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawSegment[idx])
      ) {
        const assignment = rawSegment[idx];
        if (
          /^LEFTHOOK=(0|false)$/i.test(assignment) ||
          /^LEFTHOOK_EXCLUDE=/.test(assignment) ||
          /^HUSKY=(0|false)$/i.test(assignment)
        ) {
          return {
            allowed: false,
            reason: `Hook bypass environment variable (${assignment.split("=")[0]}) is blocked by repo policy.`,
          };
        }
        idx++;
      }
    }

    if (idx >= rawSegment.length) continue;
    const executable = basename(rawSegment[idx]);
    const args = rawSegment.slice(idx + 1);

    // Block `export LEFTHOOK=0` / `export LEFTHOOK_EXCLUDE=...` / `export HUSKY=0`.
    if (executable === "export") {
      for (const arg of args) {
        if (
          /^LEFTHOOK=(0|false)$/i.test(arg) ||
          /^LEFTHOOK_EXCLUDE=/.test(arg) ||
          /^HUSKY=(0|false)$/i.test(arg)
        ) {
          return {
            allowed: false,
            reason: `Exporting ${arg.split("=")[0]} to bypass hooks is blocked by repo policy.`,
          };
        }
      }
      continue;
    }

    // Recurse into `sh -c "..."` / `bash -lc "..."`.
    if (SHELL_WRAPPERS.has(executable)) {
      for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === "-c" || /^-[A-Za-z]*c[A-Za-z]*$/.test(arg)) {
          const nested = args[i + 1];
          if (nested) {
            const nestedResult = evaluateVcsCommand(nested);
            if (!nestedResult.allowed) return nestedResult;
          }
          break;
        }
      }
      continue;
    }

    // Block `lefthook uninstall` (or `bunx lefthook uninstall`).
    if (executable === "lefthook" && args[0] === "uninstall") {
      return {
        allowed: false,
        reason: "Uninstalling Lefthook hooks is blocked by repo policy.",
      };
    }
    if (
      (executable === "bunx" ||
        executable === "npx" ||
        executable === "pnpm") &&
      args.includes("lefthook") &&
      args.includes("uninstall")
    ) {
      return {
        allowed: false,
        reason: "Uninstalling Lefthook hooks is blocked by repo policy.",
      };
    }

    // Block direct mutation of `.git/hooks`.
    for (const token of rawSegment) {
      if (
        /(^|\/)\.git\/hooks(\/|$)/.test(token) &&
        !["ls", "cat", "head", "tail", "stat", "test", "readlink"].includes(
          executable
        )
      ) {
        return {
          allowed: false,
          reason: "Modifying .git/hooks directly is blocked by repo policy.",
        };
      }
    }

    if (executable !== "git") continue;

    // Parse git global options before the subcommand.
    let subIdx = 0;
    while (subIdx < args.length) {
      const arg = args[subIdx];
      if (arg === "-c" || arg === "--config-env") {
        const configVal = args[subIdx + 1] ?? "";
        if (/^core\.hookspath=/i.test(configVal)) {
          return {
            allowed: false,
            reason: "Overriding core.hooksPath is blocked by repo policy.",
          };
        }
        subIdx += 2;
        continue;
      }
      if (/^-c\s*core\.hookspath=/i.test(arg)) {
        return {
          allowed: false,
          reason: "Overriding core.hooksPath is blocked by repo policy.",
        };
      }
      if (
        arg === "-C" ||
        arg === "--git-dir" ||
        arg === "--work-tree" ||
        arg === "--namespace"
      ) {
        subIdx += 2;
        continue;
      }
      if (arg.startsWith("-")) {
        subIdx++;
        continue;
      }
      break;
    }

    const subcommand = args[subIdx];
    const subArgs = args.slice(subIdx + 1);

    if (
      subcommand === "config" &&
      subArgs.some((arg) => /^core\.hookspath$/i.test(arg)) &&
      subArgs.some(
        (arg) => !arg.startsWith("-") && !/^core\.hookspath$/i.test(arg)
      )
    ) {
      return {
        allowed: false,
        reason: "Changing git config core.hooksPath is blocked by repo policy.",
      };
    }

    const skipValueFlags = new Set([
      "-m",
      "--message",
      "-F",
      "--file",
      "-c",
      "-C",
      "--author",
      "--date",
      "--fixup",
      "--squash",
      "-t",
      "--template",
      "--trailer",
      "-S",
      "--gpg-sign",
      "-u",
      "--untracked-files",
      "--cleanup",
      "-o",
      "--push-option",
    ]);

    for (let i = 0; i < subArgs.length; i++) {
      const arg = subArgs[i];
      if (arg === "--") break;
      if (skipValueFlags.has(arg)) {
        i++;
        continue;
      }
      if (
        arg.startsWith("--message=") ||
        (arg.startsWith("-m") &&
          arg.length > 2 &&
          !arg.startsWith("--") &&
          !/^-[A-Za-z]*n/.test(arg))
      ) {
        continue;
      }
      // --no-verify and unambiguous prefixes (--no-verif, --no-ver, --no-v, etc.)
      if (/^--no-v(e(r(i(f(y)?)?)?)?)?$/.test(arg)) {
        return {
          allowed: false,
          reason: `git ${subcommand} --no-verify is blocked by repo policy. Fix the hook failure instead.`,
        };
      }
      // Short flag `-n` or clustered short flags like `-nm` / `-an` on commit/merge/cherry-pick/am.
      if (
        (subcommand === "commit" ||
          subcommand === "merge" ||
          subcommand === "cherry-pick" ||
          subcommand === "am") &&
        /^-[A-Za-z]+$/.test(arg)
      ) {
        // Stop inspecting a short-flag cluster at `m` because anything after `-m` is the message text.
        const flagsBeforeMessage = arg.slice(1).split("m")[0] ?? "";
        if (flagsBeforeMessage.includes("n")) {
          return {
            allowed: false,
            reason: `git ${subcommand} -n (--no-verify) is blocked by repo policy. Fix the hook failure instead.`,
          };
        }
      }
    }
  }

  return { allowed: true };
}
