/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Context, Effect, Layer, Schema } from "effect";

import { getFallbackConversationTitle } from "#features/chat/lib/title.ts";
import {
  DELIVERY_RETENTION_MS,
  deliveryHeaders,
  parseDeliveryIdentity,
  type DeliveryIdentity,
} from "#shared/contracts/chat-delivery.ts";
import type {
  GuestConversationWithMessages,
  GuestTurn,
} from "#shared/lib/client-db/guest-conversations.ts";
import type { LocalOutboxItem } from "#shared/lib/client-db/local-outbox.ts";
import {
  CHAT_CONTRACT_VERSION,
  type CanonicalChatResponse,
  type MessageAttachedData,
  type MessageExecutionStep,
  type MessageRole,
} from "#shared/lib/types.ts";

export interface PinnedChatEvent {
  readonly id: string;
  readonly name: string;
  readonly starts_at: string;
  readonly ends_at?: string | null | undefined;
  readonly time_tba?: boolean | undefined;
  readonly is_all_day?: boolean | undefined;
  readonly doors_at?: string | null | undefined;
  readonly venue_name?: string | null | undefined;
  readonly venue_neighborhood?: string | null | undefined;
  readonly price?: number | null | undefined;
  readonly is_free?: boolean | undefined;
  readonly priceAdvance?: boolean | undefined;
  readonly payWhatYouCan?: boolean | undefined;
  readonly image_url?: string | null | undefined;
  readonly image_width?: number | null | undefined;
  readonly image_height?: number | null | undefined;
}

export interface ClientTurn {
  readonly conversationId: string;
  readonly startingConversationId: string | null;
  readonly turnId: string;
  readonly userClientMessageId: string;
  readonly assistantClientMessageId: string;
  readonly claimId: string;
  readonly userId: string | null;
  readonly content: string;
  readonly locale: "en" | "es";
}

export interface ClientDelivery {
  readonly turn: ClientTurn;
  readonly identity: DeliveryIdentity;
  readonly expiresAt: number;
}

export interface MessageOutboxPayload {
  readonly conversationId: string;
  readonly parentMessageId?: string | null | undefined;
  readonly clientMessageId: string;
  readonly role: MessageRole;
  readonly content: string;
  readonly visibleContent?: string | undefined;
  readonly executionTrace?: ReadonlyArray<MessageExecutionStep> | undefined;
  readonly responseContractVersion?: number | undefined;
  readonly attachedData?: MessageAttachedData | undefined;
}

export interface OutboxFlushReport {
  readonly processed: number;
  readonly persisted: number;
  readonly terminalFailureConversationIds: ReadonlyArray<string>;
}

export const MAX_OUTBOX_ATTEMPTS = 5;
const BASE_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 120_000;

const DeliverySchema = Schema.Struct({
  turn: Schema.Struct({
    conversationId: Schema.String,
    startingConversationId: Schema.NullOr(Schema.String),
    turnId: Schema.String,
    userClientMessageId: Schema.String,
    assistantClientMessageId: Schema.String,
    claimId: Schema.String,
    userId: Schema.NullOr(Schema.String),
    content: Schema.String,
    locale: Schema.Literals(["en", "es"]),
  }),
  identity: Schema.Struct({
    turnId: Schema.String,
    attemptId: Schema.String,
    token: Schema.String,
  }),
  expiresAt: Schema.Int,
});

const deliveryStorageKey = (conversationId: string, userId: string | null) =>
  `ba-events:delivery:${userId ?? "guest"}:${conversationId}`;

export function createClientDelivery(turn: ClientTurn): ClientDelivery {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    ""
  );
  return {
    turn,
    identity: { turnId: turn.turnId, attemptId: turn.claimId, token },
    expiresAt: Date.now() + DELIVERY_RETENTION_MS,
  };
}

