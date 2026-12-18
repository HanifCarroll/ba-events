/**
 * Reusable venue profile enrichment for BA Eventos.
 * Enriches active venues once and caches profiles for 90 days.
 */

import type { D1Database } from "@cloudflare/workers-types";

import {
  sqlPublicLocation,
  sqlScheduledInScope,
} from "#shared/lib/db/event-visibility.ts";
import { isProcessReadOnly } from "#shared/lib/db/read-only.ts";

import { FAILED_RETRY_COOLDOWN_MS } from "./enrich-event.ts";
import { retrieveBackground } from "./retrieve.ts";
import {
  VENUE_PROFILE_VERSION,
  readVenueProfile,
  upsertVenueProfile,
} from "./store.server.ts";
import {
  synthesizeVenueProfile,
  type SynthesizeVenueFn,
} from "./synthesize.ts";
import type { BackgroundSourceRef, FetchLike } from "./types.ts";
import {
  discoverVenueInstagramHandle,
  persistVenueInstagramIfEmpty,
  type VerifyVenueInstagramFn,
} from "./venue-instagram.ts";

export interface VenueProfileCandidate {
  id: string;
  name: string;
  neighborhood: string | null;
  address: string | null;
  website: string | null;
  instagram_handle?: string | null;
}

export interface EnrichVenueProfileOptions {
  fetchFn?: FetchLike | undefined;
  synthesize?: SynthesizeVenueFn | undefined;
  verifyInstagram?: VerifyVenueInstagramFn | undefined;
  serperApiKey?: string | undefined;
  exaApiKey?: string | undefined;
  nowMs?: number | undefined;
  abortSignal?: AbortSignal | undefined;
}

export async function enrichSingleVenueProfile(
  db: D1Database,
  venue: VenueProfileCandidate,
  options: EnrichVenueProfileOptions = {}
): Promise<{
  venueId: string;
  status: "completed" | "no_match" | "failed" | "unchanged";
}> {
  if (isProcessReadOnly()) {
    return { venueId: venue.id, status: "unchanged" };
  }

  options.abortSignal?.throwIfAborted();
  const nowMs = options.nowMs ?? Date.now();
  if (!venue.instagram_handle?.trim()) {
    try {
      const igFound = await discoverVenueInstagramHandle(db, venue, {
        fetchFn: options.fetchFn,
        serperApiKey: options.serperApiKey,
        verifyFn: options.verifyInstagram,
        abortSignal: options.abortSignal,
      });
      if (igFound.handle) {
        await persistVenueInstagramIfEmpty(db, venue.id, igFound.handle, nowMs);
      }
    } catch {
      options.abortSignal?.throwIfAborted();
    }
  }

  const existing = await readVenueProfile(db, venue.id, nowMs);
  if (existing && existing.status !== "failed") {
    return { venueId: venue.id, status: "unchanged" };
  }

  try {
    const retrieved = await retrieveBackground(
      {
        subject: venue.name,
        kind: "venue",
        creator: null,
        locale: "es",
        venueName: venue.name,
        ticketUrl: null,
        websiteUrl: venue.website,
      },
      {
        fetchFn: options.fetchFn,
        abortSignal: options.abortSignal,
        serperApiKey: options.serperApiKey,
        exaApiKey: options.exaApiKey,
      }
    );

    if (retrieved.snippets.length === 0) {
      await upsertVenueProfile(
        db,
        {
          venueId: venue.id,
          status: "no_match",
          summaryEs: null,
          summaryEn: null,
          spaceType: null,
          logistics: { vibeTags: [] },
          sources: [],
        },
        nowMs
      );
      return { venueId: venue.id, status: "no_match" };
    }

    const synthesized = await synthesizeVenueProfile(
      {
        venueName: venue.name,
        neighborhood: venue.neighborhood,
        address: venue.address,
        website: venue.website,
        retrieved,
      },
      options.synthesize,
      options.abortSignal
    );

    if (!synthesized || synthesized.status === "no_match") {
      const status = synthesized?.status === "no_match" ? "no_match" : "failed";
      await upsertVenueProfile(
        db,
        {
          venueId: venue.id,
          status,
          summaryEs: null,
          summaryEn: null,
          spaceType: null,
          logistics: { vibeTags: [] },
          sources: [],
        },
        nowMs
      );
      return { venueId: venue.id, status };
    }

    const sources: BackgroundSourceRef[] = retrieved.snippets.map((s) => ({
      title: s.sourceTitle,
      domain: s.sourceDomain,
      url: s.sourceUrl,
    }));

    await upsertVenueProfile(
      db,
      {
        venueId: venue.id,
        status: "completed",
        summaryEs: synthesized.summaryEs,
        summaryEn: synthesized.summaryEn,
        spaceType: synthesized.spaceType,
        logistics: synthesized.logistics,
        sources,
      },
      nowMs
    );

    return { venueId: venue.id, status: "completed" };
  } catch {
    options.abortSignal?.throwIfAborted();
    await upsertVenueProfile(
      db,
      {
        venueId: venue.id,
        status: "failed",
        summaryEs: null,
        summaryEn: null,
        spaceType: null,
        logistics: { vibeTags: [] },
        sources: [],
      },
      nowMs
    ).catch(() => {});
    return { venueId: venue.id, status: "failed" };
  }
}

