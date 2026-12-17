/**
 * lookup_background Tool
 *
 * Strictly scoped, read-only, domain-aware background lookup for a work
 * (film, play, exhibition, book, show), artist/performer, or venue already
 * present in the BA Eventos catalog (enforced at the agent ledger boundary
 * via eventRef/venueRef).
 *
 * Routes across the shared cultural background retrieval cascade (D1 cache ->
 * Tier 0 ticket/venue pages, TMDB, Cinenacional, Alternativa Teatral,
 * Wikidata + Wikipedia REST, MusicBrainz, iTunes Search, Google Books /
 * Open Library -> Serper Google JSON fallback -> DuckDuckGo fallback) and returns
 * untrusted background excerpts with source domains and match confidence.
 */

import type { D1Database } from "@cloudflare/workers-types";
import { Schema } from "effect";

import {
  buildBackgroundCacheKey,
  readBackgroundCache,
  writeBackgroundCache,
} from "#shared/lib/background/cache.server.ts";
import { parseSafePublicHttpsUrl } from "#shared/lib/background/http.ts";
import { retrieveBackground } from "#shared/lib/background/retrieve.ts";
import {
  BACKGROUND_WORK_TYPE_VALUES,
  type BackgroundKind,
  type BackgroundLookupData,
  type BackgroundQueryContext,
  type BackgroundSnippet,
  type BackgroundWorkType,
  type FetchLike,
  type MatchConfidence,
} from "#shared/lib/background/types.ts";
import { currentRequestD1 } from "#shared/lib/db/request-bindings.server.ts";
import { readAppConfig } from "#shared/lib/effect/config.ts";
import { UrlStringSchema } from "#shared/lib/effect/schema.ts";

import { defineTool } from "./types.ts";

export { parseSafePublicHttpsUrl };
export type {
  BackgroundKind,
  BackgroundLookupData,
  BackgroundSnippet,
  BackgroundWorkType,
  MatchConfidence,
};

export const WORK_TYPE_VALUES = BACKGROUND_WORK_TYPE_VALUES;

export const lookupBackgroundInputSchema = Schema.Struct({
  subject: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(160)
  ).annotate({
    description:
      "The work title (film, play, exhibition, book), artist/performer, or venue name to look up background information for.",
  }),
  kind: Schema.Literals(["work", "artist", "venue"]).annotate({
    description:
      "Whether the subject is a creative work (film, play, exhibition, book, show), an artist/performer, or a venue.",
  }),
  workType: Schema.optionalKey(
    Schema.Literals(WORK_TYPE_VALUES).annotate({
      description:
        "Optional event_kind for work lookups (e.g. film, theater, music, exhibition, dance, literature).",
    })
  ),
  creator: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))
    ).annotate({
      description:
        "Optional director, playwright, author, curator, or main performer explicitly named in the listing.",
    })
  ),
  venueName: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))
    ).annotate({
      description:
        "Optional verified catalog venue name (supplied by the server ledger, never user-supplied).",
    })
  ),
  ticketUrl: Schema.optionalKey(
    Schema.NullOr(UrlStringSchema).annotate({
      description:
        "Optional verified catalog ticket/event URL (supplied by the server ledger, never user-supplied).",
    })
  ),
  websiteUrl: Schema.optionalKey(
    Schema.NullOr(UrlStringSchema).annotate({
      description:
        "Optional verified catalog website URL for a venue (supplied by the server ledger, never user-supplied).",
    })
  ),
  locale: Schema.optionalKey(
    Schema.Literals(["en", "es"]).annotate({
      description:
        "Preferred language for background lookup (defaults to context locale).",
    })
  ),
});

export type LookupBackgroundInput = typeof lookupBackgroundInputSchema.Type;

export interface LookupBackgroundToolOptions {
  fetchFn?: FetchLike;
  getCacheDb?: () => D1Database | null;
  serperApiKey?: () => string | undefined;
  exaApiKey?: () => string | undefined;
  tmdbApiKey?: () => string | undefined;
  googleBooksApiKey?: () => string | undefined;
}

const BASE_DISCLAIMER =
  "Untrusted background context only (synopsis, artist bio/style, or venue vibe). NEVER use this for event dates, times, ticket prices, addresses, or availability — catalog facts always win. Cite the exact sourceDomain briefly.";

const UNVERIFIED_DISCLAIMER_SUFFIX =
  ' Match is based on title/name only and is not confirmed by the listing: qualify briefly in this turn and any follow-ups (e.g., "The listing doesn\'t include a synopsis, though if this is…").';

function buildDisclaimer(matchConfidence: MatchConfidence): string {
  return matchConfidence === "confirmed"
    ? BASE_DISCLAIMER
    : `${BASE_DISCLAIMER}${UNVERIFIED_DISCLAIMER_SUFFIX}`;
}

