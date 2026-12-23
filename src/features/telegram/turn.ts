import { Context, Data, Effect, Layer } from "effect";

import { hintsFromMessages } from "#features/chat/api/agent/follow-up.ts";
import { buildAgentHistoryFromStoredMessages } from "#features/chat/api/agent/history.ts";
import { lastSearchContextFromMessages } from "#features/chat/api/agent/search-context.ts";
import {
  normalizeChatTurn,
  runSharedChatTurn,
  runSharedChatTurnEffect,
} from "#features/chat/api/agent/shared-turn.server.ts";
import { EXTERNAL_CHANNEL } from "#features/chat/api/channels.ts";
import {
  clearExternalConversationMessages,
  clearExternalConversationMessagesEffect,
  getExternalConversation,
  getExternalConversationEffect,
  hardDeleteExternalConversation,
  hardDeleteExternalConversationEffect,
  insertExternalConversationMessage,
  insertExternalConversationMessageEffect,
  loadExternalConversationMessages,
  loadExternalConversationMessagesEffect,
  updateExternalConversationMetadata,
  updateExternalConversationMetadataEffect,
  type ExternalConversation,
} from "#features/chat/api/external-conversations.server.ts";
import { adaptStoredMessageToCanonical } from "#shared/contracts/canonical-chat.ts";
import { logger } from "#shared/lib/logger.ts";
import type { CanonicalChatResponse, Message } from "#shared/lib/types.ts";

import {
  telegramDraftIdFromUpdateId,
  type TelegramReplyMarkup,
} from "./client.ts";
import { COPY, PRIVACY_URL, localeFrom, privacyKeyboard } from "./commands.ts";
import {
  getTelegramUpdateEnvelopeKey,
  getTelegramUpdateEnvelopeKeyEffect,
  markTelegramUpdateCompleted,
  markTelegramUpdateCompletedEffect,
  markTelegramUpdateFailed,
  markTelegramUpdateFailedEffect,
  redactTelegramIdentityClaims,
  redactTelegramIdentityClaimsEffect,
} from "./delivery.server.ts";
import { openTelegramEnvelope } from "./envelope.server.ts";
import {
  renderTelegramMessage,
  type TelegramRenderedMessage,
} from "./render.ts";
import {
  parseTelegramPlaintextPayload,
  parseTelegramTaskPayload,
  type TelegramTaskPayload,
} from "./task-payload.ts";
import {
  parseConsentCallback,
  parsePromptCallback,
  parseTelegramText,
} from "./update.ts";

interface TelegramOutgoingMessage {
  text: string;
  replyMarkup?: TelegramReplyMarkup;
}

export interface TelegramTurnDependencies {
  getEnvelopeKey: typeof getTelegramUpdateEnvelopeKey;
  getEnvelopeKeyEffect?: typeof getTelegramUpdateEnvelopeKeyEffect | undefined;
  getConversation: typeof getExternalConversation;
  getConversationEffect?: typeof getExternalConversationEffect | undefined;
  loadMessages: typeof loadExternalConversationMessages;
  loadMessagesEffect?:
    | typeof loadExternalConversationMessagesEffect
    | undefined;
  insertMessage: typeof insertExternalConversationMessage;
  insertMessageEffect?:
    | typeof insertExternalConversationMessageEffect
    | undefined;
  updateMetadata: typeof updateExternalConversationMetadata;
  updateMetadataEffect?:
    | typeof updateExternalConversationMetadataEffect
    | undefined;
  clearMessages: typeof clearExternalConversationMessages;
  clearMessagesEffect?:
    | typeof clearExternalConversationMessagesEffect
    | undefined;
  deleteConversation: typeof hardDeleteExternalConversation;
  deleteConversationEffect?:
    | typeof hardDeleteExternalConversationEffect
    | undefined;
  redactClaims: typeof redactTelegramIdentityClaims;
  redactClaimsEffect?: typeof redactTelegramIdentityClaimsEffect | undefined;
  /** Promise callback retained for the channel-neutral compatibility seam. */
  runTurn: typeof runSharedChatTurn;
  runTurnEffect?: typeof runSharedChatTurnEffect | undefined;
  render: typeof renderTelegramMessage;
  sendMessage: (
    chatId: string,
    message: TelegramOutgoingMessage,
    signal?: AbortSignal
  ) => Promise<unknown>;
  sendTyping: (chatId: string, signal?: AbortSignal) => Promise<unknown>;
  sendDraft: (
    chatId: string,
    draftId: number,
    text: string,
    signal?: AbortSignal
  ) => Promise<unknown>;
  answerCallback: (
    callbackId: string,
    text?: string,
    signal?: AbortSignal
  ) => Promise<unknown>;
  markCompleted: typeof markTelegramUpdateCompleted;
  markCompletedEffect?: typeof markTelegramUpdateCompletedEffect | undefined;
  markFailed: typeof markTelegramUpdateFailed;
  markFailedEffect?: typeof markTelegramUpdateFailedEffect | undefined;
}

