import { NEIGHBORHOODS, type Neighborhood, type Venue } from '#shared/lib/types.ts'
import { normalizeText } from '#shared/lib/utils/normalize-text.ts'
import { groupOccurrences, occurrenceEnd, selectHomeEvents, type HomeAgendaCardEvent, type HomeAgendaEvent } from '#features/events/lib/home-feed.ts'
import type { AgendaListing } from '#shared/lib/db/event-reads-d1.server.ts'
import { ranked, type DiscoverySnapshot } from './agenda-pages.ts'

export type DiscoveryVenue = Pick<Venue, 'id' | 'name' | 'created_at' | 'address' | 'neighborhood' | 'website' | 'instagram_handle'>
export const placeSlug = (name: string) => normalizeText(name).replaceAll(' ', '-')

export const barriosBySlug: ReadonlyMap<string, Neighborhood> = new Map(NEIGHBORHOODS.map(name => [placeSlug(name), name]))
export const barrioPaths: ReadonlyMap<string, string> = new Map(NEIGHBORHOODS.map(name => [name, `/agenda/barrio/${placeSlug(name)}`]))

/** Collisions are resolved against the venue catalog, not the currently eligible page set. */
export function venuesBySlug(venues: DiscoveryVenue[]): Map<string, DiscoveryVenue> {
  const slugs = new Map<string, DiscoveryVenue>()
  const ordered = [...venues].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id, 'en'))
  for (const venue of ordered) {
    const base = placeSlug(venue.name) || 'lugar'
    // Real IDs are UUIDs. The fallback also keeps imported non-UUID IDs reversible and path-safe.
    const suffix = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/.test(venue.id) ? venue.id :
      'id-' + Array.from(new TextEncoder().encode(venue.id), b => b.toString(16).padStart(2, '0')).join('')
    slugs.set(slugs.has(base) ? `${base}--${suffix}` : base, venue)
  }
  return slugs
}

type ListedLocation = Pick<HomeAgendaEvent, 'location_hidden' | 'location_tba' | 'venue_neighborhood'>

const publicLocation = (event: ListedLocation) => !event.location_hidden && !event.location_tba

export function currentPlaceEvents(snapshot: DiscoverySnapshot) {
  return snapshot.events.filter(event => publicLocation(event) && occurrenceEnd(event) > snapshot.asOf)
}

export function eventsForBarrioIndex(snapshot: DiscoverySnapshot) {
  return currentPlaceEvents(snapshot).filter(event => event.venue_neighborhood && barrioPaths.has(event.venue_neighborhood))
}

export function eventsByVenue(events: AgendaListing[]) {
  const byVenue = new Map<string, AgendaListing[]>()
  for (const event of events) {
    if (!event.venue_id) continue
    const list = byVenue.get(event.venue_id)
    if (list) list.push(event)
    else byVenue.set(event.venue_id, [event])
  }
  return byVenue
}

export function selectBarrio(snapshot: DiscoverySnapshot, barrio: Neighborhood) {
  const filter = (event: AgendaListing) => publicLocation(event) && event.venue_neighborhood === barrio
  return {
    today: selectHomeEvents(snapshot, 'hoy').filter(filter),
    current: selectHomeEvents(snapshot, null).filter(filter),
    next: currentPlaceEvents(snapshot).find(event => event.starts_at >= snapshot.window.end && filter(event)),
  }
}

