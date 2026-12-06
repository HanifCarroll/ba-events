import { error } from '@sveltejs/kit'
import { getDiscoveryVenues } from '#shared/lib/db/client.server.ts'
import { getSiteUrl } from '#shared/lib/utils/url.ts'
import { agendaDisplayDay, selectHomeEvents } from '#features/events/lib/home-feed.ts'
import { buildAgendaPage, cardsFor, setDiscoveryHeaders, type DiscoveryInfo } from './agenda-page.server.ts'
import { readDiscoveryAgenda } from './read-agenda.server.ts'
import { count, listDate, readDate, venueCount } from '../lib/agenda-pages.ts'
import { barriosBySlug, barrioPaths, currentPlaceEvents, englishBarrioPaths, eventsByVenue, eventsForBarrioIndex, rankBarrios, selectBarrio, selectNearbyBarrioEvents, venuesBySlug, type EnglishBarrioSlug } from '../lib/place-pages.ts'
import copy from '../lib/place-copy.json'

export async function loadBarrioPage(
  slug: string,
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean,
  lang: 'es' | 'en' = 'es',
) {
  const barrio = barriosBySlug.get(slug)
  if (!barrio) error(404, 'Barrio not found')
  const snapshot = await readDiscoveryAgenda()
  const { today, current, next } = selectBarrio(snapshot, barrio)
  const cards = cardsFor(current, snapshot.asOf)
  const todayCards = cardsFor(today, snapshot.asOf)
  const todayIds = new Set(today.map(event => event.id))
  const weekCards = cardsFor(current.filter(event => !todayIds.has(event.id)), snapshot.asOf)
  const other = rankBarrios(cardsFor(selectHomeEvents(snapshot, null), snapshot.asOf), barrio).slice(0, 3)
  const links = new Intl.ListFormat(lang).format(
    other.map(name => `[${name}](${(lang === 'en' ? englishBarrioPaths.get(name) : undefined) ?? barrioPaths.get(name)})`),
  )
  const page = lang === 'en' ? copy['/en/{barrio}'] : copy['/agenda/barrio/{slug}']
  const adjusted = !links ? {
    ...page,
    empty: lang === 'en'
      ? page.empty.replace("check what's on in {{other_barrios}}, or see", 'see')
      : page.empty.replace('lo que hay en {{barrios_vecinos}}, o la', 'la'),
  } : page
  const nearby = cards.length < 3
    ? selectNearbyBarrioEvents(snapshot, barrio, new Set(current.map(event => event.id)), 6)
    : { cards: [], details: [], allAdjacent: false }
  const nearbyCards = nearby.cards
  const nearbyHeading = nearby.allAdjacent
    ? page.nearbyHeading.replace('{{barrio}}', barrio)
    : page.cityFallbackHeading
  setDiscoveryHeaders(setHeaders, signedIn)
  const values = lang === 'en'
    ? {
        barrio,
        today: listDate(snapshot.window.start, 'en'),
        n_events: count(cards.length, 'event'),
        n_venues: count(venueCount(cards), 'venue'),
        last_day: listDate(Date.parse(snapshot.window.end) - 1, 'en'),
        frase_hoy: todayCards.length
          ? `Today, ${listDate(snapshot.window.start, 'en')}, BA Eventos lists ${count(todayCards.length, 'event')} in ${barrio}.`
          : `Today, ${listDate(snapshot.window.start, 'en')}, BA Eventos has no events listed in ${barrio}.`,
        other_barrios: links || undefined,
        next_date: next ? listDate(next.starts_at, 'en') : undefined,
        updated_at: readDate(snapshot.asOf, 'en'),
      }
    : {
        barrio,
        hoy: listDate(snapshot.window.start),
        n_eventos: count(cards.length, 'evento'),
        n_lugares: count(venueCount(cards), 'lugar', 'lugares'),
        ultimo_dia: listDate(Date.parse(snapshot.window.end) - 1),
        frase_hoy: todayCards.length
          ? `Hoy, ${listDate(snapshot.window.start)}, BA Eventos tiene ${count(todayCards.length, 'evento')} en ${barrio}.`
          : `Hoy, ${listDate(snapshot.window.start)}, BA Eventos no tiene eventos en ${barrio}.`,
        barrios_vecinos: links || undefined,
        proxima_fecha: next ? listDate(next.starts_at) : undefined,
        fecha_actualizacion: readDate(snapshot.asOf),
      }
  return buildAgendaPage({
    path: lang === 'en' ? `/en/${slug}` : `/agenda/barrio/${slug}`,
    lang,
    snapshot,
    copy: adjusted,
    current,
    later: [],
    extraDetails: nearby.details,
    values,
    sections: [
      { heading: page.todayHeading.replace('{{barrio}}', barrio), cards: todayCards },
      { heading: page.weekHeading.replace('{{barrio}}', barrio), cards: weekCards },
      ...(nearbyCards.length ? [{ heading: nearbyHeading, cards: nearbyCards }] : []),
    ].filter(section => section.cards.length),
  })
}

