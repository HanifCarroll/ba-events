import { createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";

import type { WorkerBindingsEnv } from "../src/effect-ui/worker-env.ts";
import { isStoredArtworkKey } from "../src/shared/lib/artwork-ref.ts";
import { applyAllD1Migrations, startD1Miniflare } from "../tests/support/d1.ts";
import {
  buenosAiresDateString,
  repairMissingLocalDevArtwork,
  seedLocalDevDatabase,
} from "../tests/support/local-dev-seed.ts";

export const LOCAL_DEV_STATE_DIR = resolve(process.cwd(), ".wrangler/state");
export const LOCAL_DEV_FEATURED_EVENT_ID =
  "00000000-0000-4000-8000-000000000001";
const DEFAULT_MIGRATIONS_DIR = resolve(import.meta.dirname, "../migrations");
const STAMP_FILENAME = "local-dev-seed.json";

type SeedStamp = {
  readonly version: 1;
  readonly baDate: string;
  readonly migrationsHash: string;
  readonly artworkKeys: readonly string[];
};

async function computeMigrationsHash(migrationsDir: string): Promise<string> {
  const hash = createHash("sha256");
  const files = (await readdir(migrationsDir))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(await readFile(join(migrationsDir, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

async function readSeedStamp(stampPath: string): Promise<SeedStamp | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(stampPath, "utf8"));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("version" in parsed) ||
      parsed.version !== 1 ||
      !("baDate" in parsed) ||
      typeof parsed.baDate !== "string" ||
      !("migrationsHash" in parsed) ||
      typeof parsed.migrationsHash !== "string" ||
      !("artworkKeys" in parsed) ||
      !Array.isArray(parsed.artworkKeys) ||
      !parsed.artworkKeys.every((key) => typeof key === "string")
    ) {
      return null;
    }
    return {
      version: 1,
      baDate: parsed.baDate,
      migrationsHash: parsed.migrationsHash,
      artworkKeys: parsed.artworkKeys,
    };
  } catch {
    return null;
  }
}

async function writeSeedStamp(
  stampPath: string,
  stamp: SeedStamp
): Promise<void> {
  const tempPath = `${stampPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(stamp, null, 2)}\n`, "utf8");
  await rename(tempPath, stampPath);
}

async function hasEventsTable(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'events'"
    )
    .first<{ name: string }>();
  return row?.name === "events";
}

function makeEnv(db: D1Database, artworkDir: string): WorkerBindingsEnv {
  return {
    DB: db,
    ARTWORK: {
      async get(key: string) {
        if (!isStoredArtworkKey(key)) return null;
        try {
          const bytes = await readFile(join(artworkDir, key));
          return {
            body: new Response(bytes).body!,
            httpMetadata: { contentType: "image/png" },
          };
        } catch (error) {
          if (
            error &&
            typeof error === "object" &&
            "code" in error &&
            error.code === "ENOENT"
          ) {
            return null;
          }
          throw error;
        }
      },
    },
    EMAIL: {
      async send(message) {
        console.info(
          `[local-dev email] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`
        );
      },
    },
    AUTH_SECRET:
      process.env.AUTH_SECRET ||
      "ba-events-local-dev-secret-not-for-production",
    CANONICAL_HOST: "127.0.0.1",
    PUBLIC_POSTHOG_KEY: "",
    PUBLIC_POSTHOG_HOST: "https://analytics.invalid",
  };
}

function makeDisposableHandle(mf: { dispose: () => Promise<void> }) {
  let disposed = false;
  return async () => {
    if (disposed) return;
    disposed = true;
    await mf.dispose();
  };
}

export type LocalDevBindingsOptions = {
  readonly stateDir?: string;
  readonly reset?: boolean;
  readonly now?: Date;
  readonly migrationsDir?: string;
};

