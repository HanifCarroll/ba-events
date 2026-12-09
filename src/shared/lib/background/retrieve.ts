/**
 * Shared provider cascade for event, work, artist, and venue background retrieval.
 * Used by both ingest-time cultural enrichment and chat's `lookup_background` tool.
 */

import { fetchAlternativaTeatralSnippet, fetchAlternativaVenueSnippet } from './providers/alternativa-teatral.ts'
import { fetchBooksSnippet } from './providers/books.ts'
import { fetchCinenacionalSnippet } from './providers/cinenacional.ts'
import { fetchDdgFallbackSnippets } from './providers/ddg-fallback.ts'
import { fetchItunesMusicSnippet } from './providers/itunes-music.ts'
import { fetchLastfmArtistSnippet } from './providers/lastfm.ts'
import { fetchMusicBrainzSnippet } from './providers/musicbrainz.ts'
import { fetchSerperResults } from './providers/serper.ts'
import { fetchTmdbFilmSnippet } from './providers/tmdb.ts'
import { fetchTrustedEventPageMatch } from './providers/trusted-event-page.ts'
import { fetchWikidataWikipediaSnippet } from './providers/wikidata-wikipedia.ts'
import type {
  BackgroundQueryContext,
  BackgroundSnippet,
  FetchLike,
  MatchConfidence,
  ProviderPreviewLinks,
  ProviderSnippetMatch,
  ProviderStructuredMetadata,
} from './types.ts'

export const DEFAULT_MAX_SNIPPETS = 2

export interface RetrieveBackgroundOptions {
  fetchFn?: FetchLike
  abortSignal?: AbortSignal
  serperApiKey?: string
  tmdbApiKey?: string
  lastfmApiKey?: string
  googleBooksApiKey?: string
  maxSnippets?: number
}

export interface RetrievedBackgroundResult {
  snippets: BackgroundSnippet[]
  matchConfidence: MatchConfidence
  providerConfirmed: boolean
  metadata: ProviderStructuredMetadata
}

function mergeMetadata(
  target: ProviderStructuredMetadata,
  incoming: ProviderStructuredMetadata | undefined,
  preferIncoming: boolean
): void {
  if (!incoming) return
  const pick = <T>(cur: T | undefined, next: T | undefined): T | undefined =>
    preferIncoming ? (next ?? cur) : (cur ?? next)

  target.canonicalTitle = pick(target.canonicalTitle, incoming.canonicalTitle)
  target.originalTitle = pick(target.originalTitle, incoming.originalTitle)
  target.creator = pick(target.creator, incoming.creator)
  target.year = pick(target.year, incoming.year)
  target.country = pick(target.country, incoming.country)
  target.runtimeMinutes = pick(target.runtimeMinutes, incoming.runtimeMinutes)
  target.originalLanguage = pick(target.originalLanguage, incoming.originalLanguage)
  target.seating = pick(target.seating, incoming.seating)
  target.externalUrl = pick(target.externalUrl, incoming.externalUrl)

  if (incoming.genres?.length) {
    target.genres = [...new Set([...(target.genres ?? []), ...incoming.genres])].slice(0, 6)
  }
  if (incoming.vibeTags?.length) {
    target.vibeTags = [...new Set([...(target.vibeTags ?? []), ...incoming.vibeTags])].slice(0, 6)
  }
  if (incoming.matchSignals?.length) {
    target.matchSignals = [...new Set([...(target.matchSignals ?? []), ...incoming.matchSignals])]
  }
  if (incoming.previewLinks) {
    const mergedLinks: ProviderPreviewLinks = {
      ...target.previewLinks,
      ...Object.fromEntries(
        Object.entries(incoming.previewLinks).filter(([, value]) => Boolean(value))
      ),
    }
    if (Object.keys(mergedLinks).length > 0) {
      target.previewLinks = mergedLinks
    }
  }
}

