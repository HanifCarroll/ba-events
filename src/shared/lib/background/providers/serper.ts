import { readAppConfig } from "#shared/lib/effect/config.ts";
/**
 * Serper.dev Google Search JSON fallback for hyper-local BA artists/musicians,
 * gallery exhibitions, and missed theater/film listings where free structured
 * databases have gaps. Also captures Bandcamp/Apple Music outbound links.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  domainOf,
  isBoilerplateDescription,
  normalizeForMatch,
  parseSafePublicHttpsUrl,
  significantTokens,
} from "../http.ts";
import type {
  BackgroundQueryContext,
  BackgroundSnippet,
  FetchLike,
  ProviderPreviewLinks,
} from "../types.ts";
import { isEligibleForExaContents } from "./exa-contents.ts";

const MAX_SERPER_SNIPPETS = 2;

export const PREFERRED_DOMAINS = [
  "alternativateatral.com",
  "cinenacional.com",
  "themoviedb.org",
  "filmaffinity.com",
  "imdb.com",
  "letterboxd.com",
  "mubi.com",
  "escribiendocine.com",
  "otroscines.com",
  "bandcamp.com",
  "rock.com.ar",
  "indiehoy.com",
  "discogs.com",
  "arteinformado.com",
  "arte-online.net",
  "ramona.org.ar",
  "pagina12.com.ar",
  "lanacion.com.ar",
  "clarin.com",
  "tiempoar.com.ar",
  "complejoteatral.gob.ar",
  "cultura.gob.ar",
  "buenosaires.gob.ar",
  "es.wikipedia.org",
  "en.wikipedia.org",
  "spotify.com",
  "music.apple.com",
];

const LOW_SIGNAL_SOCIAL_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
];

const SOCIAL_SHELL_RE =
  /(\bfollowers,\s*[\d,.]+\s*following\b|\bsee instagram photos and videos\b|\bcreate an account or log in\b|\biniciar sesi[oó]n\b|\búnete a facebook\b)/i;

interface SerperResponse {
  knowledgeGraph?: {
    title?: string;
    description?: string;
    descriptionLink?: string;
    website?: string;
  };
  organic?: Array<{
    title?: string;
    link?: string;
    snippet?: string;
  }>;
}

export function buildSerperQuery(ctx: BackgroundQueryContext): string {
  const subject = ctx.subject.trim();
  const creator = ctx.creator ? ` ${ctx.creator.trim()}` : "";
  const venue = ctx.venueName ? ` ${ctx.venueName.trim()}` : "";
  const isEs = ctx.locale === "es";

  if (ctx.kind === "venue") {
    return `${subject} Buenos Aires`;
  }

  if (ctx.kind === "work") {
    if (ctx.workType === "guided_visit")
      return isEs
        ? `${subject}${venue} visita guiada Buenos Aires`
        : `${subject}${venue} guided tour Buenos Aires`;
    switch (ctx.workType) {
      case "film":
        return isEs
          ? `${subject}${creator} película sinopsis`
          : `${subject}${creator} film synopsis`;
      case "theater":
      case "dance":
        return isEs
          ? `${subject}${creator} obra teatro Buenos Aires`
          : `${subject}${creator} theater play Buenos Aires`;
      case "literature":
        return isEs
          ? `${subject}${creator} libro sinopsis`
          : `${subject}${creator} book synopsis`;
      case "exhibition":
        return isEs
          ? `${subject}${creator}${venue} muestra exposición Buenos Aires`
          : `${subject}${creator}${venue} exhibition Buenos Aires`;
      case "music":
        return isEs
          ? `${subject}${creator} música OR banda OR jazz Buenos Aires`
          : `${subject}${creator} music OR band OR jazz Buenos Aires`;
      case "fair":
      case "festival":
      case "other":
      case "talk":
      case "workshop":
      case undefined:
        return `${subject}${creator} Buenos Aires`;
    }
  }

  return isEs
    ? `${subject} música OR banda OR jazz OR artista Buenos Aires OR Argentina`
    : `${subject} music OR band OR jazz OR artist Argentina`;
}

function rankDomain(domain: string, excerpt: string): number {
  if (
    PREFERRED_DOMAINS.some(
      (allowed) => domain === allowed || domain.endsWith(`.${allowed}`)
    )
  ) {
    return 100;
  }
  if (
    LOW_SIGNAL_SOCIAL_DOMAINS.some(
      (soc) => domain === soc || domain.endsWith(`.${soc}`)
    )
  ) {
    return SOCIAL_SHELL_RE.test(excerpt) ? -50 : 10;
  }
  return 40;
}

export function extractMusicPreviewLinksFromUrls(
  urls: readonly string[]
): ProviderPreviewLinks {
  const links: ProviderPreviewLinks = {};
  for (const raw of urls) {
    const parsed = parseSafePublicHttpsUrl(raw);
    if (!parsed) continue;
    const domain = domainOf(parsed);
    if (
      !links.bandcampUrl &&
      (domain === "bandcamp.com" || domain.endsWith(".bandcamp.com"))
    ) {
      links.bandcampUrl = parsed.toString();
    } else if (!links.appleMusicUrl && domain === "music.apple.com") {
      links.appleMusicUrl = parsed.toString();
    }
  }
  return links;
}

const GENERIC_VENUE_STOP_WORDS = new Set([
  "teatro",
  "cine",
  "centro",
  "cultural",
  "espacio",
  "sala",
  "club",
  "museo",
  "casa",
  "bar",
  "galeria",
  "auditorio",
  "buenos",
  "aires",
  "nacional",
  "ciudad",
  "fundacion",
  "instituto",
  "biblioteca",
  "municipal",
  "complejo",
  "estudio",
  "anfiteatro",
  "salon",
  "san",
  "arte",
  "cultura",
  "nacion",
]);

const NEIGHBORHOOD_VENUE_TOKENS = new Set([
  "palermo",
  "recoleta",
  "almagro",
  "flores",
  "belgrano",
  "boedo",
  "chacarita",
  "colegiales",
  "caballito",
  "barracas",
  "boca",
  "retiro",
  "nicolas",
  "monserrat",
  "telmo",
  "villa",
  "crespo",
  "urquiza",
  "devoto",
  "saavedra",
  "nunez",
  "martinez",
]);

const NON_PERSON_ORGANIZER_TOKENS = new Set([
  "cultura",
  "ciudad",
  "nacion",
  "ministerio",
  "gobierno",
  "producciones",
  "eventos",
  "ciclo",
  "festival",
  "municipalidad",
  "fundacion",
  "asociacion",
]);

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWholeWordTerm(normText: string, term: string): boolean {
  if (!term) return false;
  return new RegExp(`\\b${escapeRegex(term)}\\b`).test(normText);
}

function isSocialDomain(domain: string): boolean {
  return LOW_SIGNAL_SOCIAL_DOMAINS.some(
    (soc) => domain === soc || domain.endsWith(`.${soc}`)
  );
}

function isBlockedSerperDomain(domain: string): boolean {
  return domain === "google.com" || domain === "google.com.ar";
}

export function isSerperSnippetCorroborated(
  ctx: BackgroundQueryContext,
  snippet: BackgroundSnippet
): boolean {
  if (isSocialDomain(snippet.sourceDomain)) return false;

  const normSubject = normalizeForMatch(ctx.subject);
  const normTitle = normalizeForMatch(snippet.sourceTitle);
  const normCombined = normalizeForMatch(
    `${snippet.sourceTitle} ${snippet.excerpt}`
  );
  const subjectTokens = significantTokens(ctx.subject);

  let titleMatches = false;
  if (normSubject.length >= 3 && hasWholeWordTerm(normTitle, normSubject)) {
    titleMatches = true;
  } else if (subjectTokens.length === 1) {
    titleMatches = hasWholeWordTerm(normTitle, subjectTokens[0]);
  } else if (subjectTokens.length >= 2) {
    const titleHits = subjectTokens.filter((t) =>
      hasWholeWordTerm(normTitle, t)
    ).length;
    const combinedHits = subjectTokens.filter((t) =>
      hasWholeWordTerm(normCombined, t)
    ).length;
    titleMatches =
      titleHits >= 2 && combinedHits >= Math.min(subjectTokens.length, 3);
  }
  if (!titleMatches) return false;

  const normVenue = ctx.venueName ? normalizeForMatch(ctx.venueName) : "";
  const fullVenueHit =
    normVenue.length >= 6 && hasWholeWordTerm(normCombined, normVenue);
  const venueTokens = ctx.venueName
    ? significantTokens(ctx.venueName).filter(
        (t) =>
          t.length >= 4 &&
          !GENERIC_VENUE_STOP_WORDS.has(t) &&
          !NEIGHBORHOOD_VENUE_TOKENS.has(t)
      )
    : [];
  const venueHit =
    fullVenueHit || venueTokens.some((t) => hasWholeWordTerm(normCombined, t));

  const creatorTokens = ctx.creator
    ? significantTokens(ctx.creator).filter((t) => t.length >= 4)
    : [];
  const creatorSurname = creatorTokens[creatorTokens.length - 1];
  const creatorHit = Boolean(
    creatorSurname &&
    !NON_PERSON_ORGANIZER_TOKENS.has(creatorSurname) &&
    hasWholeWordTerm(normCombined, creatorSurname)
  );

  return venueHit || creatorHit;
}

export interface SerperResult {
  snippets: BackgroundSnippet[];
  expandableSnippets?: BackgroundSnippet[];
  previewLinks: ProviderPreviewLinks;
  confirmedDomains: string[];
}

export async function fetchSerperResults(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = readAppConfig().serperApiKey
): Promise<SerperResult> {
  const key = apiKey?.trim();
  if (!key) return { snippets: [], previewLinks: {}, confirmedDomains: [] };

  try {
    const response = await fetchFn("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "X-API-KEY": key,
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({
        q: buildSerperQuery(ctx),
        gl: "ar",
        hl: ctx.locale,
        num: 6,
      }),
      signal: combineSignals(abortSignal, 3_000),
    });
    if (!response.ok)
      return { snippets: [], previewLinks: {}, confirmedDomains: [] };
    const payload = (await response.json()) as SerperResponse;

    const candidates: Array<{ snippet: BackgroundSnippet; score: number }> = [];
    const organicUrls: string[] = [];

    const kg = payload.knowledgeGraph;
    if (kg?.description) {
      const kgUrl = parseSafePublicHttpsUrl(kg.descriptionLink ?? kg.website);
      const kgExcerpt = cleanText(kg.description);
      if (
        kgUrl &&
        kgExcerpt.length >= 30 &&
        !isBoilerplateDescription(kgExcerpt)
      ) {
        const domain = domainOf(kgUrl);
        if (!isBlockedSerperDomain(domain)) {
          candidates.push({
            score: rankDomain(domain, kgExcerpt) + 20,
            snippet: {
              sourceTitle: cleanText(kg.title ?? ctx.subject, 120),
              sourceDomain: domain,
              sourceUrl: kgUrl.toString(),
              excerpt: kgExcerpt,
            },
          });
        }
      }
    }

    for (const [idx, item] of (payload.organic ?? []).entries()) {
      const safeUrl = parseSafePublicHttpsUrl(item.link);
      if (!safeUrl) continue;
      const domain = domainOf(safeUrl);
      if (isBlockedSerperDomain(domain)) continue;
      organicUrls.push(safeUrl.toString());
      const title = cleanText(item.title ?? "", 120);
      const excerpt = cleanText(item.snippet ?? "");
      if (!title || excerpt.length < 30 || isBoilerplateDescription(excerpt))
        continue;
      const domainScore = rankDomain(domain, excerpt);
      if (domainScore < 0) continue;
      candidates.push({
        score: domainScore - idx * 3,
        snippet: {
          sourceTitle: title,
          sourceDomain: domain,
          sourceUrl: safeUrl.toString(),
          excerpt,
        },
      });
    }

    candidates.sort((a, b) => b.score - a.score);

    const snippets: BackgroundSnippet[] = [];
    const seenDomains = new Set<string>();
    for (const candidate of candidates) {
      if (snippets.length >= MAX_SERPER_SNIPPETS) break;
      if (seenDomains.has(candidate.snippet.sourceDomain)) continue;
      seenDomains.add(candidate.snippet.sourceDomain);
      snippets.push(candidate.snippet);
    }

    const confirmedDomains = snippets
      .filter((snippet) => isSerperSnippetCorroborated(ctx, snippet))
      .map((snippet) => snippet.sourceDomain);

    const expandableSnippets: BackgroundSnippet[] = [];
    const seenExpandableDomains = new Set<string>();
    for (const candidate of candidates) {
      if (expandableSnippets.length >= MAX_SERPER_SNIPPETS) break;
      if (seenExpandableDomains.has(candidate.snippet.sourceDomain)) continue;
      if (!isEligibleForExaContents(candidate.snippet.sourceUrl)) continue;
      seenExpandableDomains.add(candidate.snippet.sourceDomain);
      expandableSnippets.push(candidate.snippet);
    }

    return {
      snippets,
      expandableSnippets,
      previewLinks: extractMusicPreviewLinksFromUrls(organicUrls),
      confirmedDomains,
    };
  } catch {
    abortSignal?.throwIfAborted();
    return { snippets: [], previewLinks: {}, confirmedDomains: [] };
  }
}
