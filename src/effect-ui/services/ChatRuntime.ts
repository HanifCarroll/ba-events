/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/rpc client (see docs/effect-4.md) */
import { Command, Query } from "@effect/ui";
import { Context, Effect, Layer, Queue, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { RpcClient } from "effect/rpc";

import { canonicalFromDataResponse } from "#features/chat/lib/canonical.ts";
import {
  CHAT_DONE,
  ChatEventDecoder,
  DELIVERY_RECONNECT_HEADER,
  DELIVERY_RECONNECT_VERSION,
  deliveryHeaders,
  deliveryStreamUrl,
  eventData,
  eventOffset,
  type DeliveryIdentity,
} from "#features/chat/lib/delivery-protocol.ts";
import { applyProgressText } from "#features/chat/lib/progress.ts";
import { getFallbackConversationTitle } from "#features/chat/lib/title.ts";
import {
  CHAT_CONTRACT_VERSION,
  type CanonicalChatResponse,
  type ChatStreamActivity,
  type MessageExecutionStep,
  type PinnedEventAction,
} from "#shared/lib/types.ts";

import {
  BaEventosRpc,
  type ConversationDetailSchema,
  type ConversationSummary,
} from "../api/BaEventosRpc.ts";
import { GuestChatStore, type ClientTurn } from "./GuestChatStore.ts";

export type ConversationDetail = typeof ConversationDetailSchema.Type;

export class ChatBackendError extends Schema.TaggedError<
  ChatBackendError,
  { readonly brand: unique symbol }
>()("ChatBackendError", { message: Schema.String }) {}

export type ChatRequestPhase =
  | "idle"
  | "preparing"
  | "thinking"
  | "persisting"
  | "error";

export type ChatStreamEvent =
  | { readonly _tag: "PhaseChanged"; readonly phase: ChatRequestPhase }
  | {
      readonly _tag: "ActivityChanged";
      readonly activity: ChatStreamActivity | null;
      readonly detail: string | null;
    }
  | { readonly _tag: "TextDelta"; readonly delta: string }
  | {
      readonly _tag: "ProgressUpdated";
      readonly response: CanonicalChatResponse;
    }
  | {
      readonly _tag: "Completed";
      readonly canonical: CanonicalChatResponse;
      readonly executionTrace: ReadonlyArray<MessageExecutionStep>;
    }
  | {
      readonly _tag: "Failed";
      readonly message: string;
      readonly stopped: boolean;
    };

export interface ChatTurnStartRequest {
  readonly turn: ClientTurn;
  readonly identity: DeliveryIdentity;
  readonly historyMessages: ReadonlyArray<{
    readonly id: string;
    readonly role: "user" | "assistant";
    readonly content: string;
  }>;
  readonly retry: boolean;
  readonly eventId?: string | undefined;
  readonly pinnedAction?: PinnedEventAction | undefined;
  readonly homeEventIds?: ReadonlyArray<string> | undefined;
}

export interface ChatBackendService {
  readonly listConversations: (
    limit?: number
  ) => Effect.Effect<ReadonlyArray<ConversationSummary>, ChatBackendError>;
  readonly getConversation: (
    id: string
  ) => Effect.Effect<ConversationDetail | null, ChatBackendError>;
  readonly deleteConversation: (
    id: string
  ) => Effect.Effect<boolean, ChatBackendError>;
  readonly addMessage: (input: {
    readonly conversationId: string;
    readonly role: "user" | "assistant" | "system";
    readonly content: string;
    readonly visibleContent?: string | undefined;
    readonly clientMessageId?: string | undefined;
    readonly parentMessageId?: string | null | undefined;
    readonly executionTrace?: ReadonlyArray<unknown> | undefined;
    readonly responseContractVersion?: number | undefined;
    readonly attachedData?: Readonly<Record<string, unknown>> | undefined;
  }) => Effect.Effect<void, ChatBackendError>;
  readonly generateTitle: (input: {
    readonly conversationId: string;
    readonly firstMessage: string;
  }) => Effect.Effect<string, ChatBackendError>;
  readonly bootstrapTurn: (
    turn: ClientTurn
  ) => Effect.Effect<void, ChatBackendError>;
  readonly stopTurn: (
    identity: DeliveryIdentity
  ) => Effect.Effect<boolean, ChatBackendError>;
  readonly streamTurn: (
    input: ChatTurnStartRequest
  ) => Stream.Stream<ChatStreamEvent>;
}

const makeTextFallback = (
  requestId: string,
  text: string
): CanonicalChatResponse => ({
  contractVersion: CHAT_CONTRACT_VERSION,
  kind: "clarification",
  messageKey: "clarification",
  requestId,
  text,
  events: [],
  directions: null,
  venue: null,
  operations: [],
  suggestions: [],
  clarificationQuestions: [],
  provenance: {
    sourceToolCallIds: [],
    directionToolCallIds: [],
    venueToolCallIds: [],
    mutationToolCallIds: [],
    suggestionToolCallIds: [],
    emptySourceToolCallIds: [],
    retainedSourceToolCallIds: [],
    stageIds: [],
    searchAttemptToolCallIds: [],
    searchIncomplete: false,
    origin: "fallback",
    fallbackUsed: true,
    fallbackReason: null,
  },
});

const RECONNECT_DELAYS_MS = [500, 1000, 2000] as const;

export function streamSseDelivery(
  input: ChatTurnStartRequest,
  fetchFn: typeof fetch = globalThis.fetch
): Stream.Stream<ChatStreamEvent> {
  return Stream.callback<ChatStreamEvent>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const { signal } = controller;

        void (async () => {
          let offset = -1;
          let reconnectAttempt = 0;
          let finished = false;
          let executionTrace: MessageExecutionStep[] = [];
          let progressive: CanonicalChatResponse | null = null;
          let completedCanonical: CanonicalChatResponse | null = null;
          let streamedText = "";

          const emit = (ev: ChatStreamEvent) => {
            if (!signal.aborted) {
              Queue.offerUnsafe(queue, ev);
            }
          };

          const handleChunk = (rawJson: string): boolean => {
            let chunk: {
              readonly type?: unknown;
              readonly data?: unknown;
              readonly delta?: unknown;
              readonly finishReason?: unknown;
              readonly errorText?: unknown;
            };
            try {
              chunk = JSON.parse(rawJson) as typeof chunk;
            } catch {
              return false;
            }

            if (
              chunk.type === "data-status" &&
              chunk.data &&
              typeof chunk.data === "object"
            ) {
              const status = chunk.data as {
                readonly phase?: string;
                readonly activity?: ChatStreamActivity;
                readonly detail?: unknown;
              };
              if (
                status.phase === "thinking" ||
                status.phase === "persisting"
              ) {
                emit({ _tag: "PhaseChanged", phase: status.phase });
                if (
                  status.phase === "thinking" &&
                  (status.activity === "searching" ||
                    status.activity === "looking_up" ||
                    status.activity === "composing")
                ) {
                  const detail =
                    typeof status.detail === "string" && status.detail.trim()
                      ? status.detail.trim()
                      : null;
                  emit({
                    _tag: "ActivityChanged",
                    activity: status.activity,
                    detail,
                  });
                } else if (status.phase === "persisting") {
                  emit({
                    _tag: "ActivityChanged",
                    activity: null,
                    detail: null,
                  });
                }
              }
            } else if (
              chunk.type === "data-execution-trace" &&
              chunk.data &&
              typeof chunk.data === "object"
            ) {
              const steps = (chunk.data as { readonly steps?: unknown }).steps;
              if (Array.isArray(steps)) {
                executionTrace = steps as MessageExecutionStep[];
              }
            } else if (chunk.type === "data-progress") {
              const next = canonicalFromDataResponse(chunk.data);
              if (next) {
                progressive = next;
                emit({ _tag: "ProgressUpdated", response: next });
              }
            } else if (chunk.type === "data-progress-text" && progressive) {
              const next = applyProgressText(progressive, chunk.data);
              if (next) {
                progressive = next;
                emit({ _tag: "ProgressUpdated", response: next });
              }
            } else if (chunk.type === "data-response") {
              const parsed = canonicalFromDataResponse(chunk.data);
              if (parsed) {
                completedCanonical = parsed;
              }
            } else if (
              chunk.type === "text-delta" &&
              typeof chunk.delta === "string"
            ) {
              streamedText += chunk.delta;
              emit({ _tag: "TextDelta", delta: chunk.delta });
            } else if (chunk.type === "error") {
              const msg =
                typeof chunk.errorText === "string"
                  ? chunk.errorText
                  : "Chat delivery failed";
              emit({ _tag: "Failed", message: msg, stopped: false });
              return true;
            } else if (chunk.type === "finish") {
              const reason =
                typeof chunk.finishReason === "string"
                  ? chunk.finishReason
                  : "stop";
              if (reason !== "stop") {
                emit({
                  _tag: "Failed",
                  message:
                    "The response was interrupted. Please retry this turn.",
                  stopped: reason === "abort",
                });
                return true;
              }
              const finalCanonical =
                completedCanonical ??
                progressive ??
                (streamedText.trim()
                  ? makeTextFallback(input.turn.turnId, streamedText.trim())
                  : null);
              if (!finalCanonical) {
                emit({
                  _tag: "Failed",
                  message:
                    "The response was incomplete. Please retry this turn.",
                  stopped: false,
                });
                return true;
              }
              emit({ _tag: "ActivityChanged", activity: null, detail: null });
              emit({ _tag: "PhaseChanged", phase: "persisting" });
              emit({
                _tag: "Completed",
                canonical: finalCanonical,
                executionTrace,
              });
              return true;
            }
            return false;
          };

          const readStream = async (response: Response): Promise<boolean> => {
            if (!response.body) return false;
            const decoder = new TextDecoder();
            const frames = new ChatEventDecoder();
            const reader = response.body.getReader();
            try {
              while (!signal.aborted) {
                const { done, value } = await reader.read();
                if (done) break;
                for (const frame of frames.push(
                  decoder.decode(value, { stream: true })
                )) {
                  const data = eventData(frame);
                  if (!data || data === CHAT_DONE) continue;
                  const nextOffset = eventOffset(frame);
                  if (nextOffset !== null) {
                    if (nextOffset <= offset) continue;
                    offset = nextOffset;
                  }
                  if (handleChunk(data)) {
                    finished = true;
                    return true;
                  }
                }
              }
            } finally {
              await reader.cancel().catch(() => {});
              reader.releaseLock();
            }
            return finished;
          };

          try {
            const headers = {
              "content-type": "application/json",
              ...deliveryHeaders(input.identity),
            };
            const uiMessages = [
              ...input.historyMessages.map((m) => ({
                id: m.id,
                role: m.role,
                parts: [{ type: "text", text: m.content }],
              })),
              {
                id: input.turn.userClientMessageId,
                role: "user" as const,
                parts: [{ type: "text", text: input.turn.content }],
              },
            ];

            const startResponse =
              input.retry && offset >= 0
                ? await fetchFn(deliveryStreamUrl(input.identity, offset), {
                    headers: {
                      ...deliveryHeaders(input.identity),
                      [DELIVERY_RECONNECT_HEADER]: DELIVERY_RECONNECT_VERSION,
                    },
                    signal,
                    credentials: "same-origin",
                  })
                : await fetchFn("/api/chat", {
                    method: "POST",
                    headers,
                    credentials: "same-origin",
                    signal,
                    body: JSON.stringify({
                      id: input.turn.turnId,
                      messages: uiMessages,
                      conversationId: input.turn.conversationId,
                      turnId: input.turn.turnId,
                      userClientMessageId: input.turn.userClientMessageId,
                      assistantClientMessageId:
                        input.turn.assistantClientMessageId,
                      locale: input.turn.locale,
                      retry: input.retry,
                      ...(input.eventId
                        ? { happeningSoonEventId: input.eventId }
                        : {}),
                      ...(input.pinnedAction
                        ? { pinnedAction: input.pinnedAction }
                        : {}),
                      ...(input.homeEventIds !== undefined
                        ? { happeningSoonEventIds: input.homeEventIds }
                        : {}),
                    }),
                  });

            if (!startResponse.ok || !startResponse.body) {
              if (startResponse.status === 429) {
                emit({
                  _tag: "Failed",
                  message:
                    "Too many messages. Wait a moment before asking again.",
                  stopped: false,
                });
                Queue.endUnsafe(queue);
                return;
              }
              throw new Error(`Chat stream failed (${startResponse.status})`);
            }

            let streamCompleted = await readStream(startResponse);

            while (
              !streamCompleted &&
              !signal.aborted &&
              reconnectAttempt < RECONNECT_DELAYS_MS.length
            ) {
              const delayMs = RECONNECT_DELAYS_MS[reconnectAttempt] ?? 2000;
              reconnectAttempt++;
              await new Promise((resolve) => setTimeout(resolve, delayMs));
              if (signal.aborted) break;
              try {
                const reconnectResponse = await fetchFn(
                  deliveryStreamUrl(input.identity, offset),
                  {
                    headers: {
                      ...deliveryHeaders(input.identity),
                      [DELIVERY_RECONNECT_HEADER]: DELIVERY_RECONNECT_VERSION,
                    },
                    signal,
                    credentials: "same-origin",
                  }
                );
                if (reconnectResponse.ok && reconnectResponse.body) {
                  streamCompleted = await readStream(reconnectResponse);
                }
              } catch {
                /* Retry up to bounded limit */
              }
            }

            if (!finished && !signal.aborted) {
              emit({
                _tag: "Failed",
                message: "Chat delivery interrupted",
                stopped: false,
              });
            }
          } catch (error) {
            if (signal.aborted) {
              emit({
                _tag: "Failed",
                message: "Response stopped",
                stopped: true,
              });
            } else {
              emit({
                _tag: "Failed",
                message:
                  error instanceof Error
                    ? error.message
                    : "Failed to complete chat response",
                stopped: false,
              });
            }
          } finally {
            Queue.endUnsafe(queue);
          }
        })();

        return () => controller.abort();
      }),
      (abort) => Effect.sync(abort)
    )
  );
}

