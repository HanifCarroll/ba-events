import type { PageServerLoad } from './$types'
import { Effect } from 'effect'
import { getStandaloneEventDetailDataEffect } from '#features/events/api/detail.server.ts'

export const load: PageServerLoad = async ({ params }) => Effect.runPromise(getStandaloneEventDetailDataEffect(params.id))