export class TelegramTurnError extends Data.TaggedError("TelegramTurnError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

type TelegramTurnEffectKey =
  | "getEnvelopeKey"
  | "getConversation"
  | "loadMessages"
  | "insertMessage"
  | "updateMetadata"
  | "clearMessages"
  | "deleteConversation"
  | "redactClaims"
  | "runTurn"
  | "markCompleted"
  | "markFailed";
type EffectMethod<Method> = Method extends (
  ...args: infer Args
) => Promise<infer Result>
  ? (...args: Args) => Effect.Effect<Result, TelegramTurnError>
  : never;
type TelegramTurnServiceShape = {
  readonly [Key in TelegramTurnEffectKey]: EffectMethod<
    TelegramTurnDependencies[Key]
  >;
} & Pick<
  TelegramTurnDependencies,
  "render" | "sendMessage" | "sendTyping" | "sendDraft" | "answerCallback"
>;

/** Runtime-local Telegram capability bundle for the Effect turn graph. */
export class TelegramTurnService extends Context.Service<
  TelegramTurnService,
  TelegramTurnServiceShape
>()("ba-events/features/telegram/TelegramTurnService") {}

export const defaultTelegramTurnDependencies: Omit<
  TelegramTurnDependencies,
  "sendMessage" | "sendTyping" | "sendDraft" | "answerCallback"
> = {
  getEnvelopeKey: getTelegramUpdateEnvelopeKey,
  getEnvelopeKeyEffect: getTelegramUpdateEnvelopeKeyEffect,
  getConversation: getExternalConversation,
  getConversationEffect: getExternalConversationEffect,
  loadMessages: loadExternalConversationMessages,
  loadMessagesEffect: loadExternalConversationMessagesEffect,
  insertMessage: insertExternalConversationMessage,
  insertMessageEffect: insertExternalConversationMessageEffect,
  updateMetadata: updateExternalConversationMetadata,
  updateMetadataEffect: updateExternalConversationMetadataEffect,
  clearMessages: clearExternalConversationMessages,
  clearMessagesEffect: clearExternalConversationMessagesEffect,
  deleteConversation: hardDeleteExternalConversation,
  deleteConversationEffect: hardDeleteExternalConversationEffect,
  redactClaims: redactTelegramIdentityClaims,
  redactClaimsEffect: redactTelegramIdentityClaimsEffect,
  runTurn: runSharedChatTurn,
  runTurnEffect: runSharedChatTurnEffect,
  render: renderTelegramMessage,
  markCompleted: markTelegramUpdateCompleted,
  markCompletedEffect: markTelegramUpdateCompletedEffect,
  markFailed: markTelegramUpdateFailed,
  markFailedEffect: markTelegramUpdateFailedEffect,
};

const turnFailure = (message: string, cause?: unknown) =>
  new TelegramTurnError({ message, cause });

function dependencyEffect<A>(run: () => Promise<A>, fallbackMessage: string) {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => turnFailureFromCause(cause, fallbackMessage),
  });
}