/** Real bordering neighborhoods in CABA so sparse barrio and event pages surface nearby plans first. */
export const ADJACENT_BARRIOS: Readonly<Record<Neighborhood, readonly Neighborhood[]>> = {
  'Agronomía': ['Villa del Parque', 'Villa Pueyrredón', 'Parque Chas', 'La Paternal', 'Villa Ortúzar'],
  'Almagro': ['Villa Crespo', 'Palermo', 'Recoleta', 'Balvanera', 'San Cristóbal', 'Boedo', 'Caballito'],
  'Balvanera': ['Recoleta', 'San Nicolás', 'Monserrat', 'San Cristóbal', 'Almagro'],
  'Barracas': ['La Boca', 'San Telmo', 'Constitución', 'Parque Patricios', 'Nueva Pompeya'],
  'Belgrano': ['Núñez', 'Palermo', 'Colegiales', 'Villa Ortúzar', 'Villa Urquiza', 'Coghlan'],
  'Boedo': ['Almagro', 'San Cristóbal', 'Parque Patricios', 'Nueva Pompeya', 'Parque Chacabuco', 'Caballito'],
  'Caballito': ['Villa Crespo', 'Almagro', 'Boedo', 'Parque Chacabuco', 'Flores', 'Villa General Mitre', 'La Paternal'],
  'Chacarita': ['Colegiales', 'Palermo', 'Villa Crespo', 'La Paternal', 'Villa Ortúzar'],
  'Coghlan': ['Saavedra', 'Núñez', 'Belgrano', 'Villa Urquiza'],
  'Colegiales': ['Belgrano', 'Palermo', 'Chacarita', 'Villa Ortúzar'],
  'Constitución': ['Monserrat', 'San Telmo', 'Barracas', 'Parque Patricios', 'San Cristóbal'],
  'Flores': ['Caballito', 'Parque Chacabuco', 'Nueva Pompeya', 'Villa Soldati', 'Parque Avellaneda', 'Floresta', 'Villa Santa Rita', 'Villa General Mitre'],
  'Floresta': ['Villa Santa Rita', 'Flores', 'Parque Avellaneda', 'Vélez Sársfield', 'Monte Castro'],
  'La Boca': ['San Telmo', 'Barracas', 'Puerto Madero'],
  'La Paternal': ['Chacarita', 'Villa Crespo', 'Caballito', 'Villa General Mitre', 'Villa del Parque', 'Agronomía', 'Villa Ortúzar'],
  'Liniers': ['Versalles', 'Villa Luro', 'Mataderos'],
  'Mataderos': ['Liniers', 'Villa Luro', 'Parque Avellaneda', 'Villa Lugano'],
  'Monte Castro': ['Villa Devoto', 'Villa del Parque', 'Villa Santa Rita', 'Floresta', 'Vélez Sársfield', 'Villa Real', 'Versalles'],
  'Monserrat': ['San Nicolás', 'Puerto Madero', 'San Telmo', 'Constitución', 'San Cristóbal', 'Balvanera'],
  'Nueva Pompeya': ['Parque Patricios', 'Boedo', 'Parque Chacabuco', 'Flores', 'Villa Soldati', 'Barracas'],
  'Núñez': ['Belgrano', 'Coghlan', 'Saavedra', 'Colegiales'],
  'Palermo': ['Belgrano', 'Colegiales', 'Chacarita', 'Villa Crespo', 'Almagro', 'Recoleta'],
  'Parque Avellaneda': ['Floresta', 'Flores', 'Villa Lugano', 'Mataderos', 'Villa Luro', 'Vélez Sársfield', 'Parque Chacabuco'],
  'Parque Chacabuco': ['Caballito', 'Boedo', 'Nueva Pompeya', 'Flores', 'Almagro'],
  'Parque Chas': ['Villa Urquiza', 'Villa Ortúzar', 'Agronomía', 'Villa Pueyrredón'],
  'Parque Patricios': ['San Cristóbal', 'Constitución', 'Barracas', 'Nueva Pompeya', 'Boedo'],
  'Puerto Madero': ['Retiro', 'San Nicolás', 'Monserrat', 'San Telmo', 'La Boca'],
  'Recoleta': ['Palermo', 'Retiro', 'San Nicolás', 'Balvanera', 'Almagro'],
  'Retiro': ['Recoleta', 'San Nicolás', 'Puerto Madero'],
  'Saavedra': ['Núñez', 'Coghlan', 'Villa Urquiza', 'Villa Pueyrredón'],
  'San Cristóbal': ['Balvanera', 'Monserrat', 'Constitución', 'Parque Patricios', 'Boedo', 'Almagro'],
  'San Nicolás': ['Retiro', 'Puerto Madero', 'Monserrat', 'Balvanera', 'Recoleta'],
  'San Telmo': ['Monserrat', 'Puerto Madero', 'La Boca', 'Barracas', 'Constitución'],
  'Vélez Sársfield': ['Monte Castro', 'Floresta', 'Parque Avellaneda', 'Villa Luro', 'Versalles'],
  'Versalles': ['Villa Real', 'Monte Castro', 'Vélez Sársfield', 'Villa Luro', 'Liniers'],
  'Villa Crespo': ['Palermo', 'Chacarita', 'La Paternal', 'Caballito', 'Almagro'],
  'Villa del Parque': ['Agronomía', 'La Paternal', 'Villa General Mitre', 'Villa Santa Rita', 'Monte Castro', 'Villa Devoto', 'Villa Pueyrredón'],
  'Villa Devoto': ['Villa Pueyrredón', 'Agronomía', 'Villa del Parque', 'Monte Castro', 'Villa Real'],
  'Villa General Mitre': ['La Paternal', 'Caballito', 'Flores', 'Villa Santa Rita', 'Villa del Parque'],
  'Villa Lugano': ['Mataderos', 'Parque Avellaneda', 'Villa Soldati', 'Villa Riachuelo'],
  'Villa Luro': ['Versalles', 'Vélez Sársfield', 'Parque Avellaneda', 'Mataderos', 'Liniers'],
  'Villa Ortúzar': ['Belgrano', 'Colegiales', 'Chacarita', 'La Paternal', 'Agronomía', 'Parque Chas', 'Villa Urquiza'],
  'Villa Pueyrredón': ['Villa Urquiza', 'Parque Chas', 'Agronomía', 'Villa Devoto', 'Saavedra'],
  'Villa Real': ['Villa Devoto', 'Monte Castro', 'Versalles'],
  'Villa Riachuelo': ['Villa Lugano', 'Villa Soldati'],
  'Villa Santa Rita': ['Villa del Parque', 'Villa General Mitre', 'Flores', 'Floresta', 'Monte Castro'],
  'Villa Soldati': ['Flores', 'Nueva Pompeya', 'Villa Lugano', 'Villa Riachuelo'],
  'Villa Urquiza': ['Saavedra', 'Coghlan', 'Belgrano', 'Villa Ortúzar', 'Parque Chas', 'Villa Pueyrredón'],
}