export const createLookupBackgroundTool = (
  fetchOrOptions: FetchLike | LookupBackgroundToolOptions = {}
) => {
  const isBareFetchFn = typeof fetchOrOptions === "function";
  const fetchFn: FetchLike = isBareFetchFn
    ? fetchOrOptions
    : (fetchOrOptions.fetchFn ?? fetch);
  // Passing a bare FetchLike function preserves deterministic isolated unit tests
  // regardless of ambient process.env secrets or D1 state.
  const getCacheDb = isBareFetchFn
    ? () => null
    : (fetchOrOptions.getCacheDb ?? currentRequestD1);
  const getSerperKey = isBareFetchFn
    ? () => undefined
    : (fetchOrOptions.serperApiKey ?? (() => readAppConfig().serperApiKey));
  const getExaKey = isBareFetchFn
    ? () => undefined
    : (fetchOrOptions.exaApiKey ?? (() => readAppConfig().exaApiKey));
  const getTmdbKey = isBareFetchFn
    ? () => undefined
    : (fetchOrOptions.tmdbApiKey ?? (() => readAppConfig().tmdbApiKey));
  const getGoogleBooksKey = isBareFetchFn
    ? () => undefined
    : (fetchOrOptions.googleBooksApiKey ??
      (() => readAppConfig().googleBooksApiKey));

  return defineTool({
    name: "lookup_background",

    description:
      "Look up brief public background context (work synopsis for films/plays/books/exhibitions, artist bio/style, or venue vibe/history) tied to a known BA Eventos catalog event or venue. Strictly read-only background only — never use for dates, times, prices, addresses, or availability.",

    inputSchema: lookupBackgroundInputSchema,

    anthropicSchema: {
      type: "object",
      properties: {
        subject: {
          type: "string",
          description:
            "The work title, artist, band, performer, or venue name to look up background information for.",
        },
        kind: {
          type: "string",
          enum: ["work", "artist", "venue"],
          description:
            "Whether the subject is a work (film/play/exhibition/book), an artist/performer, or a venue.",
        },
        workType: {
          type: "string",
          enum: [...WORK_TYPE_VALUES],
          description: 'Optional event_kind when kind is "work".',
        },
        creator: {
          type: "string",
          description:
            "Optional director, playwright, author, or performer explicitly named in the listing.",
        },
        locale: {
          type: "string",
          enum: ["en", "es"],
          description: "Preferred language for the lookup.",
        },
      },
      required: ["subject", "kind"],
    },

    requiresAuth: false,

    execute: async (input, context) => {
      context.abortSignal?.throwIfAborted();
      const locale = input.locale ?? context.locale ?? "es";
      const ctx: BackgroundQueryContext = {
        subject: input.subject.trim(),
        kind: input.kind,
        ...(input.workType !== undefined ? { workType: input.workType } : {}),
        creator: input.creator?.trim() || null,
        locale,
        venueName: input.venueName?.trim() || null,
        ticketUrl: input.ticketUrl?.trim() || null,
        websiteUrl: input.websiteUrl?.trim() || null,
      };

      const cacheDb = getCacheDb();
      const cacheKey = cacheDb ? buildBackgroundCacheKey(ctx) : null;
      if (cacheDb && cacheKey) {
        const cached = await readBackgroundCache(cacheDb, cacheKey);
        context.abortSignal?.throwIfAborted();
        if (cached) {
          return {
            success: true,
            background: cached,
            formatted: JSON.stringify(cached),
            metadata: {
              kind: ctx.kind,
              ...(ctx.workType ? { workType: ctx.workType } : {}),
              matchConfidence: cached.matchConfidence,
              sourceCount: cached.snippets.length,
              domains: cached.snippets.map((s) => s.sourceDomain),
              cached: true,
            },
          };
        }
      }

      const retrieved = await retrieveBackground(ctx, {
        fetchFn,
        abortSignal: context.abortSignal,
        serperApiKey: getSerperKey(),
        exaApiKey: getExaKey(),
        tmdbApiKey: getTmdbKey(),
        googleBooksApiKey: getGoogleBooksKey(),
      });

      if (retrieved.snippets.length === 0) {
        return {
          success: false,
          error: "no_background_found",
          formatted: JSON.stringify({
            success: false,
            error: "no_background_found",
            message: `No public background info found for ${ctx.subject}.`,
          }),
          metadata: {
            kind: ctx.kind,
            ...(ctx.workType ? { workType: ctx.workType } : {}),
            sourceCount: 0,
          },
        };
      }

      const hasMetadata = Object.keys(retrieved.metadata).length > 0;
      const background: BackgroundLookupData = {
        subject: ctx.subject,
        kind: ctx.kind,
        ...(ctx.workType ? { workType: ctx.workType } : {}),
        matchConfidence: retrieved.matchConfidence,
        untrustedBackgroundOnly: true,
        disclaimer: buildDisclaimer(retrieved.matchConfidence),
        snippets: retrieved.snippets,
        ...(hasMetadata ? { metadata: retrieved.metadata } : {}),
      };

      if (cacheDb && cacheKey) {
        await writeBackgroundCache(cacheDb, cacheKey, background);
      }

      return {
        success: true,
        background,
        formatted: JSON.stringify(background),
        metadata: {
          kind: ctx.kind,
          ...(ctx.workType ? { workType: ctx.workType } : {}),
          matchConfidence: retrieved.matchConfidence,
          sourceCount: retrieved.snippets.length,
          domains: retrieved.snippets.map((s) => s.sourceDomain),
          cached: false,
        },
      };
    },
  });
};

export const lookupBackgroundTool = createLookupBackgroundTool();
