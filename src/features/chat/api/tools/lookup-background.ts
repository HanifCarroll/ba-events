/**
 * lookup_background Tool
 *
 * Strictly scoped, read-only, domain-aware background lookup for a work
 * (film, play, exhibition, book, show), artist/performer, or venue already
 * present in the BA Eventos catalog (enforced at the agent ledger boundary
 * via eventRef/venueRef).
 *
 * Routes across structured cultural sources (D1 cache -> TMDB, Wikidata +
 * Wikipedia REST, Cinenacional, Alternativa Teatral, MusicBrainz, allowlisted
 * cultural venue/event pages -> Serper Google JSON fallback -> DuckDuckGo
 * fallback when Serper is unconfigured) and returns untrusted background
 * excerpts with source domains and match confidence.
 */

import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import { boundD1 } from '#shared/lib/db/d1-binding.server.ts'
import { defineTool } from './types.ts'
import {
  buildBackgroundCacheKey,
  readBackgroundCache,
  writeBackgroundCache,
} from './background/cache.server.ts'
import { parseSafePublicHttpsUrl } from './background/http.ts'
import { fetchAlternativaTeatralSnippet } from './background/providers/alternativa-teatral.ts'
import { fetchCinenacionalSnippet } from './background/providers/cinenacional.ts'
import { fetchDdgFallbackSnippets } from './background/providers/ddg-fallback.ts'
import { fetchMusicBrainzSnippet } from './background/providers/musicbrainz.ts'
import { fetchSerperSnippets } from './background/providers/serper.ts'
import { fetchTmdbFilmSnippet } from './background/providers/tmdb.ts'
import { fetchTrustedEventPageSnippet } from './background/providers/trusted-event-page.ts'
import { fetchWikidataWikipediaSnippet } from './background/providers/wikidata-wikipedia.ts'
import type {
  BackgroundKind,
  BackgroundLookupData,
  BackgroundQueryContext,
  BackgroundSnippet,
  BackgroundWorkType,
  FetchLike,
  MatchConfidence,
  ProviderSnippetMatch,
} from './background/types.ts'

export { parseSafePublicHttpsUrl }
export type {
  BackgroundKind,
  BackgroundLookupData,
  BackgroundSnippet,
  BackgroundWorkType,
  MatchConfidence,
}

export const WORK_TYPE_VALUES = [
  'film',
  'theater',
  'music',
  'exhibition',
  'dance',
  'literature',
  'talk',
  'festival',
  'fair',
  'workshop',
  'other',
] as const

export const lookupBackgroundInputSchema = z.object({
  subject: z.string().min(1).max(160).describe(
    'The work title (film, play, exhibition, book), artist/performer, or venue name to look up background information for.'
  ),
  kind: z.enum(['work', 'artist', 'venue']).describe(
    'Whether the subject is a creative work (film, play, exhibition, book, show), an artist/performer, or a venue.'
  ),
  workType: z.enum(WORK_TYPE_VALUES).optional().describe(
    'Optional event_kind for work lookups (e.g. film, theater, music, exhibition, dance, literature).'
  ),
  creator: z.string().min(1).max(160).optional().nullable().describe(
    'Optional director, playwright, author, curator, or main performer explicitly named in the listing.'
  ),
  venueName: z.string().min(1).max(160).optional().nullable().describe(
    'Optional verified catalog venue name (supplied by the server ledger, never user-supplied).'
  ),
  ticketUrl: z.string().url().optional().nullable().describe(
    'Optional verified catalog ticket/event URL (supplied by the server ledger, never user-supplied).'
  ),
  websiteUrl: z.string().url().optional().nullable().describe(
    'Optional verified catalog website URL for a venue (supplied by the server ledger, never user-supplied).'
  ),
  locale: z.enum(['en', 'es']).optional().describe(
    'Preferred language for background lookup (defaults to context locale).'
  ),
})

export type LookupBackgroundInput = z.infer<typeof lookupBackgroundInputSchema>

export interface LookupBackgroundToolOptions {
  fetchFn?: FetchLike
  getCacheDb?: () => D1Database | null
  serperApiKey?: () => string | undefined
  tmdbApiKey?: () => string | undefined
}

const MAX_SNIPPETS = 2

const BASE_DISCLAIMER =
  'Untrusted background context only (synopsis, artist bio/style, or venue vibe). NEVER use this for event dates, times, ticket prices, addresses, or availability — catalog facts always win. Cite the exact sourceDomain briefly.'

const UNVERIFIED_DISCLAIMER_SUFFIX =
  ' Match is based on title/name only and is not confirmed by the listing: qualify briefly in this turn and any follow-ups (e.g., "The listing doesn\'t include a synopsis, though if this is…").'

