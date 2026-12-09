import { error } from '@sveltejs/kit'
import { Effect } from 'effect'
import { getEventWithVenueByIdEffect } from './crud.server.ts'
import { buildEventDetailData, buildStandaloneEventDetailData } from '#features/events/lib/event-detail-data.ts'
import { toPublicEventBackground, type PublicEventBackground } from '#features/events/lib/event-background-card.ts'
import { readDiscoveryAgenda } from '#features/discovery/api/read-agenda.server.ts'
import { selectRelatedEventCards } from '#features/discovery/lib/place-pages.ts'
import { readEventBackground } from '#shared/lib/background/store.server.ts'
import { boundD1 } from '#shared/lib/db/d1-binding.server.ts'
import { cloudflareSearchBackend } from '#shared/lib/db/search-bindings.server.ts'

function readEventDetail(id: string) {
	return Effect.match(getEventWithVenueByIdEffect(id), {
		onFailure: () => { throw error(404, 'Event not found') },
		onSuccess: event => event,
	})
}

async function loadPublicEventBackground(
	eventId: string,
	eventKind: string | null | undefined
): Promise<PublicEventBackground | null> {
	try {
		let db = boundD1()
		if (!db) {
			try {
				db = cloudflareSearchBackend().db
			} catch {
				db = null
			}
		}
		if (!db) return null
		const row = await readEventBackground(db, eventId)
		return toPublicEventBackground(row, eventKind)
	} catch {
		return null
	}
}

export function getEventDetailDataEffect(id: string) {
	return Effect.flatMap(readEventDetail(id), (event) => {
		const detail = buildEventDetailData(event)
		return Effect.promise(async () => ({
			...detail,
			background: await loadPublicEventBackground(detail.event.id, detail.event.event_kind),
		}))
	})
}

export function getStandaloneEventDetailDataEffect(id: string) {
	return Effect.flatMap(readEventDetail(id), (event) => {
		const base = buildStandaloneEventDetailData(event)
		return Effect.promise(async () => {
			const [relatedAgenda, background] = await Promise.all([
				readDiscoveryAgenda()
					.then((snapshot) => selectRelatedEventCards(snapshot, base.event, 4))
					.catch(() => null),
				loadPublicEventBackground(base.event.id, base.event.event_kind),
			])
			return { ...base, relatedAgenda, background }
		})
	})
}

export function getEventDetailData(id: string) {
	return Effect.runPromise(getEventDetailDataEffect(id))
}
