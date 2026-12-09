/** Executes ingest-time event background enrichment against Miniflare D1 + fakeVectorize. */
import type { D1Database } from '@cloudflare/workers-types'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CURRENT_EMBEDDING_VERSION } from '#shared/lib/ai/embeddings.ts'
import { freshD1 } from '../../../../tests/support/d1.ts'
import { fakeVectorize } from '../../../../tests/support/vectorize.ts'
import { enrichScheduledEventBackgrounds, enrichSingleEventBackground, type EventBackgroundCandidate } from './enrich-event.ts'
import { readEventBackground } from './store.server.ts'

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
    db.prepare('DELETE FROM vector_sync'),
    db.prepare('DELETE FROM event_background'),
    db.prepare('DELETE FROM cultural_entities'),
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

async function seedEvent(id: string, overrides: Partial<EventBackgroundCandidate> = {}): Promise<EventBackgroundCandidate> {
  const row: EventBackgroundCandidate = {
    id,
    name: overrides.name ?? 'La Pilarcita',
    event_kind: overrides.event_kind ?? 'theater',
    venue_id: overrides.venue_id ?? 'v-camarin',
    venue_name: overrides.venue_name ?? 'El Camarín de las Musas',
    venue_neighborhood: overrides.venue_neighborhood ?? 'Almagro',
    location_hidden: overrides.location_hidden ?? 0,
    location_tba: overrides.location_tba ?? 0,
    ticket_url: overrides.ticket_url ?? null,
    organizer_name: overrides.organizer_name ?? null,
    performers: overrides.performers ?? null,
    description_es: overrides.description_es ?? 'Últimas funciones de la temporada.',
    description_en: overrides.description_en ?? 'Final performances of the season.',
    categories: overrides.categories ?? '["arts"]',
    facets: overrides.facets ?? '{}',
    price: overrides.price ?? 12000,
    is_free: overrides.is_free ?? 0,
    search_document: overrides.search_document ?? 'La Pilarcita. Últimas funciones de la temporada.',
    embedding_version: overrides.embedding_version ?? CURRENT_EMBEDDING_VERSION,
  }

  await db
    .prepare("INSERT OR IGNORE INTO venues (id, name, neighborhood) VALUES (?, ?, ?)")
    .bind(row.venue_id ?? 'v-camarin', row.venue_name ?? 'El Camarín de las Musas', row.venue_neighborhood ?? 'Almagro')
    .run()

  await db
    .prepare(
      `INSERT INTO events (
         id, name, starts_at, venue_id, categories, price, is_free, ticket_url,
         source, status, scope, event_kind, organizer_name, performers,
         description_es, description_en, facets, search_document, embedding_version
       ) VALUES (?, ?, '2030-02-10T23:00:00.000Z', ?, ?, ?, ?, ?, 'instagram', 'scheduled', 'in', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.id,
      row.name,
      row.venue_id,
      row.categories,
      row.price,
      row.is_free,
      row.ticket_url,
      row.event_kind,
      row.organizer_name,
      row.performers,
      row.description_es,
      row.description_en,
      row.facets,
      row.search_document,
      row.embedding_version
    )
    .run()

  return row
}

describe('enrichSingleEventBackground & enrichScheduledEventBackgrounds', () => {
  it('enriches confirmed event into search_document + Vectorize and reuses cultural_entities on a second performance with zero external fetches', async () => {
    const { index, vectors } = fakeVectorize()
    const event1 = await seedEvent('evt-pilarcita-1')
    const event2 = await seedEvent('evt-pilarcita-2')

    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('alternativateatral.com/buscar.asp')) {
        return htmlResponse('<a href="/obra36093-la-pilarcita">La Pilarcita</a>')
      }
      if (url.endsWith('/obra36093-la-pilarcita')) {
        return htmlResponse(`
          <html>
            <head>
              <title>La Pilarcita - Alternativa Teatral</title>
              <meta property="og:description" content="Selva y Horacio llegan desde la ciudad a un pueblo correntino en busca de un milagro.">
            </head>
            <body><div>Sala: El Camarín de las Musas. Duración: 70 minutos.</div></body>
          </html>
        `)
      }
      return new Response('{}', { status: 404 })
    })

    const synthesize = vi.fn(async () => ({
      confirmed: true,
      context_es: 'Obra porteña de humor y costumbrismo sobre una pareja que viaja a un pueblo correntino.',
      context_en: 'Buenos Aires dark comedy about a couple visiting a small town in Corrientes.',
      genres: ['comedy', 'drama'],
      vibeTags: ['intimate'],
      originalLanguage: 'es',
    }))

    const embedText = vi.fn(async () => [0.11, 0.22, 0.33])

    const first = await enrichSingleEventBackground(db, index, event1, {
      fetchFn,
      synthesize,
      embedText,
    })

    expect(first).toEqual({
      eventId: 'evt-pilarcita-1',
      status: 'completed',
      matchConfidence: 'confirmed',
      fromEntityCache: false,
      vectorUpdated: true,
    })
    expect(fetchFn).toHaveBeenCalled()
    expect(synthesize).toHaveBeenCalledTimes(1)

    const dbEvent1 = await db
      .prepare('SELECT search_document FROM events WHERE id = ?')
      .bind('evt-pilarcita-1')
      .first<{ search_document: string }>()
    expect(dbEvent1?.search_document).toContain('Buenos Aires dark comedy')
    expect(vectors.get('evt-pilarcita-1')?.values).toEqual([0.11, 0.22, 0.33])

    fetchFn.mockClear()
    synthesize.mockClear()

    const second = await enrichSingleEventBackground(db, index, event2, {
      fetchFn,
      synthesize,
      embedText,
    })

    expect(second).toEqual({
      eventId: 'evt-pilarcita-2',
      status: 'completed',
      matchConfidence: 'confirmed',
      fromEntityCache: true,
      vectorUpdated: true,
    })
    expect(fetchFn).not.toHaveBeenCalled()
    expect(synthesize).not.toHaveBeenCalled()
  })

  it('keeps unverified_title matches out of search_document and Vectorize', async () => {
    const { index, vectors } = fakeVectorize()
    const event = await seedEvent('evt-generic', {
      name: 'Fuego',
      search_document: 'Fuego. Noche especial.',
    })

    const res = await enrichSingleEventBackground(db, index, event, {
      fetchFn: async (input) => {
        const url = String(input)
        if (url.includes('alternativateatral.com/buscar.asp')) {
          return htmlResponse('<a href="/obra999-fuego">Fuego</a>')
        }
        if (url.endsWith('/obra999-fuego')) {
          return htmlResponse(`
            <html>
              <head>
                <title>Fuego - Alternativa Teatral</title>
                <meta property="og:description" content="Una obra distinta sobre un cuartel de bomberos en otra ciudad.">
              </head>
            </html>
          `)
        }
        return new Response('{}', { status: 404 })
      },
      synthesize: async () => ({
        confirmed: false,
        context_es: 'Posible coincidencia con otra obra homónima.',
        context_en: 'Possible match with another play of the same name.',
        genres: [],
        vibeTags: [],
      }),
      embedText: async () => [0.5],
    })

    expect(res).toEqual({
      eventId: 'evt-generic',
      status: 'completed',
      matchConfidence: 'unverified_title',
      fromEntityCache: false,
      vectorUpdated: false,
    })

    const stored = await readEventBackground(db, 'evt-generic')
    expect(stored?.searchText).toBeNull()
    expect(vectors.has('evt-generic')).toBe(false)

    const unchanged = await db
      .prepare('SELECT search_document FROM events WHERE id = ?')
      .bind('evt-generic')
      .first<{ search_document: string }>()
    expect(unchanged?.search_document).toBe('Fuego. Noche especial.')
  })

  it('skips fair/workshop events without ticket_url and batch-processes eligible scheduled events', async () => {
    const { index } = fakeVectorize()
    await seedEvent('evt-fair', {
      name: 'Feria del Parque',
      event_kind: 'fair',
      ticket_url: null,
    })

    const fetchFn = vi.fn(async () => new Response('', { status: 404 }))
    const batch = await enrichScheduledEventBackgrounds(db, index, {
      limit: 10,
      startsAfter: '2030-01-01T00:00:00.000Z',
      fetchFn,
    })

    expect(batch).toMatchObject({ selected: 1, skipped: 1 })
    expect(fetchFn).not.toHaveBeenCalled()
    expect((await readEventBackground(db, 'evt-fair'))?.status).toBe('skipped')
  })
})
