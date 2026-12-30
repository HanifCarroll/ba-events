import childProcess, { type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";

import type {
  D1Database,
  D1PreparedStatement,
} from "@cloudflare/workers-types";
import { Miniflare, type MiniflareOptions } from "miniflare";

const root = join(import.meta.dirname, "../..");

type D1TestConfig = {
  readonly name: string;
  readonly compatibility_date: string;
  readonly d1_databases: ReadonlyArray<{ readonly database_id: string }>;
};

function loadD1TestConfig(): D1TestConfig {
  const raw = readFileSync(
    join(root, "tests/support/wrangler.d1-test.jsonc"),
    "utf8"
  ).replace(/^\s*\/\/.*$/gm, "");
  return JSON.parse(raw) as D1TestConfig;
}

const d1TestConfig = loadD1TestConfig();
const TEST_WORKER_NAME = d1TestConfig.name;
const D1_COMPATIBILITY_DATE = d1TestConfig.compatibility_date;
const TEST_DB_ID = d1TestConfig.d1_databases[0]!.database_id;

let splitSqlQueryPromise: Promise<(sql: string) => string[]> | undefined;

function loadSplitSqlQuery(): Promise<(sql: string) => string[]> {
  splitSqlQueryPromise ??= import("wrangler").then(
    (mod) => mod.unstable_splitSqlQuery
  );
  return splitSqlQueryPromise;
}

/** Exercise the SQL backstop directly, independent of application write policy. */
export const withTestIntakeContext = (
  db: D1Database,
  statements: D1PreparedStatement[]
) =>
  db.batch([
    db.prepare("INSERT INTO write_context (intake_commit) VALUES (1)"),
    ...statements,
    db.prepare("DELETE FROM write_context"),
  ]);

/** How long one Miniflare start or failed-start disposal may take before retrying. */
const START_TIMEOUT_MS = 20_000;
const DISPOSE_TIMEOUT_MS = 1_000;
const START_ATTEMPTS = 3;

let bunStartTail: Promise<void> = Promise.resolve();

function withBunStartLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = bunStartTail.then(fn, fn);
  bunStartTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

const D1_ATTEMPT_ENV_KEY = "BA_D1_MINIFLARE_ATTEMPT";

type TrackedAttempt = {
  readonly children: Set<ChildProcess>;
  settled: boolean;
  readonly onBrokenPipe: (error: unknown) => void;
};

const trackedAttempts = new Map<string, TrackedAttempt>();
const interceptedChildren = new WeakSet<ChildProcess>();
let installedSpawnWrapper: typeof childProcess.spawn | undefined;
let previousSpawn: typeof childProcess.spawn | undefined;

function forceKillChild(child: ChildProcess) {
  if (child.stdin && !child.stdin.destroyed) {
    try {
      child.stdin.destroy(new Error("Miniflare startup aborted"));
    } catch {
      // Ignore already-closed stdin.
    }
  }
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill("SIGKILL");
  } catch {
    // Process may have exited between the check and signal delivery.
  }
}

function getTrackedAttempt(
  args: Parameters<typeof childProcess.spawn>
): TrackedAttempt | undefined {
  const spawnArgs = Array.isArray(args[1]) ? args[1] : undefined;
  if (!spawnArgs?.includes("--control-fd=3")) {
    return undefined;
  }
  const options = (Array.isArray(args[1]) ? args[2] : args[1]) as
    | childProcess.SpawnOptions
    | undefined;
  const token = options?.env?.[D1_ATTEMPT_ENV_KEY];
  return typeof token === "string" ? trackedAttempts.get(token) : undefined;
}

/**
 * Bun 1.3.14 sometimes fails to open a child's extra stdio pipe (`connect ENOENT` on fd 3; about 1 spawn in 10 in a
 * plain `bun` loop). Miniflare reads workerd's ready signal from fd 3 and has no listener for that error, so
 * Bun-based fuzzing and local diagnostics still need this. Keep a reference-counted spawn hook installed until every
 * tracked attempt (including any whose bounded disposal is still pending) settles, matching only `workerd` processes
 * tagged with that attempt's `BA_D1_MINIFLARE_ATTEMPT` token and `--control-fd=3`. The Node test runner does not need this.
 */
function registerAttempt(token: string, attempt: TrackedAttempt) {
  trackedAttempts.set(token, attempt);
  if (childProcess.spawn === installedSpawnWrapper) return;
  const baseSpawn = childProcess.spawn;
  previousSpawn = baseSpawn;
  const wrapper = ((...args: Parameters<typeof baseSpawn>) => {
    const child = baseSpawn(...args) as ChildProcess;
    if (interceptedChildren.has(child)) {
      return child;
    }
    const record = getTrackedAttempt(args);
    if (!record) {
      return child;
    }
    interceptedChildren.add(child);
    // Miniflare may still be writing config when a timeout or broken pipe kills the child; ignore expected EPIPE.
    child.stdin?.on("error", () => undefined);
    const control = child.stdio[3] as Readable | null | undefined;
    if (record.settled) {
      control?.on("error", () => undefined);
      forceKillChild(child);
      return child;
    }
    record.children.add(child);
    control?.on("error", (error: unknown) => {
      forceKillChild(child);
      record.onBrokenPipe(error);
    });
    return child;
  }) as typeof baseSpawn;
  installedSpawnWrapper = wrapper;
  childProcess.spawn = wrapper;
}

