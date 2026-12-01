import { buildEventJsonLd, buildEventSummary } from './event-summary.ts'
import { occurrenceEnd } from './home-feed.ts'
import { barrioPaths } from '#features/discovery/lib/place-pages.ts'
import type { EventWithVenue } from '#shared/lib/types.ts'
import { getEventUrl, resolveSiteUrl } from '#shared/lib/utils/url.ts'

export function buildEventDetailData(event: EventWithVenue) {
	const eventUrl = getEventUrl(event.id)
	const imageUrl = event.image_url
		? resolveSiteUrl(event.image_url)
		: resolveSiteUrl('/og-image-2026.jpg')

	return {
		event,
		meta: {
			title: `${event.name} - BA Eventos`,
			description: buildEventSummary(event),
			imageUrl,
			eventUrl,
			jsonLd: buildEventJsonLd(event, eventUrl, imageUrl)
		}
	}
}

export function buildStandaloneEventDetailData(event: EventWithVenue, now = Date.now()) {
	const publicLocation = !event.location_hidden && !event.location_tba
	const barrioHref = publicLocation && event.venue_neighborhood
		? barrioPaths.get(event.venue_neighborhood)
		: undefined
	// Do not serialize non-public joined venue data into the standalone document.
	const publicEvent = {
		...event,
		...(!publicLocation ? { venue_id: null, venue_name: null, venue_address: null } : {}),
		venue_neighborhood: barrioHref ? event.venue_neighborhood : null,
	}
	return {
		...buildEventDetailData(publicEvent),
		agendaFollowUp: {
			href: barrioHref ?? '/agenda/esta-semana',
			kind: barrioHref ? 'barrio' as const : 'city' as const,
			ended: event.status === 'past' || (event.status === 'scheduled' && occurrenceEnd(event) <= now),
		},
	}
}
