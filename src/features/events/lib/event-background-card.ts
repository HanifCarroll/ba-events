/**
 * Public presenter & strict sanitizer for confirmed event cultural background
 * displayed on `/events/[id]`. Never exposes `unverified_title` rows publicly.
 */

import { domainOf, normalizeForMatch, parseSafePublicHttpsUrl } from '#shared/lib/background/http.ts'
import type { StoredEventBackground } from '#shared/lib/background/types.ts'

export type EventBackgroundEyebrowKind =
  | 'film'
  | 'theater'
  | 'music'
  | 'exhibition'
  | 'literature'
  | 'other'

export interface PublicBackgroundSource {
  domain: string
  title: string
  url: string
}

export interface PublicEventBackground {
  eyebrowKind: EventBackgroundEyebrowKind
  contextEs: string | null
  contextEn: string | null
  facts: {
    creator?: string
    year?: number
    country?: string
    durationMinutes?: number
    originalLanguage?: string
    genres: string[]
    vibeTags: string[]
  }
  previewLinks: {
    audioPreviewUrl?: string
    appleMusicUrl?: string
    bandcampUrl?: string
    youtubeTrailerUrl?: string
  }
  sources: PublicBackgroundSource[]
}

const LANGUAGE_LABELS: Record<string, { es: string; en: string }> = {
  es: { es: 'Español', en: 'Spanish' },
  en: { es: 'Inglés', en: 'English' },
  fr: { es: 'Francés', en: 'French' },
  pt: { es: 'Portugués', en: 'Portuguese' },
  it: { es: 'Italiano', en: 'Italian' },
  de: { es: 'Alemán', en: 'German' },
  ja: { es: 'Japonés', en: 'Japanese' },
  ko: { es: 'Coreano', en: 'Korean' },
  zh: { es: 'Chino', en: 'Chinese' },
  ru: { es: 'Ruso', en: 'Russian' },
}

function matchesDomain(domain: string, allowed: readonly string[]): boolean {
  return allowed.some((entry) => domain === entry || domain.endsWith(`.${entry}`))
}

export function sanitizePublicExternalUrl(
  raw: string | null | undefined,
  allowedDomains?: readonly string[]
): string | undefined {
  const parsed = parseSafePublicHttpsUrl(raw)
  if (!parsed) return undefined
  if (allowedDomains && !matchesDomain(domainOf(parsed), allowedDomains)) {
    return undefined
  }
  return parsed.toString()
}

export function resolveEventBackgroundEyebrowKind(
  eventKind: string | null | undefined
): EventBackgroundEyebrowKind {
  switch (eventKind) {
    case 'film':
      return 'film'
    case 'theater':
    case 'dance':
      return 'theater'
    case 'music':
    case 'festival':
      return 'music'
    case 'exhibition':
      return 'exhibition'
    case 'literature':
      return 'literature'
    default:
      return 'other'
  }
}

function dedupeLabels(values: readonly string[], limit: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of values) {
    const cleaned = raw.trim()
    if (!cleaned) continue
    const key = normalizeForMatch(cleaned)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(cleaned.charAt(0).toUpperCase() + cleaned.slice(1))
    if (out.length >= limit) break
  }
  return out
}

export function toPublicEventBackground(
  row: StoredEventBackground | null,
  eventKind: string | null | undefined
): PublicEventBackground | null {
  if (!row || row.status !== 'completed' || row.matchConfidence !== 'confirmed') {
    return null
  }
  const contextEs = row.contextEs?.trim() || null
  const contextEn = row.contextEn?.trim() || null
  if (!contextEs && !contextEn) {
    return null
  }

  const facts = row.structuredFacts
  const seenDomains = new Set<string>()
  const sources: PublicBackgroundSource[] = []
  for (const src of row.sources) {
    const safeUrl = sanitizePublicExternalUrl(src.url)
    if (!safeUrl) continue
    const domain = src.domain.trim().toLowerCase()
    if (!domain || seenDomains.has(domain)) continue
    seenDomains.add(domain)
    sources.push({
      domain,
      title: src.title.trim() || domain,
      url: safeUrl,
    })
    if (sources.length >= 3) break
  }

  const audioPreviewUrl = sanitizePublicExternalUrl(facts.previewLinks?.audioPreviewUrl)
  const appleMusicUrl = sanitizePublicExternalUrl(facts.previewLinks?.appleMusicUrl, ['music.apple.com'])
  const bandcampUrl = sanitizePublicExternalUrl(facts.previewLinks?.bandcampUrl, ['bandcamp.com'])
  const youtubeTrailerUrl = sanitizePublicExternalUrl(facts.previewLinks?.youtubeTrailerUrl, [
    'youtube.com',
    'youtu.be',
  ])

  return {
    eyebrowKind: resolveEventBackgroundEyebrowKind(eventKind),
    contextEs,
    contextEn,
    facts: {
      ...(facts.creator?.trim() ? { creator: facts.creator.trim() } : {}),
      ...(typeof facts.year === 'number' ? { year: facts.year } : {}),
      ...(facts.country?.trim() ? { country: facts.country.trim() } : {}),
      ...(typeof facts.durationMinutes === 'number'
        ? { durationMinutes: facts.durationMinutes }
        : {}),
      ...(facts.originalLanguage?.trim()
        ? { originalLanguage: facts.originalLanguage.trim() }
        : {}),
      genres: dedupeLabels(facts.genres, 4),
      vibeTags: dedupeLabels(facts.vibeTags, 4),
    },
    previewLinks: {
      ...(audioPreviewUrl ? { audioPreviewUrl } : {}),
      ...(appleMusicUrl ? { appleMusicUrl } : {}),
      ...(bandcampUrl ? { bandcampUrl } : {}),
      ...(youtubeTrailerUrl ? { youtubeTrailerUrl } : {}),
    },
    sources,
  }
}

export function formatLanguageLabel(raw: string, locale: 'es' | 'en'): string {
  const code = raw.trim().toLowerCase()
  const mapped = LANGUAGE_LABELS[code]
  if (mapped) return mapped[locale]
  return raw.trim().charAt(0).toUpperCase() + raw.trim().slice(1)
}

export function formatBackgroundMetadataPills(
  bg: PublicEventBackground,
  eventName: string,
  locale: 'es' | 'en'
): string[] {
  const pills: string[] = []
  const seen = new Set<string>()
  const push = (label: string) => {
    const key = normalizeForMatch(label)
    if (!key || seen.has(key) || pills.length >= 6) return
    seen.add(key)
    pills.push(label)
  }

  if (typeof bg.facts.durationMinutes === 'number') {
    push(`${bg.facts.durationMinutes} min`)
  }
  for (const genre of bg.facts.genres.slice(0, 2)) {
    push(genre)
  }
  if (typeof bg.facts.year === 'number') {
    push(String(bg.facts.year))
  }
  if (bg.facts.creator && normalizeForMatch(bg.facts.creator) !== normalizeForMatch(eventName)) {
    push(bg.eyebrowKind === 'film' ? `Dir. ${bg.facts.creator}` : bg.facts.creator)
  }
  if (bg.facts.originalLanguage) {
    push(formatLanguageLabel(bg.facts.originalLanguage, locale))
  }
  for (const tag of bg.facts.vibeTags) {
    push(tag)
  }

  return pills
}
