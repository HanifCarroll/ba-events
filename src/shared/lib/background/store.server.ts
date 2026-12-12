/**
 * D1 repository for canonical cultural entities, per-event background context,
 * and reusable venue profiles. All reads fail-open; all writes skip when DB_READ_ONLY=1.
 */

import { createHash } from "node:crypto";

import type { D1Database } from "@cloudflare/workers-types";
import { Schema } from "effect";

import { isReadOnly } from "#shared/lib/db/read-only.ts";

import { normalizeForMatch } from "./http.ts";
import {
  eventBackgroundStructuredFactsSchema,
  venueLogisticsSchema,
  type BackgroundSourceRef,
  type BackgroundWorkType,
  type CulturalEntityRecord,
  type EventBackgroundStatus,
  type EventBackgroundStructuredFacts,
  type MatchConfidence,
  type ProviderPreviewLinks,
  type StoredEventBackground,
  type StoredVenueProfile,
  type VenueLogistics,
  type VenueProfileStatus,
  type VenueSpaceType,
} from "./types.ts";

export const ENRICHMENT_VERSION = "bg-v4";
export const VENUE_PROFILE_VERSION = "vp-v3";

export const CULTURAL_ENTITY_WORK_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const CULTURAL_ENTITY_ARTIST_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CULTURAL_ENTITY_UNVERIFIED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const VENUE_PROFILE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export function buildCulturalEntityKey(input: {
  entityKind: "work" | "artist";
  workType?: BackgroundWorkType | null;
  canonicalName: string;
  creator?: string | null;
  venueScope?: string | null;
}): string {
  const parts = [
    ENRICHMENT_VERSION,
    input.entityKind,
    input.workType ?? "",
    normalizeForMatch(input.canonicalName),
    normalizeForMatch(input.creator ?? ""),
    ...(input.venueScope ? [normalizeForMatch(input.venueScope)] : []),
  ];
  return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapCulturalEntityRow(
  row: Record<string, unknown>
): CulturalEntityRecord {
  return {
    entityKey: String(row.entity_key),
    entityKind: row.entity_kind as "work" | "artist",
    workType: (row.work_type as BackgroundWorkType | null) ?? null,
    canonicalName: String(row.canonical_name),
    normalizedName: String(row.normalized_name),
    creator: (row.creator as string | null) ?? null,
    year: typeof row.year === "number" ? row.year : null,
    country: (row.country as string | null) ?? null,
    originalTitle: (row.original_title as string | null) ?? null,
    runtimeMinutes:
      typeof row.runtime_minutes === "number" ? row.runtime_minutes : null,
    originalLanguage: (row.original_language as string | null) ?? null,
    genres: safeJsonParse<string[]>(row.genres, []),
    summaryEs: (row.summary_es as string | null) ?? null,
    summaryEn: (row.summary_en as string | null) ?? null,
    externalLinks: safeJsonParse<
      ProviderPreviewLinks & { externalUrl?: string }
    >(row.external_links, {}),
    sources: safeJsonParse<BackgroundSourceRef[]>(row.sources, []),
    matchConfidence: row.match_confidence as MatchConfidence,
    enrichmentVersion: String(row.enrichment_version),
    refreshedAt: String(row.refreshed_at),
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function readCulturalEntity(
  db: D1Database,
  entityKey: string,
  nowMs = Date.now()
): Promise<CulturalEntityRecord | null> {
  try {
    const nowIso = new Date(nowMs).toISOString();
    const row = await db
      .prepare(
        `SELECT * FROM cultural_entities
         WHERE entity_key = ? AND expires_at > ? AND enrichment_version = ?`
      )
      .bind(entityKey, nowIso, ENRICHMENT_VERSION)
      .first<Record<string, unknown>>();
    return row ? mapCulturalEntityRow(row) : null;
  } catch {
    return null;
  }
}

export interface UpsertCulturalEntityInput {
  entityKey: string;
  entityKind: "work" | "artist";
  workType: BackgroundWorkType | null;
  canonicalName: string;
  creator: string | null;
  year: number | null;
  country: string | null;
  originalTitle: string | null;
  runtimeMinutes: number | null;
  originalLanguage: string | null;
  genres: string[];
  summaryEs: string | null;
  summaryEn: string | null;
  externalLinks: ProviderPreviewLinks & { externalUrl?: string };
  sources: BackgroundSourceRef[];
  matchConfidence: MatchConfidence;
}

export async function upsertCulturalEntity(
  db: D1Database,
  input: UpsertCulturalEntityInput,
  nowMs = Date.now()
): Promise<void> {
  if (isReadOnly(process.env)) return;
  const ttlMs =
    input.matchConfidence === "unverified_title"
      ? CULTURAL_ENTITY_UNVERIFIED_TTL_MS
      : input.entityKind === "artist"
        ? CULTURAL_ENTITY_ARTIST_TTL_MS
        : CULTURAL_ENTITY_WORK_TTL_MS;
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + ttlMs).toISOString();
  const normalizedName = normalizeForMatch(input.canonicalName);

  await db.batch([
    db
      .prepare(
        `INSERT INTO cultural_entities (
           entity_key, entity_kind, work_type, canonical_name, normalized_name,
           creator, year, country, original_title, runtime_minutes, original_language,
           genres, summary_es, summary_en, external_links, sources, match_confidence,
           enrichment_version, refreshed_at, expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (entity_key) DO UPDATE SET
           canonical_name = excluded.canonical_name,
           normalized_name = excluded.normalized_name,
           creator = excluded.creator,
           year = excluded.year,
           country = excluded.country,
           original_title = excluded.original_title,
           runtime_minutes = excluded.runtime_minutes,
           original_language = excluded.original_language,
           genres = excluded.genres,
           summary_es = excluded.summary_es,
           summary_en = excluded.summary_en,
           external_links = excluded.external_links,
           sources = excluded.sources,
           match_confidence = excluded.match_confidence,
           enrichment_version = excluded.enrichment_version,
           refreshed_at = excluded.refreshed_at,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`
      )
      .bind(
        input.entityKey,
        input.entityKind,
        input.workType,
        input.canonicalName,
        normalizedName,
        input.creator,
        input.year,
        input.country,
        input.originalTitle,
        input.runtimeMinutes,
        input.originalLanguage,
        JSON.stringify(input.genres),
        input.summaryEs,
        input.summaryEn,
        JSON.stringify(input.externalLinks),
        JSON.stringify(input.sources),
        input.matchConfidence,
        ENRICHMENT_VERSION,
        nowIso,
        expiresIso,
        nowIso,
        nowIso
      ),
    db
      .prepare("DELETE FROM cultural_entities WHERE expires_at <= ?")
      .bind(nowIso),
  ]);
}

function mapEventBackgroundRow(
  row: Record<string, unknown>
): StoredEventBackground {
  const parsedFacts = Schema.decodeUnknownResult(
    eventBackgroundStructuredFactsSchema
  )(safeJsonParse<unknown>(row.structured_facts, {}));
  return {
    eventId: String(row.event_id),
    status: row.status as EventBackgroundStatus,
    matchConfidence: (row.match_confidence as MatchConfidence | null) ?? null,
    matchSignals: safeJsonParse<string[]>(row.match_signals, []),
    entityKeys: safeJsonParse<string[]>(row.entity_keys, []),
    contextEs: (row.context_es as string | null) ?? null,
    contextEn: (row.context_en as string | null) ?? null,
    structuredFacts:
      parsedFacts._tag === "Success"
        ? parsedFacts.success
        : { genres: [], vibeTags: [] },
    sources: safeJsonParse<BackgroundSourceRef[]>(row.sources, []),
    searchText: (row.search_text as string | null) ?? null,
    sourceFingerprint: String(row.source_fingerprint),
    enrichmentVersion: String(row.enrichment_version),
    error: (row.error as string | null) ?? null,
    invalidatedAt: (row.invalidated_at as string | null) ?? null,
    enrichedAt: String(row.enriched_at),
    updatedAt: String(row.updated_at),
  };
}

export async function readEventBackground(
  db: D1Database,
  eventId: string
): Promise<StoredEventBackground | null> {
  try {
    const row = await db
      .prepare("SELECT * FROM event_background WHERE event_id = ?")
      .bind(eventId)
      .first<Record<string, unknown>>();
    return row ? mapEventBackgroundRow(row) : null;
  } catch {
    return null;
  }
}

export function toEventBackgroundContext(bg: StoredEventBackground) {
  if (bg.matchConfidence !== "confirmed") return null;
  return {
    matchConfidence: bg.matchConfidence,
    untrustedBackgroundOnly: true as const,
    contextEs: bg.contextEs,
    contextEn: bg.contextEn,
    structuredFacts: bg.structuredFacts,
    sources: bg.sources,
  };
}

export async function readConfirmedEventBackgrounds(
  db: D1Database,
  eventIds: readonly string[]
): Promise<Map<string, StoredEventBackground>> {
  const out = new Map<string, StoredEventBackground>();
  const unique = [...new Set(eventIds.filter(Boolean))].slice(0, 100);
  if (unique.length === 0) return out;
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM event_background
         WHERE event_id IN (SELECT value FROM json_each(?))
           AND status = 'completed'
           AND match_confidence = 'confirmed'`
      )
      .bind(JSON.stringify(unique))
      .all<Record<string, unknown>>();
    for (const row of results) {
      const mapped = mapEventBackgroundRow(row);
      out.set(mapped.eventId, mapped);
    }
    return out;
  } catch {
    return out;
  }
}

export interface UpsertEventBackgroundInput {
  eventId: string;
  status: EventBackgroundStatus;
  matchConfidence: MatchConfidence | null;
  matchSignals: string[];
  entityKeys: string[];
  contextEs: string | null;
  contextEn: string | null;
  structuredFacts: EventBackgroundStructuredFacts;
  sources: BackgroundSourceRef[];
  searchText: string | null;
  sourceFingerprint: string;
  error?: string | null;
}

export async function upsertEventBackground(
  db: D1Database,
  input: UpsertEventBackgroundInput,
  nowMs = Date.now()
): Promise<void> {
  if (isReadOnly(process.env)) return;
  const nowIso = new Date(nowMs).toISOString();
  // Never persist search_text for unverified matches.
  const searchText =
    input.status === "completed" && input.matchConfidence === "confirmed"
      ? input.searchText
      : null;

  await db
    .prepare(
      `INSERT INTO event_background (
         event_id, status, match_confidence, match_signals, entity_keys,
         context_es, context_en, structured_facts, sources, search_text,
         source_fingerprint, enrichment_version, error, enriched_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (event_id) DO UPDATE SET
         status = excluded.status,
         match_confidence = excluded.match_confidence,
         match_signals = excluded.match_signals,
         entity_keys = excluded.entity_keys,
         context_es = excluded.context_es,
         context_en = excluded.context_en,
         structured_facts = excluded.structured_facts,
         sources = excluded.sources,
         search_text = excluded.search_text,
         source_fingerprint = excluded.source_fingerprint,
         enrichment_version = excluded.enrichment_version,
         error = excluded.error,
         invalidated_at = NULL,
         enriched_at = excluded.enriched_at,
         updated_at = excluded.updated_at`
    )
    .bind(
      input.eventId,
      input.status,
      input.matchConfidence,
      JSON.stringify(input.matchSignals),
      JSON.stringify(input.entityKeys),
      input.contextEs,
      input.contextEn,
      JSON.stringify(input.structuredFacts),
      JSON.stringify(input.sources),
      searchText,
      input.sourceFingerprint,
      ENRICHMENT_VERSION,
      input.error ?? null,
      nowIso,
      nowIso
    )
    .run();
}

export async function clearEventBackgroundInvalidation(
  db: D1Database,
  eventId: string
): Promise<void> {
  if (isReadOnly(process.env)) return;
  await db
    .prepare(
      "UPDATE event_background SET invalidated_at = NULL WHERE event_id = ? AND invalidated_at IS NOT NULL"
    )
    .bind(eventId)
    .run();
}

function mapVenueProfileRow(row: Record<string, unknown>): StoredVenueProfile {
  const parsedLogistics = Schema.decodeUnknownResult(venueLogisticsSchema)(
    safeJsonParse<unknown>(row.logistics, {})
  );
  return {
    venueId: String(row.venue_id),
    status: row.status as VenueProfileStatus,
    summaryEs: (row.summary_es as string | null) ?? null,
    summaryEn: (row.summary_en as string | null) ?? null,
    spaceType: (row.space_type as VenueSpaceType | null) ?? null,
    logistics:
      parsedLogistics._tag === "Success"
        ? parsedLogistics.success
        : { vibeTags: [] },
    sources: safeJsonParse<BackgroundSourceRef[]>(row.sources, []),
    enrichmentVersion: String(row.enrichment_version),
    enrichedAt: String(row.enriched_at),
    expiresAt: String(row.expires_at),
    updatedAt: String(row.updated_at),
  };
}

export async function readVenueProfile(
  db: D1Database,
  venueId: string,
  nowMs = Date.now()
): Promise<StoredVenueProfile | null> {
  try {
    const nowIso = new Date(nowMs).toISOString();
    const row = await db
      .prepare(
        `SELECT * FROM venue_profiles
         WHERE venue_id = ? AND expires_at > ? AND enrichment_version = ?`
      )
      .bind(venueId, nowIso, VENUE_PROFILE_VERSION)
      .first<Record<string, unknown>>();
    return row ? mapVenueProfileRow(row) : null;
  } catch {
    return null;
  }
}

/** Public reads ignore `enrichment_version` so version bumps never blank live venue pages during backfill. */
export async function readLatestCompletedVenueProfile(
  db: D1Database,
  venueId: string,
  nowMs = Date.now()
): Promise<StoredVenueProfile | null> {
  try {
    const nowIso = new Date(nowMs).toISOString();
    const row = await db
      .prepare(
        `SELECT * FROM venue_profiles
         WHERE venue_id = ? AND status = 'completed' AND expires_at > ?
         ORDER BY updated_at DESC
         LIMIT 1`
      )
      .bind(venueId, nowIso)
      .first<Record<string, unknown>>();
    return row ? mapVenueProfileRow(row) : null;
  } catch {
    return null;
  }
}

export interface UpsertVenueProfileInput {
  venueId: string;
  status: VenueProfileStatus;
  summaryEs: string | null;
  summaryEn: string | null;
  spaceType: VenueSpaceType | null;
  logistics: VenueLogistics;
  sources: BackgroundSourceRef[];
}

export async function upsertVenueProfile(
  db: D1Database,
  input: UpsertVenueProfileInput,
  nowMs = Date.now()
): Promise<void> {
  if (isReadOnly(process.env)) return;
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + VENUE_PROFILE_TTL_MS).toISOString();

  await db
    .prepare(
      `INSERT INTO venue_profiles (
         venue_id, status, summary_es, summary_en, space_type, logistics,
         sources, enrichment_version, enriched_at, expires_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (venue_id) DO UPDATE SET
         status = excluded.status,
         summary_es = excluded.summary_es,
         summary_en = excluded.summary_en,
         space_type = excluded.space_type,
         logistics = excluded.logistics,
         sources = excluded.sources,
         enrichment_version = excluded.enrichment_version,
         enriched_at = excluded.enriched_at,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`
    )
    .bind(
      input.venueId,
      input.status,
      input.summaryEs,
      input.summaryEn,
      input.spaceType,
      JSON.stringify(input.logistics),
      JSON.stringify(input.sources),
      VENUE_PROFILE_VERSION,
      nowIso,
      expiresIso,
      nowIso
    )
    .run();
}
