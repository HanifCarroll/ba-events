import { Clock, Effect, Layer } from "effect";

import { createTelegramClient } from "#features/telegram/client.ts";
import { TelegramBotClient } from "#features/telegram/effect-client.ts";
import { runTelegramHealthCheckEffect } from "#features/telegram/health.ts";
import { purgeTelegramRetentionEffect } from "#features/telegram/retention.ts";
import {
  defaultTelegramTurnDependencies,
  processTelegramTurnEffect,
  telegramTurnLayer,
  type TelegramTurnError,
} from "#features/telegram/turn.ts";
import { isReadOnly } from "#shared/lib/db/read-only.ts";
import {
  requireRequestD1,
  withRequestBindings,
} from "#shared/lib/db/request-bindings.server.ts";
import { DoContext, type DoStateLike } from "#shared/runtime/do-runtime.ts";
import {
  makeRequestLayer,
  type WorkerServices,
} from "#shared/runtime/worker-runtime.ts";

import {
  boundedBackoffMs,
  handleTelegramFetch,
  TELEGRAM_UPDATE_ID_RE,
  TelegramInboxCore,
  TelegramInboxProcessorError,
  TelegramInboxStorageError,
  type DurableObjectStateLike,
  type Env,
  type ExecutionContextLike,
  type InboxItem,
  type InboxProcessor,
  type ScheduledControllerLike,
} from "./inbox.ts";

export {
  boundedBackoffMs,
  TELEGRAM_UPDATE_ID_RE,
  TelegramInboxProcessorError,
  TelegramInboxStorageError,
  type Env,
  type InboxItem,
};

export type TelegramInboxServices =
  | DoContext
  | WorkerServices
  | TelegramBotClient;

/**
 * Builds the full Effect layer for a TelegramInbox Durable Object instance.
 */
export function createTelegramInboxLayer(
  state: DurableObjectStateLike,
  env: Partial<Env> = {}
): Layer.Layer<TelegramInboxServices> {
  const requestLayer = Layer.provideMerge(
    TelegramBotClient.layer(env.TELEGRAM_BOT_TOKEN ?? ""),
    makeRequestLayer(env)
  );
  return Layer.merge(DoContext.layer(state, env), requestLayer);
}

const processItemEffect = Effect.fn("TelegramInbox.processItem")(function* (
  item: InboxItem
) {
  const telegram = yield* TelegramBotClient;
  const ctx = yield* Effect.context<TelegramBotClient>();
  const runWith = Effect.runPromiseWith(ctx);
  yield* processTelegramTurnEffect(item.payload).pipe(
    Effect.provide(
      telegramTurnLayer({
        ...defaultTelegramTurnDependencies,
        sendMessage: (chatId, message, signal) =>
          runWith(
            telegram.sendMessage(
              chatId,
              message.text,
              message.replyMarkup,
              signal
            )
          ),
        sendTyping: (chatId, signal) =>
          runWith(telegram.sendChatAction(chatId, "typing", signal)),
        sendDraft: (chatId, draftId, text, signal) =>
          runWith(telegram.sendMessageDraft(chatId, draftId, text, signal)),
        answerCallback: (callbackId, text, signal) =>
          runWith(telegram.answerCallbackQuery(callbackId, text, signal)),
      })
    )
  );
});

export class TelegramInbox extends TelegramInboxCore<
  TelegramInboxServices,
  TelegramTurnError
> {
  constructor(
    state: DurableObjectStateLike,
    env: Env,
    processor?: InboxProcessor,
    buildLayer: (
      doState: DoStateLike,
      doEnv: Env
    ) => Layer.Layer<TelegramInboxServices> = createTelegramInboxLayer
  ) {
    super(state, env, processor, buildLayer, processItemEffect);
  }
}

export default {
  fetch: handleTelegramFetch,
  async scheduled(
    controller: ScheduledControllerLike,
    env: Env,
    _ctx: ExecutionContextLike
  ): Promise<void> {
    if (isReadOnly(env)) return;
    await withRequestBindings(env, () => {
      const store = requireRequestD1();
      const requestLayer = makeRequestLayer(env);
      return controller.cron === "0 * * * *"
        ? Effect.runPromise(
            Effect.gen(function* () {
              const client = createTelegramClient({
                token: env.TELEGRAM_BOT_TOKEN,
              });
              const now = yield* Clock.currentTimeMillis;
              yield* runTelegramHealthCheckEffect(client, store, new Date(now));
            }).pipe(Effect.provide(requestLayer))
          )
        : Effect.runPromise(
            purgeTelegramRetentionEffect(store).pipe(
              Effect.provide(requestLayer)
            )
          );
    });
  },
};