export async function retrieveBackground(
  ctx: BackgroundQueryContext,
  options: RetrieveBackgroundOptions = {}
): Promise<RetrievedBackgroundResult> {
  options.abortSignal?.throwIfAborted()

  const fetchFn: FetchLike = options.fetchFn ?? fetch
  const maxSnippets = options.maxSnippets ?? DEFAULT_MAX_SNIPPETS
  const snippets: BackgroundSnippet[] = []
  const seenDomains = new Set<string>()
  const metadata: ProviderStructuredMetadata = {}
  let hasConfirmedMatch = ctx.kind === 'venue'

  const addMatch = (match: ProviderSnippetMatch | null) => {
    if (!match) return
    if (match.confirmed) hasConfirmedMatch = true
    mergeMetadata(metadata, match.metadata, match.confirmed)
    if (snippets.length >= maxSnippets) return
    if (seenDomains.has(match.snippet.sourceDomain)) return
    seenDomains.add(match.snippet.sourceDomain)
    snippets.push(match.snippet)
  }

  if (ctx.kind === 'venue') {
    const [websiteMatch, altVenueMatch, wikiMatch] = await Promise.all([
      ctx.websiteUrl
        ? fetchTrustedEventPageMatch(ctx.websiteUrl, ctx.subject, fetchFn, options.abortSignal, {
            allowAnyDomain: true,
          })
        : Promise.resolve(null),
      fetchAlternativaVenueSnippet(ctx.subject, fetchFn, options.abortSignal),
      fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
    ])
    addMatch(websiteMatch)
    addMatch(altVenueMatch)
    addMatch(wikiMatch)
  } else if (ctx.kind === 'work') {
    const ticketPagePromise = ctx.ticketUrl
      ? fetchTrustedEventPageMatch(ctx.ticketUrl, ctx.subject, fetchFn, options.abortSignal, {
          allowAnyDomain: false,
        })
      : Promise.resolve(null)

    if (ctx.workType === 'film') {
      const [ticketMatch, tmdbMatch, cineMatch, wikiMatch] = await Promise.all([
        ticketPagePromise,
        fetchTmdbFilmSnippet(ctx, fetchFn, options.abortSignal, options.tmdbApiKey),
        fetchCinenacionalSnippet(ctx, fetchFn, options.abortSignal),
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      ])
      addMatch(ticketMatch)
      const ordered =
        ctx.locale === 'en' ? [tmdbMatch, wikiMatch, cineMatch] : [cineMatch, tmdbMatch, wikiMatch]
      for (const match of ordered) {
        if (match?.confirmed) addMatch(match)
      }
      for (const match of ordered) {
        addMatch(match)
      }
    } else if (ctx.workType === 'theater' || ctx.workType === 'dance') {
      const [ticketMatch, altMatch, wikiMatch] = await Promise.all([
        ticketPagePromise,
        fetchAlternativaTeatralSnippet(ctx, fetchFn, options.abortSignal),
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      ])
      addMatch(ticketMatch)
      addMatch(altMatch)
      addMatch(wikiMatch)
    } else if (ctx.workType === 'music' || ctx.workType === 'festival') {
      const [ticketMatch, wikiMatch, mbMatch, itunesMatch, lastfmMatch] = await Promise.all([
        ticketPagePromise,
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
        fetchMusicBrainzSnippet(ctx, fetchFn, options.abortSignal),
        fetchItunesMusicSnippet(ctx, fetchFn, options.abortSignal),
        fetchLastfmArtistSnippet(ctx, fetchFn, options.abortSignal, options.lastfmApiKey),
      ])
      addMatch(ticketMatch)
      addMatch(wikiMatch)
      addMatch(mbMatch)
      addMatch(lastfmMatch)
      addMatch(itunesMatch)
    } else if (ctx.workType === 'literature') {
      const [ticketMatch, booksMatch, wikiMatch] = await Promise.all([
        ticketPagePromise,
        fetchBooksSnippet(ctx, fetchFn, options.abortSignal, options.googleBooksApiKey),
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      ])
      addMatch(ticketMatch)
      if (booksMatch?.confirmed) {
        addMatch(booksMatch)
        addMatch(wikiMatch)
      } else {
        addMatch(wikiMatch)
        addMatch(booksMatch)
      }
    } else {
      const [ticketMatch, wikiMatch] = await Promise.all([
        ticketPagePromise,
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      ])
      addMatch(ticketMatch)
      addMatch(wikiMatch)
    }
  } else {
    // kind === 'artist'
    const [wikiMatch, mbMatch, lastfmMatch, itunesMatch] = await Promise.all([
      fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      fetchMusicBrainzSnippet(ctx, fetchFn, options.abortSignal),
      fetchLastfmArtistSnippet(ctx, fetchFn, options.abortSignal, options.lastfmApiKey),
      fetchItunesMusicSnippet(ctx, fetchFn, options.abortSignal),
    ])
    addMatch(wikiMatch)
    addMatch(mbMatch)
    addMatch(lastfmMatch)
    addMatch(itunesMatch)
  }

  if (snippets.length === 0) {
    const serperKey = options.serperApiKey?.trim()
    if (serperKey) {
      const serper = await fetchSerperResults(ctx, fetchFn, options.abortSignal, serperKey)
      if (Object.keys(serper.previewLinks).length > 0) {
        mergeMetadata(metadata, { previewLinks: serper.previewLinks }, false)
      }
      for (const snippet of serper.snippets) {
        addMatch({ snippet, confirmed: false })
      }
    }
    if (snippets.length === 0) {
      const ddgSnippets = await fetchDdgFallbackSnippets(ctx, fetchFn, options.abortSignal)
      for (const snippet of ddgSnippets) {
        addMatch({ snippet, confirmed: false })
      }
    }
  }

  const matchConfidence: MatchConfidence = hasConfirmedMatch ? 'confirmed' : 'unverified_title'
  return {
    snippets,
    matchConfidence,
    providerConfirmed: hasConfirmedMatch,
    metadata,
  }
}
