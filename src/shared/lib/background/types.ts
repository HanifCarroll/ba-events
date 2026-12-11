/**
 * Shared types and Zod schemas for domain-aware event, artist, and venue
 * background retrieval and ingest-time cultural enrichment.
 */

import { z } from "zod";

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
  canonicalTitle?: string;
  originalTitle?: string;
  creator?: string;
  year?: number;
  country?: string;
  runtimeMinutes?: number;
  originalLanguage?: string;
  genres?: string[];
  vibeTags?: string[];
  seating?: "seated" | "standing" | "mixed";
  previewLinks?: ProviderPreviewLinks;
  externalUrl?: string;
  matchSignals?: string[];
}

export interface BackgroundLookupData {
  subject: string;
  kind: BackgroundKind;
  workType?: BackgroundWorkType;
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
  serperApiKey?: string;
  exaApiKey?: string;
  tmdbApiKey?: string;
  googleBooksApiKey?: string;
}

export interface ProviderSnippetMatch {
  snippet: BackgroundSnippet;
  confirmed: boolean;
  metadata?: ProviderStructuredMetadata;
}

export const previewLinksSchema = z.object({
  audioPreviewUrl: z.string().url().optional(),
  appleMusicUrl: z.string().url().optional(),
  bandcampUrl: z.string().url().optional(),
  youtubeTrailerUrl: z.string().url().optional(),
});

export const backgroundSourceRefSchema = z.object({
  title: z.string().min(1),
  domain: z.string().min(1),
  url: z.string().url(),
});

export type BackgroundSourceRef = z.infer<typeof backgroundSourceRefSchema>;

export const eventBackgroundStructuredFactsSchema = z.object({
  canonicalTitle: z.string().optional(),
  originalTitle: z.string().optional(),
  creator: z.string().optional(),
  year: z.number().int().min(1880).max(2100).optional(),
  country: z.string().optional(),
  durationMinutes: z.number().int().min(1).max(1000).optional(),
  originalLanguage: z.string().optional(),
  subtitlesLanguage: z.string().optional(),
  genres: z.array(z.string()).default([]),
  genresEn: z.array(z.string()).optional(),
  vibeTags: z.array(z.string()).default([]),
  seating: z.enum(["seated", "standing", "mixed"]).optional(),
  previewLinks: previewLinksSchema.optional(),
});

export type EventBackgroundStructuredFacts = z.infer<
  typeof eventBackgroundStructuredFactsSchema
>;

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

export const venueLogisticsSchema = z.object({
  seating: z.enum(["seated", "standing", "mixed"]).optional(),
  hasBarOrFood: z.boolean().optional(),
  indoorOutdoor: z.enum(["indoor", "outdoor", "both"]).optional(),
  accessibilityNotes: z.string().optional(),
  vibeTags: z.array(z.string()).default([]),
});

export type VenueLogistics = z.infer<typeof venueLogisticsSchema>;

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