export type LocalDevBindings = {
  readonly env: WorkerBindingsEnv;
  readonly db: D1Database;
  readonly stats: {
    readonly events: number;
    readonly venues: number;
    readonly artworkFiles: number;
  };
  readonly dispose: () => Promise<void>;
};

export async function createLocalDevBindings(
  options: LocalDevBindingsOptions = {}
): Promise<LocalDevBindings> {
  const stateDir = options.stateDir ?? LOCAL_DEV_STATE_DIR;
  const reset = options.reset ?? false;
  const now = options.now ?? new Date();
  const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
  const d1Dir = join(stateDir, "local-dev-d1");
  const artworkDir = join(stateDir, "local-dev-artwork");
  const stampPath = join(stateDir, STAMP_FILENAME);

  const todayBaDate = buenosAiresDateString(now);
  const currentMigrationsHash = await computeMigrationsHash(migrationsDir);
  const existingStamp = reset ? null : await readSeedStamp(stampPath);

  let recreateReason: string | null = null;
  if (reset) {
    recreateReason = "explicit reset";
  } else if (!existingStamp) {
    recreateReason = "missing or incomplete seed stamp";
  } else if (existingStamp.migrationsHash !== currentMigrationsHash) {
    recreateReason = "migrations changed";
  } else if (existingStamp.baDate !== todayBaDate) {
    recreateReason = `seed date ${existingStamp.baDate} is behind ${todayBaDate}`;
  }

  if (!recreateReason && existingStamp) {
    await mkdir(d1Dir, { recursive: true });
    await mkdir(artworkDir, { recursive: true });
    const mf = await startD1Miniflare(d1Dir);
    const dispose = makeDisposableHandle(mf);
    try {
      const db = (await mf.getD1Database("DB")) as unknown as D1Database;
      const eventsTablePresent = await hasEventsTable(db);
      const eventsCount = eventsTablePresent
        ? Number(
            (
              await db
                .prepare("SELECT count(*) AS n FROM events")
                .first<{ n: number }>()
            )?.n ?? 0
          )
        : 0;
      if (eventsTablePresent && eventsCount > 0) {
        const venuesCount = Number(
          (
            await db
              .prepare("SELECT count(*) AS n FROM venues")
              .first<{ n: number }>()
          )?.n ?? 0
        );
        const repaired = await repairMissingLocalDevArtwork(
          artworkDir,
          existingStamp.artworkKeys
        );
        return {
          env: makeEnv(db, artworkDir),
          db,
          stats: {
            events: eventsCount,
            venues: venuesCount,
            artworkFiles: repaired,
          },
          dispose,
        };
      }
      await dispose();
      recreateReason = "local events table is missing or empty";
    } catch (error) {
      await dispose().catch(() => undefined);
      throw error;
    }
  }

  console.info(`[local-dev] recreating local D1 seed (${recreateReason}).`);
  await rm(stampPath, { force: true });
  await rm(d1Dir, { recursive: true, force: true });
  if (reset) {
    await rm(artworkDir, { recursive: true, force: true });
  }
  await mkdir(d1Dir, { recursive: true });
  await mkdir(artworkDir, { recursive: true });

  const mf = await startD1Miniflare(d1Dir);
  const dispose = makeDisposableHandle(mf);
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    await applyAllD1Migrations(db, undefined, migrationsDir);
    const seeded = await seedLocalDevDatabase(db, artworkDir, { reset, now });
    await writeSeedStamp(stampPath, {
      version: 1,
      baDate: todayBaDate,
      migrationsHash: currentMigrationsHash,
      artworkKeys: seeded.artworkKeys,
    });
    return {
      env: makeEnv(db, artworkDir),
      db,
      stats: {
        events: seeded.events,
        venues: seeded.venues,
        artworkFiles: seeded.artworkFiles,
      },
      dispose,
    };
  } catch (error) {
    await rm(stampPath, { force: true }).catch(() => undefined);
    await dispose().catch(() => undefined);
    throw error;
  }
}