export class ChatBackend extends Context.Service<
  ChatBackend,
  ChatBackendService
>()("@baeventos/ChatBackend") {
  static readonly sampleService: ChatBackendService = ChatBackend.of({
    listConversations: Effect.fn("ChatBackend.sample.listConversations")(() =>
      Effect.succeed([])
    ),
    getConversation: Effect.fn("ChatBackend.sample.getConversation")(() =>
      Effect.succeed(null)
    ),
    deleteConversation: Effect.fn("ChatBackend.sample.deleteConversation")(() =>
      Effect.succeed(true)
    ),
    addMessage: Effect.fn("ChatBackend.sample.addMessage")(() => Effect.void),
    generateTitle: Effect.fn("ChatBackend.sample.generateTitle")(
      ({ firstMessage }: Parameters<ChatBackendService["generateTitle"]>[0]) =>
        Effect.succeed(getFallbackConversationTitle(firstMessage))
    ),
    bootstrapTurn: Effect.fn("ChatBackend.sample.bootstrapTurn")(
      () => Effect.void
    ),
    stopTurn: Effect.fn("ChatBackend.sample.stopTurn")(() =>
      Effect.succeed(true)
    ),
    streamTurn: (input) => {
      const events: ReadonlyArray<ChatStreamEvent> = [
        { _tag: "PhaseChanged", phase: "thinking" },
        {
          _tag: "Completed",
          canonical: makeTextFallback(
            input.turn.turnId,
            "No hay una sesión de IA en vivo en modo muestra."
          ),
          executionTrace: [],
        },
      ];
      return Stream.fromIterable(events);
    },
  });

  static readonly layerSample: Layer.Layer<ChatBackend> = Layer.succeed(
    ChatBackend,
    ChatBackend.sampleService
  );

  static readonly layerTest = (
    overrides: Partial<ChatBackendService> = {}
  ): Layer.Layer<ChatBackend> =>
    Layer.succeed(
      ChatBackend,
      ChatBackend.of({ ...ChatBackend.sampleService, ...overrides })
    );

  static readonly layerHttp: Layer.Layer<
    ChatBackend,
    never,
    HttpClient.HttpClient | RpcClient.Protocol
  > = Layer.effect(
    ChatBackend,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const rpc = yield* RpcClient.make(BaEventosRpc);

      return ChatBackend.of({
        listConversations: Effect.fn("ChatBackend.listConversations")(
          (limit?: number) =>
            rpc.listConversations(limit !== undefined ? { limit } : {}).pipe(
              Effect.mapError(
                () =>
                  new ChatBackendError({
                    message: "Failed to load conversations",
                  })
              )
            )
        ),

        getConversation: Effect.fn("ChatBackend.getConversation")(
          (id: string) =>
            rpc.getConversation({ id }).pipe(
              Effect.mapError(
                () =>
                  new ChatBackendError({
                    message: "Failed to load conversation",
                  })
              )
            )
        ),

        deleteConversation: Effect.fn("ChatBackend.deleteConversation")(
          (id: string) =>
            rpc.deleteConversation({ id }).pipe(
              Effect.map((r) => r.deleted),
              Effect.mapError(
                () =>
                  new ChatBackendError({
                    message: "Failed to delete conversation",
                  })
              )
            )
        ),

        addMessage: Effect.fn("ChatBackend.addMessage")(
          (input: Parameters<ChatBackendService["addMessage"]>[0]) =>
            rpc
              .addMessage({
                conversationId: input.conversationId,
                role: input.role,
                content: input.content,
                ...(input.visibleContent !== undefined
                  ? { visibleContent: input.visibleContent }
                  : {}),
                ...(input.clientMessageId !== undefined
                  ? { clientMessageId: input.clientMessageId }
                  : {}),
                ...(input.parentMessageId !== undefined &&
                input.parentMessageId !== null
                  ? { parentMessageId: input.parentMessageId }
                  : {}),
                ...(input.executionTrace !== undefined
                  ? { executionTrace: [...input.executionTrace] }
                  : {}),
                ...(input.responseContractVersion !== undefined
                  ? { responseContractVersion: input.responseContractVersion }
                  : {}),
                ...(input.attachedData !== undefined
                  ? {
                      attachedData: input.attachedData as Record<
                        string,
                        unknown
                      >,
                    }
                  : {}),
              })
              .pipe(
                Effect.asVoid,
                Effect.mapError(
                  () =>
                    new ChatBackendError({ message: "Failed to save message" })
                )
              )
        ),

        generateTitle: Effect.fn("ChatBackend.generateTitle")(
          ({
            conversationId,
            firstMessage,
          }: Parameters<ChatBackendService["generateTitle"]>[0]) =>
            rpc.generateAndSaveTitle({ conversationId, firstMessage }).pipe(
              Effect.map((r) => r.title),
              Effect.mapError(
                () =>
                  new ChatBackendError({ message: "Failed to generate title" })
              )
            )
        ),

        bootstrapTurn: Effect.fn("ChatBackend.bootstrapTurn")(
          (turn: ClientTurn) =>
            client
              .execute(
                HttpClientRequest.post("/api/chat/bootstrap").pipe(
                  HttpClientRequest.bodyJsonUnsafe({
                    conversationId: turn.conversationId,
                    turnId: turn.turnId,
                    userClientMessageId: turn.userClientMessageId,
                    assistantClientMessageId: turn.assistantClientMessageId,
                    content: turn.content,
                    locale: turn.locale,
                  })
                )
              )
              .pipe(
                Effect.mapError(
                  () =>
                    new ChatBackendError({
                      message: "Failed to save chat turn",
                    })
                ),
                Effect.flatMap((res) =>
                  res.status >= 200 && res.status < 300
                    ? Effect.void
                    : Effect.fail(
                        new ChatBackendError({
                          message: "Failed to save chat turn",
                        })
                      )
                )
              )
        ),

        stopTurn: Effect.fn("ChatBackend.stopTurn")(
          (identity: DeliveryIdentity) =>
            client
              .execute(
                HttpClientRequest.post(
                  `/api/chat/${identity.turnId}/stop`
                ).pipe(HttpClientRequest.setHeaders(deliveryHeaders(identity)))
              )
              .pipe(
                Effect.map(
                  (res) =>
                    res.status !== 409 &&
                    (res.status < 400 || res.status === 410)
                ),
                Effect.mapError(
                  () =>
                    new ChatBackendError({
                      message: "Failed to stop response",
                    })
                )
              )
        ),

        streamTurn: (input) => streamSseDelivery(input),
      });
    })
  );
}

