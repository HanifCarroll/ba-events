import { execFile } from "node:child_process";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve, join } from "node:path";

/** Operator boundary. All publishing goes through revision-checked intake plans. */
import { Effect } from "effect";

import {
  intakeApi,
  remoteCollection,
  type IntakeApi,
} from "../src/features/import/intake/client.ts";
import {
  collectInstagramEffect,
  type ApifyRequest,
} from "../src/features/import/intake/collection.ts";
import {
  decodeReview,
  decodeSource,
} from "../src/features/import/intake/operations.ts";
import { decodeVenueRequest } from "../src/features/import/intake/venues.ts";
const HELP = `Instagram event intake
  preflight                    Read configuration readiness; no paid or catalog writes
  sources                      List the qualified watchlist
  source <file.json>            Store a qualified source (new discoveries should be disabled)
  collect                      Start or resume today's capped Apify collection
  triage [--limit N]           Conservative caption-first pre-filter for obvious non-events/recaps
  pending                      List unreviewed observations and media metadata
  export [--limit N] [--exclude-file P] [--ids-file P] [--out P]
                               Save pending evidence privately for image inspection (reuses cached files)
  candidates                   List saved candidate revisions
  held                         List future unpublished candidates grouped by venue, with hold reasons
  lookup <name>                Find venues and catalog events by name
  venue <file.json>             Find or create a Buenos Aires venue from sourced name, address and evidence
  submit <file.json>            Validate and save a structured candidate revision
  preview <candidate-uuid>      Save a proposed create/update/link/held plan
  commit <plan-uuid>            Publish the prepared plan and return its durable receipt
  review <file.json>            Record a completed post review with its disposition

Read docs/instagram-intake.md before operating. No schema, deployment or budget-changing commands are exposed.`;

const APIFY_CLI = ["bunx", "--package", "apify-cli@1.10.0", "apify"];
type CliResult = { ok: true; stdout: string } | { ok: false; stderr: string };

// CLI authentication stays in the existing Apify login. No token or Actor input is put on the command line.
function runApify(
  [command, ...args]: string[],
  body?: string
): Promise<CliResult> {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      {
        env: { ...process.env, APIFY_CLI_DISABLE_TELEMETRY: "1" },
        timeout: 90000,
        maxBuffer: 100 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        resolve(error ? { ok: false, stderr } : { ok: true, stdout });
      }
    );
    child.stdin?.on("error", () => {}); // execFile reports the result if the child exits without reading stdin.
    child.stdin?.end(body);
  });
}

export function apifyRequest(
  cli = process.env.APIFY_CLI_PATH,
  run = runApify
): ApifyRequest {
  let command = cli ? [cli] : APIFY_CLI;
  return async (method, path, params, body) => {
    const args = ["api", method, path];
    if (params) args.push("-p", JSON.stringify(params));
    if (body) args.push("-d", "-");
    let result = await run(
      [...command, ...args],
      body ? JSON.stringify(body) : undefined
    );
    // Bare `bunx apify-cli@…` wrappers can select the package's Actor runtime binary instead of `apify`.
    // Collection checks limits or reads run status before any POST; never replay an Actor start.
    if (
      method === "GET" &&
      command !== APIFY_CLI &&
      !result.ok &&
      /^Error: Command api not found\s*$/m.test(result.stderr)
    ) {
      command = APIFY_CLI;
      result = await run([...command, ...args]);
    }
    const failure = () =>
      new Error(
        `Apify ${method} request failed; check CLI login and run history without displaying credentials`
      );
    if (!result.ok) throw failure();
    try {
      return JSON.parse(result.stdout) as unknown;
    } catch {
      throw failure();
    }
  };
}

function api(): IntakeApi {
  const url = process.env.INTAKE_API_URL,
    token = process.env.INTAKE_API_TOKEN;
  if (!url || !token)
    throw new Error("Set both INTAKE_API_URL and INTAKE_API_TOKEN");
  return intakeApi(url, token);
}
const readJson = async (path: string) =>
  JSON.parse(await readFile(path, "utf8")) as unknown;
const workFolder = () =>
  resolve(
    process.env.INTAKE_WORK_DIR ??
      join(homedir(), "Library/Application Support/BA Events/Instagram Intake")
  );

