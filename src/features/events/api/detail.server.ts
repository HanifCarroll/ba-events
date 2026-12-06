import { error } from '@sveltejs/kit'
import { Effect } from 'effect'
import { getEventWithVenueByIdEffect } from './crud.server.ts'
import { buildEventDetailData, buildStandaloneEventDetailData } from '#features/events/lib/event-detail-data.ts'
import { readDiscoveryAgenda } from '#features/discovery/api/read-agenda.server.ts'
import { selectRelatedEventCards } from '#features/discovery/lib/place-pages.ts'

function readEventDetail(id: string) {
	return Effect.match(getEventWithVenueByIdEffect(id), {
		onFailure: () => { throw error(404, 'Event not found') },
		onSuccess: event => event,
	})
}

export function getEventDetailDataEffect(id: string) {
	return Effect.map(readEventDetail(id), buildEventDetailData)
}

export function getStandaloneEventDetailDataEffect(id: string) {
	return Effect.flatMap(readEventDetail(id), (event) => {
		const base = buildStandaloneEventDetailData(event)
		return Effect.promise(async () => {
			let relatedAgenda = null
			try {
				const snapshot = await readDiscoveryAgenda()
				relatedAgenda = selectRelatedEventCards(snapshot, base.event, 4)
			} catch {
				relatedAgenda = null
			}
			return { ...base, relatedAgenda }
		})
	})
}

export function getEventDetailData(id: string) {
	return Effect.runPromise(getEventDetailDataEffect(id))
}
