/** Isolated, no-network fixture for the real AI SDK production model leaf. */
import { writeFileSync } from "node:fs";

import type { ChatEventPayload } from "#shared/lib/types.ts";

import { captureModelUsage } from "../../../../../evals/concierge/conversation-runner.ts";
import { orchestrate, runToolLoop } from "./orchestrate.ts";

const [, , output, mode, thinking] = process.argv;
const streaming = mode === "stream";
const contextBudget = mode === "context-budget";
const usageProbe = mode === "usage";
const thinkingProbe = mode === "thinking";
let wireThinking: unknown;
let wireEffort: unknown;
const controller = new AbortController();
let received: AbortSignal | undefined;
let calls = 0;
let maxOutputTokens: number | undefined;
let bodyAborted = false;
let started: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  started = resolve;
});
globalThis.fetch = async (_input, init) => {
  calls++;
  maxOutputTokens = JSON.parse(String(init?.body)).max_tokens;
  wireThinking = JSON.parse(String(init?.body)).thinking;
  wireEffort = JSON.parse(String(init?.body)).reasoning_effort;
  received = init?.signal ?? undefined;
  if (usageProbe || thinkingProbe)
    return Response.json({
      id: "usage-probe",
      object: "chat.completion",
      created: 1,
      model: "deepseek-returned-test",
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: "Hello" },
        },
      ],
      usage: {
        prompt_tokens: 12,
        completion_tokens: 4,
        total_tokens: 16,
        prompt_cache_hit_tokens: 7,
        completion_tokens_details: { reasoning_tokens: 1 },
      },
    });
  if (contextBudget)
    return Response.json({
      id: "test-completion",
      object: "chat.completion",
      created: 1,
      model: "deepseek-flash",
      choices: [
        {
          index: 0,
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "test-search",
                type: "function",
                function: {
                  name: "search_events",
                  arguments: '{"objective":"search","limit":1}',
                },
              },
            ],
          },
        },
      ],
      usage: {
        prompt_tokens: 17_000,
        completion_tokens: 10,
        total_tokens: 17_010,
      },
    });
  if (streaming)
    return new Response(
      new ReadableStream({
        start(body) {
          received!.addEventListener(
            "abort",
            () => {
              bodyAborted = true;
              body.error(received!.reason);
            },
            { once: true }
          );
          started();
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } }
    );
  started();
  return new Promise<Response>((_resolve, reject) => {
    received!.addEventListener(
      "abort",
      () =>
        reject(
          received!.reason instanceof Error
            ? received!.reason
            : new Error(String(received!.reason))
        ),
      { once: true }
    );
  });
};
if (contextBudget) {
  let businessReads = 0;
  const result = await orchestrate({
    requestId: "context-budget-test",
    userContext: { userId: null, isAuthenticated: false },
    locale: "en",
    originalQuery: "Show one event.",
    priorDisplayedEvents: [],
    readExecutors: {
      search: async () => {
        businessReads++;
        return {
          success: true,
          formatted: "{}",
          events: [
            {
              id: "kept-event",
              name: "Source event",
              starts_at: "2026-10-13T21:00:00Z",
              ends_at: null,
              venue_name: null,
              venue_address: null,
              venue_neighborhood: null,
              price: null,
              is_free: false,
            } as ChatEventPayload,
          ],
        };
      },
    },
  });
  writeFileSync(
    output,
    JSON.stringify({
      calls,
      maxOutputTokens,
      businessReads,
      eventIds: result.canonical.events.map((event) => event.id),
      fallbackUsed: result.canonical.provenance.fallbackUsed,
    })
  );
} else if (usageProbe || thinkingProbe) {
  const run = await runToolLoop(
    {
      instructions: "Answer briefly.",
      messages: [{ role: "user", content: "Hello" }],
      tools: {},
    },
    thinkingProbe && thinking === "disabled"
      ? { thinking: "disabled" }
      : thinkingProbe && thinking === "low"
        ? { reasoningEffort: "low" }
        : {}
  );
  writeFileSync(
    output,
    JSON.stringify(
      thinkingProbe
        ? {
            wireThinking,
            wireEffort,
            configuration: run.configuration,
            maxOutputTokens,
            calls,
          }
        : captureModelUsage(run)
    )
  );
} else {
  const running = runToolLoop({
    instructions: "Answer briefly.",
    messages: [{ role: "user", content: "Hello" }],
    tools: {},
    abortSignal: controller.signal,
    ...(streaming ? { onText: () => {} } : {}),
  });
  const outcome = running.then(
    () => ({ rejected: false }),
    () => ({ rejected: true })
  );
  await Promise.race([
    ready,
    outcome.then(() => {
      throw new Error("Model settled before the HTTP cancellation probe");
    }),
  ]);
  controller.abort();
  writeFileSync(
    output,
    JSON.stringify({
      ...(await outcome),
      aborted: received?.aborted === true,
      calls,
      bodyAborted,
    })
  );
}
