/**
 * Public presenter & strict sanitizer for confirmed event cultural background
 * displayed on `/events/[id]`. Never exposes `unverified_title` rows publicly.
 */

import {
  domainOf,
  normalizeForMatch,
  parseSafePublicHttpsUrl,
} from "#shared/lib/background/http.ts";
import {
  formatLanguageLabel,
  localizeDisplayTag,
  localizeVibeTag,
  normalizeVibeTags,
  sanitizeDisplayTag,
  sanitizePublicSources,
  type PublicBackgroundSource,
} from "#shared/lib/background/tag-labels.ts";
import type { StoredEventBackground } from "#shared/lib/background/types.ts";

export type { PublicBackgroundSource };
export { formatLanguageLabel };

export type EventBackgroundEyebrowKind =
  | "film"
  | "theater"
  | "music"
  | "exhibition"
  | "literature"
  | "other";

export interface PublicEventBackground {
  eyebrowKind: EventBackgroundEyebrowKind;
  contextEs: string | null;
  contextEn: string | null;
  facts: {
    creator?: string;
    year?: number;
    country?: string;
    durationMinutes?: number;
    originalLanguage?: string;
    genres: string[];
    genresEn?: string[];
    vibeTags: string[];
  };
  previewLinks: {
    audioPreviewUrl?: string;
    appleMusicUrl?: string;
    bandcampUrl?: string;
    youtubeTrailerUrl?: string;
  };
  sources: PublicBackgroundSource[];
}

const APPLE_AUDIO_PREVIEW_DOMAINS = [
  "mzstatic.com",
  "itunes.apple.com",
  "apple.com",
] as const;

function matchesDomain(domain: string, allowed: readonly string[]): boolean {
  return allowed.some(
    (entry) => domain === entry || domain.endsWith(`.${entry}`)
  );
}

export function sanitizePublicExternalUrl(
  raw: string | null | undefined,
  allowedDomains?: readonly string[]
): string | undefined {
  const parsed = parseSafePublicHttpsUrl(raw);
  if (!parsed) return undefined;
  if (allowedDomains && !matchesDomain(domainOf(parsed), allowedDomains)) {
    return undefined;
  }
  return parsed.toString();
}

export function resolveEventBackgroundEyebrowKind(
  eventKind: string | null | undefined
): EventBackgroundEyebrowKind {
  if (!eventKind) return "other";
  switch (eventKind) {
    case "film":
      return "film";
    case "theater":
    case "dance":
      return "theater";
    case "music":
      return "music";
    case "exhibition":
      return "exhibition";
    case "literature":
      return "literature";
    default:
      return "other";
  }
}

