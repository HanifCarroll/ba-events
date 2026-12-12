/**
 * Shared provider cascade for event, work, artist, and venue background retrieval.
 * Used by both ingest-time cultural enrichment and chat's `lookup_background` tool.
 */

import { fetchViaHttpLayer } from "#shared/lib/effect/http.ts";

import {
  cleanText,
  normalizeForMatch,
  parseSafePublicHttpsUrl,
  significantTokens,
} from "./http.ts";
import {
  fetchAlternativaTeatralSnippet,
  fetchAlternativaVenueSnippet,
} from "./providers/alternativa-teatral.ts";
import { fetchBooksSnippet } from "./providers/books.ts";
import { fetchCinenacionalSnippet } from "./providers/cinenacional.ts";
import { fetchDdgFallbackSnippets } from "./providers/ddg-fallback.ts";
import {
  fetchExaContentsWithStatus,
  isEligibleForExaContents,
} from "./providers/exa-contents.ts";
import { fetchItunesMusicSnippet } from "./providers/itunes-music.ts";
import { fetchMusicBrainzSnippet } from "./providers/musicbrainz.ts";
import {
  fetchSerperResults,
  isSerperSnippetCorroborated,
} from "./providers/serper.ts";
import { fetchTmdbFilmSnippet } from "./providers/tmdb.ts";
import { fetchTrustedEventPageMatch } from "./providers/trusted-event-page.ts";
import { fetchWikidataWikipediaSnippet } from "./providers/wikidata-wikipedia.ts";
import type {
  BackgroundQueryContext,
  BackgroundSnippet,
  FetchLike,
  MatchConfidence,
  ProviderPreviewLinks,
  ProviderSnippetMatch,
  ProviderStructuredMetadata,
} from "./types.ts";

const MULTI_PROVIDER_FILM_DOMAINS = new Set([
  "cinenacional.com",
  "themoviedb.org",
  "es.wikipedia.org",
  "en.wikipedia.org",
  "wikidata.org",
]);

function filmTitleMatchesSubject(
  subject: string,
  candidateTitle: string
): boolean {
  const normSubject = normalizeForMatch(subject);
  const normCand = normalizeForMatch(candidateTitle);
  if (!normSubject || !normCand) return false;
  if (normCand === normSubject || normCand.includes(normSubject)) return true;
  const tokens = significantTokens(subject);
  if (tokens.length < 2) return false;
  return tokens.every((t) => normCand.includes(t));
}

export function detectMultiProviderFilmAgreement(
  subject: string,
  matches: readonly (ProviderSnippetMatch | null)[]
): boolean {
  const seenDomains = new Set<string>();
  const aligned: ProviderSnippetMatch[] = [];
  for (const match of matches) {
    if (!match) continue;
    const domain = match.snippet.sourceDomain;
    if (!MULTI_PROVIDER_FILM_DOMAINS.has(domain) || seenDomains.has(domain))
      continue;
    const title = match.metadata?.canonicalTitle ?? match.snippet.sourceTitle;
    if (!filmTitleMatchesSubject(subject, title)) continue;
    seenDomains.add(domain);
    aligned.push(match);
  }

  if (aligned.length < 2) return false;

  const years = aligned
    .map((m) => m.metadata?.year)
    .filter((y): y is number => typeof y === "number");
  if (years.length >= 2 && Math.max(...years) - Math.min(...years) > 2) {
    return false;
  }

  // Single-word titles require compatible explicit release years from >= 2 providers
  if (significantTokens(subject).length < 2 && years.length < 2) {
    return false;
  }
  return true;
}

export const DEFAULT_MAX_SNIPPETS = 2;

export interface RetrieveBackgroundOptions {
  fetchFn?: FetchLike | undefined;
  abortSignal?: AbortSignal | undefined;
  serperApiKey?: string | undefined;
  exaApiKey?: string | undefined;
  tmdbApiKey?: string | undefined;
  googleBooksApiKey?: string | undefined;
  maxSnippets?: number | undefined;
}

export interface RetrievedBackgroundResult {
  snippets: BackgroundSnippet[];
  matchConfidence: MatchConfidence;
  providerConfirmed: boolean;
  exaQuotaOrRateLimited?: boolean;
  metadata: ProviderStructuredMetadata;
}

