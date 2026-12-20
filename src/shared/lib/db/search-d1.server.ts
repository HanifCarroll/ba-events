import type { D1Database, VectorizeIndex } from "@cloudflare/workers-types";
/** Catalog and search queries on D1 (FTS5) and Vectorize. */
import { Schema } from "effect";

import { baCalendarDay, baDayStartIso } from "../../domain/ba-time.ts";
import { UNKNOWN_END_DURATION_MS } from "../../domain/event-status.ts";
import { catalogArtworkUrl } from "../artwork-url.ts";
import { EVENT_KINDS } from "../event-kind.ts";
import { tsRankCd, websearchToFts5 } from "../search/websearch-fts5.ts";
import type { ChatEventPayload, EventFilters, Venue } from "../types.ts";
import { EVENT_KIND_SQL, eventColumnsWith } from "./event-columns.ts";
import {
  sqlInScope,
  sqlPublicLocation,
  sqlScheduledInScope,
  sqlUnknownEndCutoff,
} from "./event-visibility.ts";

/** Vectorize returns at most 100 matches when it doesn't return values or metadata. */
export const VECTORIZE_TOP_K = 100;
/** The cosine similarity a semantic match must exceed, as in `match_events_with_venues_filtered`. */
export const SEMANTIC_MATCH_THRESHOLD = 0.2;

/** Event fields and joined venue fields in the search projection. */
export const EVENT_COLUMNS = [
  ...eventColumnsWith("public", "card", "search").map((column) =>
    column === "event_kind" ? `${EVENT_KIND_SQL} AS event_kind` : `e.${column}`
  ),
  "v.name AS venue_name",
  "v.neighborhood AS venue_neighborhood",
  "v.address AS venue_address",
].join(", ");
export const FROM_EVENTS = "events e LEFT JOIN venues v ON v.id = e.venue_id";

const text = Schema.NullOr(Schema.String);
const integer = Schema.NullOr(Schema.Int);
const price = Schema.NullOr(Schema.Finite);
/** A row of EVENT_COLUMNS as D1 returns it, before decoding the public search projection. */
const EventRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description_es: text,
  description_en: text,
  description_display_es: text,
  description_display_en: text,
  description_summary_es: text,
  description_summary_en: text,
  starts_at: Schema.String,
  ends_at: text,
  doors_at: text,
  is_all_day: Schema.BooleanFromBit,
  time_tba: Schema.BooleanFromBit,
  venue_id: text,
  categories: Schema.fromJsonString(Schema.Array(Schema.String)),
  event_kind: Schema.NullOr(Schema.Literals(EVENT_KINDS)),
  price,
  is_free: Schema.BooleanFromBit,
  min_age: integer,
  image_url: text,
  image_width: integer,
  image_height: integer,
  link: text,
  ticket_url: text,
  source: Schema.String,
  external_id: text,
  status: Schema.String,
  location_hidden: Schema.NullOr(Schema.BooleanFromBit),
  location_tba: Schema.BooleanFromBit,
  description_unavailable: Schema.BooleanFromBit,
  enrichment_status: Schema.String,
  enrichment_error: text,
  enriched_at: text,
  created_at: Schema.String,
  updated_at: Schema.String,
  venue_name: text,
  venue_neighborhood: text,
  venue_address: text,
  facets: Schema.fromJsonString(Schema.Unknown),
});
const decodeEvent = Schema.decodeUnknownSync(EventRow);
/** Decodes one EVENT_COLUMNS row to the public event projection. */
export function toPayload(row: unknown): ChatEventPayload {
  const event = decodeEvent(row) as unknown as ChatEventPayload;
  return { ...event, image_url: catalogArtworkUrl(event.id, event.image_url) };
}

const iso = (value: string) => new Date(value).toISOString();
const list = (values: readonly string[] | undefined) =>
  values && values.length > 0 ? JSON.stringify(values) : null;

type Where = { sql: string[]; values: unknown[] };

/**
 * Lexical and semantic searches let an unpriced event through a price cap
 * (`priceCap: 'or-null'`); the filter-only reads compare the price itself, so an unpriced event fails (`'strict'`).
 * All search paths apply avoided genres in SQL before `LIMIT`.
 */