export function rankBarrios(events: ListedLocation[], omit?: Neighborhood) {
  return ranked(events.flatMap(event => publicLocation(event) && event.venue_neighborhood &&
    event.venue_neighborhood !== omit && barrioPaths.has(event.venue_neighborhood) ? [event.venue_neighborhood] : []))
}

export function rankNearbyBarrios(events: ListedLocation[], barrio: Neighborhood, limit = 3): string[] {
  const all = rankBarrios(events, barrio)
  const neighbors = new Set<string>(ADJACENT_BARRIOS[barrio])
  const adjacent = all.filter(name => neighbors.has(name))
  const rest = all.filter(name => !neighbors.has(name))
  return [...adjacent, ...rest].slice(0, limit)
}

export function selectNearbyBarrioEvents(
  snapshot: DiscoverySnapshot,
  barrio: Neighborhood,
  excludeIds: ReadonlySet<string>,
  limit = 6,
): { events: AgendaListing[]; hasAdjacent: boolean } {
  const candidates = selectHomeEvents(snapshot, null).filter(
    event => publicLocation(event) && !excludeIds.has(event.id) && event.venue_neighborhood !== barrio,
  )
  const neighbors = ADJACENT_BARRIOS[barrio]
  const picked: AgendaListing[] = []
  const seen = new Set<string>()
  for (const neighbor of neighbors) {
    for (const event of candidates) {
      if (event.venue_neighborhood === neighbor && !seen.has(event.id)) {
        picked.push(event)
        seen.add(event.id)
      }
    }
  }
  const hasAdjacent = picked.length > 0
  if (picked.length < limit) {
    for (const event of candidates) {
      if (!seen.has(event.id)) {
        picked.push(event)
        seen.add(event.id)
      }
    }
  }
  return { events: picked.slice(0, limit * 3), hasAdjacent }
}

export type RelatedEventAgenda = {
  scope: 'barrio' | 'nearby' | 'city'
  barrio: Neighborhood | null
  href: string
  day: string
  cards: HomeAgendaCardEvent[]
}

export function selectRelatedEventCards(
  snapshot: DiscoverySnapshot,
  event: Pick<HomeAgendaEvent, 'id' | 'location_hidden' | 'location_tba' | 'venue_neighborhood'>,
  limit = 4,
): RelatedEventAgenda | null {
  const candidates = selectHomeEvents(snapshot, null).filter(
    item => publicLocation(item) && item.id !== event.id,
  )
  if (!candidates.length) return null

  const publicBarrio = !event.location_hidden && !event.location_tba && event.venue_neighborhood &&
    barrioPaths.has(event.venue_neighborhood)
    ? event.venue_neighborhood
    : null

  if (!publicBarrio) {
    const cards = groupOccurrences(candidates.map(({ details: _, ...row }) => row), snapshot.asOf).slice(0, limit)
    if (!cards.length) return null
    return { scope: 'city', barrio: null, href: '/agenda/esta-semana', day: snapshot.window.day, cards }
  }

  const sameBarrio = candidates.filter(item => item.venue_neighborhood === publicBarrio)
  const sameCards = groupOccurrences(sameBarrio.map(({ details: _, ...row }) => row), snapshot.asOf)
  const pickedIds = new Set(sameCards.map(card => card.id))

  const neighborList = ADJACENT_BARRIOS[publicBarrio]
  const adjacentRows: AgendaListing[] = []
  for (const neighbor of neighborList) {
    for (const item of candidates) {
      if (item.venue_neighborhood === neighbor && !pickedIds.has(item.id)) adjacentRows.push(item)
    }
  }
  const adjacentCards = groupOccurrences(adjacentRows.map(({ details: _, ...row }) => row), snapshot.asOf)
  for (const card of adjacentCards) pickedIds.add(card.id)

  const cityRows = candidates.filter(item => !pickedIds.has(item.id))
  const cityCards = groupOccurrences(cityRows.map(({ details: _, ...row }) => row), snapshot.asOf)

  const combined = [...sameCards, ...adjacentCards, ...cityCards].slice(0, limit)
  if (!combined.length) return null
  const scope = sameCards.length > 0 ? 'barrio' : adjacentCards.length > 0 ? 'nearby' : 'city'
  return {
    scope,
    barrio: publicBarrio,
    href: barrioPaths.get(publicBarrio) ?? '/agenda/esta-semana',
    day: snapshot.window.day,
    cards: combined,
  }
}