const EXPORT_CONCURRENCY = 8;

type ExportOptions = {
  limit?: number | undefined;
  excludeIds?: ReadonlySet<string> | undefined;
  includeIds?: ReadonlySet<string> | undefined;
  outPath?: string | undefined;
};

async function readIdFile(filePath: string): Promise<Set<string>> {
  try {
    const text = await readFile(filePath, "utf8");
    return new Set(
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    );
  } catch {
    return new Set();
  }
}

export function parseExportArgs(rest: readonly string[]): {
  limit?: number;
  excludeFile?: string;
  idsFile?: string;
  outPath?: string;
} {
  const out: {
    limit?: number;
    excludeFile?: string;
    idsFile?: string;
    outPath?: string;
  } = {};
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === "--limit" && value) {
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < 1)
        throw new Error("--limit must be a positive integer");
      out.limit = parsed;
      i++;
    } else if (flag === "--exclude-file" && value) {
      out.excludeFile = value;
      i++;
    } else if (flag === "--ids-file" && value) {
      out.idsFile = value;
      i++;
    } else if (flag === "--out" && value) {
      out.outPath = value;
      i++;
    } else throw new Error(`Unknown export option: ${flag}`);
  }
  return out;
}

/** Writes pending evidence privately for image inspection, skipping content-addressed files already cached on disk. */
export async function exportPending(
  records: Array<
    Record<string, unknown> & { media: Array<Record<string, unknown>> }
  >,
  download: (key: string) => Promise<Uint8Array>,
  options: ExportOptions = {}
) {
  const folder = workFolder();
  if (folder === process.cwd() || folder.startsWith(process.cwd() + "/"))
    throw new Error("Evidence must be saved outside the repository");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  let selected = records;
  if (options.includeIds)
    selected = selected.filter((record) =>
      options.includeIds!.has(String(record.id))
    );
  if (options.excludeIds?.size)
    selected = selected.filter(
      (record) => !options.excludeIds!.has(String(record.id))
    );
  if (options.limit !== undefined) selected = selected.slice(0, options.limit);

  const uniqueKeys = new Set<string>();
  for (const record of selected) {
    for (const image of record.media) {
      const key = image.object_key as string;
      if (!/^[0-9a-f]{64}\.(jpg|png|webp)$/.test(key))
        throw new Error("Invalid retained media key");
      uniqueKeys.add(key);
    }
  }

  let downloaded = 0;
  let cached = 0;
  const keys = [...uniqueKeys];
  const queue = keys.slice();
  const workers = Array.from(
    { length: Math.min(EXPORT_CONCURRENCY, queue.length) },
    async () => {
      for (;;) {
        const key = queue.shift();
        if (!key) break;
        const target = join(folder, key);
        const exists = await stat(target).then(
          (info) => info.isFile() && info.size > 0,
          () => false
        );
        if (exists) {
          cached++;
          continue;
        }
        const bytes = await download(key);
        const tmp = `${target}.tmp.${process.pid}.${Math.random().toString(16).slice(2)}`;
        await writeFile(tmp, bytes, { mode: 0o600 });
        await rename(tmp, target);
        downloaded++;
      }
    }
  );
  await Promise.all(workers);

  const saved = selected.map((record) => ({
    ...record,
    media: record.media.map((image) => ({
      ...image,
      path: join(folder, image.object_key as string),
    })),
  }));
  const path = options.outPath
    ? resolve(options.outPath)
    : join(folder, "pending.json");
  if (path === process.cwd() || path.startsWith(process.cwd() + "/"))
    throw new Error("Evidence must be saved outside the repository");
  const tmpJson = `${path}.tmp.${process.pid}`;
  await writeFile(tmpJson, JSON.stringify(saved, null, 2) + "\n", {
    mode: 0o600,
  });
  await rename(tmpJson, path);
  return { path, observations: saved.length, downloaded, cached };
}