export class ConversationListQuery extends Query.Service<ConversationListQuery>()(
  "ba-events/ConversationList",
  {
    args: { userId: Schema.String, limit: Schema.optional(Schema.Finite) },
    success: Schema.Array(Schema.Unknown),
    error: ChatBackendError,
    staleTime: "30 seconds",
  }
) {
  static readonly layer = this.toLayer(
    ChatBackend.useSync(
      (backend) =>
        ({ limit }) =>
          backend.listConversations(limit) as Effect.Effect<
            ReadonlyArray<unknown>,
            ChatBackendError
          >
    )
  );
}

export class ConversationDetailQuery extends Query.Service<ConversationDetailQuery>()(
  "ba-events/ConversationDetail",
  {
    args: { userId: Schema.String, conversationId: Schema.String },
    success: Schema.NullOr(Schema.Unknown),
    error: ChatBackendError,
    staleTime: "10 seconds",
  }
) {
  static readonly layer = this.toLayer(
    ChatBackend.useSync(
      (backend) =>
        ({ conversationId }) =>
          backend.getConversation(conversationId) as Effect.Effect<
            unknown,
            ChatBackendError
          >
    )
  );
}

export class StopTurnCommand extends Command.Service<StopTurnCommand>()(
  "ba-events/StopTurn",
  {
    args: {
      turnId: Schema.String,
      attemptId: Schema.String,
      token: Schema.String,
    },
    success: Schema.Boolean,
  }
) {
  static readonly layer = this.toLayer(
    ChatBackend.useSync(
      (backend) => (identity) =>
        backend.stopTurn(identity).pipe(Effect.orElseSucceed(() => false))
    )
  );
}

