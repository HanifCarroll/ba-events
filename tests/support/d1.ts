import childProcess, { type ChildProcess } from "node:child_process";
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

/** How long one Miniflare start may take before it is abandoned and tried again. */
const START_TIMEOUT_MS = 20_000;
const START_ATTEMPTS = 3;

/**
 * Bun 1.3.14 sometimes fails to open a child's extra stdio pipe (`connect ENOENT` on fd 3; about 1 spawn in 10 in a
 * plain `bun` loop). Miniflare reads workerd's ready signal from fd 3 and has no listener for that error, so under
 * Bun-based fuzzing and local diagnostics still need this. While Miniflare starts, listen on fd 3 and kill a
 * workerd whose pipe failed, so the start fails at once and is retried. The Node test runner does not need this.
 */
function watchControlPipes(onBrokenPipe: () => void) {
  const spawn = childProcess.spawn;
  childProcess.spawn = ((...args: Parameters<typeof spawn>) => {
    const child = spawn(...args) as ChildProcess;
    const control = child.stdio[3] as Readable | null | undefined;
    control?.on("error", () => {
      onBrokenPipe();
      // Miniflare may still be writing the config; that start is abandoned, so its EPIPE is expected.
      child.stdin?.on("error", () => undefined);
      child.kill();
    });
    return child;
  }) as typeof spawn;
  return () => {
    childProcess.spawn = spawn;
  };
}

function createD1MiniflareOptions(persistDir?: string): MiniflareOptions {
  return {
    logRequests: false,
    telemetry: { enabled: false },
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

async function openMiniflare(persistDir?: string): Promise<Miniflare> {
  const mf = new Miniflare(createD1MiniflareOptions(persistDir));
  try {
    await mf.ready;
    return mf;
  } catch (error) {
    await mf.dispose().catch(() => undefined);
    throw error;
  }
}

type AttemptResources = {
  readonly persistDir?: string;
  readonly cleanup?: () => Promise<void>;
};

async function startWithRetries(
  prepareAttempt: () => Promise<AttemptResources>,
  open: (persistDir?: string) => Promise<Miniflare> = openMiniflare
): Promise<{ mf: Miniflare; cleanup: () => Promise<void> }> {
  if (!("Bun" in globalThis)) {
    const attempt = await prepareAttempt();
    try {
      const mf = await open(attempt.persistDir);
      return {
        mf,
        cleanup: async () => {
          await attempt.cleanup?.();
        },
      };
    } catch (error) {
      await attempt.cleanup?.().catch(() => undefined);
      throw error;
    }
  }
  let brokenPipes = 0;
  const restore = watchControlPipes(() => {
    brokenPipes++;
  });
  try {
    for (let attemptNumber = 1; ; attemptNumber++) {
      const attempt = await prepareAttempt();
      const start = open(attempt.persistDir);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), START_TIMEOUT_MS);
      });
      let failure: unknown;
      const mf = await Promise.race([start, timedOut])
        .catch((error: unknown) => {
          failure = error;
          return null;
        })
        .finally(() => clearTimeout(timer));
      if (mf) {
        return {
          mf,
          cleanup: async () => {
            await attempt.cleanup?.();
          },
        };
      }
      // If the abandoned start finishes after all, stop its workerd before cleaning its directory.
      void start
        .then(
          (late) => late.dispose(),
          () => undefined
        )
        .finally(() => {
          void attempt.cleanup?.().catch(() => undefined);
        });
      if (attemptNumber === START_ATTEMPTS) {
        throw new Error(
          `Miniflare did not start in ${START_ATTEMPTS} attempts (${brokenPipes} broken control pipes)`,
          { cause: failure }
        );
      }
    }
  } finally {
    restore();
  }
}

/** Retries a Bun startup that fails or never settles. */
export async function startD1Miniflare(
  persistDir?: string
): Promise<Miniflare> {
  const { mf } = await startWithRetries(async () =>
    persistDir ? { persistDir } : {}
  );
  return mf;
}

export async function applyAllD1Migrations(db: D1Database, through?: string) {
  const dir = join(root, "migrations");
  for (const file of (await readdir(dir))
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    if (through && file > through) break;
    await applyD1Migration(db, file);
  }
}

/**
 * A fresh, empty Miniflare D1 database with every file in `migrations/` applied in order, the way
 * `wrangler d1 migrations apply` does. When Vitest's D1 `globalSetup` provides a pre-migrated template
 * directory and `through` is omitted, copies that SQLite state instead of replaying every migration.
 * Each Bun retry attempt gets its own copied directory so an abandoned start never shares SQLite files.
 */
export async function freshD1(
  through?: string
): Promise<{ db: D1Database; dispose: () => Promise<void> }> {
  const templateDir = process.env.BA_D1_TEMPLATE_PERSIST_DIR;
  if (!through && templateDir && existsSync(templateDir)) {
    const started = await startWithRetries(async () => {
      const tempDir = await mkdtemp(join(tmpdir(), "ba-d1-"));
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
    try {
      const db = (await started.mf.getD1Database(
        "DB"
      )) as unknown as D1Database;
      return {
        db,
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
    } catch (error) {
      await started.mf.dispose().catch(() => undefined);
      await started.cleanup().catch(() => undefined);
      throw error;
    }
  }

  const mf = await startD1Miniflare();
  let disposed = false;
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    await applyAllD1Migrations(db, through);
    return {
      db,
      dispose: async () => {
        if (disposed) return;
        disposed = true;
        await mf.dispose();
      },
    };
  } catch (error) {
    await mf.dispose().catch(() => undefined);
    throw error;
  }
}

export async function applyD1Migration(db: D1Database, file: string) {
  const splitSqlQuery = await loadSplitSqlQuery();
  const statements = splitSqlQuery(
    await readFile(join(root, "migrations", file), "utf8")
  );
  await db.batch(statements.map((sql) => db.prepare(sql)));
}