export interface BatchVenueProfileResult {
  selected: number;
  completed: number;
  noMatch: number;
  failed: number;
  unchanged: number;
}

export async function enrichVenueProfilesBatch(
  db: D1Database,
  options: EnrichVenueProfileOptions & {
    limit?: number;
    startsAfter?: string;
  } = {}
): Promise<BatchVenueProfileResult> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const startsAfter = options.startsAfter ?? nowIso;
  const retryBeforeIso = new Date(
    nowMs - FAILED_RETRY_COOLDOWN_MS
  ).toISOString();
  const limit = Math.max(1, Math.min(options.limit ?? 15, 50));

  const { results } = await db
    .prepare(
      `SELECT v.id, v.name, v.neighborhood, v.address, v.website, v.instagram_handle,
              COUNT(e.id) AS upcoming_count
       FROM venues v
       JOIN events e ON e.venue_id = v.id
       LEFT JOIN venue_profiles vp ON vp.venue_id = v.id
       WHERE ${sqlScheduledInScope("e")}
         AND e.starts_at >= ?
         AND ${sqlPublicLocation("e")}
         AND (
           vp.venue_id IS NULL
           OR vp.expires_at <= ?
           OR vp.enrichment_version != ?
           OR (vp.status = 'failed' AND vp.updated_at <= ?)
         )
       GROUP BY v.id
       ORDER BY (vp.venue_id IS NOT NULL AND vp.enrichment_version != ?) DESC,
                (vp.venue_id IS NULL) DESC,
                (vp.status = 'failed') ASC,
                upcoming_count DESC,
                v.name ASC
       LIMIT ?`
    )
    .bind(
      startsAfter,
      nowIso,
      VENUE_PROFILE_VERSION,
      retryBeforeIso,
      VENUE_PROFILE_VERSION,
      limit
    )
    .all<VenueProfileCandidate & { upcoming_count: number }>();

  const summary: BatchVenueProfileResult = {
    selected: results.length,
    completed: 0,
    noMatch: 0,
    failed: 0,
    unchanged: 0,
  };

  const concurrency = 3;
  for (let i = 0; i < results.length; i += concurrency) {
    if (options.abortSignal?.aborted) break;
    const chunk = results.slice(i, i + concurrency);
    const outcomes = await Promise.all(
      chunk.map((row) => enrichSingleVenueProfile(db, row, options))
    );
    for (const outcome of outcomes) {
      summary[outcome.status === "no_match" ? "noMatch" : outcome.status]++;
    }
  }

  return summary;
}