export class GenerateTitleCommand extends Command.Service<GenerateTitleCommand>()(
  "ba-events/GenerateTitle",
  {
    args: {
      conversationId: Schema.String,
      firstMessage: Schema.String,
    },
    success: Schema.String,
  }
) {
  static readonly layer = this.toLayer(
    ChatBackend.useSync(
      (backend) => (args) =>
        backend.generateTitle(args).pipe(
          Effect.tap(() => ConversationListQuery.invalidate()),
          Effect.orElseSucceed(() =>
            getFallbackConversationTitle(args.firstMessage)
          )
        )
    )
  );
}

export const ActiveTurnSchema = Schema.Struct({
  conversationId: Schema.String,
  startingConversationId: Schema.NullOr(Schema.String),
  turnId: Schema.String,
  userClientMessageId: Schema.String,
  assistantClientMessageId: Schema.String,
  claimId: Schema.String,
  userId: Schema.NullOr(Schema.String),
  content: Schema.String,
  locale: Schema.Literals(["es", "en"]),
  attemptId: Schema.String,
  token: Schema.String,
  retry: Schema.Boolean,
  stage: Schema.Literals(["preparing", "streaming"]),
  eventId: Schema.optional(Schema.String),
  pinnedAction: Schema.optional(
    Schema.Literals(["details", "directions", "similar_nearby"])
  ),
});
export type ActiveTurnState = typeof ActiveTurnSchema.Type;

