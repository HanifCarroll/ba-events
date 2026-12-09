/**
 * Public presenter & sanitizer for reusable venue profiles rendered on `/lugares/[slug]`.
 */

import { normalizeForMatch } from '#shared/lib/background/http.ts'
import {
  localizeDisplayTag,
  sanitizeDisplayTag,
  sanitizePublicSources,
  type PublicBackgroundSource,
} from '#shared/lib/background/tag-labels.ts'
import type { StoredVenueProfile, VenueSpaceType } from '#shared/lib/background/types.ts'

export interface PublicVenueProfile {
  summaryEs: string | null
  summaryEn: string | null
  spaceType: VenueSpaceType | null
  logistics: {
    seating?: 'seated' | 'standing' | 'mixed'
    hasBarOrFood?: boolean
    indoorOutdoor?: 'indoor' | 'outdoor' | 'both'
    vibeTags: string[]
  }
  sources: PublicBackgroundSource[]
}

const EXCLUDED_PUBLIC_VENUE_SOURCE_DOMAINS = [
  'instagram.com',
  'facebook.com',
  'tiktok.com',
  'x.com',
  'twitter.com',
  'google.com',
  'google.com.ar',
] as const

const SPACE_TYPE_LABELS: Record<VenueSpaceType, { es: string; en: string }> = {
  independent_theater: { es: 'Teatro independiente', en: 'Independent theater' },
  music_venue: { es: 'Club de música', en: 'Live music venue' },
  jazz_club: { es: 'Club de jazz', en: 'Jazz club' },
  cultural_center: { es: 'Centro cultural', en: 'Cultural center' },
  cinema: { es: 'Cine', en: 'Cinema' },
  gallery: { es: 'Galería de arte', en: 'Art gallery' },
  museum: { es: 'Museo', en: 'Museum' },
  bookstore: { es: 'Librería', en: 'Bookstore' },
  bar_cultural: { es: 'Bar cultural', en: 'Cultural bar' },
  community_space: { es: 'Espacio comunitario', en: 'Community space' },
  other: { es: 'Espacio cultural', en: 'Cultural space' },
}

const SEATING_LABELS = {
  seated: { es: 'Con butacas', en: 'Seated' },
  standing: { es: 'De pie', en: 'Standing room' },
  mixed: { es: 'Sentado y de pie', en: 'Seated & standing' },
} as const

export function toPublicVenueProfile(profile: StoredVenueProfile | null): PublicVenueProfile | null {
  if (!profile || profile.status !== 'completed') return null
  const summaryEs = profile.summaryEs?.trim() || null
  const summaryEn = profile.summaryEn?.trim() || null
  if (!summaryEs && !summaryEn) return null

  const cleanTags = profile.logistics.vibeTags
    .map((tag) => sanitizeDisplayTag(tag))
    .filter((tag): tag is string => Boolean(tag))
    .slice(0, 4)

  return {
    summaryEs,
    summaryEn,
    spaceType: profile.spaceType,
    logistics: {
      ...(profile.logistics.seating ? { seating: profile.logistics.seating } : {}),
      ...(typeof profile.logistics.hasBarOrFood === 'boolean'
        ? { hasBarOrFood: profile.logistics.hasBarOrFood }
        : {}),
      ...(profile.logistics.indoorOutdoor ? { indoorOutdoor: profile.logistics.indoorOutdoor } : {}),
      vibeTags: cleanTags,
    },
    sources: sanitizePublicSources(profile.sources, {
      max: 3,
      excludedDomains: EXCLUDED_PUBLIC_VENUE_SOURCE_DOMAINS,
    }),
  }
}

export function formatVenueProfileChips(
  profile: PublicVenueProfile,
  locale: 'es' | 'en'
): string[] {
  const chips: string[] = []
  const seen = new Set<string>()
  const push = (label: string | null) => {
    if (!label) return
    const key = normalizeForMatch(label)
    if (!key || seen.has(key) || chips.length >= 6) return
    seen.add(key)
    chips.push(label)
  }

  if (profile.spaceType && profile.spaceType !== 'other') {
    push(SPACE_TYPE_LABELS[profile.spaceType][locale])
  }
  if (profile.logistics.seating) {
    push(SEATING_LABELS[profile.logistics.seating][locale])
  }
  if (profile.logistics.hasBarOrFood) {
    push(locale === 'es' ? 'Bar y comida' : 'Bar & food')
  }
  if (profile.logistics.indoorOutdoor === 'outdoor') {
    push(locale === 'es' ? 'Al aire libre' : 'Outdoor')
  } else if (profile.logistics.indoorOutdoor === 'both') {
    push(locale === 'es' ? 'Interior y aire libre' : 'Indoor & outdoor')
  }
  for (const tag of profile.logistics.vibeTags) {
    push(localizeDisplayTag(tag, locale))
  }

  return chips
}