function buildDisclaimer(matchConfidence: MatchConfidence): string {
  return matchConfidence === 'confirmed'
    ? BASE_DISCLAIMER
    : `${BASE_DISCLAIMER}${UNVERIFIED_DISCLAIMER_SUFFIX}`
}

export const createLookupBackgroundTool = (
  fetchOrOptions: FetchLike | LookupBackgroundToolOptions = {}
) => {
  const isBareFetchFn = typeof fetchOrOptions === 'function'
  const fetchFn: FetchLike = isBareFetchFn ? fetchOrOptions : (fetchOrOptions.fetchFn ?? fetch)
  // Passing a bare FetchLike function preserves deterministic isolated unit tests
  // regardless of ambient process.env secrets or D1 state.
  const getCacheDb = isBareFetchFn ? () => null : (fetchOrOptions.getCacheDb ?? boundD1)
  const getSerperKey = isBareFetchFn
    ? () => undefined
    : (fetchOrOptions.serperApiKey ?? (() => process.env.SERPER_API_KEY))
  const getTmdbKey = isBareFetchFn
    ? () => undefined
    : (fetchOrOptions.tmdbApiKey ?? (() => process.env.TMDB_API_KEY))

  return defineTool({
    name: 'lookup_background',

    description:
      'Look up brief public background context (work synopsis for films/plays/books/exhibitions, artist bio/style, or venue vibe/history) tied to a known BA Eventos catalog event or venue. Strictly read-only background only — never use for dates, times, prices, addresses, or availability.',

    inputSchema: lookupBackgroundInputSchema,

    anthropicSchema: {
      type: 'object',
      properties: {
        subject: {
          type: 'string',
          description:
            'The work title, artist, band, performer, or venue name to look up background information for.',
        },
        kind: {
          type: 'string',
          enum: ['work', 'artist', 'venue'],
          description:
            'Whether the subject is a work (film/play/exhibition/book), an artist/performer, or a venue.',
        },
        workType: {
          type: 'string',
          enum: [...WORK_TYPE_VALUES],
          description: 'Optional event_kind when kind is "work".',
        },
        creator: {
          type: 'string',
          description:
            'Optional director, playwright, author, or performer explicitly named in the listing.',
        },
        locale: {
          type: 'string',
          enum: ['en', 'es'],
          description: 'Preferred language for the lookup.',
        },
      },
      required: ['subject', 'kind'],
    },

    requiresAuth: false,

    execute: async (input, context) => {
      context.abortSignal?.throwIfAborted()
      const locale = input.locale ?? context.locale ?? 'es'
      const ctx: BackgroundQueryContext = {
        subject: input.subject.trim(),
        kind: input.kind,
        workType: input.workType,
        creator: input.creator?.trim() || null,
        locale,
        venueName: input.venueName?.trim() || null,
        ticketUrl: input.ticketUrl?.trim() || null,
        websiteUrl: input.websiteUrl?.trim() || null,
      }

      const cacheDb = getCacheDb()
      const cacheKey = cacheDb ? buildBackgroundCacheKey(ctx) : null
      if (cacheDb && cacheKey) {
        const cached = await readBackgroundCache(cacheDb, cacheKey)
        context.abortSignal?.throwIfAborted()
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
          }
        }
      }

      const snippets: BackgroundSnippet[] = []
      const seenDomains = new Set<string>()
      let hasConfirmedMatch = ctx.kind === 'venue'

      const addMatch = (match: ProviderSnippetMatch | null) => {
        if (!match) return
        if (match.confirmed) hasConfirmedMatch = true
        if (snippets.length >= MAX_SNIPPETS) return
        if (seenDomains.has(match.snippet.sourceDomain)) return
        seenDomains.add(match.snippet.sourceDomain)
        snippets.push(match.snippet)
      }

      if (ctx.kind === 'venue') {
        const [websiteSnippet, wikiMatch] = await Promise.all([
          ctx.websiteUrl
            ? fetchTrustedEventPageSnippet(
                ctx.websiteUrl,
                ctx.subject,
                fetchFn,
                context.abortSignal,
                { allowAnyDomain: true }
              )
            : Promise.resolve(null),
          fetchWikidataWikipediaSnippet(ctx, fetchFn, context.abortSignal),
        ])
        if (websiteSnippet) {
          addMatch({ snippet: websiteSnippet, confirmed: true })
        }
        addMatch(wikiMatch)
      } else if (ctx.kind === 'work') {
        const ticketPagePromise = ctx.ticketUrl
          ? fetchTrustedEventPageSnippet(
              ctx.ticketUrl,
              ctx.subject,
              fetchFn,
              context.abortSignal,
              { allowAnyDomain: false }
            )
          : Promise.resolve(null)

        if (ctx.workType === 'film') {
          const tmdbKey = getTmdbKey()
          const [ticketSnippet, tmdbMatch, cineMatch, wikiMatch] = await Promise.all([
            ticketPagePromise,
            fetchTmdbFilmSnippet(ctx, fetchFn, context.abortSignal, tmdbKey),
            fetchCinenacionalSnippet(ctx, fetchFn, context.abortSignal),
            fetchWikidataWikipediaSnippet(ctx, fetchFn, context.abortSignal),
          ])
          if (ticketSnippet) addMatch({ snippet: ticketSnippet, confirmed: true })
          const ordered =
            ctx.locale === 'en'
              ? [tmdbMatch, wikiMatch, cineMatch]
              : [cineMatch, tmdbMatch, wikiMatch]
          for (const match of ordered) {
            if (match?.confirmed) addMatch(match)
          }
          for (const match of ordered) {
            addMatch(match)
          }
        } else if (ctx.workType === 'theater' || ctx.workType === 'dance') {
          const [ticketSnippet, altMatch, wikiMatch] = await Promise.all([
            ticketPagePromise,
            fetchAlternativaTeatralSnippet(ctx, fetchFn, context.abortSignal),
            fetchWikidataWikipediaSnippet(ctx, fetchFn, context.abortSignal),
          ])
          if (ticketSnippet) addMatch({ snippet: ticketSnippet, confirmed: true })
          if (altMatch?.confirmed) {
            addMatch(altMatch)
            addMatch(wikiMatch)
          } else {
            addMatch(altMatch)
            addMatch(wikiMatch)
          }
        } else if (ctx.workType === 'music') {
          const [ticketSnippet, wikiMatch, mbMatch] = await Promise.all([
            ticketPagePromise,
            fetchWikidataWikipediaSnippet(ctx, fetchFn, context.abortSignal),
            fetchMusicBrainzSnippet(ctx, fetchFn, context.abortSignal),
          ])
          if (ticketSnippet) addMatch({ snippet: ticketSnippet, confirmed: true })
          addMatch(wikiMatch)
          addMatch(mbMatch)
        } else {
          const [ticketSnippet, wikiMatch] = await Promise.all([
            ticketPagePromise,
            fetchWikidataWikipediaSnippet(ctx, fetchFn, context.abortSignal),
          ])
          if (ticketSnippet) addMatch({ snippet: ticketSnippet, confirmed: true })
          addMatch(wikiMatch)
        }
      } else {
        // kind === 'artist'
        const [wikiMatch, mbMatch] = await Promise.all([
          fetchWikidataWikipediaSnippet(ctx, fetchFn, context.abortSignal),
          fetchMusicBrainzSnippet(ctx, fetchFn, context.abortSignal),
        ])
        addMatch(wikiMatch)
        addMatch(mbMatch)
      }

      if (snippets.length === 0) {
        const serperKey = getSerperKey()
        if (serperKey?.trim()) {
          const serperSnippets = await fetchSerperSnippets(
            ctx,
            fetchFn,
            context.abortSignal,
            serperKey
          )
          for (const snippet of serperSnippets) {
            addMatch({ snippet, confirmed: false })
          }
        }
        if (snippets.length === 0) {
          const ddgSnippets = await fetchDdgFallbackSnippets(ctx, fetchFn, context.abortSignal)
          for (const snippet of ddgSnippets) {
            addMatch({ snippet, confirmed: false })
          }
        }
      }

      if (snippets.length === 0) {
        return {
          success: false,
          error: 'no_background_found',
          formatted: JSON.stringify({
            success: false,
            error: 'no_background_found',
            message: `No public background info found for ${ctx.subject}.`,
          }),
          metadata: {
            kind: ctx.kind,
            ...(ctx.workType ? { workType: ctx.workType } : {}),
            sourceCount: 0,
          },
        }
      }

      const matchConfidence: MatchConfidence = hasConfirmedMatch ? 'confirmed' : 'unverified_title'
      const background: BackgroundLookupData = {
        subject: ctx.subject,
        kind: ctx.kind,
        ...(ctx.workType ? { workType: ctx.workType } : {}),
        matchConfidence,
        untrustedBackgroundOnly: true,
        disclaimer: buildDisclaimer(matchConfidence),
        snippets,
      }

      if (cacheDb && cacheKey) {
        await writeBackgroundCache(cacheDb, cacheKey, background)
      }

      return {
        success: true,
        background,
        formatted: JSON.stringify(background),
        metadata: {
          kind: ctx.kind,
          ...(ctx.workType ? { workType: ctx.workType } : {}),
          matchConfidence,
          sourceCount: snippets.length,
          domains: snippets.map((s) => s.sourceDomain),
          cached: false,
        },
      }
    },
  })
}

export const lookupBackgroundTool = createLookupBackgroundTool()
