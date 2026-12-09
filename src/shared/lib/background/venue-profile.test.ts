/** Executes venue profile enrichment and batch priority ordering against Miniflare D1. */
import type { D1Database } from '@cloudflare/workers-types'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshD1 } from '../../../../tests/support/d1.ts'
import { readVenueProfile } from './store.server.ts'
import { enrichVenueProfilesBatch } from './venue-profile.ts'

let db: D1Database
let dispose: () => Promise<void>

beforeAll(async () => {
  ;({ db, dispose } = await freshD1())
}, 60_000)

afterAll(async () => {
  await dispose()
})

beforeEach(async () => {
  await db.batch([
    db.prepare('DELETE FROM venue_profiles'),
    db.prepare('DELETE FROM events'),
    db.prepare('DELETE FROM venues'),
  ])
})

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

describe('enrichVenueProfilesBatch', () => {
  it('prioritizes venues with the most upcoming events, stores profiles, and skips fresh profiles on subsequent runs', async () => {
    await db.batch([
      db.prepare("INSERT INTO venues (id, name, neighborhood, website) VALUES ('v-high', 'Bebop Club', 'Palermo', 'https://bebopclub.com.ar/')"),
      db.prepare("INSERT INTO venues (id, name, neighborhood, website) VALUES ('v-low', 'Sala Menor', 'Boedo', 'https://salamenor.example/')"),
      db.prepare("INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e1', 'Jazz 1', '2030-02-01T23:00:00.000Z', 'v-high', 'instagram', 'scheduled', 'in')"),
      db.prepare("INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e2', 'Jazz 2', '2030-02-02T23:00:00.000Z', 'v-high', 'instagram', 'scheduled', 'in')"),
      db.prepare("INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e3', 'Show 3', '2030-02-03T23:00:00.000Z', 'v-low', 'instagram', 'scheduled', 'in')"),
    ])

    const seenVenues: string[] = []
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url === 'https://bebopclub.com.ar/') {
        return htmlResponse('<html><head><title>Bebop Club</title><meta name="description" content="Club de jazz con mesas, gastronomía y programación diaria en Palermo."></head></html>')
      }
      if (url === 'https://salamenor.example/') {
        return htmlResponse('<html><head><title>Sala Menor</title><meta name="description" content="Espacio cultural íntimo de teatro independiente en el corazón de Boedo."></head></html>')
      }
      return new Response('{}', { status: 404 })
    })

    const synthesize = vi.fn(async (input: { venueName: string }) => {
      seenVenues.push(input.venueName)
      return input.venueName === 'Bebop Club'
        ? {
            usable: true,
            summary_es: 'Club de jazz íntimo en Palermo con mesas y servicio gastronómico.',
            summary_en: 'Intimate Palermo jazz club with seated tables and food service.',
            space_type: 'jazz_club' as const,
            seating: 'seated' as const,
            hasBarOrFood: true,
            indoorOutdoor: 'indoor' as const,
            vibeTags: ['intimate', 'jazz'],
          }
        : {
            usable: true,
            summary_es: 'Pequeña sala de teatro independiente en Boedo.',
            summary_en: 'Small independent theater room in Boedo.',
            space_type: 'independent_theater' as const,
            seating: 'seated' as const,
            vibeTags: ['intimate'],
          }
    })

    const t0 = Date.UTC(2026, 11, 8, 12, 0, 0)
    const firstBatch = await enrichVenueProfilesBatch(db, {
      limit: 1,
      startsAfter: '2030-01-01T00:00:00.000Z',
      nowMs: t0,
      fetchFn,
      synthesize,
    })

    expect(firstBatch).toEqual({
      selected: 1,
      completed: 1,
      noMatch: 0,
      failed: 0,
      unchanged: 0,
    })
    expect(seenVenues).toEqual(['Bebop Club'])

    const profile = await readVenueProfile(db, 'v-high', t0 + 1_000)
    expect(profile).toMatchObject({
      spaceType: 'jazz_club',
      logistics: { seating: 'seated', hasBarOrFood: true, indoorOutdoor: 'indoor' },
    })

    const secondBatch = await enrichVenueProfilesBatch(db, {
      limit: 5,
      startsAfter: '2030-01-01T00:00:00.000Z',
      nowMs: t0 + 1_000,
      fetchFn,
      synthesize,
    })
    expect(secondBatch).toEqual({
      selected: 1,
      completed: 1,
      noMatch: 0,
      failed: 0,
      unchanged: 0,
    })
    expect(seenVenues).toEqual(['Bebop Club', 'Sala Menor'])
  })

  it('persists no_match when venue synthesizer flags unusable homonym sources', async () => {
    await db.batch([
      db.prepare("INSERT INTO venues (id, name, neighborhood, website) VALUES ('v-biri', 'Biri Biri', 'Villa Crespo', 'https://biribiri.example/')"),
      db.prepare("INSERT INTO events (id, name, starts_at, venue_id, source, status, scope) VALUES ('e-biri', 'Show Biri', '2030-02-05T23:00:00.000Z', 'v-biri', 'instagram', 'scheduled', 'in')"),
    ])

    const batch = await enrichVenueProfilesBatch(db, {
      limit: 5,
      startsAfter: '2030-01-01T00:00:00.000Z',
      fetchFn: async (input) =>
        String(input) === 'https://biribiri.example/'
          ? htmlResponse('<html><head><title>Biri Biri</title><meta name="description" content="Sitio del espacio cultural Biri Biri en Villa Crespo."></head></html>')
          : new Response('{}', { status: 404 }),
      synthesize: async () => ({
        usable: false,
        summary_es: null,
        summary_en: null,
        space_type: null,
        vibeTags: [],
      }),
    })

    expect(batch).toEqual({
      selected: 1,
      completed: 0,
      noMatch: 1,
      failed: 0,
      unchanged: 0,
    })
    const row = await db
      .prepare('SELECT status, summary_es, sources FROM venue_profiles WHERE venue_id = ?')
      .bind('v-biri')
      .first<{ status: string; summary_es: string | null; sources: string }>()
    expect(row).toEqual({ status: 'no_match', summary_es: null, sources: '[]' })
  })
})