function dedupeSanitizedTags(
  values: readonly string[],
  limit: number
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const cleaned = sanitizeDisplayTag(raw);
    if (!cleaned) continue;
    const key = normalizeForMatch(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

export function toPublicEventBackground(
  row: StoredEventBackground | null,
  eventKind: string | null | undefined
): PublicEventBackground | null {
  if (
    !row ||
    row.status !== "completed" ||
    row.matchConfidence !== "confirmed"
  ) {
    return null;
  }
  const contextEs = row.contextEs?.trim() || null;
  const contextEn = row.contextEn?.trim() || null;
  if (!contextEs && !contextEn) {
    return null;
  }

  const facts = row.structuredFacts;
  const audioPreviewUrl = sanitizePublicExternalUrl(
    facts.previewLinks?.audioPreviewUrl,
    APPLE_AUDIO_PREVIEW_DOMAINS
  );
  const appleMusicUrl = sanitizePublicExternalUrl(
    facts.previewLinks?.appleMusicUrl,
    ["music.apple.com"]
  );
  const bandcampUrl = sanitizePublicExternalUrl(
    facts.previewLinks?.bandcampUrl,
    ["bandcamp.com"]
  );
  const youtubeTrailerUrl = sanitizePublicExternalUrl(
    facts.previewLinks?.youtubeTrailerUrl,
    ["youtube.com", "youtu.be"]
  );

  const genresEn = dedupeSanitizedTags(facts.genresEn ?? [], 4);

  return {
    eyebrowKind: resolveEventBackgroundEyebrowKind(eventKind),
    contextEs,
    contextEn,
    facts: {
      ...(facts.creator?.trim() ? { creator: facts.creator.trim() } : {}),
      ...(typeof facts.year === "number" ? { year: facts.year } : {}),
      ...(facts.country?.trim() ? { country: facts.country.trim() } : {}),
      ...(typeof facts.durationMinutes === "number"
        ? { durationMinutes: facts.durationMinutes }
        : {}),
      ...(facts.originalLanguage?.trim()
        ? { originalLanguage: facts.originalLanguage.trim() }
        : {}),
      genres: dedupeSanitizedTags(facts.genres, 4),
      ...(genresEn.length > 0 ? { genresEn } : {}),
      vibeTags: normalizeVibeTags(facts.vibeTags, 4),
    },
    previewLinks: {
      ...(audioPreviewUrl ? { audioPreviewUrl } : {}),
      ...(appleMusicUrl ? { appleMusicUrl } : {}),
      ...(bandcampUrl ? { bandcampUrl } : {}),
      ...(youtubeTrailerUrl ? { youtubeTrailerUrl } : {}),
    },
    sources: sanitizePublicSources(row.sources, { max: 3 }),
  };
}

export function formatBackgroundMetadataPills(
  bg: PublicEventBackground,
  eventName: string,
  locale: "es" | "en"
): string[] {
  const pills: string[] = [];
  const seen = new Set<string>();
  const push = (label: string | null) => {
    if (!label) return;
    const key = normalizeForMatch(label);
    if (!key || seen.has(key) || pills.length >= 6) return;
    seen.add(key);
    pills.push(label);
  };

  if (typeof bg.facts.durationMinutes === "number") {
    push(`${bg.facts.durationMinutes} min`);
  }
  const displayGenres =
    locale === "en" && bg.facts.genresEn?.length
      ? bg.facts.genresEn
      : bg.facts.genres;
  for (const genre of displayGenres.slice(0, 2)) {
    push(localizeDisplayTag(genre, locale));
  }
  if (typeof bg.facts.year === "number") {
    push(String(bg.facts.year));
  }
  if (
    bg.facts.creator &&
    normalizeForMatch(bg.facts.creator) !== normalizeForMatch(eventName)
  ) {
    push(
      bg.eyebrowKind === "film" ? `Dir. ${bg.facts.creator}` : bg.facts.creator
    );
  }
  if (bg.facts.originalLanguage) {
    push(formatLanguageLabel(bg.facts.originalLanguage, locale));
  }
  for (const tag of bg.facts.vibeTags) {
    push(localizeVibeTag(tag, locale));
  }

  return pills;
}

const OVERLAP_STOPWORDS = new Set([
  "el",
  "la",
  "los",
  "las",
  "un",
  "una",
  "unos",
  "unas",
  "de",
  "del",
  "al",
  "en",
  "con",
  "por",
  "para",
  "que",
  "se",
  "su",
  "sus",
  "es",
  "son",
  "esta",
  "este",
  "estos",
  "estas",
  "como",
  "mas",
  "pero",
  "entre",
  "sobre",
  "hasta",
  "desde",
  "hacia",
  "sin",
  "tambien",
  "muy",
  "todo",
  "toda",
  "todos",
  "todas",
  "donde",
  "cuando",
  "quien",
  "cual",
  "fue",
  "ser",
  "hay",
  "tiene",
  "tienen",
  "obra",
  "muestra",
  "evento",
  "espectaculo",
  "funcion",
  "ciclo",
  "edicion",
  "anos",
  "ano",
  "buenos",
  "aires",
  "the",
  "a",
  "an",
  "of",
  "in",
  "on",
  "to",
  "for",
  "with",
  "and",
  "or",
  "from",
  "its",
  "as",
  "at",
  "is",
  "are",
  "by",
  "that",
  "this",
  "their",
  "into",
  "about",
  "show",
  "event",
  "work",
  "exhibition",
]);

function contentStemTokens(text: string): string[] {
  const normalized = normalizeForMatch(text);
  if (!normalized) return [];
  const unique = new Set<string>();
  for (const word of normalized.split(/\s+/)) {
    if (word.length < 4 || OVERLAP_STOPWORDS.has(word)) continue;
    unique.add(word.length >= 6 ? word.slice(0, 6) : word);
  }
  return [...unique];
}

/**
 * Measure what fraction of the background summary's content stems already appear
 * in the event's own listing description.
 */
export function descriptionBackgroundOverlap(
  description: string | null | undefined,
  background: string | null | undefined
): number {
  if (!description || !background || description.trim().length < 60) return 0;
  const bgTokens = contentStemTokens(background);
  if (bgTokens.length < 6) return 0;
  const descSet = new Set(contentStemTokens(description));
  if (descSet.size === 0) return 0;
  let hits = 0;
  for (const token of bgTokens) {
    if (descSet.has(token)) hits++;
  }
  return hits / bgTokens.length;
}

/**
 * Suppress or strip prose from confirmed background blocks that mostly restate
 * the event's own listing description. Keeps rich metadata pills and media links
 * when present, dropping only redundant summary prose.
 */
export function deduplicateEventBackground(
  bg: PublicEventBackground | null,
  descriptions: {
    es?: string | null | undefined;
    en?: string | null | undefined;
  }
): PublicEventBackground | null {
  if (!bg) return null;

  const overlap = Math.max(
    descriptionBackgroundOverlap(descriptions.es, bg.contextEs),
    descriptionBackgroundOverlap(descriptions.en, bg.contextEn)
  );

  const hasPreviewMedia = Boolean(
    bg.previewLinks.audioPreviewUrl ||
    bg.previewLinks.youtubeTrailerUrl ||
    bg.previewLinks.bandcampUrl ||
    bg.previewLinks.appleMusicUrl
  );
  const hasWorkFacts =
    typeof bg.facts.durationMinutes === "number" ||
    typeof bg.facts.year === "number";

  if (!hasPreviewMedia && !hasWorkFacts && overlap >= 0.52) {
    return null;
  }
  if ((hasPreviewMedia || hasWorkFacts) && overlap >= 0.58) {
    return {
      ...bg,
      contextEs: null,
      contextEn: null,
    };
  }
  return bg;
}
