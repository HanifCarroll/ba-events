import { describe, expect, it } from 'vitest'
import { ENRICHMENT_VERSION } from '#shared/lib/background/store.server.ts'
import type { StoredEventBackground } from '#shared/lib/background/types.ts'
import {
  formatBackgroundMetadataPills,
  formatLanguageLabel,
  toPublicEventBackground,
} from './event-background-card.ts'

function storedRow(overrides: Partial<StoredEventBackground> = {}): StoredEventBackground {
  return {
    eventId: 'evt-1',
    status: 'completed',
    matchConfidence: 'confirmed',
    matchSignals: ['multi_provider_film_agreement'],
    entityKeys: ['work:film:hermanados'],
    contextEs: 'Dos hermanos distanciados regresan a la casa familiar en las sierras.',
    contextEn: 'Two estranged brothers return to their family home in the hills.',
    structuredFacts: {
      canonicalTitle: 'Hermanados',
      creator: 'Sebastián Suárez',
      year: 2026,
      durationMinutes: 96,
      originalLanguage: 'es',
      genres: ['drama', 'Drama', 'aventura', 'animación'],
      vibeTags: ['íntimo', 'familiar', 'adultos 6 hist&oacute;rico de funciones centro cultural caras y caretas (2022)'],
      previewLinks: {
        youtubeTrailerUrl: 'https://www.youtube.com/watch?v=demo123',
        bandcampUrl: 'https://evil.example/fake-bandcamp',
        audioPreviewUrl: 'https://evil.example/untrusted.mp3',
      },
    },
    sources: [
      { title: 'Cinenacional', domain: 'spoofed.org', url: 'https://www.cinenacional.com/pelicula/hermanados' },
      { title: 'TMDB', domain: 'themoviedb.org', url: 'https://www.themoviedb.org/movie/1234' },
      { title: 'Duplicate', domain: 'cinenacional.com', url: 'https://cinenacional.com/otra' },
      { title: 'Private', domain: '127.0.0.1', url: 'http://127.0.0.1/secret' },
    ],
    searchText: 'Drama argentino.',
    sourceFingerprint: 'fp-1',
    enrichmentVersion: ENRICHMENT_VERSION,
    error: null,
    enrichedAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    ...overrides,
  }
}

describe('event-background-card presenter', () => {
  it('returns null for unverified_title, incomplete statuses, or empty summaries', () => {
    expect(toPublicEventBackground(null, 'film')).toBeNull()
    expect(
      toPublicEventBackground(storedRow({ matchConfidence: 'unverified_title' }), 'film')
    ).toBeNull()
    expect(toPublicEventBackground(storedRow({ status: 'no_match' }), 'film')).toBeNull()
    expect(
      toPublicEventBackground(storedRow({ contextEs: null, contextEn: null }), 'film')
    ).toBeNull()
  })

  it('sanitizes outbound links (including audioPreviewUrl Apple allowlist), derives source domains, and translates chips', () => {
    const publicBg = toPublicEventBackground(storedRow(), 'film')
    expect(publicBg).not.toBeNull()
    expect(publicBg?.eyebrowKind).toBe('film')
    expect(publicBg?.previewLinks).toEqual({
      youtubeTrailerUrl: 'https://www.youtube.com/watch?v=demo123',
    })
    expect(publicBg?.sources.map((s) => s.domain)).toEqual([
      'cinenacional.com',
      'themoviedb.org',
    ])

    expect(formatBackgroundMetadataPills(publicBg!, 'Hermanados', 'es')).toEqual([
      '96 min',
      'Drama',
      'Aventura',
      '2026',
      'Dir. Sebastián Suárez',
      'Español',
    ])

    expect(formatBackgroundMetadataPills(publicBg!, 'Hermanados', 'en')).toEqual([
      '96 min',
      'Drama',
      'Adventure',
      '2026',
      'Dir. Sebastián Suárez',
      'Spanish',
    ])
  })

  it('translates mixed language codes/names, rejects garbage tags, and avoids festival mislabeling', () => {
    expect(formatLanguageLabel('inglés', 'en')).toBe('English')
    expect(formatLanguageLabel('es-AR', 'en')).toBe('Spanish')
    expect(formatLanguageLabel('spa', 'en')).toBe('Spanish')
    expect(formatLanguageLabel('eng', 'es')).toBe('Inglés')
    expect(formatLanguageLabel('und', 'en')).toBeNull()
    expect(formatLanguageLabel('instrumental', 'en')).toBe('Instrumental')

    const festivalBg = toPublicEventBackground(storedRow(), 'festival')
    expect(festivalBg?.eyebrowKind).toBe('other')
  })

  it('omits creator pill when the creator name equals the event title (e.g. solo music act)', () => {
    const musicBg = toPublicEventBackground(
      storedRow({
        structuredFacts: {
          creator: 'Felipe Baldomir',
          originalLanguage: 'inglés',
          genres: ['indie folk'],
          vibeTags: ['acústico', 'live looping'],
          previewLinks: {
            audioPreviewUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a',
            appleMusicUrl: 'https://music.apple.com/ar/artist/felipe-baldomir/123',
            bandcampUrl: 'https://felipebaldomir.bandcamp.com/album/live',
          },
        },
      }),
      'music'
    )
    expect(musicBg?.eyebrowKind).toBe('music')
    expect(musicBg?.previewLinks).toEqual({
      audioPreviewUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a',
      appleMusicUrl: 'https://music.apple.com/ar/artist/felipe-baldomir/123',
      bandcampUrl: 'https://felipebaldomir.bandcamp.com/album/live',
    })
    expect(formatBackgroundMetadataPills(musicBg!, 'Felipe Baldomir', 'es')).toEqual([
      'Indie folk',
      'Inglés',
      'Acústico',
      'Live looping',
    ])
    expect(formatBackgroundMetadataPills(musicBg!, 'Felipe Baldomir', 'en')).toEqual([
      'Indie folk',
      'English',
      'Acoustic',
      'Live looping',
    ])
  })
})
