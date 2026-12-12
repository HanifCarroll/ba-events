/** Isolated real route probe: no backend credentials or external requests. */
import { writeFileSync } from "node:fs";

import type { RequestEvent } from "#shared/lib/http/request-event.ts";

Object.assign(process.env, {
  ADMIN_API_KEY: "test-only-key",
  NODE_ENV: "production",
  LANGFUSE_TRACING_ENABLED: "false",
});
let networkCalls = 0;
let downstream = 0;
globalThis.fetch = async () => {
  networkCalls++;
  throw new Error("External requests disabled");
};
const events = await import("../../../server/routes/api/events/+server.ts");
const feedback = await import("../../../server/routes/api/feedback/+server.ts");
const results = [];
for (const [name, method, handler] of [
  ["events-read", "GET", events.GET],
  ["events-write", "POST", events.POST],
  ["feedback", "POST", feedback.POST],
] as const) {
  const event = {
    request: new Request("https://baeventos.com/api/events", {
      method,
      headers: {
        Authorization: "Bearer test-only-key",
        "content-type": "application/json",
      },
      ...(method === "POST" ? { body: "not-json" } : {}),
    }),
    getClientAddress: () => "203.0.113.1",
    // oxlint-disable-next-line no-loop-func -- sequential smoke loop checking downstream guard
    get locals() {
      downstream++;
      throw new Error("Downstream work must not start");
    },
  } as unknown as RequestEvent;
  const response = await handler(event);
  results.push({
    name,
    status: response.status,
    retryAfter: response.headers.get("Retry-After"),
    body: await response.json(),
  });
}
writeFileSync(
  process.argv[2],
  JSON.stringify({ results, networkCalls, downstream })
);