function mergeMetadata(
  target: ProviderStructuredMetadata,
  incoming: ProviderStructuredMetadata | undefined,
  preferIncoming: boolean
): void {
  if (!incoming) return;
  const pick = <T>(cur: T | undefined, next: T | undefined): T | undefined =>
    preferIncoming ? (next ?? cur) : (cur ?? next);

  target.canonicalTitle = pick(target.canonicalTitle, incoming.canonicalTitle);
  target.originalTitle = pick(target.originalTitle, incoming.originalTitle);
  target.creator = pick(target.creator, incoming.creator);
  target.year = pick(target.year, incoming.year);
  target.country = pick(target.country, incoming.country);
  target.runtimeMinutes = pick(target.runtimeMinutes, incoming.runtimeMinutes);
  target.originalLanguage = pick(
    target.originalLanguage,
    incoming.originalLanguage
  );
  target.seating = pick(target.seating, incoming.seating);
  target.externalUrl = pick(target.externalUrl, incoming.externalUrl);

  if (incoming.genres?.length) {
    target.genres = [
      ...new Set([...(target.genres ?? []), ...incoming.genres]),
    ].slice(0, 6);
  }
  if (incoming.vibeTags?.length) {
    target.vibeTags = [
      ...new Set([...(target.vibeTags ?? []), ...incoming.vibeTags]),
    ].slice(0, 6);
  }
  if (incoming.matchSignals?.length) {
    target.matchSignals = [
      ...new Set([...(target.matchSignals ?? []), ...incoming.matchSignals]),
    ];
  }
  if (incoming.previewLinks) {
    const mergedLinks: ProviderPreviewLinks = {
      ...target.previewLinks,
      ...Object.fromEntries(
        Object.entries(incoming.previewLinks).filter(([, value]) =>
          Boolean(value)
        )
      ),
    };
    if (Object.keys(mergedLinks).length > 0) {
      target.previewLinks = mergedLinks;
    }
  }
}