export const PrepareResultSchema = Schema.Union([
  Schema.TaggedStruct("Prepared", { turnId: Schema.String }),
  Schema.TaggedStruct("PrepareFailed", {
    turnId: Schema.String,
    message: Schema.String,
  }),
]);

export class GuestConversationQuery extends Query.Service<GuestConversationQuery>()(
  "ba-events/GuestConversation",
  {
    args: { conversationId: Schema.String },
    success: Schema.NullOr(Schema.Unknown),
    error: ChatBackendError,
    staleTime: 0,
  }
) {
  static readonly layer = this.toLayer(
    GuestChatStore.useSync(
      (guestStore) =>
        ({ conversationId }) =>
          guestStore.getConversation(conversationId).pipe(
            Effect.mapError(
              () =>
                new ChatBackendError({
                  message: "Failed to load conversation",
                })
            )
          ) as Effect.Effect<unknown, ChatBackendError>
    )
  );
}

export class RefreshConversationListCommand extends Command.Service<RefreshConversationListCommand>()(
  "ba-events/RefreshConversationList",
  { args: {}, success: Schema.Boolean }
) {
  static readonly layer = this.toLayer(() =>
    ConversationListQuery.invalidate().pipe(Effect.as(true))
  );
}

export class RefreshGuestConversationCommand extends Command.Service<RefreshGuestConversationCommand>()(
  "ba-events/RefreshGuestConversation",
  {
    args: { conversationId: Schema.optional(Schema.String) },
    success: Schema.Boolean,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const guestQuery = yield* GuestConversationQuery;
      return ({ conversationId }) =>
        Effect.gen(function* () {
          yield* GuestConversationQuery.invalidate();
          if (conversationId) {
            yield* GuestConversationQuery.get({ conversationId }).pipe(
              Effect.provideService(GuestConversationQuery, guestQuery),
              Effect.ignore
            );
          }
          return true;
        });
    })
  );
}

