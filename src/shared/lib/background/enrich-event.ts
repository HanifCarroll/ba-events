/**
 * Ingest-time cultural background enrichment for upcoming in-scope events.
 * Enriches canonical entities (`cultural_entities`), stores per-event context
 * (`event_background`), and feeds confirmed background into `search_document` + Vectorize.
 */

import { createHash } from "node:crypto";

import type { D1Database, Vectorize } from "@cloudflare/workers-types";

import {
  TICKET_EVENT_DOMAINS,
  matchesDomainOrSubdomain,
} from "#shared/domain/source-domains.ts";
import {
  buildSearchDocument,
  CURRENT_EMBEDDING_VERSION,
  generateEmbedding,
} from "#shared/lib/ai/embeddings.ts";
import { EVENT_KIND_SQL } from "#shared/lib/db/event-columns.ts";
import { sqlScheduledInScope } from "#shared/lib/db/event-visibility.ts";
import { writeEvent } from "#shared/lib/db/event-write.ts";
import { isProcessReadOnly } from "#shared/lib/db/read-only.ts";
import { sourceForEmbedding } from "#shared/lib/db/vector-sync.ts";

import {
  retrieveBackground,
  type RetrieveBackgroundOptions,
} from "./retrieve.ts";
import {
  ENRICHMENT_VERSION,
  buildCulturalEntityKey,
  clearEventBackgroundInvalidation,
  readCulturalEntity,
  readEventBackground,
  upsertCulturalEntity,
  upsertEventBackground,
} from "./store.server.ts";
import {
  buildBackgroundSearchText,
  synthesizeEventBackground,
  type SynthesizeEventFn,
} from "./synthesize.ts";
import type {
  BackgroundQueryContext,
  BackgroundSourceRef,
  BackgroundWorkType,
  EventBackgroundStructuredFacts,
  FetchLike,
  ProviderApiKeys,
} from "./types.ts";

export const FAILED_RETRY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export interface EventBackgroundCandidate {
  id: string;
  name: string;
  event_kind: string | null;
  venue_id: string | null;
  venue_name: string | null;
  venue_neighborhood: string | null;
  location_hidden: number | null;
  location_tba: number;
  ticket_url: string | null;
  organizer_name: string | null;
  performers: string | null;
  description_es: string | null;
  description_en: string | null;
  categories: string;
  facets: string;
  price: number | null;
  is_free: number;
  search_document: string | null;
  embedding_version: number;
}

export interface EnrichEventBackgroundOptions extends ProviderApiKeys {
  fetchFn?: FetchLike | undefined;
  synthesize?: SynthesizeEventFn | undefined;
  embedText?:
    | ((text: string, abortSignal?: AbortSignal) => Promise<number[]>)
    | undefined;
  nowMs?: number | undefined;
  abortSignal?: AbortSignal | undefined;
}

export interface EnrichEventBackgroundOutcome {
  eventId: string;
  status: "completed" | "no_match" | "skipped" | "failed" | "unchanged";
  matchConfidence: "confirmed" | "unverified_title" | null;
  fromEntityCache: boolean;
  vectorUpdated: boolean;
  exaQuotaOrRateLimited?: boolean;
}