export function loadEnglishBarrioPage(
  slug: EnglishBarrioSlug,
  setHeaders: (headers: Record<string, string>) => void,
  signedIn: boolean,
) {
  return loadBarrioPage(slug, setHeaders, signedIn, 'en')
}

function publicWeb(value: string | null): URL | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export async function loadVenuePage(slug: string, setHeaders: (headers: Record<string, string>) => void, signedIn: boolean) {
  const [snapshot, venues] = await Promise.all([readDiscoveryAgenda(), getDiscoveryVenues()])
  const venue = venuesBySlug(venues).get(slug)
  if (!venue) error(404, 'No encontramos ese lugar.')
  const current = eventsByVenue(currentPlaceEvents(snapshot)).get(venue.id)
  if (!current?.length) error(404, 'No hay eventos próximos en este lugar.')
  const page = copy['/lugares/{slug}']
  const cards = cardsFor(current, snapshot.asOf)
  const first = cards[0]
  const firstDay = agendaDisplayDay(first, snapshot.window.day) === snapshot.window.day ? snapshot.window.start : first.starts_at
  const address = venue.address?.trim()
  const barrio = venue.neighborhood ?? undefined
  const site = publicWeb(venue.website)
  const handle = venue.instagram_handle?.replace(/^@/, '')
  const info: DiscoveryInfo[] = [
    ...(address ? [{ label: 'Dirección', value: address }] : []),
    ...(barrio ? [{ label: 'Barrio', value: barrio, href: barrioPaths.get(barrio) }] : []),
    ...(handle && /^[\w.]+$/.test(handle) ? [{ label: 'Instagram', value: `@${handle}`, href: `https://www.instagram.com/${handle}/` }] : []),
    ...(site ? [{ label: 'Sitio web', value: site.hostname, href: site.href }] : []),
  ]
  setDiscoveryHeaders(setHeaders, signedIn)
  return buildAgendaPage({
      path: `/lugares/${slug}`, lang: 'es', snapshot, current, later: [],
      copy: barrio ? page : { ...page, description: page.description.replace(', {{barrio}}', ''),
        intro: page.intro.replace(', en {{barrio}}', '') },
      values: { venue: venue.name, direccion: address || undefined, barrio, hoy: listDate(snapshot.window.start),
        n_proximos: count(cards.length, 'evento'), proxima_fecha: listDate(firstDay), fecha_actualizacion: readDate(snapshot.asOf) },
      sections: [{ cards: cards.slice(0, 30) }], info,
  })
}

export async function loadBarrioIndex(setHeaders: (headers: Record<string, string>) => void, signedIn: boolean) {
  const snapshot = await readDiscoveryAgenda()
  const path = '/agenda/barrios'
  const upcoming = cardsFor(eventsForBarrioIndex(snapshot), snapshot.asOf)
  setDiscoveryHeaders(setHeaders, signedIn)
  return {
    lang: 'es' as const, path, canonical: getSiteUrl() + path,
    title: 'Agenda por barrio en Buenos Aires | BA Eventos',
    heading: 'Agenda por barrio en Buenos Aires',
    description: 'Encontrá próximos eventos culturales en los barrios de Buenos Aires.',
    updated: `Actualizado el ${readDate(snapshot.asOf)}`,
    links: rankBarrios(upcoming).map(name => ({ name, href: barrioPaths.get(name) })),
  }
}