export interface GuestChatStoreService {
  readonly getConversation: (
    id: string
  ) => Effect.Effect<GuestConversationWithMessages | null>;
  readonly bootstrapTurn: (turn: ClientTurn) => Effect.Effect<void>;
  readonly claimTurn: (
    turnId: string,
    claimId: string,
    retry: boolean
  ) => Effect.Effect<GuestTurn | null>;
  readonly completeTurn: (
    turnId: string,
    claimId: string,
    input: {
      readonly canonical: CanonicalChatResponse;
      readonly executionTrace: ReadonlyArray<MessageExecutionStep>;
    }
  ) => Effect.Effect<void>;
  readonly failTurn: (turnId: string, claimId: string) => Effect.Effect<void>;
  readonly setTitle: (
    conversationId: string,
    firstMessage: string
  ) => Effect.Effect<string>;
  readonly saveDelivery: (delivery: ClientDelivery) => Effect.Effect<void>;
  readonly loadDelivery: (
    conversationId: string,
    userId: string | null
  ) => Effect.Effect<ClientDelivery | null>;
  readonly clearDelivery: (delivery: ClientDelivery) => Effect.Effect<void>;
  readonly queueOutboxItem: (
    payload: MessageOutboxPayload
  ) => Effect.Effect<void>;
  readonly flushOutbox: <E extends { readonly message: string }>(
    persistFn: (payload: MessageOutboxPayload) => Effect.Effect<void, E>
  ) => Effect.Effect<OutboxFlushReport>;
}

const nextRetryIso = (attemptCount: number): string => {
  const delay = Math.min(
    BASE_RETRY_DELAY_MS * 2 ** Math.max(0, attemptCount - 1),
    MAX_RETRY_DELAY_MS
  );
  return new Date(Date.now() + delay).toISOString();
};

export class GuestChatStore extends Context.Service<
  GuestChatStore,
  GuestChatStoreService
