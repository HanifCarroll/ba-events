/* oxlint-disable effecttsgo/unstable-api-usage -- uses effect/http HttpClient */
import { Context, Effect, Layer, Schema } from "effect";

import { fetchFromHttpClient, HttpClient } from "#shared/lib/effect/http.ts";

import {
  createTelegramClient,
  TelegramApiError,
  type TelegramReplyMarkup,
} from "./client.ts";

export class TelegramClientEffectError extends Schema.TaggedError<
  TelegramClientEffectError,
  { readonly brand: unique symbol }
>()("TelegramClientEffectError", {
  operation: Schema.String,
  message: Schema.String,
  retryAfter: Schema.optional(Schema.Finite),
  errorCode: Schema.optional(Schema.Finite),
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface TelegramBotClientInterface {
  readonly sendMessage: (
    chatId: string | number,
    text: string,
    replyMarkup?: TelegramReplyMarkup,
    signal?: AbortSignal
  ) => Effect.Effect<unknown, TelegramClientEffectError>;
  readonly sendMessageDraft: (
    chatId: string | number,
    draftId: number,
    text: string,
    signal?: AbortSignal
  ) => Effect.Effect<unknown, TelegramClientEffectError>;
  readonly sendChatAction: (
    chatId: string | number,
    action: "typing",
    signal?: AbortSignal
  ) => Effect.Effect<unknown, TelegramClientEffectError>;
  readonly answerCallbackQuery: (
    callbackQueryId: string,
    text?: string,
    signal?: AbortSignal
  ) => Effect.Effect<unknown, TelegramClientEffectError>;
  readonly getWebhookInfo: Effect.Effect<unknown, TelegramClientEffectError>;
}

function wrapTelegram<A>(
  operation: string,
  run: (signal: AbortSignal) => Promise<A>,
  externalSignal?: AbortSignal
): Effect.Effect<A, TelegramClientEffectError> {
  return Effect.tryPromise({
    try: (fiberSignal) =>
      run(
        externalSignal
          ? AbortSignal.any([fiberSignal, externalSignal])
          : fiberSignal
      ),
    catch: (cause) =>
      new TelegramClientEffectError({
        operation,
        message: cause instanceof Error ? cause.message : String(cause),
        retryAfter:
          cause instanceof TelegramApiError ? cause.retryAfter : undefined,
        errorCode:
          cause instanceof TelegramApiError ? cause.errorCode : undefined,
        cause,
      }),
  });
}

export class TelegramBotClient extends Context.Service<
  TelegramBotClient,
  TelegramBotClientInterface
>()("@baeventos/TelegramBotClient") {
  static layer = (
    token: string,
    timeoutMs = 10_000
  ): Layer.Layer<TelegramBotClient, never, HttpClient.HttpClient> =>
    Layer.effect(
      TelegramBotClient,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient;
        const getClient = () => {
          if (!token) {
            throw new TelegramApiError("Telegram bot token is required");
          }
          return createTelegramClient({
            token,
            fetch: fetchFromHttpClient(http),
            timeoutMs,
          });
        };
        return TelegramBotClient.of({
          sendMessage: Effect.fn("TelegramBotClient.sendMessage")(
            (chatId, text, replyMarkup, signal) =>
              wrapTelegram(
                "sendMessage",
                (s) =>
                  getClient().sendMessage(String(chatId), text, replyMarkup, s),
                signal
              )
          ),
          sendMessageDraft: Effect.fn("TelegramBotClient.sendMessageDraft")(
            (chatId, draftId, text, signal) =>
              wrapTelegram(
                "sendMessageDraft",
                (s) =>
                  getClient().sendMessageDraft(
                    String(chatId),
                    draftId,
                    text,
                    s
                  ),
                signal
              )
          ),
          sendChatAction: Effect.fn("TelegramBotClient.sendChatAction")(
            (chatId, action, signal) =>
              wrapTelegram(
                "sendChatAction",
                (s) => getClient().sendChatAction(String(chatId), action, s),
                signal
              )
          ),
          answerCallbackQuery: Effect.fn(
            "TelegramBotClient.answerCallbackQuery"
          )((callbackQueryId, text, signal) =>
            wrapTelegram(
              "answerCallbackQuery",
              (s) => getClient().answerCallbackQuery(callbackQueryId, text, s),
              signal
            )
          ),
          getWebhookInfo: wrapTelegram("getWebhookInfo", () =>
            getClient().getWebhookInfo()
          ),
        });
      })
    );

  static testLayer = (
    overrides?: Partial<TelegramBotClientInterface>
  ): Layer.Layer<TelegramBotClient> =>
    Layer.succeed(
      TelegramBotClient,
      TelegramBotClient.of({
        sendMessage: Effect.fn("TelegramBotClient.sendMessage")(() =>
          Effect.succeed({ message_id: 1 })
        ),
        sendMessageDraft: Effect.fn("TelegramBotClient.sendMessageDraft")(
          () => Effect.void
        ),
        sendChatAction: Effect.fn("TelegramBotClient.sendChatAction")(
          () => Effect.void
        ),
        answerCallbackQuery: Effect.fn("TelegramBotClient.answerCallbackQuery")(
          () => Effect.void
        ),
        getWebhookInfo: Effect.succeed({
          url: "https://example.test/api/telegram",
          pending_update_count: 0,
        }),
        ...overrides,
      })
    );
}
