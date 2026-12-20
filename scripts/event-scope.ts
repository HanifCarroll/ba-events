import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { createOpenAI } from "@ai-sdk/openai";
import type { D1Database } from "@cloudflare/workers-types";
import { getPlatformProxy } from "wrangler";

import {
  processScopeBatch,
  readScopePage,
  scopeDayStart,
  type ScopeReportRow,
  type ScopeRow,
} from "../src/features/events/scope/catalog.ts";
import {
  requestScopeJudgments,
  SCOPE_BATCH_SIZE,
  SCOPE_MODEL,
  SCOPE_VERSION,
} from "../src/features/events/scope/judge.ts";
import { stageResources } from "../src/shared/config/cloudflare-resources.ts";

const { values } = parseArgs({
  options: {
    staging: { type: "boolean" },
    production: { type: "boolean" },
    "dry-run": { type: "boolean" },
    "guided-visits": { type: "boolean" },
    apply: { type: "boolean" },
    report: { type: "string" },
    limit: { type: "string" },
  },
});
const guidedVisits = values["guided-visits"] === true;
const listCandidates = guidedVisits && !values["dry-run"] && !values.apply;
if (
  Boolean(values.staging) === Boolean(values.production) ||
  (!listCandidates && Boolean(values["dry-run"]) === Boolean(values.apply)) ||
  !values.report
) {
  throw new Error(
    "Usage: node scripts/event-scope.ts (--staging|--production) (--dry-run|--apply|--guided-visits) --report new-report.json [--limit 60]. Add --guided-visits to target likely visits; by itself it only lists candidates."
  );
}
if (values.apply && process.env.DB_READ_ONLY === "1")
  throw new Error("Refusing scope writes while DB_READ_ONLY is set");
const limit =
  values.limit === undefined
    ? guidedVisits
      ? 60
      : Infinity
    : Number(values.limit);
if (values.limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
  throw new Error("--limit must be a positive integer");
const key = process.env.SCOPE_OPENAI_API_KEY;
if (!listCandidates && !key)
  throw new Error(
    "Set SCOPE_OPENAI_API_KEY for the chosen environment. The CLI never loads the app .env."
  );

const resources = stageResources(values.staging ? "staging" : "production");
const database = resources.d1.name;
const request =
  !listCandidates && key
    ? requestScopeJudgments(createOpenAI({ apiKey: key }).chat(SCOPE_MODEL))
    : undefined;
const from = scopeDayStart(new Date());
const mode = values.apply ? "apply" : listCandidates ? "candidates" : "dry-run";
const report: (ScopeReportRow & { starts_at?: string })[] = [];
let failed = 0;
let applied = 0;
let complete = false;
let after: Pick<ScopeRow, "starts_at" | "id"> | undefined;

// Reserve a fresh private file before classifications or writes so reruns cannot clobber a previous review.
const file = await open(values.report, "wx", 0o600);
try {
  const dir = await mkdtemp(join(tmpdir(), "ba-event-scope-"));
  try {
    const configPath = join(dir, "wrangler.json");
    await writeFile(
      configPath,
      JSON.stringify({
        name: "ba-event-scope",
        compatibility_date: resources.compatibilityDate,
        account_id: resources.accountId,
        d1_databases: [
          {
            binding: resources.d1.binding,
            database_name: resources.d1.name,
            database_id: resources.d1.id,
            remote: true,
          },
        ],
      }),
      { mode: 0o600 }
    );
    const proxy = await getPlatformProxy<{ DB: D1Database }>({
      configPath,
      persist: false,
      envFiles: [],
    });
    try {
      while (report.length < limit) {
        const rows = await readScopePage(
          proxy.env.DB,
          from,
          Math.min(SCOPE_BATCH_SIZE, limit - report.length),
          { after, guidedVisitsOnly: guidedVisits }
        );
        if (!rows.length) break;
        after = rows.at(-1);
        if (!request) {
          report.push(
            ...rows.map(({ id, name, venue, source, starts_at, scope }) => ({
              id,
              name,
              venue,
              source,
              starts_at,
              scope,
              kind: "talk" as const,
              reason: "Possible guided visit; not rejudged.",
            }))
          );
          continue;
        }
        const batch = await processScopeBatch(proxy.env.DB, rows, {
          request,
          apply: values.apply === true,
        });
        report.push(...batch.report);
        failed += batch.failed;
        applied += batch.applied;
      }
      complete = true;
    } finally {
      await proxy.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
} finally {
  const counts = {
    selected: report.length,
    failed,
    applied,
    skipped: values.apply ? report.length - failed - applied : 0,
  };
  try {
    await file.writeFile(
      `${JSON.stringify({ database, from, version: SCOPE_VERSION, mode, complete, counts, events: report }, null, 2)}\n`
    );
  } finally {
    await file.close();
  }
  if (listCandidates)
    console.table(report, ["id", "name", "starts_at", "venue"]);
  console.log(`[event-scope] ${database} ${mode}`, counts);
}
if (failed) process.exitCode = 1;
