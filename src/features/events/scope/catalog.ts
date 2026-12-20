import type { D1Database } from "@cloudflare/workers-types";

import { baCalendarDay, baDayStartIso } from "#shared/domain/ba-time.ts";
import {
  EVENT_KIND_SQL,
  eventColumnsWith,
} from "#shared/lib/db/event-columns.ts";
import type { EventKind } from "#shared/lib/event-kind.ts";

import {
  judgeScopeBatch,
  requestScopeJudgments,
  SCOPE_BATCH_SIZE,
  SCOPE_VERSION,
  type RequestJudgments,
  type ScopeDecision,
} from "./judge.ts";

export interface ScopeRow {
  id: string;
  name: string;
  venue: string | null;
  source: string;
  starts_at: string;
  scope: ScopeDecision["scope"] | null;
  input: string;
}

export function scopeDayStart(now: Date) {
  return baDayStartIso(baCalendarDay(now));
}

// Candidate text only; the scope judge still decides from the full evidence.
const GUIDED_VISIT_PATTERNS = [
  "%visita guiada%",
  "%visitas guiadas%",
  "%visita abierta%",
  "%visita comentada%",
  "%recorrido guiado%",
  "%recorridos guiados%",
  "%recorrido mediado%",
  "%guided tour%",
  "%guided visit%",
  "%guided walk%",
];

/** Cron prioritizes recently cleared judgments, then recent imports/edits. Backfill uses a stable start/id cursor. */
export async function readScopePage(
  db: D1Database,
  from: string,
  limit: number,
  options: {
    after?: Pick<ScopeRow, "starts_at" | "id"> | undefined;
    recentSince?: string | undefined;
    guidedVisitsOnly?: boolean;
  } = {}
): Promise<ScopeRow[]> {
  const { after, recentSince, guidedVisitsOnly } = options;
  const { results } = await db
    .prepare(`SELECT e.id, e.name, v.name AS venue, e.source, e.starts_at, e.scope, s.input
    FROM events e LEFT JOIN venues v ON v.id = e.venue_id JOIN event_scope_inputs s ON s.id = e.id
    WHERE e.status = 'scheduled' AND e.starts_at >= ?1 AND (e.scope IS NULL OR e.scope_version IS NOT ?2)
      AND (?3 IS NULL OR (e.starts_at, e.id) > (?3, ?4))
      ${
        guidedVisitsOnly
          ? `AND e.scope = 'in' AND ${EVENT_KIND_SQL} = 'talk' AND EXISTS (
        SELECT 1 FROM json_each(?7) AS pattern
        WHERE (e.name || ' ' || coalesce(e.description_es, '') || ' ' || coalesce(e.description_en, '')) LIKE pattern.value
      )`
          : ""
      }
    ORDER BY CASE WHEN e.scope_invalidated_at >= ?5 THEN e.scope_invalidated_at END DESC,
      (e.updated_at >= ?5) DESC, e.starts_at, e.id LIMIT ?6`)
    .bind(
      from,
      SCOPE_VERSION,
      after?.starts_at ?? null,
      after?.id ?? null,
      recentSince ?? null,
      limit,
      ...(guidedVisitsOnly ? [JSON.stringify(GUIDED_VISIT_PATTERNS)] : [])
    )
    .all<ScopeRow>();
  return results;
}

export type ScopeReportRow = Pick<
  ScopeRow,
  "id" | "name" | "venue" | "source"
> & {
  scope: ScopeDecision["scope"] | null;
  kind: EventKind | null;
  reason: string;
};

const judgmentColumns = eventColumnsWith("scope", "judgment");
const retireJudgment = judgmentColumns
  .map((column) => `${column} = NULL`)
  .join(", ");
const applyJudgment = [
  ...judgmentColumns.map((column) => `${column} = ?`),
  ...eventColumnsWith("scope", "invalidation").map(
    (column) => `${column} = NULL`
  ),
].join(", ");

export async function processScopeBatch(
  db: D1Database,
  rows: ScopeRow[],
  options: {
    request: RequestJudgments;
    apply: boolean;
  }
) {
  if (options.apply && rows.some((row) => row.scope !== null)) {
    // Retire decisions from an older rule even if the provider fails to replace them.
    await db
      .prepare(`UPDATE events SET ${retireJudgment}
      WHERE id IN (SELECT value FROM json_each(?)) AND scope IS NOT NULL AND scope_version IS NOT ?`)
      .bind(
        JSON.stringify(
          rows.filter((row) => row.scope !== null).map((row) => row.id)
        ),
        SCOPE_VERSION
      )
      .run();
  }

  let decisions: ScopeDecision[];
  try {
    decisions = await judgeScopeBatch(
      rows.map(
        (row) =>
          JSON.parse(row.input) as Parameters<typeof judgeScopeBatch>[0][number]
      ),
      options.request
    );
  } catch {
    // Don't log event text, malformed model output, or details from the provider's request.
    return {
      report: rows.map(({ id, name, venue, source }): ScopeReportRow => ({
        id,
        name,
        venue,
        source,
        scope: null,
        kind: null,
        reason: "Judgment unavailable; retry this event.",
      })),
      failed: rows.length,
      applied: 0,
    };
  }

  const report = rows.map(
    ({ id, name, venue, source }, index): ScopeReportRow => ({
      id,
      name,
      venue,
      source,
      ...decisions[index]!,
    })
  );
  if (!options.apply || !rows.length) return { report, failed: 0, applied: 0 };
  const judgedAt = new Date().toISOString();
  const write = db.prepare(`UPDATE events SET ${applyJudgment}
    WHERE id = ? AND status = 'scheduled' AND (scope IS NULL OR scope_version IS NOT ?)
      AND EXISTS (SELECT 1 FROM event_scope_inputs s WHERE s.id = events.id AND s.input = ?)
    RETURNING id`);
  const results = await db.batch<{ id: string }>(
    rows.map((row, index) => {
      const { scope, kind, reason } = decisions[index]!;
      const judgment = {
        scope,
        scope_reason: reason,
        scope_judged_at: judgedAt,
        scope_version: SCOPE_VERSION,
        event_kind: kind === "guided_visit" ? null : kind,
        extended_event_kind: kind === "guided_visit" ? kind : null,
      };
      return write.bind(
        ...judgmentColumns.map((column) => judgment[column]),
        row.id,
        SCOPE_VERSION,
        row.input
      );
    })
  );
  // D1's meta.changes includes rows written by triggers; RETURNING counts only updated events.
  return {
    report,
    failed: 0,
    applied: results.reduce(
      (total, result) => total + result.results.length,
      0
    ),
  };
}

export async function judgeScheduledScope(
  db: D1Database,
  now = new Date(),
  request = requestScopeJudgments()
) {
  const rows = await readScopePage(db, scopeDayStart(now), 200, {
    recentSince: new Date(now.getTime() - 7_200_000).toISOString(),
  });
  const counts = {
    selected: rows.length,
    in: 0,
    out: 0,
    failed: 0,
    applied: 0,
    skipped: 0,
  };
  for (let i = 0; i < rows.length; i += SCOPE_BATCH_SIZE) {
    const result = await processScopeBatch(
      db,
      rows.slice(i, i + SCOPE_BATCH_SIZE),
      { apply: true, request }
    );
    counts.failed += result.failed;
    counts.applied += result.applied;
    for (const row of result.report) if (row.scope) counts[row.scope]++;
  }
  counts.skipped = counts.selected - counts.applied - counts.failed;
  return counts;
}
