import { describe, expect, it } from "@effect/vitest";
import type { UIMessageChunk } from "ai";
import { Effect, Stream } from "effect";

import type { CanonicalChatResponse } from "#shared/lib/types.ts";
import { CHAT_CONTRACT_VERSION } from "#shared/lib/types.ts";

import {
  streamSseDelivery,
  type ChatStreamEvent,
} from "../../../effect-ui/services/ChatRuntime.ts";

function sseFetch(chunks: UIMessageChunk[]): typeof fetch {
  const payload =
    chunks
      .map((chunk, index) => `id: ${index}\ndata: ${JSON.stringify(chunk)}\n\n`)
      .join("") + "data: [DONE]\n\n";
  return async () =>
    new Response(payload, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
}

const canonical: CanonicalChatResponse = {
  contractVersion: CHAT_CONTRACT_VERSION,
  requestId: "request-1",
  kind: "recommendations",
  messageKey: "recommendations",
  text: "Go to Tango night.",
  events: [{ id: "e1", name: "Tango night", saved: null } as never],
  directions: null,
  venue: null,
  operations: [
    {
      toolCallId: "op-1",
      toolName: "save_event",
      eventId: "e1",
      outcome: "applied",
      message: "Saved it to your list.",
    },
  ],
  suggestions: [],
  clarificationQuestions: [
    { key: "which_day", label: "Which day are you interested in?" },
  ],
  provenance: {
    sourceToolCallIds: ["s1"],
    directionToolCallIds: [],
    venueToolCallIds: [],
    mutationToolCallIds: ["op-1"],
    suggestionToolCallIds: [],
    emptySourceToolCallIds: [],
    retainedSourceToolCallIds: [],
    stageIds: [],
    searchAttemptToolCallIds: [],
    searchIncomplete: false,
    origin: "validated",
    fallbackUsed: false,
    fallbackReason: null,
  },
};

describe("bounded chat stream Effect UI delivery", () => {
  it.live(
    "streams transient statuses without leaking them into the canonical Completed response",
    () =>
      Effect.gen(function* () {
        const messageId = "assistant-server-1";
        const requestId = "request-1";
        const textId = "text-1";

        const chunks: UIMessageChunk[] = [
          { type: "start", messageId },
          {
            type: "data-status",
            id: `status:${requestId}`,
            transient: true,
            data: { phase: "thinking", requestId },
          },
          {
            type: "data-status",
            id: `status:${requestId}`,
            transient: true,
            data: { phase: "persisting", requestId },
          },
          { type: "text-start", id: textId },
          { type: "text-delta", id: textId, delta: "Go to Tango night." },
          { type: "text-end", id: textId },
          { type: "data-response", data: canonical },
          {
            type: "data-execution-trace",
            id: `trace:${requestId}`,
            transient: true,
            data: { requestId, assistantMessageId: messageId, steps: [] },
          },
          { type: "finish", finishReason: "stop" },
        ];

        const emitted = (yield* Stream.runCollect(
          streamSseDelivery(
            {
              turn: {
                conversationId: "conv-1",
                startingConversationId: null,
                turnId: "turn-1",
                claimId: "claim-1",
                userClientMessageId: "user-msg-1",
                assistantClientMessageId: messageId,
                userId: null,
                locale: "en",
                content: "romantic night",
              },
              historyMessages: [],
              identity: {
                turnId: "turn-1",
                attemptId: "attempt-1",
                token: "a".repeat(64),
              },
              retry: false,
            },
            sseFetch(chunks)
          )
        )) as ReadonlyArray<ChatStreamEvent>;

        const phases = emitted.filter((e) => e._tag === "PhaseChanged");
        expect(phases.map((e) => e.phase)).toEqual([
          "thinking",
          "persisting",
          "persisting",
        ]);

        const deltas = emitted.filter((e) => e._tag === "TextDelta");
        expect(deltas.map((e) => e.delta).join("")).toBe("Go to Tango night.");

        const completed = emitted.filter((e) => e._tag === "Completed");
        expect(completed).toHaveLength(1);
        const responseData = completed[0]!.canonical;
        expect(responseData.requestId).toBe("request-1");
        expect(responseData.contractVersion).toBe(CHAT_CONTRACT_VERSION);
        expect(responseData.clarificationQuestions).toHaveLength(1);

        for (const op of responseData.operations) {
          expect(responseData.text).not.toContain(op.message);
        }
      })
  );
});