function parsePerformers(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Array<{ name?: unknown }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => (typeof item?.name === "string" ? item.name.trim() : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function buildEventSourceFingerprint(event: {
  name: string;
  event_kind: string | null;
  venue_id: string | null;
  location_hidden?: number | null;
  location_tba?: number;
  ticket_url: string | null;
  performers: string | null;
  organizer_name: string | null;
  description_es: string | null;
}): string {
  const parts = [
    event.name,
    event.event_kind ?? "",
    event.venue_id ?? "",
    event.location_hidden === 1 ? "hidden" : "",
    event.location_tba === 1 ? "tba" : "",
    event.ticket_url ?? "",
    event.performers ?? "[]",
    event.organizer_name ?? "",
    event.description_es ?? "",
  ];
  return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

export function selectBackgroundTarget(event: {
  name: string;
  event_kind: string | null;
  organizer_name: string | null;
  performers: string | null;
}): {
  kind: "work" | "artist";
  workType: BackgroundWorkType;
  subject: string;
  creator: string | null;
} {
  const performers = parsePerformers(event.performers);
  const workType: BackgroundWorkType =
    (event.event_kind as BackgroundWorkType | null) ?? "other";

  if (workType === "music" && performers.length > 0) {
    return {
      kind: "artist",
      workType: "music",
      subject: performers[0],
      creator: null,
    };
  }

  return {
    kind: "work",
    workType,
    subject: event.name,
    creator: performers[0] ?? event.organizer_name ?? null,
  };
}

function canCacheCanonicalEntity(input: {
  kind: "work" | "artist";
  creator: string | null;
  matchSignals: readonly string[];
  sources: readonly BackgroundSourceRef[];
}): boolean {
  const hasReusableSource = input.sources.some(
    (s) => !matchesDomainOrSubdomain(s.domain, TICKET_EVENT_DOMAINS)
  );
  if (!hasReusableSource) return false;
  if (input.kind === "artist") return true;
  if (input.creator) return true;
  // Venue-scoped work confirmations (e.g. Alternativa Teatral venue match without creator)
  // are safe only when keyed with venueScope; event-only ticket/official pages are never cached.
  const onlyEventPageSignal =
    input.matchSignals.length > 0 &&
    input.matchSignals.every(
      (sig) =>
        sig === "ticket_page" ||
        sig === "official_page" ||
        sig === "llm_verified"
    );
  return !onlyEventPageSignal;
}

async function syncConfirmedSearchDocument(
  db: D1Database,
  vectors: Vectorize | null,
  event: EventBackgroundCandidate,
  searchText: string,
  embedText: (text: string, abortSignal?: AbortSignal) => Promise<number[]>,
  abortSignal?: AbortSignal
): Promise<boolean> {
  if (!vectors) return false;
  try {
    // Match `events_with_venues` / `event-write.ts` / `vector-sync.ts`: only `location_hidden = 1` strips venue.
    const hideVenue = event.location_hidden === 1;
    const baseInput = sourceForEmbedding({
      name: event.name,
      description_es: event.description_es,
      description_en: event.description_en,
      categories: event.categories,
      facets: event.facets,
      price: event.price,
      is_free: event.is_free,
      venue_name: hideVenue ? null : event.venue_name,
      venue_neighborhood: hideVenue ? null : event.venue_neighborhood,
    });
    const searchDocument = buildSearchDocument(baseInput, {
      backgroundText: searchText,
    });
    if (
      searchDocument === event.search_document &&
      event.embedding_version >= CURRENT_EMBEDDING_VERSION
    ) {
      return false;
    }
    const embedding = await embedText(searchDocument, abortSignal);
    const write = await writeEvent(db, vectors, {
      writer: "maintenance",
      id: event.id,
      patch: {
        embedding,
        search_document: searchDocument,
        embedding_version: CURRENT_EMBEDDING_VERSION,
      },
      guard: {
        sql: `status = 'scheduled' AND embedding_version IS ? AND search_document IS ?
          AND EXISTS (SELECT 1 FROM events_with_venues v WHERE v.id = events.id AND v.name IS ? AND v.venue_name IS ?)`,
        values: [
          event.embedding_version,
          event.search_document,
          event.name,
          hideVenue ? null : event.venue_name,
        ],
      },
    });
    if (write.vectorFailure) {
      console.warn(
        "[event-background] Vectorize upsert failed:",
        event.id,
        write.vectorFailure.error
      );
    }
    return write.vectorUpdated;
  } catch (error) {
    abortSignal?.throwIfAborted();
    console.warn(
      "[event-background] Failed syncing confirmed search document:",
      event.id,
      error
    );
    return false;
  }
}

export async function enrichSingleEventBackground(
  db: D1Database,
  vectors: Vectorize | null,
  event: EventBackgroundCandidate,
  options: EnrichEventBackgroundOptions = {}
): Promise<EnrichEventBackgroundOutcome> {
  if (isProcessReadOnly()) {
    return {
      eventId: event.id,
      status: "skipped",
      matchConfidence: null,
      fromEntityCache: false,
      vectorUpdated: false,
    };
  }

  options.abortSignal?.throwIfAborted();
  const nowMs = options.nowMs ?? Date.now();
  const fingerprint = buildEventSourceFingerprint(event);
  const existing = await readEventBackground(db, event.id);
  if (
    existing &&
    existing.enrichmentVersion === ENRICHMENT_VERSION &&
    existing.sourceFingerprint === fingerprint &&
    existing.status !== "failed"
  ) {
    if (existing.invalidatedAt) {
      await clearEventBackgroundInvalidation(db, event.id);
    }
    return {
      eventId: event.id,
      status: "unchanged",
      matchConfidence: existing.matchConfidence,
      fromEntityCache: false,
      vectorUpdated: false,
    };
  }

  const target = selectBackgroundTarget(event);
  if (
    (target.workType === "fair" || target.workType === "workshop") &&
    !event.ticket_url
  ) {
    await upsertEventBackground(
      db,
      {
        eventId: event.id,
        status: "skipped",
        matchConfidence: null,
        matchSignals: [],
        entityKeys: [],
        contextEs: null,
        contextEn: null,
        structuredFacts: { genres: [], vibeTags: [] },
        sources: [],
        searchText: null,
        sourceFingerprint: fingerprint,
      },
      nowMs
    );
    return {
      eventId: event.id,
      status: "skipped",
      matchConfidence: null,
      fromEntityCache: false,
      vectorUpdated: false,
    };
  }

  const hideVenue = event.location_hidden === 1 || event.location_tba === 1;
  const venueName = hideVenue ? null : event.venue_name;
  // Without a creator, scope work entity keys by venue (or skip cache when venue is unknown)
  // so generic titles never cross-contaminate unrelated venues.
  const needsVenueScope = target.kind === "work" && !target.creator;
  // Visits belong to the listing rather than a reusable work; keep their context out of the entity cache.
  const canUseEntityCache =
    target.workType !== "guided_visit" &&
    (!needsVenueScope || Boolean(venueName));
  const entityKey = buildCulturalEntityKey({
    entityKind: target.kind,
    workType: target.workType,
    canonicalName: target.subject,
    creator: target.creator,
    venueScope: needsVenueScope ? venueName : null,
  });

  const cachedEntity = canUseEntityCache
    ? await readCulturalEntity(db, entityKey, nowMs)
    : null;
  if (cachedEntity) {
    const structuredFacts: EventBackgroundStructuredFacts = {
      canonicalTitle: cachedEntity.canonicalName,
      ...(cachedEntity.originalTitle
        ? { originalTitle: cachedEntity.originalTitle }
        : {}),
      ...(cachedEntity.creator ? { creator: cachedEntity.creator } : {}),
      ...(cachedEntity.year ? { year: cachedEntity.year } : {}),
      ...(cachedEntity.country ? { country: cachedEntity.country } : {}),
      ...(cachedEntity.runtimeMinutes
        ? { durationMinutes: cachedEntity.runtimeMinutes }
        : {}),
      ...(cachedEntity.originalLanguage
        ? { originalLanguage: cachedEntity.originalLanguage }
        : {}),
      genres: cachedEntity.genres,
      vibeTags: [],
      ...(Object.keys(cachedEntity.externalLinks).length > 0
        ? {
            previewLinks: {
              ...(cachedEntity.externalLinks.audioPreviewUrl
                ? {
                    audioPreviewUrl: cachedEntity.externalLinks.audioPreviewUrl,
                  }
                : {}),
              ...(cachedEntity.externalLinks.appleMusicUrl
                ? { appleMusicUrl: cachedEntity.externalLinks.appleMusicUrl }
                : {}),
              ...(cachedEntity.externalLinks.bandcampUrl
                ? { bandcampUrl: cachedEntity.externalLinks.bandcampUrl }
                : {}),
              ...(cachedEntity.externalLinks.youtubeTrailerUrl
                ? {
                    youtubeTrailerUrl:
                      cachedEntity.externalLinks.youtubeTrailerUrl,
                  }
                : {}),
            },
          }
        : {}),
    };
    const searchText = buildBackgroundSearchText({
      matchConfidence: cachedEntity.matchConfidence,
      contextEs: cachedEntity.summaryEs,
      contextEn: cachedEntity.summaryEn,
      structuredFacts,
    });

    await upsertEventBackground(
      db,
      {
        eventId: event.id,
        status: "completed",
        matchConfidence: cachedEntity.matchConfidence,
        matchSignals: ["entity_cache"],
        entityKeys: [cachedEntity.entityKey],
        contextEs: cachedEntity.summaryEs,
        contextEn: cachedEntity.summaryEn,
        structuredFacts,
        sources: cachedEntity.sources,
        searchText,
        sourceFingerprint: fingerprint,
      },
      nowMs
    );

    const vectorUpdated =
      cachedEntity.matchConfidence === "confirmed" && searchText
        ? await syncConfirmedSearchDocument(
            db,
            vectors,
            event,
            searchText,
            options.embedText ?? generateEmbedding,
            options.abortSignal
          )
        : false;

    return {
      eventId: event.id,
      status: "completed",
      matchConfidence: cachedEntity.matchConfidence,
      fromEntityCache: true,
      vectorUpdated,
    };
  }

  const queryCtx: BackgroundQueryContext = {
    subject: target.subject,
    kind: target.kind,
    workType: target.workType,
    creator: target.creator,
    locale: "es",
    venueName,
    ticketUrl: hideVenue ? null : event.ticket_url,
    websiteUrl: null,
  };

  const retrieveOpts: RetrieveBackgroundOptions = {
    fetchFn: options.fetchFn,
    abortSignal: options.abortSignal,
    serperApiKey: options.serperApiKey,
    exaApiKey: options.exaApiKey,
    tmdbApiKey: options.tmdbApiKey,
    googleBooksApiKey: options.googleBooksApiKey,
  };

  try {
    const retrieved = await retrieveBackground(queryCtx, retrieveOpts);
    if (!retrieved.providerConfirmed && retrieved.exaQuotaOrRateLimited) {
      await upsertEventBackground(
        db,
        {
          eventId: event.id,
          status: "failed",
          matchConfidence: null,
          matchSignals: [],
          entityKeys: [],
          contextEs: null,
          contextEn: null,
          structuredFacts: { genres: [], vibeTags: [] },
          sources: [],
          searchText: null,
          sourceFingerprint: fingerprint,
          error: "exa_quota_or_rate_limited",
        },
        nowMs
      );
      return {
        eventId: event.id,
        status: "failed",
        matchConfidence: null,
        fromEntityCache: false,
        vectorUpdated: false,
        exaQuotaOrRateLimited: true,
      };
    }
    if (retrieved.snippets.length === 0) {
      await upsertEventBackground(
        db,
        {
          eventId: event.id,
          status: "no_match",
          matchConfidence: null,
          matchSignals: [],
          entityKeys: [],
          contextEs: null,
          contextEn: null,
          structuredFacts: { genres: [], vibeTags: [] },
          sources: [],
          searchText: null,
          sourceFingerprint: fingerprint,
        },
        nowMs
      );
      return {
        eventId: event.id,
        status: "no_match",
        matchConfidence: null,
        fromEntityCache: false,
        vectorUpdated: false,
      };
    }

    const performers = parsePerformers(event.performers);
    const synthesized = await synthesizeEventBackground(
      {
        eventName: event.name,
        workType: target.workType,
        venueName,
        performers,
        organizerName: event.organizer_name,
        descriptionEs: event.description_es,
        retrieved,
      },
      options.synthesize,
      options.abortSignal
    );

    if (!synthesized) {
      await upsertEventBackground(
        db,
        {
          eventId: event.id,
          status: "failed",
          matchConfidence: null,
          matchSignals: [],
          entityKeys: [],
          contextEs: null,
          contextEn: null,
          structuredFacts: { genres: [], vibeTags: [] },
          sources: [],
          searchText: null,
          sourceFingerprint: fingerprint,
          error: "Synthesis returned null",
        },
        nowMs
      );
      return {
        eventId: event.id,
        status: "failed",
        matchConfidence: null,
        fromEntityCache: false,
        vectorUpdated: false,
      };
    }

    if (synthesized.status === "no_match") {
      await upsertEventBackground(
        db,
        {
          eventId: event.id,
          status: "no_match",
          matchConfidence: null,
          matchSignals: [],
          entityKeys: [],
          contextEs: null,
          contextEn: null,
          structuredFacts: { genres: [], vibeTags: [] },
          sources: [],
          searchText: null,
          sourceFingerprint: fingerprint,
        },
        nowMs
      );
      return {
        eventId: event.id,
        status: "no_match",
        matchConfidence: null,
        fromEntityCache: false,
        vectorUpdated: false,
      };
    }

    const sources: BackgroundSourceRef[] = retrieved.snippets.map((s) => ({
      title: s.sourceTitle,
      domain: s.sourceDomain,
      url: s.sourceUrl,
    }));
    const searchText = buildBackgroundSearchText(synthesized);
    const cacheableEntity =
      canUseEntityCache &&
      canCacheCanonicalEntity({
        kind: target.kind,
        creator: target.creator,
        matchSignals: synthesized.matchSignals,
        sources,
      });

    if (cacheableEntity) {
      await upsertCulturalEntity(
        db,
        {
          entityKey,
          entityKind: target.kind,
          workType: target.workType,
          canonicalName:
            synthesized.structuredFacts.canonicalTitle ?? target.subject,
          creator: synthesized.structuredFacts.creator ?? target.creator,
          year: synthesized.structuredFacts.year ?? null,
          country: synthesized.structuredFacts.country ?? null,
          originalTitle: synthesized.structuredFacts.originalTitle ?? null,
          runtimeMinutes: synthesized.structuredFacts.durationMinutes ?? null,
          originalLanguage:
            synthesized.structuredFacts.originalLanguage ?? null,
          genres: synthesized.structuredFacts.genres,
          summaryEs: synthesized.contextEs,
          summaryEn: synthesized.contextEn,
          externalLinks: {
            ...synthesized.structuredFacts.previewLinks,
            ...(retrieved.metadata.externalUrl
              ? { externalUrl: retrieved.metadata.externalUrl }
              : {}),
          },
          sources,
          matchConfidence: synthesized.matchConfidence,
        },
        nowMs
      );
    }

    await upsertEventBackground(
      db,
      {
        eventId: event.id,
        status: "completed",
        matchConfidence: synthesized.matchConfidence,
        matchSignals: synthesized.matchSignals,
        entityKeys: cacheableEntity ? [entityKey] : [],
        contextEs: synthesized.contextEs,
        contextEn: synthesized.contextEn,
        structuredFacts: synthesized.structuredFacts,
        sources,
        searchText,
        sourceFingerprint: fingerprint,
      },
      nowMs
    );

    const vectorUpdated =
      synthesized.matchConfidence === "confirmed" && searchText
        ? await syncConfirmedSearchDocument(
            db,
            vectors,
            event,
            searchText,
            options.embedText ?? generateEmbedding,
            options.abortSignal
          )
        : false;

    return {
      eventId: event.id,
      status: "completed",
      matchConfidence: synthesized.matchConfidence,
      fromEntityCache: false,
      vectorUpdated,
    };
  } catch (error) {
    options.abortSignal?.throwIfAborted();
    const message = error instanceof Error ? error.message : String(error);
    await upsertEventBackground(
      db,
      {
        eventId: event.id,
        status: "failed",
        matchConfidence: null,
        matchSignals: [],
        entityKeys: [],
        contextEs: null,
        contextEn: null,
        structuredFacts: { genres: [], vibeTags: [] },
        sources: [],
        searchText: null,
        sourceFingerprint: fingerprint,
        error: message.slice(0, 300),
      },
      nowMs
    ).catch(() => {});
    return {
      eventId: event.id,
      status: "failed",
      matchConfidence: null,
      fromEntityCache: false,
      vectorUpdated: false,
    };
  }
}

export interface BatchEventBackgroundResult {
  selected: number;
  completed: number;
  confirmed: number;
  unverified: number;
  noMatch: number;
  skipped: number;
  failed: number;
  unchanged: number;
  fromEntityCache: number;
  vectorsUpdated: number;
}

export async function enrichScheduledEventBackgrounds(
  db: D1Database,
  vectors: Vectorize | null,
  options: EnrichEventBackgroundOptions & {
    limit?: number;
    startsAfter?: string;
  } = {}
): Promise<BatchEventBackgroundResult> {
  const nowMs = options.nowMs ?? Date.now();
  const limit = Math.max(1, Math.min(options.limit ?? 15, 50));
  const startsAfter = options.startsAfter ?? new Date(nowMs).toISOString();
  const retryBeforeIso = new Date(
    nowMs - FAILED_RETRY_COOLDOWN_MS
  ).toISOString();

  const { results } = await db
    .prepare(
      `SELECT e.id, e.name, ${EVENT_KIND_SQL} AS event_kind, e.venue_id, v.name AS venue_name,
              v.neighborhood AS venue_neighborhood, e.location_hidden, e.location_tba,
              e.ticket_url, e.organizer_name, e.performers, e.description_es, e.description_en,
              e.categories, e.facets, e.price, e.is_free, e.search_document, e.embedding_version
       FROM events e
       LEFT JOIN venues v ON v.id = e.venue_id
       LEFT JOIN event_background eb ON eb.event_id = e.id
       WHERE ${sqlScheduledInScope("e")}
         AND e.starts_at >= ?
         AND (
           eb.event_id IS NULL
           OR eb.enrichment_version != ?
           OR eb.invalidated_at IS NOT NULL
           OR (eb.status = 'failed' AND eb.updated_at <= ?)
         )
       ORDER BY (eb.event_id IS NOT NULL AND eb.enrichment_version != ?) DESC,
                (eb.event_id IS NULL) DESC,
                (eb.invalidated_at IS NOT NULL) DESC,
                (eb.status = 'failed') ASC,
                e.starts_at ASC,
                e.id ASC
       LIMIT ?`
    )
    .bind(
      startsAfter,
      ENRICHMENT_VERSION,
      retryBeforeIso,
      ENRICHMENT_VERSION,
      limit
    )
    .all<EventBackgroundCandidate>();

  const summary: BatchEventBackgroundResult = {
    selected: results.length,
    completed: 0,
    confirmed: 0,
    unverified: 0,
    noMatch: 0,
    skipped: 0,
    failed: 0,
    unchanged: 0,
    fromEntityCache: 0,
    vectorsUpdated: 0,
  };

  // Process sequentially so multiple occurrences of the same work/artist in one batch
  // populate and immediately reuse `cultural_entities` without racing.
  let exaDisabled = false;
  for (const row of results) {
    if (options.abortSignal?.aborted) break;
    const outcome = await enrichSingleEventBackground(
      db,
      vectors,
      row,
      exaDisabled ? { ...options, exaApiKey: undefined } : options
    );
    if (outcome.exaQuotaOrRateLimited) {
      exaDisabled = true;
    }
    if (outcome.status === "completed") summary.completed++;
    else if (outcome.status === "no_match") summary.noMatch++;
    else if (outcome.status === "skipped") summary.skipped++;
    else if (outcome.status === "failed") summary.failed++;
    else if (outcome.status === "unchanged") summary.unchanged++;

    if (outcome.matchConfidence === "confirmed") summary.confirmed++;
    else if (outcome.matchConfidence === "unverified_title")
      summary.unverified++;
    if (outcome.fromEntityCache) summary.fromEntityCache++;
    if (outcome.vectorUpdated) summary.vectorsUpdated++;
  }

  return summary;
}
