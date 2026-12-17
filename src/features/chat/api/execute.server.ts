/**
 * Chat API Route (bounded concierge MVP).
 *
 * Latest user request + bounded recent DATA + server-rehydrated state -> a
 * bounded Vercel AI SDK `ToolLoopAgent` with read-only tools -> a canonical
 * response, delivered through `createUIMessageStream` and a durable replay log:
 *   - `start` first
 *   - one stable transient `data-status` id `status:${requestId}`
 *   - transient server-assembled previews during successful reads and model text
 *   - exactly one final text block containing the agent's grounded prose
 *   - exactly one persistent `data-response` carrying the canonical response
 *   - sanitized `data-execution-trace` (reads only)
 *   - `finish`
 *
 * Trust boundary:
 *   - Client messages are UNTRUSTED. Recent visible user/assistant text is
 *     bounded and labelled DATA. Prior event ids are parsed from a bounded Zod
 *     schema, re-fetched from the database, and reduced to server-owned handles
 *     + facts for the agent.
 *   - Prior and same-turn events use server-issued refs; raw IDs stay inside
 *     validated server tool artifacts and never come from model prose.
 *   - save/unsave are NEVER executed by the chat: the agent has no mutation
 *     tools; the card heart remains the mutation surface.
 */

import type { UIMessage } from "ai";
import {
  generateId,
  createUIMessageStream,
  createUIMessageStreamResponse,
} from "ai";
import { Clock, Data, Effect, Fiber } from "effect";

import {
  checkRateLimit,
  RATE_LIMIT_REQUESTS,
  RATE_LIMIT_RETRY_SECONDS,
} from "#features/auth/api/rate-limit.server.ts";
import {
  isDisplayableStatus,
  hintsFromMessages,
  hintsFromUIMessages,
  sanitizeText,
  type PriorResponseHint,
} from "#features/chat/api/agent/follow-up.ts";
import {
  buildAgentHistoryFromStoredMessages,
  buildAgentHistoryFromUIMessages,
} from "#features/chat/api/agent/history.ts";
import { persistAssistantMessageV4Effect } from "#features/chat/api/agent/persist.ts";
import {
  lastSearchContextFromMessages,
  lastSearchContextFromUIMessages,
  type LastSearchContext,
} from "#features/chat/api/agent/search-context.ts";
import {
  normalizeChatTurn,
  runSharedChatTurnEffect,
} from "#features/chat/api/agent/shared-turn.server.ts";
import { getConversationEffect } from "#features/chat/api/conversations.server.ts";
import {
  persistGuestChatDebugEffect,
  recordGuestRequestStartedEffect,
  recordGuestRequestTerminalEffect,
} from "#features/chat/api/guest-debug.server.ts";
import { parseMainChatRequest } from "#features/chat/api/main-request.ts";
import {
  applyAuthoritativeTurn,
  mayRunProvider,
} from "#features/chat/api/turn-authority.ts";
import {
  claimChatTurnEffect,
  completeChatTurnEffect,
  failChatTurnEffect,
  getTurnAssistantEffect,
  type ChatTurn,
} from "#features/chat/api/turns.server.ts";
import { getUserToolContextEffect } from "#features/chat/api/user-tools.server.ts";
import {
  CHAT_RESPONSE_CHUNK,
  DELIVERY_CLIENT_IP_HEADER,
  DELIVERY_OWNER_HEADER,
  DELIVERY_TURN_HEADER,
  EXECUTION_FENCE_HEADER,
  EXECUTION_STAGE_HEADER,
  parseDeliveryIdentity,
} from "#features/chat/lib/delivery-protocol.ts";
import { getLastUserQuery } from "#features/chat/lib/extract-visible-text.ts";
import { requestChatTiming } from "#features/chat/lib/timing.ts";
import * as m from "#paraglide/messages.js";
import { getPinnedEventById } from "#shared/lib/db/client.server.ts";
import { withRequestBindings } from "#shared/lib/db/request-bindings.server.ts";
import {
  makeRequestLayer,
  platformEnvFromEvent,
  type WorkerServices,
} from "#shared/lib/effect/worker-runtime.ts";
import type { RequestEvent } from "#shared/lib/http/request-event.ts";
import type {
  CanonicalChatResponse,
  ChatStreamActivity,
  ChatStreamStatusPhase,
  Message,
  PinFacts,
  PinResolution,
} from "#shared/lib/types.ts";
import { formatTime } from "#shared/lib/utils/formatting.ts";