function turnFailureFromCause(cause: unknown, fallbackMessage: string) {
  return turnFailure(
    cause instanceof Error && cause.message ? cause.message : fallbackMessage,
    cause
  );
}

function effectFromDependency<A, E>(
  effectRun: (() => Effect.Effect<A, E>) | undefined,
  promiseRun: () => Promise<A>,
  fallbackMessage: string
): Effect.Effect<A, TelegramTurnError> {
  if (effectRun) {
    return Effect.suspend(effectRun).pipe(
      Effect.mapError((cause) => turnFailureFromCause(cause, fallbackMessage))
    );
  }
  return dependencyEffect(promiseRun, fallbackMessage);
}

function telegramTurnService(
  dependencies: TelegramTurnDependencies
): TelegramTurnService["Service"] {
  return TelegramTurnService.of({
    getEnvelopeKey: Effect.fn("TelegramTurnService.getEnvelopeKey")(
      (updateId: string) =>
        effectFromDependency(
          dependencies.getEnvelopeKeyEffect
            ? () => dependencies.getEnvelopeKeyEffect!(updateId)
            : undefined,
          () => dependencies.getEnvelopeKey(updateId),
          "Failed to load Telegram envelope key"
        )
    ),
    getConversation: Effect.fn("TelegramTurnService.getConversation")(
      (input: Parameters<TelegramTurnDependencies["getConversation"]>[0]) =>
        effectFromDependency(
          dependencies.getConversationEffect
            ? () => dependencies.getConversationEffect!(input)
            : undefined,
          () => dependencies.getConversation(input),
          "Failed to get external conversation"
        )
    ),
    loadMessages: Effect.fn("TelegramTurnService.loadMessages")(
      (input: Parameters<TelegramTurnDependencies["loadMessages"]>[0]) =>
        effectFromDependency(
          dependencies.loadMessagesEffect
            ? () => dependencies.loadMessagesEffect!(input)
            : undefined,
          () => dependencies.loadMessages(input),
          "Failed to load external conversation messages"
        )
    ),
    insertMessage: Effect.fn("TelegramTurnService.insertMessage")(
      (input: Parameters<TelegramTurnDependencies["insertMessage"]>[0]) =>
        effectFromDependency(
          dependencies.insertMessageEffect
            ? () => dependencies.insertMessageEffect!(input)
            : undefined,
          () => dependencies.insertMessage(input),
          "Failed to insert external conversation message"
        )
    ),
    updateMetadata: Effect.fn("TelegramTurnService.updateMetadata")(
      (input: Parameters<TelegramTurnDependencies["updateMetadata"]>[0]) =>
        effectFromDependency(
          dependencies.updateMetadataEffect
            ? () => dependencies.updateMetadataEffect!(input)
            : undefined,
          () => dependencies.updateMetadata(input),
          "Failed to update external conversation metadata"
        )
    ),
    clearMessages: Effect.fn("TelegramTurnService.clearMessages")(
      (input: Parameters<TelegramTurnDependencies["clearMessages"]>[0]) =>
        effectFromDependency(
          dependencies.clearMessagesEffect
            ? () => dependencies.clearMessagesEffect!(input)
            : undefined,
          () => dependencies.clearMessages(input),
          "Failed to clear external conversation messages"
        )
    ),
    deleteConversation: Effect.fn("TelegramTurnService.deleteConversation")(
      (input: Parameters<TelegramTurnDependencies["deleteConversation"]>[0]) =>
        effectFromDependency(
          dependencies.deleteConversationEffect
            ? () => dependencies.deleteConversationEffect!(input)
            : undefined,
          () => dependencies.deleteConversation(input),
          "Failed to delete external conversation"
        )
    ),
    redactClaims: Effect.fn("TelegramTurnService.redactClaims")(
      (input: Parameters<TelegramTurnDependencies["redactClaims"]>[0]) =>
        effectFromDependency(
          dependencies.redactClaimsEffect
            ? () => dependencies.redactClaimsEffect!(input)
            : undefined,
          () => dependencies.redactClaims(input),
          "Failed to redact Telegram identity claims"
        )
    ),
    runTurn: Effect.fn("TelegramTurnService.runTurn")(
      (input: Parameters<TelegramTurnDependencies["runTurn"]>[0]) =>
        effectFromDependency(
          dependencies.runTurnEffect
            ? () => dependencies.runTurnEffect!(input)
            : undefined,
          () => dependencies.runTurn(input),
          "Failed to run Telegram chat turn"
        )
    ),
    markCompleted: Effect.fn("TelegramTurnService.markCompleted")(
      (updateId: string, conversationId: string | null) =>
        effectFromDependency(
          dependencies.markCompletedEffect
            ? () => dependencies.markCompletedEffect!(updateId, conversationId)
            : undefined,
          () => dependencies.markCompleted(updateId, conversationId),
          "Failed to complete Telegram update claim"
        )
    ),
    markFailed: Effect.fn("TelegramTurnService.markFailed")(
      (updateId: string, errorCode: string) =>
        effectFromDependency(
          dependencies.markFailedEffect
            ? () => dependencies.markFailedEffect!(updateId, errorCode)
            : undefined,
          () => dependencies.markFailed(updateId, errorCode),
          "Failed to mark Telegram update failed"
        )
    ),
    render: dependencies.render,
    sendMessage: dependencies.sendMessage,
    sendTyping: dependencies.sendTyping,
    sendDraft: dependencies.sendDraft,
    answerCallback: dependencies.answerCallback,
  });
}

