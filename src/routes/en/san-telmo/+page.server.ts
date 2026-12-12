import { loadEnglishBarrioPage } from "#features/discovery/api/place-page.server.ts";

import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = ({ setHeaders, locals }) =>
  loadEnglishBarrioPage("san-telmo", setHeaders, Boolean(locals.user));