function releaseAttempt(token: string) {
  trackedAttempts.delete(token);
  if (trackedAttempts.size > 0 || !installedSpawnWrapper) return;
  if (childProcess.spawn === installedSpawnWrapper && previousSpawn) {
    childProcess.spawn = previousSpawn;
  }
  installedSpawnWrapper = undefined;
  previousSpawn = undefined;
}

async function disposeWithTimeout(
  mf: Miniflare,
  timeoutMs: number,
  onDisposeSettled?: () => Promise<void> | void
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const disposePromise = mf
    .dispose()
    .catch(() => undefined)
    .then(async () => {
      if (!onDisposeSettled) return;
      try {
        await onDisposeSettled();
      } catch {
        // Ignore cleanup errors during bounded disposal.
      }
    });
  const bounded = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([disposePromise, bounded]).finally(() =>
    clearTimeout(timer)
  );
}

export function createD1MiniflareOptions(
  persistDir?: string,
  attemptToken?: string
): MiniflareOptions {
  return {
    logRequests: false,
    telemetry: { enabled: false },
    ...(attemptToken
      ? { unsafeRuntimeEnv: { [D1_ATTEMPT_ENV_KEY]: attemptToken } }
      : {}),
    ...(persistDir ? { resourcePersistencePath: persistDir } : {}),
    workers: [
      {
        config: {
          type: "worker",
          name: TEST_WORKER_NAME,
          compatibilityDate: D1_COMPATIBILITY_DATE,
          manifest: {
            mainModule: "index.mjs",
            modulesRoot: persistDir ?? root,
            modules: {
              "index.mjs": {
                type: "esm",
                contents:
                  'export default { fetch() { return new Response("ok"); } }',
              },
            },
          },
          env: {
            DB: { type: "d1", id: TEST_DB_ID },
          },
        },
      },
    ],
  };
}

async function verifyMiniflareReady(mf: Miniflare): Promise<D1Database> {
  await mf.ready;
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await db.prepare("SELECT 1").first();
  return db;
}

type AttemptResources = {
  readonly persistDir?: string;
  readonly cleanup?: () => Promise<void>;
};

export type StartD1Options = {
  readonly create?: (persistDir?: string, attemptToken?: string) => Miniflare;
  readonly verify?: (mf: Miniflare) => Promise<D1Database>;
  readonly timeoutMs?: number;
  readonly disposeTimeoutMs?: number;
  readonly maxAttempts?: number;
};

/**
 * Starts and verifies a Miniflare D1 instance with bounded retries on Bun.
 * Retains the Miniflare handle immediately, kills stalled child processes, and
 * bounds disposal so timeout or broken-pipe failures clean up without hanging.
 */