/** API mode: the same commands and output, through `/intake/*` on baeventos-jobs. Inputs are decoded again server-side. */
async function viaApi(
  remote: IntakeApi,
  command: string,
  rest: readonly string[]
): Promise<unknown> {
  const input = rest[0];
  switch (command) {
    case "preflight":
    case "candidates":
    case "held":
    case "pending":
      return remote.call(command);
    case "sources":
      return remote.call("sources/list");
    case "source":
      return remote.call(
        "source",
        await Effect.runPromise(decodeSource(await readJson(input!)))
      );
    case "collect":
      return Effect.runPromise(
        collectInstagramEffect(remoteCollection(remote), apifyRequest())
      );
    case "triage": {
      let limit: number | undefined;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "--limit" && rest[i + 1]) {
          limit = Number(rest[i + 1]);
          i++;
          if (!Number.isInteger(limit) || limit < 1)
            throw new Error("--limit must be a positive integer");
        } else throw new Error(`Unknown triage option: ${rest[i]}`);
      }
      if (limit !== undefined) return remote.call("triage", { limit });
      // Without --limit, drain all pending observations in bounded server pages using the cursor.
      type Page = {
        evaluated: number;
        skipped: number;
        kept: number;
        bypassed_guardrail: number;
        errors: number;
        by_category: Record<string, number>;
        skipped_ids: string[];
        next_cursor: { observed_at: string; id: string } | null;
      };
      const total: Omit<Page, "next_cursor"> = {
        evaluated: 0,
        skipped: 0,
        kept: 0,
        bypassed_guardrail: 0,
        errors: 0,
        by_category: {},
        skipped_ids: [],
      };
      let after: { observed_at: string; id: string } | undefined;
      for (let page = 0; page < 20; page++) {
        const res = await remote.call<Page>(
          "triage",
          after ? { limit: 50, after } : { limit: 50 }
        );
        total.evaluated += res.evaluated;
        total.skipped += res.skipped;
        total.kept += res.kept;
        total.bypassed_guardrail += res.bypassed_guardrail;
        total.errors += res.errors;
        total.skipped_ids.push(...res.skipped_ids);
        for (const [k, v] of Object.entries(res.by_category))
          total.by_category[k] = (total.by_category[k] ?? 0) + v;
        if (!res.next_cursor) break;
        after = res.next_cursor;
      }
      return total;
    }
    case "export": {
      const parsed = parseExportArgs(rest);
      const [excludeIds, includeIds, records] = await Promise.all([
        parsed.excludeFile
          ? readIdFile(parsed.excludeFile)
          : Promise.resolve(undefined),
        parsed.idsFile
          ? readIdFile(parsed.idsFile)
          : Promise.resolve(undefined),
        remote.call<
          Array<
            Record<string, unknown> & { media: Array<Record<string, unknown>> }
          >
        >("pending"),
      ]);
      return exportPending(records, (key) => remote.getMedia(key), {
        limit: parsed.limit,
        excludeIds,
        includeIds,
        outPath: parsed.outPath,
      });
    }
    case "venue": {
      let request;
      try {
        request = decodeVenueRequest(await readJson(input!));
      } catch (error) {
        throw new Error(
          `Invalid venue request: ${error instanceof Error ? error.message : "see docs/instagram-intake.md"}`,
          { cause: error }
        );
      }
      return remote.call("venue", request);
    }
    case "lookup":
      return remote.call("lookup", { name: input ?? "" });
    case "submit":
      return remote.call("submit", await readJson(input!));
    case "preview":
      return remote.call("preview", { id: input });
    case "commit":
      return remote.call("commit", { id: input });
    case "review":
      return remote.call(
        "review",
        await Effect.runPromise(decodeReview(await readJson(input!)))
      );
    default:
      throw new Error("Unknown command. Use --help");
  }
}

export async function main(args: string[]) {
  const [command, ...rest] = args;
  if (!command || command === "--help") {
    console.log(HELP);
    return;
  }
  const unfinished = () => {
    console.error(
      `Instagram intake ${command} did not finish before the event loop emptied`
    );
    process.exitCode = 1;
  };
  process.once("beforeExit", unfinished);
  try {
    console.log(JSON.stringify(await viaApi(api(), command, rest), null, 2));
  } finally {
    process.off("beforeExit", unfinished);
  }
}

if (import.meta.main)
  main(process.argv.slice(2)).catch((error) => {
    const message = error instanceof Error ? error.message : "Intake failed";
    console.error(
      message.replace(
        /apify_api_[\w-]+|sb_secret_[\w-]+|sk-[\w-]+/g,
        "[REDACTED]"
      )
    );
    process.exitCode = 1;
  });
