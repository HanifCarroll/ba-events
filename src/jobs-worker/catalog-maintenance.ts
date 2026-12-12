import type { D1Database, Vectorize } from "@cloudflare/workers-types";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { judgeScheduledScope } from "#features/events/scope/catalog.ts";
import { checkImminentEventLiveness } from "#features/import/core/event-liveness.ts";
import { enrichScheduledEventBackgrounds } from "#shared/lib/background/enrich-event.ts";
import { BA_TIMEZONE } from "#shared/lib/constants.ts";
import { boundD1Database } from "#shared/lib/db/d1.server.ts";
import { expireEvents } from "#shared/lib/db/event-write.ts";
import {
  boundVectorize,
  reconcileCatalog,
} from "#shared/lib/db/vector-sync.ts";

import type { CRON_TASKS } from "./schedule.ts";

export interface CatalogTaskEnv {
  DB?: unknown;
  VECTORIZE?: unknown;
  SERPER_API_KEY?: string;
  EXA_API_KEY?: string;
  TMDB_API_KEY?: string;
  GOOGLE_BOOKS_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  AI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
}

export function hasLlmKey(env: CatalogTaskEnv): boolean {
  return Boolean(
    (
      env.DEEPSEEK_API_KEY ??
      env.AI_API_KEY ??
      env.ANTHROPIC_API_KEY ??
      process.env.DEEPSEEK_API_KEY ??
      process.env.AI_API_KEY ??
      process.env.ANTHROPIC_API_KEY
    )?.trim()
  );
}

const HOUR = 3_600_000;
const DATE_ONLY = "(time_tba = 1 OR coalesce(is_all_day, 0) = 1)";

/** Hourly expiration: date-only events stay through their Buenos Aires start day.
 * The publisher-lock SQL backstop mirrors this rule; publisher-field-lock.test.ts checks parity.
 */
export async function markPastEvents(
  db: D1Database,
  vectors: Vectorize,
  now = new Date()
): Promise<{ marked: number; vectorsUpdated: number }> {
  const iso = (ms: number) => new Date(ms).toISOString();
  const today = formatInTimeZone(now, BA_TIMEZONE, "yyyy-MM-dd");
  const midnight = fromZonedTime(
    `${today}T00:00:00`,
    BA_TIMEZONE
  ).toISOString();
  return expireEvents(db, vectors, {
    sql: `status IN ('scheduled', 'pending_review') AND (
      (ends_at < ?1 AND (NOT ${DATE_ONLY} OR starts_at < ?4))
      OR (ends_at IS NULL AND NOT ${DATE_ONLY} AND starts_at < ?2)
      OR (ends_at IS NULL AND ${DATE_ONLY} AND starts_at < ?3))`,
    values: [
      now.toISOString(),
      iso(now.getTime() - 4 * HOUR),
      iso(now.getTime() - 28 * HOUR),
      midnight,
    ],
  });
}

/** Run the hourly expiration or nightly Vectorize reconcile only where D1 is bound. */
export async function runCatalogTask(
  task: (typeof CRON_TASKS)[keyof typeof CRON_TASKS],
  env: CatalogTaskEnv,
  options: {
    enrichBackgrounds?: typeof enrichScheduledEventBackgrounds;
    checkLiveness?: typeof checkImminentEventLiveness;
  } = {}
): Promise<unknown> {
  const db = boundD1Database(env);
  if (!db) return { skipped: "no D1 binding" };
  const vectors = boundVectorize(env);
  if (!vectors) throw new Error("The DB binding needs a VECTORIZE binding too");
  if (task === "mark-past-events") {
    const past = await markPastEvents(db, vectors);
    console.log("[mark-past-events]", past);
    const scope = await judgeScheduledScope(db);
    console.log("[event-scope]", scope);
    let background: unknown = { skipped: "no_llm_key" };
    if (options.enrichBackgrounds || hasLlmKey(env)) {
      try {
        const enrich =
          options.enrichBackgrounds ?? enrichScheduledEventBackgrounds;
        background = await enrich(db, vectors, {
          limit: 5,
          serperApiKey: env.SERPER_API_KEY,
          exaApiKey: env.EXA_API_KEY,
          tmdbApiKey: env.TMDB_API_KEY,
          googleBooksApiKey: env.GOOGLE_BOOKS_API_KEY,
          abortSignal: AbortSignal.timeout(45_000),
        });
        console.log("[event-background]", background);
      } catch (error) {
        console.warn("[event-background] bounded enrichment failed:", error);
        background = {
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
    let liveness: unknown = { skipped: "read_only" };
    try {
      const runLiveness = options.checkLiveness ?? checkImminentEventLiveness;
      liveness = await runLiveness(db, vectors, {
        limit: 10,
        windowHours: 48,
        abortSignal: AbortSignal.timeout(25_000),
      });
      console.log("[event-liveness]", liveness);
    } catch (error) {
      console.warn("[event-liveness] bounded check failed:", error);
      liveness = {
        error: error instanceof Error ? error.message : String(error),
      };
    }
    return { ...past, scope, background, liveness };
  }
  const result = await reconcileCatalog(db, vectors);
  console.log(`[${task}]`, result);
  return result;
}
