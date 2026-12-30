import { mkdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";

import type { WorkerBindingsEnv } from "../src/effect-ui/worker-env.ts";
import { isStoredArtworkKey } from "../src/shared/lib/artwork-ref.ts";
import { applyAllD1Migrations, startD1Miniflare } from "../tests/support/d1.ts";
import { seedLocalDevDatabase } from "../tests/support/local-dev-seed.ts";

export const LOCAL_DEV_STATE_DIR = resolve(process.cwd(), ".wrangler/state");
export const LOCAL_DEV_FEATURED_EVENT_ID =
  "00000000-0000-4000-8000-000000000001";

async function hasEventsTable(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'events'"
    )
    .first<{ name: string }>();
  return row?.name === "events";
}

export type LocalDevBindingsOptions = {
  readonly stateDir?: string;
  readonly reset?: boolean;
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
  const d1Dir = join(stateDir, "local-dev-d1");
  const artworkDir = join(stateDir, "local-dev-artwork");

  if (reset) {
    await rm(d1Dir, { recursive: true, force: true });
    await rm(artworkDir, { recursive: true, force: true });
  }
  await mkdir(d1Dir, { recursive: true });
  await mkdir(artworkDir, { recursive: true });

  const mf = await startD1Miniflare(d1Dir);
  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    await mf.dispose();
  };

  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    if (!(await hasEventsTable(db))) {
      await applyAllD1Migrations(db);
    }
    const stats = await seedLocalDevDatabase(db, artworkDir, reset);
    const env: WorkerBindingsEnv = {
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

    return { env, db, stats, dispose };
  } catch (error) {
    await dispose().catch(() => undefined);
    throw error;
  }
}
