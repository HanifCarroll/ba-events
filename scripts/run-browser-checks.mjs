import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const CHECKS = [
  {
    name: "recovery",
    command: "bun",
    args: ["scripts/check-page-script-recovery-browser.mjs"],
    needsBuild: true,
  },
  {
    name: "event-agenda",
    command: "node",
    args: ["scripts/check-event-agenda-browser.mjs"],
    needsBuild: true,
  },
  {
    name: "agenda-start-date",
    command: "node",
    args: ["scripts/check-agenda-start-date-browser.mjs"],
    needsBuild: true,
  },
  {
    name: "chat-lifecycle",
    command: "bun",
    args: ["scripts/check-chat-lifecycle-browser.mjs"],
    needsBuild: false,
  },
];

function parseOnly(argv) {
  let only = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--only") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(
          "Usage: node scripts/run-browser-checks.mjs [--only recovery,event-agenda,agenda-start-date,chat-lifecycle]"
        );
      }
      only = value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      i++;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return only;
}

let only;
try {
  only = parseOnly(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
const selected = only
  ? CHECKS.filter((check) => only.includes(check.name))
  : CHECKS;

if (only) {
  const known = new Set(CHECKS.map((check) => check.name));
  const unknown = only.filter((name) => !known.has(name));
  if (unknown.length > 0 || selected.length === 0) {
    console.error(
      `Unknown browser check(s): ${unknown.join(", ")}. Valid: ${[...known].join(", ")}`
    );
    process.exit(1);
  }
}

if (
  selected.some((check) => check.needsBuild) &&
  !existsSync(resolve(process.cwd(), "dist/server/index.js"))
) {
  console.error(
    "Missing dist/server/index.js. Run `bun run build` before `bun run test:browser`."
  );
  process.exit(1);
}

function runCheck(check) {
  return new Promise((resolveRun) => {
    const started = Date.now();
    console.log(`\n=== Browser check: ${check.name} ===`);
    const child = spawn(check.command, check.args, {
      stdio: "inherit",
    });
    child.once("error", (error) => {
      console.error(`FAIL ${check.name}: ${error.message}`);
      resolveRun({ name: check.name, ok: false, ms: Date.now() - started });
    });
    child.once("exit", (code, signal) => {
      const ok = code === 0 && signal === null;
      const ms = Date.now() - started;
      if (!ok) {
        console.error(
          `FAIL ${check.name} (code=${code}, signal=${signal}, ${ms}ms)`
        );
      } else {
        console.log(`OK ${check.name} (${ms}ms)`);
      }
      resolveRun({ name: check.name, ok, ms });
    });
  });
}

const results = [];
for (const check of selected) {
  results.push(await runCheck(check));
}

const failed = results.filter((item) => !item.ok);
console.log(
  `\nBrowser checks: ${results.length - failed.length}/${results.length} passed.`
);
if (failed.length > 0) {
  process.exit(1);
}
