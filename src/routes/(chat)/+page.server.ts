import {
  readHomeFeed,
  homeFeedOptions,
} from "#features/events/api/home-feed.server.ts";
import {
  nextHomeViewChange,
  pageHomeView,
  parseHomeFilter,
  selectHomeCollage,
  selectHomeView,
} from "#features/events/lib/home-feed.ts";
import { getEnabledInstagramSourceCount } from "#shared/lib/db/client.server.ts";

import type { PageServerLoad } from "./$types";

async function readSourceCount() {
  try {
    return await getEnabledInstagramSourceCount();
  } catch {
    return 0;
  }
}

export const load = (async ({ platform, depends, url }) => {
  depends("ba:home-agenda");
  const filter = parseHomeFilter(url.searchParams.get("f"));
  const requested = url.searchParams.get("n");
  const sourceCountPromise = readSourceCount();
  try {
    const [agenda, sourceCount] = await Promise.all([
      readHomeFeed(homeFeedOptions(platform)),
      sourceCountPromise,
    ]);
    return {
      homeAgenda: {
        day: agenda.window.day,
        view: pageHomeView(selectHomeView(agenda, filter), requested),
        flyers: selectHomeCollage(agenda),
        refreshInMs: nextHomeViewChange(agenda, agenda.asOf) - agenda.asOf,
      },
      sourceCount,
    };
  } catch (cause) {
    console.error("Homepage agenda read failed:", cause);
    return { homeAgenda: null, sourceCount: await sourceCountPromise };
  }
}) satisfies PageServerLoad;