function filterSql(
  filters: EventFilters,
  options: { priceCap: "or-null" | "strict" }
): Where {
  const where: Where = { sql: [sqlInScope("e")], values: [] };
  const add = (sql: string, ...values: unknown[]) => {
    where.sql.push(sql);
    where.values.push(...values);
  };
  if (filters.today) {
    const { dayStart, dayEnd, now, explicitStart } = filters.today;
    const nowIso = iso(now);
    const recentStart = sqlUnknownEndCutoff(nowIso);
    add(
      `(((e.time_tba = 1 OR e.is_all_day = 1) AND e.starts_at >= ? AND e.starts_at < ?) OR
      (e.time_tba = 0 AND e.is_all_day = 0 AND (e.starts_at >= ? OR e.ends_at > ? OR (e.ends_at IS NULL AND e.starts_at > ? AND e.starts_at < ?))))`,
      iso(dayStart),
      iso(dayEnd),
      nowIso,
      nowIso,
      recentStart,
      nowIso
    );
    if (explicitStart) add("e.starts_at >= ?", iso(explicitStart));
  } else if (filters.startsAfter) {
    if (filters.ongoingAsOf) {
      const ongoingAt = iso(filters.ongoingAsOf);
      const recentStart = sqlUnknownEndCutoff(ongoingAt);
      add(
        `(e.starts_at >= ? OR e.ends_at > ? OR (e.ends_at IS NULL AND e.is_all_day = 0 AND e.time_tba = 0 AND e.starts_at > ? AND e.starts_at < ?))`,
        iso(filters.startsAfter),
        ongoingAt,
        recentStart,
        ongoingAt
      );
    } else {
      add("e.starts_at >= ?", iso(filters.startsAfter));
    }
  }
  if (filters.startsBefore)
    add(
      filters.today ? "e.starts_at < ?" : "e.starts_at <= ?",
      iso(filters.startsBefore)
    );
  const excludedIds = list(filters.excludeEventIds);
  if (excludedIds)
    add("e.id NOT IN (SELECT value FROM json_each(?))", excludedIds);
  const neighborhoods = list(filters.neighborhoods);
  if (neighborhoods)
    add(
      `${sqlPublicLocation("e")} AND v.neighborhood IN (SELECT value FROM json_each(?))`,
      neighborhoods
    );
  const venueIds = list(filters.venueIds);
  if (venueIds)
    add(
      `${sqlPublicLocation("e")} AND e.venue_id IN (SELECT value FROM json_each(?))`,
      venueIds
    );
  const categories = list(filters.categories);
  if (categories)
    add(
      "EXISTS (SELECT 1 FROM json_each(e.categories) c WHERE c.value IN (SELECT value FROM json_each(?)))",
      categories
    );
  if (filters.isFree !== undefined)
    add("e.is_free = ?", filters.isFree ? 1 : 0);
  if (filters.maxPrice !== undefined) {
    add(
      options.priceCap === "or-null"
        ? "(e.price IS NULL OR e.price <= ?)"
        : "e.price <= ?",
      filters.maxPrice
    );
  }
  if (filters.minAge !== undefined)
    add("(e.min_age IS NULL OR e.min_age <= ?)", filters.minAge);
  const avoid = list(filters.avoidGenres);
  if (avoid) {
    add(
      `NOT EXISTS (SELECT 1 FROM json_each(e.facets, '$.genres') g WHERE g.value IN (SELECT value FROM json_each(?)))`,
      avoid
    );
  }
  return where;
}

const and = (where: Where) =>
  where.sql.map((clause) => ` AND ${clause}`).join("");

/** Lexical matches ranked in TypeScript; more than this many scheduled matches keeps the best by bm25. */
export const LEXICAL_RANK_POOL = 1000;

/**
 * FTS5 version of `lexical_match_events_with_venues`: scheduled events matching `query`, ordered as Postgres ordered
 * them, by `ts_rank_cd` over the same text (`tsRankCd`), then by start. FTS5 finds and filters the matches; the rank
 * is computed here because FTS5 has no ts_rank_cd.
 */
export async function lexicalEventSearchD1(
  db: D1Database,
  query: string,
  filters: EventFilters,
  matchCount: number,
  signal?: AbortSignal
): Promise<ChatEventPayload[]> {
  const match = websearchToFts5(query);
  if (!match) return [];
  const where = filterSql(filters, { priceCap: "or-null" });
  const { results: matches } = await db
    .prepare(`SELECT e.id, e.starts_at,
      coalesce(e.search_document, e.name || ' ' || coalesce(e.description_es, '')) || ' ' || coalesce(v.name, '') AS text
    FROM events_fts JOIN events e ON e.rowid = events_fts.rowid LEFT JOIN venues v ON v.id = e.venue_id
    WHERE events_fts MATCH ? AND e.status = 'scheduled'${and(where)}
    ORDER BY bm25(events_fts) LIMIT ?`)
    .bind(match, ...where.values, LEXICAL_RANK_POOL)
    .all<{ id: string; starts_at: string; text: string }>();
  signal?.throwIfAborted();
  // Postgres' rank is a float4, so equal ranks there are equal here too and fall to the start time.
  const ranked = matches
    .map((row) => ({ ...row, rank: Math.fround(tsRankCd(row.text, query)) }))
    .sort(
      (a, b) =>
        b.rank - a.rank ||
        a.starts_at.localeCompare(b.starts_at) ||
        a.id.localeCompare(b.id)
    )
    .slice(0, matchCount);
  if (ranked.length === 0) return [];
  const { results } = await db
    .prepare(`SELECT ${EVENT_COLUMNS} FROM ${FROM_EVENTS}
    WHERE e.id IN (SELECT value FROM json_each(?)) AND ${sqlScheduledInScope("e")}`)
    .bind(JSON.stringify(ranked.map((row) => row.id)))
    .all();
  const events = new Map(
    results.map((row) => {
      const event = toPayload(row);
      return [event.id, event];
    })
  );
  return ranked.flatMap((row) => {
    const event = events.get(row.id);
    return event
      ? [{ ...event, similarity: row.rank } as ChatEventPayload]
      : [];
  });
}