export class PrepareTurnCommand extends Command.Service<PrepareTurnCommand>()(
  "ba-events/PrepareChatTurn",
  {
    args: {
      turn: ActiveTurnSchema,
      navigateToConversation: Schema.Boolean,
    },
    success: PrepareResultSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* ChatBackend;
      const guestStore = yield* GuestChatStore;
      return ({ turn }: { readonly turn: ActiveTurnState }) =>
        Effect.gen(function* () {
          const clientTurn: ClientTurn = {
            conversationId: turn.conversationId,
            startingConversationId: turn.startingConversationId,
            turnId: turn.turnId,
            userClientMessageId: turn.userClientMessageId,
            assistantClientMessageId: turn.assistantClientMessageId,
            claimId: turn.claimId,
            userId: turn.userId,
            content: turn.content,
            locale: turn.locale,
          };
          const delivery = {
            turn: clientTurn,
            identity: {
              turnId: turn.turnId,
              attemptId: turn.attemptId,
              token: turn.token,
            },
            expiresAt: Date.now() + 10 * 60_000,
          };

          if (turn.userId !== null) {
            yield* backend.bootstrapTurn(clientTurn);
          } else {
            yield* guestStore.bootstrapTurn(clientTurn);
            const claimed = yield* guestStore.claimTurn(
              turn.turnId,
              turn.claimId,
              turn.retry
            );
            if (claimed?.status === "completed") {
              return {
                _tag: "PrepareFailed" as const,
                turnId: turn.turnId,
                message: "Turn already completed",
              };
            }
          }
          yield* guestStore.saveDelivery(delivery);
          return { _tag: "Prepared" as const, turnId: turn.turnId };
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed({
              _tag: "PrepareFailed" as const,
              turnId: turn.turnId,
              message:
                error instanceof Error
                  ? error.message
                  : "Unable to prepare chat turn",
            })
          )
        );
    })
  );
}

