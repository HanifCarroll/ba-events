import { getStandaloneEventDetailDataEffect } from "#features/events/api/detail.server.ts";
import { runRequestEventEffect } from "#shared/lib/effect/worker-runtime.ts";

import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) =>
  runRequestEventEffect(
    event,
    getStandaloneEventDetailDataEffect(event.params.id)
  );
