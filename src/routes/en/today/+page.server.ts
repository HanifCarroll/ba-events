import { redirect } from "@sveltejs/kit";

import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  throw redirect(301, "/en/things-to-do-today" + (event.url.search || ""));
};