export async function retrieveBackground(
  ctx: BackgroundQueryContext,
  options: RetrieveBackgroundOptions = {}
): Promise<RetrievedBackgroundResult> {
  options.abortSignal?.throwIfAborted();

  const fetchFn: FetchLike = options.fetchFn ?? fetchViaHttpLayer;
  const maxSnippets = options.maxSnippets ?? DEFAULT_MAX_SNIPPETS;
  const snippets: BackgroundSnippet[] = [];
  const seenDomains = new Set<string>();
  const metadata: ProviderStructuredMetadata = {};
  let hasConfirmedMatch = ctx.kind === "venue";
  let exaQuotaOrRateLimited = false;

  const addMatch = (match: ProviderSnippetMatch | null) => {
    if (!match) return;
    if (match.confirmed) hasConfirmedMatch = true;
    mergeMetadata(metadata, match.metadata, match.confirmed);
    if (snippets.length >= maxSnippets) return;
    if (seenDomains.has(match.snippet.sourceDomain)) return;
    seenDomains.add(match.snippet.sourceDomain);
    snippets.push(match.snippet);
  };

  if (ctx.kind === "venue") {
    const [websiteMatch, altVenueMatch, wikiMatch] = await Promise.all([
      ctx.websiteUrl
        ? fetchTrustedEventPageMatch(
            ctx.websiteUrl,
            ctx.subject,
            fetchFn,
            options.abortSignal,
            {
              allowAnyDomain: true,
            }
          )
        : Promise.resolve(null),
      fetchAlternativaVenueSnippet(ctx.subject, fetchFn, options.abortSignal),
      fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
    ]);
    addMatch(websiteMatch);
    addMatch(altVenueMatch);
    addMatch(wikiMatch);
  } else if (ctx.kind === "work") {
    const ticketPagePromise = ctx.ticketUrl
      ? fetchTrustedEventPageMatch(
          ctx.ticketUrl,
          ctx.subject,
          fetchFn,
          options.abortSignal,
          {
            allowAnyDomain: false,
          }
        )
      : Promise.resolve(null);

    if (ctx.workType === "film") {
      const [ticketMatch, tmdbMatch, cineMatch, wikiMatch] = await Promise.all([
        ticketPagePromise,
        fetchTmdbFilmSnippet(
          ctx,
          fetchFn,
          options.abortSignal,
          options.tmdbApiKey
        ),
        fetchCinenacionalSnippet(ctx, fetchFn, options.abortSignal),
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      ]);
      addMatch(ticketMatch);
      const ordered =
        ctx.locale === "en"
          ? [tmdbMatch, wikiMatch, cineMatch]
          : [cineMatch, tmdbMatch, wikiMatch];
      if (detectMultiProviderFilmAgreement(ctx.subject, ordered)) {
        hasConfirmedMatch = true;
        mergeMetadata(
          metadata,
          { matchSignals: ["multi_provider_film_agreement"] },
          false
        );
      }
      for (const match of ordered) {
        if (match?.confirmed) addMatch(match);
      }
      for (const match of ordered) {
        addMatch(match);
      }
    } else if (ctx.workType === "theater" || ctx.workType === "dance") {
      const [ticketMatch, altMatch, wikiMatch] = await Promise.all([
        ticketPagePromise,
        fetchAlternativaTeatralSnippet(ctx, fetchFn, options.abortSignal),
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      ]);
      addMatch(ticketMatch);
      addMatch(altMatch);
      addMatch(wikiMatch);
    } else if (ctx.workType === "music" || ctx.workType === "festival") {
      const [ticketMatch, wikiMatch, mbMatch, itunesMatch] = await Promise.all([
        ticketPagePromise,
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
        fetchMusicBrainzSnippet(ctx, fetchFn, options.abortSignal),
        fetchItunesMusicSnippet(ctx, fetchFn, options.abortSignal),
      ]);
      addMatch(ticketMatch);
      addMatch(wikiMatch);
      addMatch(mbMatch);
      addMatch(itunesMatch);
    } else if (ctx.workType === "literature") {
      const [ticketMatch, booksMatch, wikiMatch] = await Promise.all([
        ticketPagePromise,
        fetchBooksSnippet(
          ctx,
          fetchFn,
          options.abortSignal,
          options.googleBooksApiKey
        ),
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      ]);
      addMatch(ticketMatch);
      if (booksMatch?.confirmed) {
        addMatch(booksMatch);
        addMatch(wikiMatch);
      } else {
        addMatch(wikiMatch);
        addMatch(booksMatch);
      }
    } else {
      const [ticketMatch, wikiMatch] = await Promise.all([
        ticketPagePromise,
        fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      ]);
      addMatch(ticketMatch);
      addMatch(wikiMatch);
    }
  } else {
    // kind === 'artist'
    const [wikiMatch, mbMatch, itunesMatch] = await Promise.all([
      fetchWikidataWikipediaSnippet(ctx, fetchFn, options.abortSignal),
      fetchMusicBrainzSnippet(ctx, fetchFn, options.abortSignal),
      fetchItunesMusicSnippet(ctx, fetchFn, options.abortSignal),
    ]);
    addMatch(wikiMatch);
    addMatch(mbMatch);
    addMatch(itunesMatch);
  }

  if (snippets.length === 0) {
    const serperKey = options.serperApiKey?.trim();
    if (serperKey) {
      const serper = await fetchSerperResults(
        ctx,
        fetchFn,
        options.abortSignal,
        serperKey
      );
      if (Object.keys(serper.previewLinks).length > 0) {
        mergeMetadata(metadata, { previewLinks: serper.previewLinks }, false);
      }
      for (const snippet of serper.snippets) {
        const confirmed = serper.confirmedDomains.includes(
          snippet.sourceDomain
        );
        addMatch({
          snippet,
          confirmed,
          ...(confirmed
            ? { metadata: { matchSignals: ["serper_listing_corroborated"] } }
            : {}),
        });
      }

      const exaKey = options.exaApiKey?.trim();
      if (!hasConfirmedMatch && exaKey) {
        const expandable = (serper.expandableSnippets ?? serper.snippets)
          .filter((snippet) => isEligibleForExaContents(snippet.sourceUrl))
          .slice(0, 2);
        if (expandable.length > 0) {
          const { snippets: expandedMap, quotaOrRateLimited } =
            await fetchExaContentsWithStatus(
              expandable.map((snippet) => snippet.sourceUrl),
              fetchFn,
              options.abortSignal,
              exaKey
            );
          if (quotaOrRateLimited) exaQuotaOrRateLimited = true;
          for (const orig of expandable) {
            const normalizedUrl =
              parseSafePublicHttpsUrl(orig.sourceUrl)?.toString() ??
              orig.sourceUrl;
            const fetched =
              expandedMap.get(normalizedUrl) ?? expandedMap.get(orig.sourceUrl);
            if (!fetched) continue;

            const expandedSnippet: BackgroundSnippet = {
              sourceTitle:
                cleanText(fetched.title || orig.sourceTitle, 120) ||
                orig.sourceTitle,
              sourceDomain: orig.sourceDomain,
              sourceUrl: orig.sourceUrl,
              excerpt: fetched.text,
            };
            const corroborated = isSerperSnippetCorroborated(
              ctx,
              expandedSnippet
            );
            const existingIdx = snippets.findIndex(
              (existing) =>
                existing.sourceDomain === expandedSnippet.sourceDomain
            );

            if (corroborated) {
              hasConfirmedMatch = true;
              mergeMetadata(
                metadata,
                { matchSignals: ["exa_contents_corroborated"] },
                false
              );
              if (existingIdx >= 0) {
                snippets[existingIdx] = expandedSnippet;
              } else if (snippets.length < maxSnippets) {
                seenDomains.add(expandedSnippet.sourceDomain);
                snippets.push(expandedSnippet);
              } else if (snippets.length > 0) {
                seenDomains.delete(snippets[snippets.length - 1].sourceDomain);
                seenDomains.add(expandedSnippet.sourceDomain);
                snippets[snippets.length - 1] = expandedSnippet;
              }
            } else if (
              existingIdx >= 0 &&
              snippets[existingIdx].excerpt.length < 220 &&
              expandedSnippet.excerpt.length >
                snippets[existingIdx].excerpt.length
            ) {
              snippets[existingIdx] = expandedSnippet;
            }
          }
        }
      }
    }
    if (snippets.length === 0) {
      const ddgSnippets = await fetchDdgFallbackSnippets(
        ctx,
        fetchFn,
        options.abortSignal
      );
      for (const snippet of ddgSnippets) {
        addMatch({ snippet, confirmed: false });
      }
    }
  }

  const matchConfidence: MatchConfidence = hasConfirmedMatch
    ? "confirmed"
    : "unverified_title";
  return {
    snippets,
    matchConfidence,
    providerConfirmed: hasConfirmedMatch,
    ...(exaQuotaOrRateLimited ? { exaQuotaOrRateLimited: true } : {}),
    metadata,
  };
}
