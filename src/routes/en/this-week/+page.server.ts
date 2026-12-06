import type { PageServerLoad } from './$types'
import { loadAgendaPage } from '#features/discovery/api/agenda-page.server.ts'

export const load: PageServerLoad = ({ setHeaders, locals }) => loadAgendaPage('/en/this-week', setHeaders, Boolean(locals.user))