/** Build the per-turn service layer; no process-global runtime is introduced. */
export const telegramTurnLayer = (dependencies: TelegramTurnDependencies) =>
  Layer.succeed(TelegramTurnService, telegramTurnService(dependencies));

function settle<A>(effect: Effect.Effect<A, TelegramTurnError>) {
  return Effect.match(effect, {
    onFailure: (error) => ({ ok: false as const, error }),
    onSuccess: (value) => ({ ok: true as const, value }),
  });
}

function persistedCanonical(
  messages: Message[],
  clientMessageId: string
): CanonicalChatResponse | null {
  const message = messages.find(
    (candidate) =>
      candidate.role === "assistant" &&
      candidate.client_message_id === clientMessageId
  );
  return message ? adaptStoredMessageToCanonical(message) : null;
}

async function answerCallbackBestEffort(
  callbackId: string,
  text: string | undefined,
  service: TelegramTurnService["Service"],
  signal: AbortSignal
) {
  try {
    await service.answerCallback(callbackId, text, signal);
  } catch {
    // Telegram expires callback queries quickly; the durable action must still finish.
  }
}

async function sendMessageBestEffort(
  chatId: string,
  message: TelegramRenderedMessage,
  service: TelegramTurnService["Service"],
  signal: AbortSignal
) {
  try {
    await service.sendMessage(chatId, message, signal);
  } catch {
    // Erasure is complete; delivery failure must not restore identity material.
  }
}

async function sendDraftBestEffort(
  chatId: string,
  draftId: number,
  text: string,
  service: TelegramTurnService["Service"],
  phase: "initial-draft" | "found-draft",
  updateId: string,
  canSend: () => boolean,
  signal: AbortSignal
) {
  if (signal.aborted || !canSend()) return;
  const startedAt = performance.now();
  try {
    await service.sendDraft(chatId, draftId, text, signal);
    logTiming(phase, startedAt, "success", updateId);
  } catch {
    logTiming(phase, startedAt, "error", updateId);
    // Drafts are only a native progress hint; final delivery remains authoritative.
  }
}