import {
  beginChatDeliveryCommitEffect,
  getChatDeliveryCheckpointEffect,
  saveChatDeliveryCheckpointEffect,
} from "./delivery.server.ts";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getClientIP(event: RequestEvent): string {
  const forwardedClient = event.request.headers.get(DELIVERY_CLIENT_IP_HEADER);
  if (forwardedClient) return forwardedClient;
  const clientAddress = event.getClientAddress();
  if (clientAddress) return clientAddress;

  const forwarded = event.request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();

  return (
    event.request.headers.get("x-real-ip") ??
    event.request.headers.get("cf-connecting-ip") ??
    "unknown"
  );
}

function createErrorStream(errorMessage: string): Response {
  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      // `start` MUST precede any data/status chunk, even on error paths.
      writer.write({ type: "start", messageId: generateId() });
      writer.write({ type: "error", errorText: errorMessage });
      writer.write({ type: "finish", finishReason: "error" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

function createRateLimitResponse(resetTimestamp: number): Response {
  const resetTimeStr = formatTime(new Date(resetTimestamp));
  return createErrorStream(
    m.chat_rate_limit({ count: RATE_LIMIT_REQUESTS, time: resetTimeStr })
  );
}

function publicChatError(error: unknown): string {
  return error instanceof Error && error.message === "Chat turn unavailable"
    ? error.message
    : "An error occurred while processing your message";
}

class ExecuteChatError extends Data.TaggedError("ExecuteChatError")<{
  readonly cause: unknown;
}> {}

const execTry = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new ExecuteChatError({ cause }),
  });

const unwrapExec = (error: unknown): unknown =>
  error instanceof ExecuteChatError ? error.cause : error;

export const POST = (
  event: RequestEvent,
  dependencies: { rateLimit?: typeof checkRateLimit } = {}
): Promise<Response> => {
  const env = platformEnvFromEvent(event);
  return withRequestBindings(env, () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { request } = event;
        const timing = requestChatTiming(event);
        const stage = request.headers.get(EXECUTION_STAGE_HEADER);

        const bodyResult = yield* Effect.result(
          execTry(() => request.json() as Promise<unknown>)
        );
        if (bodyResult._tag === "Failure") {
          return createErrorStream("Invalid request body");
        }
        const body = parseMainChatRequest(bodyResult.success);
        if (!body) return createErrorStream("Invalid request body");

        let locale: "en" | "es" = body.locale === "es" ? "es" : "en";
        const uiMessages: UIMessage[] = Array.isArray(body.messages)
          ? body.messages
          : [];
        const happeningSoonEventId = body.happeningSoonEventId;
        const pinnedAction = body.pinnedAction;
        const happeningSoonEventIds = Array.isArray(body.happeningSoonEventIds)
          ? body.happeningSoonEventIds.filter(
              (id): id is string => typeof id === "string"
            )
          : [];
        let conversationId: string | null = body.conversationId ?? null;
        let userClientMessageId: string | null =
          body.userClientMessageId ?? null;
        let assistantClientMessageId: string | null =
          body.assistantClientMessageId ?? null;
        const turnId: string | null = body.turnId ?? null;
        const retryTurn = body.retry === true;

        timing.mark("body_ready");
        const ip = getClientIP(event);
        timing.mark("rate_limit_start");
        const limitResult =
          stage === "commit" ||
          stage === "fail" ||
          Number(request.headers.get(EXECUTION_FENCE_HEADER)) > 1
            ? { _tag: "Success" as const, success: { success: true, reset: 0 } }
            : yield* Effect.result(
                execTry(() => (dependencies.rateLimit ?? checkRateLimit)(ip))
              );
        if (limitResult._tag === "Failure") {
          timing.mark("rate_limit_rejected");
          const response = createErrorStream(
            m.chat_error_generic({}, { locale })
          );
          response.headers.set("Retry-After", String(RATE_LIMIT_RETRY_SECONDS));
          return response;
        }
        const { success, reset } = limitResult.success;
        timing.mark(success ? "rate_limit_ready" : "rate_limit_rejected");
        if (!success) {
          console.log(
            `[RATE LIMIT] IP ${ip} exceeded rate limit, reset at ${new Date(reset).toISOString()}`
          );
          return createRateLimitResponse(reset);
        }

        const userContext = yield* getUserToolContextEffect(event).pipe(
          Effect.orDie
        );
        timing.mark("identity_ready");
        if (
          event.request.headers.get(DELIVERY_OWNER_HEADER) !==
            (userContext.userId ?? "guest") ||
          event.request.headers.get(DELIVERY_TURN_HEADER) !== turnId
        )
          return new Response(null, { status: 403 });
        request.signal.throwIfAborted();
        const requestId = parseDeliveryIdentity(
          turnId,
          request.headers
        )!.attemptId;
        if (stage === "fail") {
          if (userContext.isAuthenticated && turnId)
            yield* failChatTurnEffect(event, turnId, requestId).pipe(
              Effect.orDie
            );
          else
            yield* recordGuestRequestTerminalEffect({
              requestId,
              conversationId,
              status: "errored",
              errorType: "runtime_interruption",
              providerRequestId: null,
            }).pipe(Effect.orDie);
          return new Response(null, { status: 204 });
        }
        const checkpoint =
          stage === "commit"
            ? yield* getChatDeliveryCheckpointEffect(event).pipe(Effect.orDie)
            : null;
        if (stage === "commit" && !checkpoint)
          return createErrorStream("Chat response checkpoint unavailable");

        let originalQuery: string;
        let authoritativeTurn: ChatTurn | null = null;
        let replayAssistant: {
          id: string;
          canonical: CanonicalChatResponse;
        } | null = null;

        if (userContext.isAuthenticated && turnId) {
          if (!UUID_RE.test(turnId))
            return createErrorStream("Invalid chat turn");
          const claimedResult = yield* Effect.result(
            claimChatTurnEffect(event, turnId, requestId, retryTurn)
          );
          if (claimedResult._tag === "Failure") {
            return createErrorStream("Chat turn unavailable");
          }
          authoritativeTurn = claimedResult.success;
          if (authoritativeTurn.status === "completed") {
            replayAssistant = yield* getTurnAssistantEffect(
              event,
              authoritativeTurn
            ).pipe(Effect.orDie);
            if (!replayAssistant)
              return createErrorStream("Chat turn unavailable");
          } else if (!mayRunProvider(authoritativeTurn, requestId)) {
            return createErrorStream(
              authoritativeTurn.status === "interrupted" ||
                authoritativeTurn.status === "failed"
                ? "This turn needs an explicit retry."
                : "This turn is already running in another tab."
            );
          }
          request.signal.throwIfAborted();
          ({
            conversationId,
            userClientMessageId,
            assistantClientMessageId,
            originalQuery,
            locale,
          } = applyAuthoritativeTurn(
            {
              conversationId,
              userClientMessageId,
              assistantClientMessageId,
              originalQuery: "",
              locale,
            },
            authoritativeTurn
          ));
        } else {
          const normalizedTurn = normalizeChatTurn(
            getLastUserQuery(uiMessages),
            locale
          );
          originalQuery = normalizedTurn.originalQuery;
          locale = normalizedTurn.locale;
        }
        timing.mark("claim_ready");

        const preparePin = Effect.gen(function* () {
          let pin: PinResolution = { requested: false };
          let pinFacts: PinFacts | null = null;
          if (happeningSoonEventId != null) {
            if (!UUID_RE.test(happeningSoonEventId)) {
              pin = {
                requested: true,
                status: "invalid",
                eventIdHint: happeningSoonEventId.slice(0, 128),
              };
            } else {
              const factResult = yield* Effect.result(
                execTry(() =>
                  getPinnedEventById(happeningSoonEventId!, request.signal)
                )
              );
              if (factResult._tag === "Failure") {
                pin = {
                  requested: true,
                  status: "unavailable",
                  eventIdHint: happeningSoonEventId,
                };
              } else {
                const fact = factResult.success;
                if (fact && isDisplayableStatus(fact.status)) {
                  pin = {
                    requested: true,
                    status: "resolved",
                    eventId: fact.id,
                    venueId: fact.venue_id,
                  };
                  const rawDescription =
                    locale === "es"
                      ? (fact.description_summary_es ??
                        fact.description_summary_en ??
                        fact.description_es ??
                        fact.description_en)
                      : (fact.description_summary_en ??
                        fact.description_summary_es ??
                        fact.description_en ??
                        fact.description_es);
                  const description = rawDescription
                    ? sanitizeText(rawDescription, 300)
                    : null;
                  const categories = fact.categories
                    .map((cat) => sanitizeText(cat, 60))
                    .filter(Boolean);
                  pinFacts = {
                    name: sanitizeText(fact.name),
                    venueName: fact.venue_name
                      ? sanitizeText(fact.venue_name)
                      : null,
                    ...(fact.venue_neighborhood
                      ? { neighborhood: sanitizeText(fact.venue_neighborhood) }
                      : {}),
                    ...(categories.length > 0 ? { categories } : {}),
                    ...(description ? { description } : {}),
                  };
                } else if (fact) {
                  pin = {
                    requested: true,
                    status: "unavailable",
                    eventIdHint: happeningSoonEventId,
                  };
                } else {
                  pin = {
                    requested: true,
                    status: "missing",
                    eventIdHint: happeningSoonEventId,
                  };
                }
              }
            }
          }
          timing.mark("pin_ready");
          return { pin, pinFacts };
        });

        const prepareHistory = Effect.gen(function* () {
          let priorHints: PriorResponseHint[] = [];
          let lastSearch: LastSearchContext | null = null;
          let historyLoadFailed = false;
          let recentMessages: Array<{
            role: "user" | "assistant";
            content: string;
          }> = [];
          if (userContext.isAuthenticated && conversationId) {
            const convResult = yield* Effect.result(
              getConversationEffect(event, { id: conversationId })
            );
            if (convResult._tag === "Success") {
              const conversation = convResult.success;
              if (conversation) {
                const storedMessages = (conversation.messages ??
                  []) as Message[];
                priorHints = hintsFromMessages(storedMessages);
                lastSearch = lastSearchContextFromMessages(storedMessages);
                recentMessages = buildAgentHistoryFromStoredMessages(
                  storedMessages,
                  originalQuery
                );
              } else if (authoritativeTurn?.status === "running" && turnId) {
                yield* Effect.ignore(
                  failChatTurnEffect(event, turnId, requestId)
                );
                return createErrorStream("Chat turn unavailable");
              }
            } else {
              historyLoadFailed = true;
              console.error(
                "[chat] failed to load conversation context:",
                convResult.failure
              );
              if (authoritativeTurn?.status === "running" && turnId) {
                yield* Effect.ignore(
                  failChatTurnEffect(event, turnId, requestId)
                );
                return createErrorStream("Chat turn unavailable");
              }
            }
          } else {
            priorHints = hintsFromUIMessages(uiMessages);
            lastSearch = lastSearchContextFromUIMessages(uiMessages);
            recentMessages = buildAgentHistoryFromUIMessages(
              uiMessages,
              originalQuery
            );
          }
          timing.mark("history_ready");
          return { priorHints, lastSearch, historyLoadFailed, recentMessages };
        });

        const [pinContext, historyContext] = checkpoint
          ? [
              {
                pin: { requested: false } as PinResolution,
                pinFacts: null as PinFacts | null,
              },
              {
                priorHints: [] as PriorResponseHint[],
                lastSearch: null as LastSearchContext | null,
                historyLoadFailed: false,
                recentMessages: [] as Array<{
                  role: "user" | "assistant";
                  content: string;
                }>,
              },
            ]
          : yield* Effect.all([preparePin, prepareHistory], {
              concurrency: "unbounded",
            });
        if (historyContext instanceof Response) return historyContext;
        const { pin, pinFacts } = pinContext;
        const { priorHints, lastSearch, historyLoadFailed, recentMessages } =
          historyContext;

        const requestServices = yield* Effect.context<WorkerServices>();
        const runStreamWith = Effect.runPromiseWith(requestServices);
        const stream = createUIMessageStream({
          execute: ({ writer }) => {
            let initialGuestDebugFiber: Fiber.Fiber<void, never> | null = null;
            let startedGuestFiber: Fiber.Fiber<void, never> | null = null;
            const streamProgram = Effect.gen(function* () {
              let assistantMessageId: string | undefined;
              let providerRequestId: string | null = null;
              if (!userContext.isAuthenticated) {
                initialGuestDebugFiber = yield* Effect.forkChild(
                  persistGuestChatDebugEffect({
                    conversationId,
                    locale,
                    ip,
                    messages: uiMessages,
                    lastUserText: originalQuery || null,
                  })
                );
              }

              const awaitGuestPreWrites = Effect.gen(function* () {
                if (initialGuestDebugFiber) {
                  yield* Fiber.await(initialGuestDebugFiber);
                  initialGuestDebugFiber = null;
                }
                if (startedGuestFiber) {
                  yield* Fiber.await(startedGuestFiber);
                  startedGuestFiber = null;
                }
              });

              const writeStatus = (
                phase: ChatStreamStatusPhase,
                timestampMs: number,
                activity?: ChatStreamActivity,
                detail?: string
              ) => {
                writer.write({
                  type: "data-status",
                  id: `status:${requestId}`,
                  transient: true,
                  data: {
                    phase,
                    ...(activity ? { activity } : {}),
                    ...(detail ? { detail } : {}),
                    requestId,
                    assistantMessageId,
                    timestamp: new Date(timestampMs).toISOString(),
                  },
                } as never);
              };

              const writeResponse = (canonical: CanonicalChatResponse) => {
                writer.write({
                  type: CHAT_RESPONSE_CHUNK,
                  data: canonical,
                } as never);
              };

              const runExecution = Effect.gen(function* () {
                const claimedTurn = authoritativeTurn;

                if (replayAssistant) {
                  if (stage !== "commit") {
                    writer.write({
                      type: "start",
                      messageId: assistantClientMessageId ?? replayAssistant.id,
                    });
                  }
                  if (stage === "generate") {
                    yield* saveChatDeliveryCheckpointEffect(event, {
                      canonical: replayAssistant.canonical,
                      executionTrace: [],
                    });
                    return;
                  }
                  yield* beginChatDeliveryCommitEffect(event);
                  writeStatus("persisting", yield* Clock.currentTimeMillis);
                  writer.write({
                    type: "text-start",
                    id: `replay:${replayAssistant.id}`,
                  });
                  writer.write({
                    type: "text-delta",
                    id: `replay:${replayAssistant.id}`,
                    delta: replayAssistant.canonical.text,
                  });
                  writer.write({
                    type: "text-end",
                    id: `replay:${replayAssistant.id}`,
                  });
                  writer.write({
                    type: CHAT_RESPONSE_CHUNK,
                    data: replayAssistant.canonical,
                  } as never);
                  writeStatus("done", yield* Clock.currentTimeMillis);
                  writer.write({ type: "finish", finishReason: "stop" });
                  return;
                }
                const messageId = assistantClientMessageId ?? generateId();
                assistantMessageId = messageId;

                if (stage !== "commit") {
                  writer.write({ type: "start", messageId });
                  writeStatus("thinking", yield* Clock.currentTimeMillis);
                }

                if (!userContext.isAuthenticated && stage !== "commit") {
                  startedGuestFiber = yield* Effect.forkChild(
                    recordGuestRequestStartedEffect({
                      requestId,
                      conversationId,
                    })
                  );
                }
                timing.mark("guest_lifecycle_ready");

                const statusClock = yield* Clock.currentTimeMillis;
                const result =
                  checkpoint ??
                  (yield* runSharedChatTurnEffect({
                    requestId,
                    sessionId: conversationId ?? undefined,
                    channel: "web",
                    timing,
                    retainTask: event.platform?.context?.waitUntil
                      ? (task) => event.platform!.context!.waitUntil(task)
                      : undefined,
                    userContext,
                    locale,
                    text: originalQuery,
                    priorHints,
                    lastSearch,
                    homeEventIds: historyLoadFailed
                      ? []
                      : happeningSoonEventIds,
                    pin,
                    pinFacts,
                    ...(pin.requested &&
                    pin.status === "resolved" &&
                    pinnedAction
                      ? { pinnedAction }
                      : {}),
                    recentMessages,
                    abortSignal: request.signal,
                    onSearchStart: (detail) => {
                      writeStatus("thinking", statusClock, "searching", detail);
                    },
                    onLookupStart: () => {
                      writeStatus("thinking", statusClock, "looking_up");
                    },
                    onTrustedSearchProgress: () => {
                      writeStatus("thinking", statusClock, "composing");
                    },
                  }));

                const canonical = result.canonical;
                timing.mark("generation_complete");
                providerRequestId = result.providerRequestId ?? null;
                if (stage === "generate") {
                  request.signal.throwIfAborted();
                  timing.mark("checkpoint_start");
                  yield* saveChatDeliveryCheckpointEffect(event, {
                    canonical,
                    executionTrace: result.executionTrace,
                    providerRequestId: providerRequestId ?? undefined,
                  });
                  timing.mark("checkpoint_ready");
                  return;
                }

                request.signal.throwIfAborted();
                timing.mark("commit_gate_start");
                yield* beginChatDeliveryCommitEffect(event);
                timing.mark("commit_gate_ready");
                writeStatus("persisting", yield* Clock.currentTimeMillis);
                if (
                  userContext.isAuthenticated &&
                  turnId &&
                  claimedTurn &&
                  assistantClientMessageId
                ) {
                  yield* completeChatTurnEffect(event, {
                    turnId,
                    claimId: requestId,
                    assistantClientMessageId,
                    content: canonical.text,
                    attachedData: { canonical },
                    executionTrace: result.executionTrace,
                  });
                } else if (
                  userContext.isAuthenticated &&
                  conversationId &&
                  assistantClientMessageId
                ) {
                  yield* persistAssistantMessageV4Effect({
                    event,
                    conversationId,
                    assistantClientMessageId,
                    userClientMessageId,
                    canonical,
                    executionTrace: result.executionTrace,
                  });
                }

                timing.mark("persistence_ready");
                const textId = generateId();
                writer.write({ type: "text-start", id: textId });
                writer.write({
                  type: "text-delta",
                  id: textId,
                  delta: canonical.text,
                });
                writer.write({ type: "text-end", id: textId });

                writeResponse(canonical);

                writer.write({
                  type: "data-execution-trace",
                  id: `trace:${requestId}`,
                  transient: true,
                  data: {
                    requestId,
                    assistantMessageId,
                    steps: result.executionTrace,
                  },
                } as never);

                writeStatus("done", yield* Clock.currentTimeMillis);
                writer.write({ type: "finish", finishReason: "stop" });
                timing.mark("final_written");

                if (!userContext.isAuthenticated) {
                  yield* awaitGuestPreWrites;
                  yield* Effect.all(
                    [
                      persistGuestChatDebugEffect({
                        conversationId,
                        locale,
                        ip,
                        messages: uiMessages,
                        assistant: {
                          id: messageId,
                          role: "assistant",
                          parts: [
                            { type: "text", text: canonical.text },
                            { type: "data-response", data: canonical },
                          ],
                          executionTrace: result.executionTrace,
                        },
                        lastUserText: originalQuery || null,
                      }),
                      recordGuestRequestTerminalEffect({
                        requestId,
                        conversationId,
                        status: canonical.provenance.fallbackUsed
                          ? "completed_with_fallback"
                          : "completed",
                        errorType: canonical.provenance.fallbackReason,
                        providerRequestId,
                      }),
                    ],
                    { concurrency: "unbounded" }
                  );
                }
              });

              const outcome = yield* Effect.result(runExecution);
              if (outcome._tag === "Failure") {
                const error = unwrapExec(outcome.failure);
                console.error("[Chat API] Error:", error);
                if (stage === "commit" || request.signal.aborted) return;
                let ownsFence = true;
                if (stage) {
                  const checkResult = yield* Effect.result(
                    getChatDeliveryCheckpointEffect(event)
                  );
                  if (checkResult._tag === "Failure") ownsFence = false;
                }
                if (!ownsFence) return;
                if (
                  userContext.isAuthenticated &&
                  turnId &&
                  authoritativeTurn?.status === "running"
                ) {
                  yield* Effect.catchEager(
                    failChatTurnEffect(event, turnId, requestId),
                    (failError) => {
                      console.error(
                        "[Chat API] Failed to mark turn failed:",
                        failError
                      );
                      return Effect.void;
                    }
                  );
                }
                writeStatus("error", yield* Clock.currentTimeMillis);
                writer.write({
                  type: "error",
                  errorText: publicChatError(error),
                });
                writer.write({ type: "finish", finishReason: "error" });
                if (!userContext.isAuthenticated) {
                  yield* awaitGuestPreWrites;
                  yield* Effect.all(
                    [
                      persistGuestChatDebugEffect({
                        conversationId,
                        locale,
                        ip,
                        messages: uiMessages,
                        assistant: {
                          id: assistantMessageId ?? generateId(),
                          role: "assistant",
                          parts: [{ type: "text", text: "" }],
                          error: publicChatError(error),
                        },
                        lastUserText: originalQuery || null,
                      }),
                      recordGuestRequestTerminalEffect({
                        requestId,
                        conversationId,
                        status: "errored",
                        errorType:
                          error instanceof Error ? error.name : "unknown",
                        providerRequestId,
                      }),
                    ],
                    { concurrency: "unbounded" }
                  );
                }
              }
            }).pipe(
              Effect.ensuring(
                Effect.gen(function* () {
                  if (initialGuestDebugFiber) {
                    yield* Fiber.await(initialGuestDebugFiber);
                  }
                  if (startedGuestFiber) {
                    yield* Fiber.await(startedGuestFiber);
                  }
                })
              ),
              Effect.orDie
            );

            // Retain the Worker isolate for the active SSE stream lifetime;
            // all durable DB writes inside `streamProgram` are awaited before stream close.
            const execution = withRequestBindings(env, () =>
              runStreamWith(streamProgram, {
                signal: request.signal,
              })
            );
            event.platform?.context?.waitUntil(execution);
            return execution;
          },
          onError: (error) => {
            console.error("[Chat API] Stream error:", error);
            return error instanceof Error ? error.message : "An error occurred";
          },
        });

        return createUIMessageStreamResponse({
          stream,
          headers: { "Cache-Control": "no-cache" },
        });
      }).pipe(Effect.provide(makeRequestLayer(env)), Effect.orDie),
      { signal: event.request.signal }
    )
  );
};
