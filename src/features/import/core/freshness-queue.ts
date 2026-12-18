/**
 * Shared freshness queue and missing-from-catalog reconciliation for BA Eventos.
 *
 * Queues events for bounded Tier 0 (HTTP/API) or Tier 1 (Pro residential render +
 * LLM verification) checks without modifying `events` directly on transient scrapes.
 */

import type { D1Database } from "@cloudflare/workers-types";

import { sqlScheduledInScope } from "#shared/lib/db/event-visibility.ts";
import { isReadOnly } from "#shared/lib/db/read-only.ts";

export type FreshnessPriority = "urgent" | "high" | "normal";

export type FreshnessReason =
  | "imminent"
  | "missing_from_catalog"
  | "blocked"
  | "js_shell"
  | "text_changed"
  | "user_report";

export interface EnqueueFreshnessInput {
  eventId: string;
  priority: FreshnessPriority;
  reason: FreshnessReason;
  needsTier1?: boolean | undefined;
  nowMs?: number | undefined;
}

export interface ReconcileMissingCatalogInput {
  source: "luma" | "meetup" | "ba-tourism";
  seenExternalIds: readonly string[];
  windowStartIso: string;
  windowEndIso: string;
  minHealthyCount: number;
  nowMs?: number | undefined;
}

const MAX_MISSING_RECONCILE_PER_RUN = 100;

function priorityRankSql(column: string): string {
  return `CASE ${column} WHEN 'urgent' THEN 3 WHEN 'high' THEN 2 ELSE 1 END`;
}

export async function enqueueFreshnessCheck(
  db: D1Database,
  input: EnqueueFreshnessInput
): Promise<void> {
  if (isReadOnly(process.env)) return;
  const nowIso = new Date(input.nowMs ?? Date.now()).toISOString();
  const needsTier1 = input.needsTier1 ? 1 : 0;
  await db
    .prepare(
      `INSERT INTO event_freshness_queue (
         event_id, priority, reason, needs_tier1, requested_at, claimed_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?)
       ON CONFLICT (event_id) DO UPDATE SET
         priority = CASE
           WHEN ${priorityRankSql("excluded.priority")} > ${priorityRankSql("event_freshness_queue.priority")}
           THEN excluded.priority
           ELSE event_freshness_queue.priority
         END,
         reason = CASE
           WHEN ${priorityRankSql("excluded.priority")} >= ${priorityRankSql("event_freshness_queue.priority")}
           THEN excluded.reason
           ELSE event_freshness_queue.reason
         END,
         needs_tier1 = max(event_freshness_queue.needs_tier1, excluded.needs_tier1),
         claimed_at = NULL,
         updated_at = excluded.updated_at`
    )
    .bind(
      input.eventId,
      input.priority,
      input.reason,
      needsTier1,
      nowIso,
      nowIso
    )
    .run();
}

export async function clearFreshnessQueueItem(
  db: D1Database,
  eventId: string
): Promise<void> {
  if (isReadOnly(process.env)) return;
  await db
    .prepare("DELETE FROM event_freshness_queue WHERE event_id = ?")
    .bind(eventId)
    .run();
}

export async function reconcileMissingCatalogEvents(
  db: D1Database,
  input: ReconcileMissingCatalogInput
): Promise<{
  enqueued: number;
  skipped?: "read_only" | "below_healthy_floor";
}> {
  if (isReadOnly(process.env)) {
    return { enqueued: 0, skipped: "read_only" };
  }
  const seen = [...new Set(input.seenExternalIds.filter(Boolean))];
  if (seen.length < input.minHealthyCount) {
    return { enqueued: 0, skipped: "below_healthy_floor" };
  }

  const { results } = await db
    .prepare(
      `SELECT id
       FROM events
       WHERE source = ?
         AND ${sqlScheduledInScope("")}
         AND starts_at >= ?
         AND starts_at <= ?
         AND external_id IS NOT NULL
         AND external_id NOT IN (SELECT value FROM json_each(?))
       ORDER BY starts_at ASC, id ASC
       LIMIT ?`
    )
    .bind(
      input.source,
      input.windowStartIso,
      input.windowEndIso,
      JSON.stringify(seen),
      MAX_MISSING_RECONCILE_PER_RUN
    )
    .all<{ id: string }>();

  for (const row of results) {
    await enqueueFreshnessCheck(db, {
      eventId: row.id,
      priority: "high",
      reason: "missing_from_catalog",
      needsTier1: false,
      nowMs: input.nowMs,
    });
  }

  return { enqueued: results.length };
}
