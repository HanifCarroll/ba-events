import {
  createLocalDevBindings,
  LOCAL_DEV_FEATURED_EVENT_ID,
} from "./local-dev-bindings.ts";

const reset = process.argv.includes("--reset");
const local = await createLocalDevBindings({ reset });
try {
  console.log(
    `Local D1 ready (${reset ? "reset + seeded" : "ensured"}): ${local.stats.events} events, ${local.stats.venues} venues, ${local.stats.artworkFiles} artwork PNGs created. Featured: /events/${LOCAL_DEV_FEATURED_EVENT_ID}`
  );
} finally {
  await local.dispose();
}