export class FinalizeTurnCommand extends Command.Service<FinalizeTurnCommand>()(
  "ba-events/FinalizeChatTurn",
  {
    args: {
      turn: ActiveTurnSchema,
      canonical: Schema.Unknown,
      executionTrace: Schema.Array(Schema.Unknown),
      isFirstExchange: Schema.Boolean,
    },
    success: Schema.Boolean,
  }
) {
  static readonly layer = this.toLayer(
    GuestChatStore.useSync(
      (guestStore) =>
        ({ turn, canonical, executionTrace, isFirstExchange }) =>
          Effect.gen(function* () {
            const delivery = {
              turn: {
                conversationId: turn.conversationId,
                startingConversationId: turn.startingConversationId,
                turnId: turn.turnId,
                userClientMessageId: turn.userClientMessageId,
                assistantClientMessageId: turn.assistantClientMessageId,
                claimId: turn.claimId,
                userId: turn.userId,
                content: turn.content,
                locale: turn.locale,
              },
              identity: {
                turnId: turn.turnId,
                attemptId: turn.attemptId,
                token: turn.token,
              },
              expiresAt: Date.now() + 10 * 60_000,
            };
            if (turn.userId === null) {
              yield* guestStore.completeTurn(turn.turnId, turn.claimId, {
                canonical: canonical as CanonicalChatResponse,
                executionTrace: executionTrace as never,
              });
              if (isFirstExchange) {
                yield* guestStore.setTitle(turn.conversationId, turn.content);
              }
              yield* GuestConversationQuery.invalidate();
            } else {
              yield* ConversationDetailQuery.invalidate();
            }
            yield* guestStore.clearDelivery(delivery);
            return true;
          }).pipe(Effect.orElseSucceed(() => false))
    )
  );
}