export async function startD1WithRetries(
  prepareAttempt: () => Promise<AttemptResources>,
  options: StartD1Options = {}
): Promise<{ mf: Miniflare; db: D1Database; cleanup: () => Promise<void> }> {
  const create =
    options.create ??
    ((persistDir?: string, attemptToken?: string) =>
      new Miniflare(createD1MiniflareOptions(persistDir, attemptToken)));
  const verify = options.verify ?? verifyMiniflareReady;
  const timeoutMs = options.timeoutMs ?? START_TIMEOUT_MS;
  const disposeTimeoutMs = options.disposeTimeoutMs ?? DISPOSE_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? START_ATTEMPTS;

  if (!("Bun" in globalThis)) {
    const attempt = await prepareAttempt();
    let mf: Miniflare | undefined;
    try {
      mf = create(attempt.persistDir);
      const db = await verify(mf);
      return {
        mf,
        db,
        cleanup: async () => {
          await attempt.cleanup?.();
        },
      };
    } catch (error) {
      if (mf) await disposeWithTimeout(mf, disposeTimeoutMs, attempt.cleanup);
      await attempt.cleanup?.().catch(() => undefined);
      throw error;
    }
  }

  return withBunStartLock(async () => {
    let brokenPipes = 0;

    const runAttempt = async (): Promise<
      | {
          ok: true;
          mf: Miniflare;
          db: D1Database;
          cleanup: () => Promise<void>;
        }
      | { ok: false; error: unknown }
    > => {
      const attempt = await prepareAttempt();
      const attemptToken = randomUUID();
      const attemptChildren = new Set<ChildProcess>();
      let mf: Miniflare | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let releaseDeferredToDispose = false;
      let rejectBrokenPipe: (error: Error) => void = () => undefined;
      const attemptRecord: TrackedAttempt = {
        children: attemptChildren,
        settled: false,
        onBrokenPipe: (error) => {
          brokenPipes++;
          if (!attemptRecord.settled) {
            rejectBrokenPipe(
              error instanceof Error ? error : new Error(String(error))
            );
          }
        },
      };
      const brokenPipe = new Promise<never>((_resolve, reject) => {
        rejectBrokenPipe = (error) => {
          if (!attemptRecord.settled) reject(error);
        };
      });
      // Prevent unhandled rejection if a broken pipe fires after another branch wins.
      brokenPipe.catch(() => undefined);
      const timedOut = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(`Miniflare startup timed out after ${timeoutMs}ms`)
            ),
          timeoutMs
        );
      });
      timedOut.catch(() => undefined);
      registerAttempt(attemptToken, attemptRecord);
      try {
        mf = create(attempt.persistDir, attemptToken);
        const init = verify(mf);
        init.catch(() => undefined);
        const db = await Promise.race([init, timedOut, brokenPipe]);
        attemptRecord.settled = true;
        return {
          ok: true,
          mf,
          db,
          cleanup: async () => {
            await attempt.cleanup?.();
          },
        };
      } catch (error) {
        attemptRecord.settled = true;
        for (const child of attemptChildren) {
          forceKillChild(child);
        }
        attemptChildren.clear();
        if (mf) {
          releaseDeferredToDispose = true;
          await disposeWithTimeout(mf, disposeTimeoutMs, async () => {
            releaseAttempt(attemptToken);
            await attempt.cleanup?.();
          });
        }
        await attempt.cleanup?.().catch(() => undefined);
        return { ok: false, error };
      } finally {
        attemptRecord.settled = true;
        attemptChildren.clear();
        clearTimeout(timer);
        if (!releaseDeferredToDispose) {
          releaseAttempt(attemptToken);
        }
      }
    };

    for (let attemptNumber = 1; ; attemptNumber++) {
      const outcome = await runAttempt();
      if (outcome.ok) {
        return {
          mf: outcome.mf,
          db: outcome.db,
          cleanup: outcome.cleanup,
        };
      }
      if (attemptNumber === maxAttempts) {
        throw new Error(
          `Miniflare did not start in ${maxAttempts} attempts (${brokenPipes} broken control pipes)`,
          { cause: outcome.error }
        );
      }
    }
  });
}

/** Retries a Bun startup that fails or never settles. */
export async function startD1Miniflare(
  persistDir?: string
): Promise<Miniflare> {
  const { mf } = await startD1WithRetries(async () =>
    persistDir ? { persistDir } : {}
  );
  return mf;
}

export async function applyAllD1Migrations(
  db: D1Database,
  through?: string,
  migrationsDir?: string
) {
  const dir = migrationsDir ?? join(root, "migrations");
  for (const file of (await readdir(dir))
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    if (through && file > through) break;
    await applyD1Migration(db, file, dir);
  }
}

/**
 * A fresh, empty Miniflare D1 database with every file in `migrations/` applied in order, the way
 * `wrangler d1 migrations apply` does. When Vitest's D1 `globalSetup` provides a pre-migrated template
 * directory and `through` is omitted, copies that SQLite state instead of replaying every migration.
 * Each template-backed Bun retry attempt gets its own copied directory so an abandoned start never
 * shares SQLite files; standalone callers without a template fall back to ephemeral SQLite and replay.
 */
export async function freshD1(
  through?: string
): Promise<{ db: D1Database; dispose: () => Promise<void> }> {
  const templateDir = process.env.BA_D1_TEMPLATE_PERSIST_DIR;
  const tempRoot = process.env.BA_D1_TMPDIR || tmpdir();
  if (!through && templateDir && existsSync(templateDir)) {
    const started = await startD1WithRetries(async () => {
      const tempDir = await mkdtemp(join(tempRoot, "ba-d1-"));
      try {
        await cp(templateDir, tempDir, { recursive: true });
      } catch (error) {
        await rm(tempDir, { recursive: true, force: true });
        throw error;
      }
      return {
        persistDir: tempDir,
        cleanup: () => rm(tempDir, { recursive: true, force: true }),
      };
    });
    let disposed = false;
    return {
      db: started.db,
      dispose: async () => {
        if (disposed) return;
        disposed = true;
        try {
          await started.mf.dispose();
        } finally {
          await started.cleanup();
        }
      },
    };
  }

  const started = await startD1WithRetries(async () => ({}));
  let disposed = false;
  try {
    await applyAllD1Migrations(started.db, through);
    return {
      db: started.db,
      dispose: async () => {
        if (disposed) return;
        disposed = true;
        await started.mf.dispose();
      },
    };
  } catch (error) {
    await started.mf.dispose().catch(() => undefined);
    throw error;
  }
}

export async function applyD1Migration(
  db: D1Database,
  file: string,
  migrationsDir?: string
) {
  const dir = migrationsDir ?? join(root, "migrations");
  const splitSqlQuery = await loadSplitSqlQuery();
  const statements = splitSqlQuery(await readFile(join(dir, file), "utf8"));
  await db.batch(statements.map((sql) => db.prepare(sql)));
}
