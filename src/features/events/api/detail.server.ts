import { error } from '@sveltejs/kit'
import { Effect } from 'effect'
import { getEventWithVenueByIdEffect } from './crud.server.ts'
import { buildEventDetailData, buildStandaloneEventDetailData } from '#features/events/lib/event-detail-data.ts'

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
	return Effect.map(readEventDetail(id), buildStandaloneEventDetailData)
}

export function getEventDetailData(id: string) {
	return Effect.runPromise(getEventDetailDataEffect(id))
}