/** Vectorize's `getByIds` takes at most 20 ids per call. */
const VECTORIZE_GET_BATCH = 20;

const cosine = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let dot = 0,
    left = 0,
    right = 0;
  for (let index = 0; index < a.length; index++) {
    dot += a[index] * b[index];
    left += a[index] * a[index];
    right += b[index] * b[index];
  }
  return dot / Math.sqrt(left * right);
};

/**
 * Vectorize version of `match_events_with_venues_filtered`: the nearest scheduled events to `embedding`. Each vector
 * stores `{ status, starts_at, ends_at, scope }` (`starts_at` and `ends_at` in epoch ms, `0` when `ends_at` is unset,
 * `scope: "unknown"` when unjudged). During Phase 1 rollout, Vectorize still filters only on `status` and the
 * `starts_at` date window so legacy two-field vectors remain matchable until nightly reconciliation backfills them.
 * For today, D1 also selects earlier events still running; D1 applies `scope = 'in'` and the remaining filters, uses
 * the returned Vectorize match scores directly (avoiding a second roundtrip), and only calls `getByIds` to compute
 * exact cosine for surviving `earlier` candidates or matches missing a query score.
 */
export async function semanticEventSearchD1(
  db: D1Database,
  vectorize: VectorizeIndex,
  embedding: number[],
  filters: EventFilters,
  matchCount: number,
  signal?: AbortSignal
): Promise<ChatEventPayload[]> {
  const startsAt: Record<string, number> = {};
  const today = filters.today;
  const canStartBeforeToday =
    today && (!today.explicitStart || today.explicitStart < today.dayStart);
  const earliestStart = canStartBeforeToday
    ? today.dayStart
    : (today?.explicitStart ?? filters.startsAfter);
  if (earliestStart) startsAt.$gte = Date.parse(earliestStart);
  if (filters.startsBefore) startsAt.$lte = Date.parse(filters.startsBefore);
  const where = filterSql(filters, { priceCap: "or-null" });
  const earlierUpperBound =
    today && canStartBeforeToday
      ? today.dayStart
      : !today && filters.ongoingAsOf && filters.startsAfter
        ? iso(filters.startsAfter)
        : null;
  const [nearest, earlier] = await Promise.all([
    vectorize.query(embedding, {
      topK: VECTORIZE_TOP_K,
      returnValues: false,
      returnMetadata: "none",
      filter: {
        status: "scheduled",
        ...(Object.keys(startsAt).length ? { starts_at: startsAt } : {}),
      },
    }),
    earlierUpperBound
      ? db
          .prepare(`SELECT e.id FROM ${FROM_EVENTS}
          WHERE e.status = 'scheduled' AND e.starts_at < ?${and(where)} ORDER BY e.starts_at DESC LIMIT ?`)
          .bind(earlierUpperBound, ...where.values, VECTORIZE_TOP_K)
          .all<{ id: string }>()
      : Promise.resolve({ results: [] }),
  ]);
  signal?.throwIfAborted();
  const candidateIds = [
    ...nearest.matches.map((match) => match.id),
    ...earlier.results.map((row) => row.id),
  ];
  if (!candidateIds.length) return [];
  const { results } = await db
    .prepare(`SELECT ${EVENT_COLUMNS} FROM ${FROM_EVENTS}
    WHERE e.id IN (SELECT value FROM json_each(?)) AND e.status = 'scheduled'${and(where)}`)
    .bind(JSON.stringify(candidateIds), ...where.values)
    .all();
  signal?.throwIfAborted();
  const events = results.map(toPayload);
  const scores = new Map<string, number>();
  for (const match of nearest.matches) {
    if (typeof match.score === "number" && !scores.has(match.id)) {
      scores.set(match.id, match.score);
    }
  }
  const missingScoreIds = events
    .filter((event) => !scores.has(event.id))
    .map((event) => event.id);
  if (missingScoreIds.length > 0) {
    const batches: string[][] = [];
    for (
      let index = 0;
      index < missingScoreIds.length;
      index += VECTORIZE_GET_BATCH
    ) {
      batches.push(missingScoreIds.slice(index, index + VECTORIZE_GET_BATCH));
    }
    const vectors = (
      await Promise.all(batches.map((ids) => vectorize.getByIds(ids)))
    ).flat();
    for (const vector of vectors) {
      if (vector.values)
        scores.set(vector.id, cosine(embedding, vector.values));
    }
  }
  return events
    .flatMap((event) => {
      const similarity = scores.get(event.id);
      return similarity !== undefined && similarity > SEMANTIC_MATCH_THRESHOLD
        ? [{ ...event, similarity }]
        : [];
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, matchCount) as ChatEventPayload[];
}

/** `searchEventsWithFilters`: matching events (with avoided genres excluded in SQL), soonest first. */
export async function searchEventsWithFiltersD1(
  db: D1Database,
  filters: EventFilters,
  limit: number
): Promise<ChatEventPayload[]> {
  const where = filterSql(filters, { priceCap: "strict" });
  const { results } = await db
    .prepare(`SELECT ${EVENT_COLUMNS} FROM ${FROM_EVENTS}
    WHERE e.status = ?${and(where)} ORDER BY e.starts_at LIMIT ?`)
    .bind(filters.status ?? "scheduled", ...where.values, limit)
    .all();
  return results.map(toPayload);
}

/** `countEventsWithFilters`: how many events match, avoided genres excluded. */
export async function countEventsWithFiltersD1(
  db: D1Database,
  filters: EventFilters
): Promise<number> {
  const where = filterSql(filters, { priceCap: "strict" });
  const row = await db
    .prepare(
      `SELECT count(*) AS count FROM ${FROM_EVENTS} WHERE e.status = ?${and(where)}`
    )
    .bind(filters.status ?? "scheduled", ...where.values)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/** `getFurthestEventDate`: the latest start of any in-scope scheduled event. */
export async function getFurthestEventDateD1(
  db: D1Database
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT max(starts_at) AS starts_at FROM events WHERE ${sqlScheduledInScope("")}`
    )
    .first<{ starts_at: string | null }>();
  return row?.starts_at ?? null;
}

/** `getEventsHappeningNow`: scheduled events that have started and not ended. */
export async function getEventsHappeningNowD1(
  db: D1Database,
  now = new Date()
): Promise<ChatEventPayload[]> {
  const at = now.toISOString();
  const day = baCalendarDay(now);
  const midnight = baDayStartIso(day);
  const recent = new Date(
    now.getTime() - UNKNOWN_END_DURATION_MS
  ).toISOString();
  const { results } = await db
    .prepare(`SELECT ${EVENT_COLUMNS} FROM ${FROM_EVENTS}
    WHERE ${sqlScheduledInScope("e")} AND e.time_tba = 0 AND e.starts_at <= ? AND (
      e.ends_at > ? OR (e.is_all_day = 1 AND e.starts_at >= ?) OR
      (e.is_all_day = 0 AND e.ends_at IS NULL AND e.starts_at > ?)
    ) ORDER BY e.starts_at`)
    .bind(at, at, midnight, recent)
    .all();
  return results.map(toPayload);
}

/**
 * `searchVenuesByName`: up to 20 venues whose name contains `query` ignoring case, ordered by name, as Postgres' ilike
 * did. SQLite's LIKE folds ASCII letters only, so the match runs here over the venue names (about 2,600), where
 * `toLowerCase` folds accented capitals too ("casa gómez" finds "CASA GÓMEZ"). Accents still count, as in ilike, and
 * `%` and `_` are plain characters rather than wildcards.
 */
export async function searchVenuesByNameD1(
  db: D1Database,
  query: string
): Promise<Venue[]> {
  const needle = query.toLowerCase();
  const { results } = await db
    .prepare("SELECT id, name FROM venues")
    .all<{ id: string; name: string }>();
  const ids = results
    .filter((venue) => venue.name.toLowerCase().includes(needle))
    .sort(
      (a, b) => venueNameOrder.compare(a.name, b.name) || (a.id < b.id ? -1 : 1)
    )
    .slice(0, 20)
    .map((venue) => venue.id);
  if (ids.length === 0) return [];
  const { results: venues } = await db
    .prepare(
      "SELECT * FROM venues WHERE id IN (SELECT value FROM json_each(?))"
    )
    .bind(JSON.stringify(ids))
    .all<Venue>();
  const byId = new Map(venues.map((venue) => [venue.id, venue]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

// Production Postgres sorts names with a locale collation, not by bytes.
const venueNameOrder = new Intl.Collator("en-US");