>()("@baeventos/GuestChatStore") {
  static readonly layerSample: Layer.Layer<GuestChatStore> = Layer.succeed(
    GuestChatStore,
    GuestChatStore.of({
      getConversation: Effect.fn("GuestChatStore.sample.getConversation")(() =>
        Effect.succeed(null)
      ),
      bootstrapTurn: Effect.fn("GuestChatStore.sample.bootstrapTurn")(
        () => Effect.void
      ),
      claimTurn: Effect.fn("GuestChatStore.sample.claimTurn")(() =>
        Effect.succeed(null)
      ),
      completeTurn: Effect.fn("GuestChatStore.sample.completeTurn")(
        () => Effect.void
      ),
      failTurn: Effect.fn("GuestChatStore.sample.failTurn")(() => Effect.void),
      setTitle: Effect.fn("GuestChatStore.sample.setTitle")(
        (_id: string, firstMessage: string) =>
          Effect.succeed(getFallbackConversationTitle(firstMessage))
      ),
      saveDelivery: Effect.fn("GuestChatStore.sample.saveDelivery")(
        () => Effect.void
      ),
      loadDelivery: Effect.fn("GuestChatStore.sample.loadDelivery")(() =>
        Effect.succeed(null)
      ),
      clearDelivery: Effect.fn("GuestChatStore.sample.clearDelivery")(
        () => Effect.void
      ),
      queueOutboxItem: Effect.fn("GuestChatStore.sample.queueOutboxItem")(
        () => Effect.void
      ),
      flushOutbox: Effect.fn("GuestChatStore.sample.flushOutbox")(() =>
        Effect.succeed({
          processed: 0,
          persisted: 0,
          terminalFailureConversationIds: [],
        })
      ),
    })
  );

  static readonly layerMemory = (): Layer.Layer<GuestChatStore> => {
    const conversations = new Map<string, GuestConversationWithMessages>();
    const deliveries = new Map<string, ClientDelivery>();
    const outbox = new Map<string, LocalOutboxItem>();

    return Layer.effect(
      GuestChatStore,
      Effect.acquireRelease(
        Effect.sync(() =>
          GuestChatStore.of({
            getConversation: Effect.fn("GuestChatStore.memory.getConversation")(
              (id: string) => Effect.sync(() => conversations.get(id) ?? null)
            ),

            bootstrapTurn: Effect.fn("GuestChatStore.memory.bootstrapTurn")(
              (turn: ClientTurn) =>
                Effect.sync(() => {
                  const now = new Date().toISOString();
                  const existing = conversations.get(turn.conversationId);
                  const newTurn: GuestTurn = {
                    id: turn.turnId,
                    conversation_id: turn.conversationId,
                    user_client_message_id: turn.userClientMessageId,
                    assistant_client_message_id: turn.assistantClientMessageId,
                    content: turn.content,
                    status: "pending",
                    claim_id: null,
                  };
                  if (!existing) {
                    conversations.set(turn.conversationId, {
                      conversation: {
                        id: turn.conversationId,
                        title: getFallbackConversationTitle(turn.content),
                        created_at: now,
                        updated_at: now,
                      },
                      messages: [
                        {
                          id: turn.userClientMessageId,
                          conversation_id: turn.conversationId,
                          client_message_id: turn.userClientMessageId,
                          parent_message_id: null,
                          role: "user",
                          content: turn.content,
                          visible_content: turn.content,
                          execution_trace: [],
                          attached_data: {},
                          response_contract_version: CHAT_CONTRACT_VERSION,
                          created_at: now,
                        },
                      ],
                      turns: [newTurn],
                    });
                  } else {
                    conversations.set(turn.conversationId, {
                      ...existing,
                      messages: existing.messages.some(
                        (m) => m.client_message_id === turn.userClientMessageId
                      )
                        ? existing.messages
                        : [
                            ...existing.messages,
                            {
                              id: turn.userClientMessageId,
                              conversation_id: turn.conversationId,
                              client_message_id: turn.userClientMessageId,
                              parent_message_id: null,
                              role: "user",
                              content: turn.content,
                              visible_content: turn.content,
                              execution_trace: [],
                              attached_data: {},
                              response_contract_version: CHAT_CONTRACT_VERSION,
                              created_at: now,
                            },
                          ],
                      turns: [...(existing.turns ?? []), newTurn],
                    });
                  }
                })
            ),

            claimTurn: Effect.fn("GuestChatStore.memory.claimTurn")(
              (turnId: string, claimId: string, _retry: boolean) =>
                Effect.sync(() => {
                  for (const [convId, detail] of conversations.entries()) {
                    const found = detail.turns?.find((t) => t.id === turnId);
                    if (!found) continue;
                    const updated: GuestTurn = {
                      ...found,
                      status:
                        found.status === "completed" ? "completed" : "running",
                      claim_id:
                        found.status === "completed" ? found.claim_id : claimId,
                    };
                    conversations.set(convId, {
                      ...detail,
                      turns: (detail.turns ?? []).map((t) =>
                        t.id === turnId ? updated : t
                      ),
                    });
                    return updated;
                  }
                  return null;
                })
            ),

            completeTurn: Effect.fn("GuestChatStore.memory.completeTurn")(
              (
                turnId: string,
                claimId: string,
                {
                  canonical,
                  executionTrace,
                }: Parameters<GuestChatStoreService["completeTurn"]>[2]
              ) =>
                Effect.sync(() => {
                  for (const [convId, detail] of conversations.entries()) {
                    const found = detail.turns?.find((t) => t.id === turnId);
                    if (!found || found.claim_id !== claimId) continue;
                    const now = new Date().toISOString();
                    conversations.set(convId, {
                      ...detail,
                      turns: (detail.turns ?? []).map((t) =>
                        t.id === turnId ? { ...t, status: "completed" } : t
                      ),
                      messages: [
                        ...detail.messages,
                        {
                          id: found.assistant_client_message_id,
                          conversation_id: convId,
                          client_message_id: found.assistant_client_message_id,
                          parent_message_id: found.user_client_message_id,
                          role: "assistant",
                          content: canonical.text,
                          visible_content: canonical.text,
                          execution_trace: [...executionTrace],
                          attached_data: { canonical },
                          response_contract_version: CHAT_CONTRACT_VERSION,
                          created_at: now,
                        },
                      ],
                    });
                  }
                })
            ),

            failTurn: Effect.fn("GuestChatStore.memory.failTurn")(
              (turnId: string) =>
                Effect.sync(() => {
                  for (const [convId, detail] of conversations.entries()) {
                    if (!detail.turns?.some((t) => t.id === turnId)) continue;
                    conversations.set(convId, {
                      ...detail,
                      turns: (detail.turns ?? []).map((t) =>
                        t.id === turnId ? { ...t, status: "failed" } : t
                      ),
                    });
                  }
                })
            ),

            setTitle: Effect.fn("GuestChatStore.memory.setTitle")(
              (conversationId: string, firstMessage: string) =>
                Effect.sync(() => {
                  const title = getFallbackConversationTitle(firstMessage);
                  const existing = conversations.get(conversationId);
                  if (existing) {
                    conversations.set(conversationId, {
                      ...existing,
                      conversation: { ...existing.conversation, title },
                    });
                  }
                  return title;
                })
            ),

            saveDelivery: Effect.fn("GuestChatStore.memory.saveDelivery")(
              (delivery: ClientDelivery) =>
                Effect.sync(() => {
                  deliveries.set(
                    deliveryStorageKey(
                      delivery.turn.conversationId,
                      delivery.turn.userId
                    ),
                    delivery
                  );
                })
            ),

            loadDelivery: Effect.fn("GuestChatStore.memory.loadDelivery")(
              (conversationId: string, userId: string | null) =>
                Effect.sync(
                  () =>
                    deliveries.get(
                      deliveryStorageKey(conversationId, userId)
                    ) ?? null
                )
            ),

            clearDelivery: Effect.fn("GuestChatStore.memory.clearDelivery")(
              (delivery: ClientDelivery) =>
                Effect.sync(() => {
                  const key = deliveryStorageKey(
                    delivery.turn.conversationId,
                    delivery.turn.userId
                  );
                  if (
                    deliveries.get(key)?.identity.attemptId ===
                    delivery.identity.attemptId
                  ) {
                    deliveries.delete(key);
                  }
                })
            ),

            queueOutboxItem: Effect.fn("GuestChatStore.memory.queueOutboxItem")(
              (payload: MessageOutboxPayload) =>
                Effect.sync(() => {
                  const key = `${payload.conversationId}:${payload.clientMessageId}`;
                  if (outbox.has(key)) return;
                  const now = new Date().toISOString();
                  outbox.set(key, {
                    id: crypto.randomUUID(),
                    conversation_id: payload.conversationId,
                    client_message_id: payload.clientMessageId,
                    parent_message_id: payload.parentMessageId ?? null,
                    role: payload.role,
                    content: payload.content,
                    visible_content: payload.visibleContent ?? payload.content,
                    execution_trace: [...(payload.executionTrace ?? [])],
                    response_contract_version:
                      payload.responseContractVersion ?? CHAT_CONTRACT_VERSION,
                    attached_data: payload.attachedData ?? {},
                    attempt_count: 0,
                    next_retry_at: now,
                    status: "pending",
                    last_error: null,
                    created_at: now,
                    updated_at: now,
                  });
                })
            ),

            flushOutbox: Effect.fn("GuestChatStore.memory.flushOutbox")(
              function* <E extends { readonly message: string }>(
                persistFn: (
                  payload: MessageOutboxPayload
                ) => Effect.Effect<void, E>
              ) {
                let processed = 0;
                let persisted = 0;
                const failedConvIds: Array<string> = [];
                for (const [key, item] of outbox.entries()) {
                  if (item.status === "failed") {
                    failedConvIds.push(item.conversation_id);
                    continue;
                  }
                  processed++;
                  const ok = yield* persistFn({
                    conversationId: item.conversation_id,
                    parentMessageId: item.parent_message_id,
                    clientMessageId: item.client_message_id,
                    role: item.role,
                    content: item.content,
                    visibleContent: item.visible_content,
                    executionTrace: item.execution_trace,
                    responseContractVersion: item.response_contract_version,
                    attachedData: item.attached_data,
                  }).pipe(
                    Effect.match({
                      onSuccess: () => ({ ok: true as const }),
                      onFailure: (error) => ({
                        ok: false as const,
                        message: error.message,
                      }),
                    })
                  );
                  if (ok.ok) {
                    outbox.delete(key);
                    persisted++;
                  } else {
                    const nextAttempt = item.attempt_count + 1;
                    const terminal = nextAttempt >= MAX_OUTBOX_ATTEMPTS;
                    outbox.set(key, {
                      ...item,
                      attempt_count: nextAttempt,
                      status: terminal ? "failed" : "pending",
                      last_error: ok.message,
                      next_retry_at: nextRetryIso(nextAttempt),
                    });
                    if (terminal) failedConvIds.push(item.conversation_id);
                  }
                }
                return {
                  processed,
                  persisted,
                  terminalFailureConversationIds: failedConvIds,
                };
              }
            ),
          })
        ),
        () =>
          Effect.sync(() => {
            conversations.clear();
            deliveries.clear();
            outbox.clear();
          })
      )
    );
  };

  static readonly layerBrowser: Layer.Layer<GuestChatStore> = Layer.effect(
    GuestChatStore,
    Effect.suspend(() => {
      let flushing = false;
      let disposed = false;
      let guestDbPromise:
        | Promise<typeof import("#shared/lib/client-db/guest-conversations.ts")>
        | undefined;
      let outboxDbPromise:
        | Promise<typeof import("#shared/lib/client-db/local-outbox.ts")>
        | undefined;
      const loadGuestDb = () =>
        (guestDbPromise ??=
          import("#shared/lib/client-db/guest-conversations.ts"));
      const loadOutboxDb = () =>
        (outboxDbPromise ??= import("#shared/lib/client-db/local-outbox.ts"));
      return Effect.acquireRelease(
        Effect.sync(() =>
          GuestChatStore.of({
            getConversation: Effect.fn(
              "GuestChatStore.browser.getConversation"
            )((id: string) =>
              Effect.tryPromise({
                try: async () =>
                  (await loadGuestDb()).getGuestConversationWithMessages(id),
                catch: () => null,
              }).pipe(Effect.orElseSucceed(() => null))
            ),

            bootstrapTurn: Effect.fn("GuestChatStore.browser.bootstrapTurn")(
              (turn: ClientTurn) =>
                Effect.tryPromise({
                  try: async () =>
                    (await loadGuestDb()).bootstrapGuestTurn({
                      conversationId: turn.conversationId,
                      turnId: turn.turnId,
                      userClientMessageId: turn.userClientMessageId,
                      assistantClientMessageId: turn.assistantClientMessageId,
                      content: turn.content,
                    }),
                  catch: () => undefined,
                }).pipe(Effect.orElseSucceed(() => undefined))
            ),

            claimTurn: Effect.fn("GuestChatStore.browser.claimTurn")(
              (turnId: string, claimId: string, retry: boolean) =>
                Effect.tryPromise({
                  try: async () =>
                    (await loadGuestDb()).claimGuestTurn(
                      turnId,
                      claimId,
                      retry
                    ),
                  catch: () => null,
                }).pipe(Effect.orElseSucceed(() => null))
            ),

            completeTurn: Effect.fn("GuestChatStore.browser.completeTurn")(
              (
                turnId: string,
                claimId: string,
                {
                  canonical,
                  executionTrace,
                }: Parameters<GuestChatStoreService["completeTurn"]>[2]
              ) =>
                Effect.tryPromise({
                  try: async () =>
                    (await loadGuestDb()).completeGuestTurn(turnId, claimId, {
                      canonical,
                      executionTrace: [...executionTrace],
                    }),
                  catch: () => undefined,
                }).pipe(Effect.orElseSucceed(() => undefined))
            ),

            failTurn: Effect.fn("GuestChatStore.browser.failTurn")(
              (turnId: string, claimId: string) =>
                Effect.tryPromise({
                  try: async () =>
                    (await loadGuestDb()).failGuestTurn(turnId, claimId),
                  catch: () => undefined,
                }).pipe(Effect.orElseSucceed(() => undefined))
            ),

            setTitle: Effect.fn("GuestChatStore.browser.setTitle")(
              (conversationId: string, firstMessage: string) =>
                Effect.tryPromise({
                  try: async () => {
                    const title = getFallbackConversationTitle(firstMessage);
                    await (
                      await loadGuestDb()
                    ).setGuestConversationTitle(conversationId, title);
                    return title;
                  },
                  catch: () => getFallbackConversationTitle(firstMessage),
                }).pipe(
                  Effect.orElseSucceed(() =>
                    getFallbackConversationTitle(firstMessage)
                  )
                )
            ),

            saveDelivery: Effect.fn("GuestChatStore.browser.saveDelivery")(
              (delivery: ClientDelivery) =>
                Effect.sync(() => {
                  if (typeof sessionStorage === "undefined") return;
                  try {
                    sessionStorage.setItem(
                      deliveryStorageKey(
                        delivery.turn.conversationId,
                        delivery.turn.userId
                      ),
                      JSON.stringify(delivery)
                    );
                  } catch {
                    /* Storage quota denial does not disable recovery. */
                  }
                })
            ),

            loadDelivery: Effect.fn("GuestChatStore.browser.loadDelivery")(
              (conversationId: string, userId: string | null) =>
                Effect.sync(() => {
                  if (typeof sessionStorage === "undefined") return null;
                  try {
                    const raw = sessionStorage.getItem(
                      deliveryStorageKey(conversationId, userId)
                    );
                    if (!raw) return null;
                    const parsed = Schema.decodeUnknownResult(DeliverySchema)(
                      JSON.parse(raw)
                    );
                    if (parsed._tag !== "Success") return null;
                    const value = parsed.success;
                    return value.expiresAt > Date.now() &&
                      value.turn.conversationId === conversationId &&
                      value.turn.userId === userId &&
                      value.identity.turnId === value.turn.turnId &&
                      value.identity.attemptId === value.turn.claimId &&
                      parseDeliveryIdentity(
                        value.identity.turnId,
                        new Headers(deliveryHeaders(value.identity))
                      )
                      ? value
                      : null;
                  } catch {
                    return null;
                  }
                })
            ),

            clearDelivery: Effect.fn("GuestChatStore.browser.clearDelivery")(
              (delivery: ClientDelivery) =>
                Effect.sync(() => {
                  if (typeof sessionStorage === "undefined") return;
                  try {
                    const key = deliveryStorageKey(
                      delivery.turn.conversationId,
                      delivery.turn.userId
                    );
                    const raw = sessionStorage.getItem(key);
                    if (!raw) return;
                    const parsed = Schema.decodeUnknownResult(DeliverySchema)(
                      JSON.parse(raw)
                    );
                    if (
                      parsed._tag === "Success" &&
                      parsed.success.identity.attemptId ===
                        delivery.identity.attemptId
                    ) {
                      sessionStorage.removeItem(key);
                    }
                  } catch {
                    /* Best-effort cleanup */
                  }
                })
            ),

            queueOutboxItem: Effect.fn(
              "GuestChatStore.browser.queueOutboxItem"
            )((payload: MessageOutboxPayload) =>
              Effect.tryPromise({
                try: async () => {
                  const outboxDb = await loadOutboxDb();
                  const existing =
                    await outboxDb.getOutboxItemByClientMessageId(
                      payload.conversationId,
                      payload.clientMessageId
                    );
                  if (existing) return;
                  await outboxDb.addOutboxItem({
                    conversation_id: payload.conversationId,
                    client_message_id: payload.clientMessageId,
                    parent_message_id: payload.parentMessageId ?? null,
                    role: payload.role,
                    content: payload.content,
                    visible_content: payload.visibleContent ?? payload.content,
                    execution_trace: [...(payload.executionTrace ?? [])],
                    response_contract_version:
                      payload.responseContractVersion ?? CHAT_CONTRACT_VERSION,
                    attached_data: payload.attachedData ?? {},
                    attempt_count: 0,
                    next_retry_at: new Date().toISOString(),
                  });
                },
                catch: () => undefined,
              }).pipe(Effect.orElseSucceed(() => undefined))
            ),

            flushOutbox: Effect.fn("GuestChatStore.browser.flushOutbox")(
              function* <E extends { readonly message: string }>(
                persistFn: (
                  payload: MessageOutboxPayload
                ) => Effect.Effect<void, E>
              ) {
                if (disposed || flushing || typeof indexedDB === "undefined") {
                  return {
                    processed: 0,
                    persisted: 0,
                    terminalFailureConversationIds: [],
                  };
                }
                flushing = true;
                return yield* Effect.gen(function* () {
                  const outboxDb = yield* Effect.tryPromise({
                    try: () => loadOutboxDb(),
                    catch: () => null,
                  }).pipe(Effect.orElseSucceed(() => null));
                  if (!outboxDb) {
                    return {
                      processed: 0,
                      persisted: 0,
                      terminalFailureConversationIds: [],
                    };
                  }
                  const due = yield* Effect.tryPromise({
                    try: () => outboxDb.listDueOutboxItems(),
                    catch: () => [] as LocalOutboxItem[],
                  }).pipe(Effect.orElseSucceed(() => [] as LocalOutboxItem[]));

                  let persisted = 0;
                  const terminalConvIds: Array<string> = [];

                  for (const item of due) {
                    if (disposed) break;
                    if (item.status === "persisted") {
                      yield* Effect.tryPromise({
                        try: () => outboxDb.deleteOutboxItem(item.id),
                        catch: () => undefined,
                      }).pipe(Effect.ignore);
                      persisted++;
                      continue;
                    }
                    const attemptResult = yield* persistFn({
                      conversationId: item.conversation_id,
                      parentMessageId: item.parent_message_id,
                      clientMessageId: item.client_message_id,
                      role: item.role,
                      content: item.content,
                      visibleContent: item.visible_content,
                      executionTrace: item.execution_trace,
                      responseContractVersion: item.response_contract_version,
                      attachedData: item.attached_data,
                    }).pipe(
                      Effect.match({
                        onSuccess: () => ({ ok: true as const }),
                        onFailure: (error) => ({
                          ok: false as const,
                          message: error.message,
                        }),
                      })
                    );

                    if (attemptResult.ok) {
                      yield* Effect.tryPromise({
                        try: () => outboxDb.deleteOutboxItem(item.id),
                        catch: () => undefined,
                      }).pipe(Effect.ignore);
                      persisted++;
                    } else {
                      const nextAttempt = item.attempt_count + 1;
                      const terminal = nextAttempt >= MAX_OUTBOX_ATTEMPTS;
                      if (terminal) terminalConvIds.push(item.conversation_id);
                      yield* Effect.tryPromise({
                        try: () =>
                          outboxDb.updateOutboxItem(item.id, {
                            status: terminal ? "failed" : "pending",
                            attempt_count: nextAttempt,
                            last_error: attemptResult.message,
                            next_retry_at: terminal
                              ? item.next_retry_at
                              : nextRetryIso(nextAttempt),
                          }),
                        catch: () => undefined,
                      }).pipe(Effect.ignore);
                    }
                  }

                  return {
                    processed: due.length,
                    persisted,
                    terminalFailureConversationIds: terminalConvIds,
                  };
                }).pipe(
                  Effect.ensuring(
                    Effect.sync(() => {
                      flushing = false;
                    })
                  )
                );
              }
            ),
          })
        ),
        () =>
          Effect.sync(() => {
            disposed = true;
          })
      );
    })
  );
}
