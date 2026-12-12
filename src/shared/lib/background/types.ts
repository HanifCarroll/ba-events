/**
 * Shared types and Zod schemas for domain-aware event, artist, and venue
 * background retrieval and ingest-time cultural enrichment.
 */

import { Effect, Schema } from "effect";

import { UrlStringSchema } from "#shared/lib/effect/schema.ts";

export type BackgroundKind = "work" | "artist" | "venue";

export const BACKGROUND_WORK_TYPE_VALUES = [
  "film",
  "theater",
  "music",
  "exhibition",
  "dance",
  "literature",
  "talk",
  "festival",
  "fair",
  "workshop",
  "other",
] as const;

export type BackgroundWorkType = (typeof BACKGROUND_WORK_TYPE_VALUES)[number];

export const BACKGROUND_VIBE_TAGS = [
  "intimate",
  "warm",
  "cozy",
  "relaxed",
  "festive",
  "vibrant",
  "upbeat",
  "intense",
  "danceable",
  "nightlife",
  "acoustic",
  "reflective",
  "emotional",
  "nostalgic",
  "poetic",
  "playful",
  "humorous",
  "absurdist",
  "dark",
  "dreamy",
  "romantic",
  "political",
  "satirical",
  "sensory",
  "experimental",
  "avant_garde",
  "alternative",
  "independent",
  "emerging",
  "classic",
  "traditional",
  "historical",
  "iconic",
  "bohemian",
  "neighborhood",
  "family_friendly",
  "community",
  "participatory",
  "academic",
  "outdoor",
] as const;

export type BackgroundVibeTag = (typeof BACKGROUND_VIBE_TAGS)[number];

export type MatchConfidence = "confirmed" | "unverified_title";

export interface BackgroundSnippet {
  sourceTitle: string;
  sourceDomain: string;
  sourceUrl: string;
  excerpt: string;
}

export interface ProviderPreviewLinks {
  audioPreviewUrl?: string;
  appleMusicUrl?: string;
  bandcampUrl?: string;
  youtubeTrailerUrl?: string;
}

export interface ProviderStructuredMetadata {
  canonicalTitle?: string | undefined;
  originalTitle?: string | undefined;
  creator?: string | undefined;
  year?: number | undefined;
  country?: string | undefined;
  runtimeMinutes?: number | undefined;
  originalLanguage?: string | undefined;
  genres?: string[] | undefined;
  vibeTags?: string[] | undefined;
  seating?: "seated" | "standing" | "mixed" | undefined;
  previewLinks?: ProviderPreviewLinks | undefined;
  externalUrl?: string | undefined;
  matchSignals?: string[] | undefined;
}

export interface BackgroundLookupData {
  subject: string;
  kind: BackgroundKind;
  workType?: BackgroundWorkType | undefined;
  matchConfidence: MatchConfidence;
  untrustedBackgroundOnly: true;
  disclaimer: string;
  snippets: BackgroundSnippet[];
  metadata?: ProviderStructuredMetadata;
}

export interface BackgroundQueryContext {
  subject: string;
  kind: BackgroundKind;
  workType?: BackgroundWorkType;
  creator: string | null;
  locale: "en" | "es";
  venueName: string | null;
  ticketUrl: string | null;
  websiteUrl: string | null;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface ProviderApiKeys {
  serperApiKey?: string | undefined;
  exaApiKey?: string | undefined;
  tmdbApiKey?: string | undefined;
  googleBooksApiKey?: string | undefined;
}

export interface ProviderSnippetMatch {
  snippet: BackgroundSnippet;
  confirmed: boolean;
  metadata?: ProviderStructuredMetadata;
}

export const previewLinksSchema = Schema.Struct({
  audioPreviewUrl: Schema.optionalKey(UrlStringSchema),
  appleMusicUrl: Schema.optionalKey(UrlStringSchema),
  bandcampUrl: Schema.optionalKey(UrlStringSchema),
  youtubeTrailerUrl: Schema.optionalKey(UrlStringSchema),
});

export const backgroundSourceRefSchema = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1)),
  domain: Schema.String.check(Schema.isMinLength(1)),
  url: UrlStringSchema,
});

export type BackgroundSourceRef = typeof backgroundSourceRefSchema.Type;

export const eventBackgroundStructuredFactsSchema = Schema.Struct({
  canonicalTitle: Schema.optionalKey(Schema.String),
  originalTitle: Schema.optionalKey(Schema.String),
  creator: Schema.optionalKey(Schema.String),
  year: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1880, maximum: 2100 }))
  ),
  country: Schema.optionalKey(Schema.String),
  durationMinutes: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))
  ),
  originalLanguage: Schema.optionalKey(Schema.String),
  subtitlesLanguage: Schema.optionalKey(Schema.String),
  genres: Schema.mutable(Schema.Array(Schema.String)).pipe(
    Schema.withDecodingDefault(Effect.succeed([]))
  ),
  genresEn: Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String))),
  vibeTags: Schema.mutable(Schema.Array(Schema.String)).pipe(
    Schema.withDecodingDefault(Effect.succeed([]))
  ),
  seating: Schema.optionalKey(Schema.Literals(["seated", "standing", "mixed"])),
  previewLinks: Schema.optionalKey(previewLinksSchema),
});

export type EventBackgroundStructuredFacts =
  typeof eventBackgroundStructuredFactsSchema.Type;

export interface CulturalEntityRecord {
  entityKey: string;
  entityKind: "work" | "artist";
  workType: BackgroundWorkType | null;
  canonicalName: string;
  normalizedName: string;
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
  enrichmentVersion: string;
  refreshedAt: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export type EventBackgroundStatus =
  | "completed"
  | "no_match"
  | "skipped"
  | "failed";

export interface StoredEventBackground {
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
  enrichmentVersion: string;
  error: string | null;
  invalidatedAt?: string | null;
  enrichedAt: string;
  updatedAt: string;
}

export const VENUE_SPACE_TYPES = [
  "independent_theater",
  "music_venue",
  "jazz_club",
  "cultural_center",
  "cinema",
  "gallery",
  "museum",
  "bookstore",
  "bar_cultural",
  "community_space",
  "other",
] as const;

export type VenueSpaceType = (typeof VENUE_SPACE_TYPES)[number];

export const venueLogisticsSchema = Schema.Struct({
  seating: Schema.optionalKey(Schema.Literals(["seated", "standing", "mixed"])),
  hasBarOrFood: Schema.optionalKey(Schema.Boolean),
  indoorOutdoor: Schema.optionalKey(
    Schema.Literals(["indoor", "outdoor", "both"])
  ),
  accessibilityNotes: Schema.optionalKey(Schema.String),
  vibeTags: Schema.mutable(Schema.Array(Schema.String)).pipe(
    Schema.withDecodingDefault(Effect.succeed([]))
  ),
});

export type VenueLogistics = typeof venueLogisticsSchema.Type;

export type VenueProfileStatus = "completed" | "no_match" | "failed";

export interface StoredVenueProfile {
  venueId: string;
  status: VenueProfileStatus;
  summaryEs: string | null;
  summaryEn: string | null;
  spaceType: VenueSpaceType | null;
  logistics: VenueLogistics;
  sources: BackgroundSourceRef[];
  enrichmentVersion: string;
  enrichedAt: string;
  expiresAt: string;
  updatedAt: string;
}
