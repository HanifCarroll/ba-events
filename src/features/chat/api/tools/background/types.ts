/**
 * Shared types for domain-aware event, artist, and venue background retrieval.
 */

export type BackgroundKind = 'work' | 'artist' | 'venue'

export type BackgroundWorkType =
  | 'film'
  | 'theater'
  | 'music'
  | 'exhibition'
  | 'dance'
  | 'literature'
  | 'talk'
  | 'festival'
  | 'fair'
  | 'workshop'
  | 'other'

export type MatchConfidence = 'confirmed' | 'unverified_title'

export interface BackgroundSnippet {
  sourceTitle: string
  sourceDomain: string
  sourceUrl: string
  excerpt: string
}

export interface BackgroundLookupData {
  subject: string
  kind: BackgroundKind
  workType?: BackgroundWorkType
  matchConfidence: MatchConfidence
  untrustedBackgroundOnly: true
  disclaimer: string
  snippets: BackgroundSnippet[]
}

export interface BackgroundQueryContext {
  subject: string
  kind: BackgroundKind
  workType?: BackgroundWorkType
  creator: string | null
  locale: 'en' | 'es'
  venueName: string | null
  ticketUrl: string | null
  websiteUrl: string | null
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface ProviderSnippetMatch {
  snippet: BackgroundSnippet
  confirmed: boolean
}
