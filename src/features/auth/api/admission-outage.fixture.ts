/** Isolated real route probe: no backend credentials or external requests. */
import { writeFileSync } from "node:fs";

Object.assign(process.env, {
  NODE_ENV: "production",
  LANGFUSE_TRACING_ENABLED: "false",
});
let networkCalls = 0;
globalThis.fetch = async () => {
  networkCalls++;
  throw new Error("External requests disabled");
};
const { createBaEventosWebHandler } =
  await import("#effect-ui/server/BaEventosServerLive.ts");
const webApp = createBaEventosWebHandler({ env: {} });
const results = [];
try {
  for (const [name, url, body] of [
    ["feedback", "https://baeventos.com/api/feedback", { message: "Test" }],
    [
      "report-issue",
      "https://baeventos.com/api/events/00000000-0000-4000-8000-000000000001/report",
      { issueType: "canceled" },
    ],
  ] as const) {
    const response = await webApp.handler(
      new Request(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.1",
        },
        body: JSON.stringify(body),
      })
    );
    results.push({
      name,
      status: response.status,
      body: await response.json(),
    });
  }
} finally {
  await webApp.dispose();
}
writeFileSync(process.argv[2], JSON.stringify({ results, networkCalls }));