export class FailTurnCommand extends Command.Service<FailTurnCommand>()(
  "ba-events/FailChatTurn",
  {
    args: { turn: ActiveTurnSchema },
    success: Schema.Boolean,
  }
) {
  static readonly layer = this.toLayer(
    GuestChatStore.useSync(
      (guestStore) =>
        ({ turn }) =>
          Effect.gen(function* () {
            if (turn.userId === null) {
              yield* guestStore.failTurn(turn.turnId, turn.claimId);
            }
            yield* guestStore.clearDelivery({
              turn: {
                conversationId: turn.conversationId,
                startingConversationId: turn.startingConversationId,
                turnId: turn.turnId,
                userClientMessageId: turn.userClientMessageId,
                assistantClientMessageId: turn.assistantClientMessageId,
                claimId: turn.claimId,
                userId: turn.userId,
                content: turn.content,
                locale: turn.locale,
              },
              identity: {
                turnId: turn.turnId,
                attemptId: turn.attemptId,
                token: turn.token,
              },
              expiresAt: Date.now() + 10 * 60_000,
            });
            return true;
          }).pipe(Effect.orElseSucceed(() => false))
    )
  );
}

export class FlushOutboxCommand extends Command.Service<FlushOutboxCommand>()(
  "ba-events/FlushChatOutbox",
  { args: {}, success: Schema.Boolean }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* ChatBackend;
      const guestStore = yield* GuestChatStore;
      return () =>
        guestStore
          .flushOutbox((payload) =>
            backend.addMessage({
              conversationId: payload.conversationId,
              parentMessageId: payload.parentMessageId ?? null,
              clientMessageId: payload.clientMessageId,
              role: payload.role,
              content: payload.content,
              visibleContent: payload.visibleContent,
              executionTrace: payload.executionTrace,
              responseContractVersion: payload.responseContractVersion,
              attachedData: payload.attachedData as unknown as Record<
                string,
                unknown
              >,
            })
          )
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false)
          );
    })
  );
}

export const ChatQueriesLayer = Layer.mergeAll(
  ConversationListQuery.layer,
  ConversationDetailQuery.layer,
  GuestConversationQuery.layer,
  RefreshConversationListCommand.layer,
  RefreshGuestConversationCommand.layer.pipe(
    Layer.provide(GuestConversationQuery.layer)
  ),
  StopTurnCommand.layer,
  GenerateTitleCommand.layer,
  PrepareTurnCommand.layer,
  FinalizeTurnCommand.layer,
  FailTurnCommand.layer,
  FlushOutboxCommand.layer
);