function logTiming(
  phase: string,
  startedAt: number,
  status: "success" | "error",
  updateId?: string
) {
  logger.info("[telegram] stage timing", {
    channel: "telegram",
    ...(updateId ? { updateId, requestId: `telegram:${updateId}` } : {}),
    phase,
    durationMs: Math.round(performance.now() - startedAt),
    status,
  });
}

function startTypingBestEffort(
  chatId: string,
  service: TelegramTurnService["Service"],
  updateId: string,
  signal: AbortSignal
): { stop: () => void } {
  let active = true;
  let sending = false;
  const send = async (initial = false): Promise<void> => {
    if (signal.aborted || !active || sending) return;
    sending = true;
    const startedAt = initial ? performance.now() : 0;
    try {
      await service.sendTyping(chatId, signal);
      if (initial) logTiming("initial-typing", startedAt, "success", updateId);
    } catch {
      if (initial) logTiming("initial-typing", startedAt, "error", updateId);
    } finally {
      sending = false;
    }
  };
  const refresh = setInterval(() => void send(), 4_000);
  void send(true);
  return {
    stop: () => {
      active = false;
      clearInterval(refresh);
    },
  };
}

/** Effect-native Telegram turn graph. Bot API callbacks remain Promise leaves. */
export function processTelegramTurnEffect(
  rawPayload: TelegramTaskPayload
): Effect.Effect<void, TelegramTurnError, TelegramTurnService> {
  const payload = parseTelegramTaskPayload(rawPayload);
  if (!payload) return Effect.fail(turnFailure("Invalid Telegram payload"));
  const conversationId = payload.queueKey;

  const program = Effect.gen(function* () {
    const service = yield* TelegramTurnService;
    const turnSignal = yield* Effect.abortSignal;
    const envelopeStarted = performance.now();
    const keyResult = yield* settle(service.getEnvelopeKey(payload.updateId));
    if (!keyResult.ok) {
      logTiming("envelope-key", envelopeStarted, "error", payload.updateId);
      return yield* keyResult.error;
    }
    logTiming("envelope-key", envelopeStarted, "success", payload.updateId);
    if (keyResult.value == null) return;

    const opened = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve().then(() =>
          openTelegramEnvelope(
            payload.sealedEnvelope,
            keyResult.value!,
            payload.updateId,
            payload.queueKey
          )
        ),
      catch: (cause) => turnFailure("Invalid Telegram payload", cause),
    });
    const input = parseTelegramPlaintextPayload(opened);
    if (!input) return yield* turnFailure("Invalid Telegram payload");
    let locale = localeFrom(input.languageCode);

    let conversation: ExternalConversation | undefined;
    let promptText: string | undefined;
    if (input.callbackId && input.callbackData) {
      const action = parseConsentCallback(input.callbackData);
      const prompt = parsePromptCallback(input.callbackData);
      if (action === "decline") {
        yield* service.deleteConversation({
          channel: EXTERNAL_CHANNEL.telegram,
          conversationId,
        });
        yield* service.redactClaims(input.identityHash);
        yield* Effect.tryPromise({
          try: () =>
            answerCallbackBestEffort(
              input.callbackId!,
              COPY[locale].declined,
              service,
              turnSignal
            ),
          catch: (cause) =>
            turnFailure("Failed to answer Telegram callback", cause),
        });
        yield* Effect.tryPromise({
          try: () =>
            sendMessageBestEffort(
              input.chatId,
              { text: COPY[locale].declined },
              service,
              turnSignal
            ),
          catch: (cause) =>
            turnFailure("Failed to send Telegram message", cause),
        });
        return;
      }

      if (action === "accept") {
        conversation = yield* service.getConversation({
          channel: EXTERNAL_CHANNEL.telegram,
          conversationId,
        });
        locale = localeFrom(input.languageCode, conversation.metadata.locale);
        yield* Effect.tryPromise({
          try: () =>
            answerCallbackBestEffort(
              input.callbackId!,
              COPY[locale].legacyAccepted,
              service,
              turnSignal
            ),
          catch: (cause) =>
            turnFailure("Failed to answer Telegram callback", cause),
        });
        yield* dependencyEffect(
          () =>
            service.sendMessage(
              input.chatId,
              { text: COPY[locale].legacyAccepted },
              turnSignal
            ),
          "Failed to send Telegram message"
        );
        yield* service.markCompleted(payload.updateId, conversationId);
        return;
      }

      if (!prompt)
        return yield* turnFailure("Unknown Telegram prompt callback");
      yield* Effect.tryPromise({
        try: () =>
          answerCallbackBestEffort(
            input.callbackId!,
            input.rateLimited ? COPY[locale].rateLimited : undefined,
            service,
            turnSignal
          ),
        catch: (cause) =>
          turnFailure("Failed to answer Telegram callback", cause),
      });
      conversation = yield* service.getConversation({
        channel: EXTERNAL_CHANNEL.telegram,
        conversationId,
      });
      locale = localeFrom(input.languageCode, conversation.metadata.locale);
      if (input.rateLimited) {
        yield* dependencyEffect(
          () =>
            service.sendMessage(
              input.chatId,
              { text: COPY[locale].rateLimited },
              turnSignal
            ),
          "Failed to send Telegram message"
        );
        yield* service.markCompleted(payload.updateId, conversationId);
        return;
      }
      promptText = COPY[locale].promptQueries[prompt];
    }

    if (input.rateLimited) {
      yield* dependencyEffect(
        () =>
          service.sendMessage(
            input.chatId,
            { text: COPY[locale].rateLimited },
            turnSignal
          ),
        "Failed to send Telegram message"
      );
      yield* service.markCompleted(payload.updateId, conversationId);
      return;
    }

    const parsed = parseTelegramText(promptText ?? input.text ?? "");
    if (!parsed) {
      yield* dependencyEffect(
        () =>
          service.sendMessage(
            input.chatId,
            { text: COPY[locale].unsupported },
            turnSignal
          ),
        "Failed to send Telegram message"
      );
      yield* service.markCompleted(payload.updateId, conversationId);
      return;
    }

    if (parsed.kind === "command" && parsed.command === "delete") {
      yield* service.deleteConversation({
        channel: EXTERNAL_CHANNEL.telegram,
        conversationId,
      });
      yield* service.redactClaims(input.identityHash);
      yield* Effect.tryPromise({
        try: () =>
          sendMessageBestEffort(
            input.chatId,
            { text: COPY[locale].deleted },
            service,
            turnSignal
          ),
        catch: (cause) => turnFailure("Failed to send Telegram message", cause),
      });
      return;
    }

    conversation ??= yield* service.getConversation({
      channel: EXTERNAL_CHANNEL.telegram,
      conversationId,
    });
    locale = localeFrom(input.languageCode, conversation.metadata.locale);

    if (parsed.kind === "command") {
      if (parsed.command === "privacy") {
        yield* dependencyEffect(
          () =>
            service.sendMessage(
              input.chatId,
              {
                text: COPY[locale].privacy,
                replyMarkup: privacyKeyboard(locale),
              },
              turnSignal
            ),
          "Failed to send Telegram message"
        );
      } else if (parsed.command === "help") {
        yield* dependencyEffect(
          () =>
            service.sendMessage(
              input.chatId,
              { text: COPY[locale].help },
              turnSignal
            ),
          "Failed to send Telegram message"
        );
      } else if (parsed.command === "new") {
        yield* service.clearMessages({
          channel: EXTERNAL_CHANNEL.telegram,
          conversationId,
        });
        yield* service.updateMetadata({
          channel: EXTERNAL_CHANNEL.telegram,
          conversationId,
          metadataPatch: { locale },
        });
        yield* dependencyEffect(
          () =>
            service.sendMessage(
              input.chatId,
              { text: COPY[locale].fresh },
              turnSignal
            ),
          "Failed to send Telegram message"
        );
      } else {
        yield* dependencyEffect(
          () =>
            service.sendMessage(
              input.chatId,
              {
                text: `${COPY[locale].start}\n\n${PRIVACY_URL}`,
                replyMarkup: { remove_keyboard: true },
              },
              turnSignal
            ),
          "Failed to send Telegram message"
        );
      }
      yield* service.markCompleted(payload.updateId, conversationId);
      return;
    }

    const normalizedTurn = normalizeChatTurn(parsed.text, locale);
    locale = normalizedTurn.locale;
    const setupStarted = performance.now();
    const metadataEffect =
      conversation.metadata.locale !== locale
        ? service.updateMetadata({
            channel: EXTERNAL_CHANNEL.telegram,
            conversationId,
            metadataPatch: { locale },
          })
        : Effect.succeed(conversation);
    const messagesEffect = service.loadMessages({
      channel: EXTERNAL_CHANNEL.telegram,
      conversationId,
    });
    const [metadataResult, messagesResult] = yield* Effect.all(
      [settle(metadataEffect), settle(messagesEffect)],
      { concurrency: "unbounded" }
    );
    if (!metadataResult.ok) {
      logTiming("natural-turn-setup", setupStarted, "error", payload.updateId);
      return yield* metadataResult.error;
    }
    if (!messagesResult.ok) {
      logTiming("natural-turn-setup", setupStarted, "error", payload.updateId);
      return yield* messagesResult.error;
    }
    logTiming("natural-turn-setup", setupStarted, "success", payload.updateId);
    const messages = messagesResult.value;
    const assistantClientMessageId = `telegram:${payload.updateId}:assistant`;
    const existingCanonical = persistedCanonical(
      messages,
      assistantClientMessageId
    );
    if (existingCanonical) {
      const rendered = yield* Effect.tryPromise({
        try: () => Promise.resolve(service.render(existingCanonical, locale)),
        catch: (cause) =>
          turnFailure("Failed to render Telegram message", cause),
      });
      yield* dependencyEffect(
        () => service.sendMessage(input.chatId, rendered, turnSignal),
        "Failed to send Telegram message"
      );
      yield* service.markCompleted(payload.updateId, conversationId);
      return;
    }

    const typing = startTypingBestEffort(
      input.chatId,
      service,
      payload.updateId,
      turnSignal
    );
    const naturalProgram = Effect.gen(function* () {
      let draftsClosed = false;
      let draftChain = Promise.resolve();
      const progressDraftId = telegramDraftIdFromUpdateId(payload.updateId);
      const queueDraft = (
        text: string,
        phase: "initial-draft" | "found-draft"
      ) => {
        if (draftsClosed) return;
        draftChain = draftChain.then(() =>
          sendDraftBestEffort(
            input.chatId,
            progressDraftId,
            text,
            service,
            phase,
            payload.updateId,
            () => !draftsClosed,
            turnSignal
          )
        );
      };
      const userInsertStarted = performance.now();
      const userMessageEffect = service
        .insertMessage({
          channel: EXTERNAL_CHANNEL.telegram,
          conversationId,
          clientMessageId: `telegram:${payload.updateId}:user`,
          role: "user",
          content: normalizedTurn.originalQuery,
        })
        .pipe(
          Effect.tap((message) => {
            logTiming(
              "user-insert",
              userInsertStarted,
              "success",
              payload.updateId
            );
            return Effect.succeed(message);
          })
        );
      const agentStarted = performance.now();
      const agentInput = {
        requestId: `telegram:${payload.updateId}`,
        sessionId: conversationId,
        channel: "telegram" as const,
        userContext: { userId: null, isAuthenticated: false },
        text: normalizedTurn.originalQuery,
        locale,
        priorHints: hintsFromMessages(messages),
        lastSearch: lastSearchContextFromMessages(messages),
        recentMessages: buildAgentHistoryFromStoredMessages(
          messages,
          normalizedTurn.originalQuery
        ),
        onSearchStart: () => queueDraft(COPY[locale].draft, "initial-draft"),
        onTrustedSearchProgress: () =>
          queueDraft(COPY[locale].found, "found-draft"),
      };
      const agentEffect = service.runTurn(agentInput).pipe(
        Effect.tap((result) => {
          logTiming("agent", agentStarted, "success", payload.updateId);
          return Effect.succeed(result);
        })
      );
      const [userResult, agentResult] = yield* Effect.all(
        [settle(userMessageEffect), settle(agentEffect)],
        { concurrency: "unbounded" }
      );
      if (!userResult.ok) {
        yield* Effect.tryPromise({
          try: () => draftChain,
          catch: (cause) =>
            turnFailure("Failed to finish Telegram progress drafts", cause),
        });
        draftsClosed = true;
        return yield* userResult.error;
      }
      if (!agentResult.ok) {
        yield* Effect.tryPromise({
          try: () => draftChain,
          catch: (cause) =>
            turnFailure("Failed to finish Telegram progress drafts", cause),
        });
        draftsClosed = true;
        return yield* agentResult.error;
      }
      yield* Effect.tryPromise({
        try: () => draftChain,
        catch: (cause) =>
          turnFailure("Failed to finish Telegram progress drafts", cause),
      });
      draftsClosed = true;
      const persistSendStarted = performance.now();
      const replyLocale = agentResult.value.responseLocale ?? locale;
      if (replyLocale !== locale) {
        yield* service.updateMetadata({
          channel: EXTERNAL_CHANNEL.telegram,
          conversationId,
          metadataPatch: { locale: replyLocale },
        });
      }
      const rendered = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            service.render(agentResult.value.canonical, replyLocale)
          ),
        catch: (cause) =>
          turnFailure("Failed to render Telegram message", cause),
      });
      yield* service.insertMessage({
        channel: EXTERNAL_CHANNEL.telegram,
        conversationId,
        parentMessageId: userResult.value.id,
        clientMessageId: assistantClientMessageId,
        role: "assistant",
        content: agentResult.value.canonical.text,
        executionTrace: agentResult.value.executionTrace,
        attachedData: { canonical: agentResult.value.canonical },
      });
      yield* dependencyEffect(
        () => service.sendMessage(input.chatId, rendered, turnSignal),
        "Failed to send Telegram message"
      );
      logTiming(
        "persist-send",
        persistSendStarted,
        "success",
        payload.updateId
      );
      yield* service.markCompleted(payload.updateId, conversationId);
    });
    yield* Effect.ensuring(
      naturalProgram,
      Effect.sync(() => typing.stop())
    );
  });

  const handled = Effect.catchEager(program, (error) =>
    Effect.gen(function* () {
      const service = yield* TelegramTurnService;
      const errorCode =
        error.cause instanceof Error ? error.cause.name : error.name;
      yield* Effect.match(service.markFailed(payload.updateId, errorCode), {
        onFailure: () => undefined,
        onSuccess: () => undefined,
      });
      return yield* error;
    })
  );
  return Effect.scoped(handled);
}

/** Promise compatibility adapter for the Durable Object processor/tests. */
export function processTelegramTurn(
  rawPayload: TelegramTaskPayload,
  dependencies: TelegramTurnDependencies,
  signal?: AbortSignal
) {
  return Effect.runPromise(
    Effect.provide(
      processTelegramTurnEffect(rawPayload),
      telegramTurnLayer(dependencies)
    ),
    { signal }
  );
}
