import { Context, Effect, Layer, Schema } from "effect";

import {
  DELIVERY_PATH,
  deliveryBindingUrl,
  deliveryObjectName,
  encodeCheckpoint,
  parseCheckpoint,
  type ChatDeliveryNamespace,
  type DeliveryIdentity,
  type RecoveryCheckpoint,
} from "#features/chat/lib/delivery-protocol.ts";

export class ChatDeliveryClientError extends Schema.TaggedError<
  ChatDeliveryClientError,
  { readonly brand: unique symbol }
>()("ChatDeliveryClientError", {
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface ChatDeliveryClientInterface {
  readonly forward: (input: {
    readonly url: URL;
    readonly headers: Headers;
    readonly identity: DeliveryIdentity;
    readonly action: "start" | "stream" | "stop";
    readonly body?: string;
  }) => Effect.Effect<Response, ChatDeliveryClientError>;
  readonly beginCommit: (
    identity: DeliveryIdentity,
    headers: Headers
  ) => Effect.Effect<void, ChatDeliveryClientError>;
  readonly saveCheckpoint: (
    identity: DeliveryIdentity,
    headers: Headers,
    checkpoint: RecoveryCheckpoint
  ) => Effect.Effect<void, ChatDeliveryClientError>;
  readonly getCheckpoint: (
    identity: DeliveryIdentity,
    headers: Headers
  ) => Effect.Effect<RecoveryCheckpoint | null, ChatDeliveryClientError>;
}

export class ChatDeliveryClient extends Context.Service<
  ChatDeliveryClient,
  ChatDeliveryClientInterface
>()("@baeventos/ChatDeliveryClient") {
  static layer = (
    binding: ChatDeliveryNamespace | undefined
  ): Layer.Layer<ChatDeliveryClient> =>
    Layer.succeed(
      ChatDeliveryClient,
      ChatDeliveryClient.of({
        forward: Effect.fn("ChatDeliveryClient.forward")(function* ({
          url,
          headers,
          identity,
          action,
          body,
        }) {
          if (!binding) {
            return new Response("Chat delivery is unavailable", {
              status: 503,
            });
          }
          const targetUrl = new URL(url);
          targetUrl.pathname = DELIVERY_PATH[action];
          return yield* Effect.tryPromise({
            try: () =>
              binding
                .get(binding.idFromName(deliveryObjectName(identity)))
                .fetch(
                  new Request(targetUrl, {
                    method: action === "stream" ? "GET" : "POST",
                    headers,
                    ...(body !== undefined ? { body } : {}),
                  })
                ),
            catch: (cause) =>
              new ChatDeliveryClientError({
                operation: "ChatDeliveryClient.forward",
                message: cause instanceof Error ? cause.message : String(cause),
                cause,
              }),
          });
        }),
        beginCommit: Effect.fn("ChatDeliveryClient.beginCommit")(
          function* (identity, headers) {
            if (!binding) {
              return yield* new ChatDeliveryClientError({
                operation: "ChatDeliveryClient.beginCommit",
                message: "Chat delivery is unavailable",
              });
            }
            const response = yield* Effect.tryPromise({
              try: () =>
                binding
                  .get(binding.idFromName(deliveryObjectName(identity)))
                  .fetch(
                    new Request(deliveryBindingUrl("commit"), {
                      method: "POST",
                      headers,
                    })
                  ),
              catch: (cause) =>
                new ChatDeliveryClientError({
                  operation: "ChatDeliveryClient.beginCommit",
                  message:
                    cause instanceof Error ? cause.message : String(cause),
                  cause,
                }),
            });
            if (!response.ok) {
              return yield* new ChatDeliveryClientError({
                operation: "ChatDeliveryClient.beginCommit",
                message: "Chat turn stopped or superseded",
              });
            }
          }
        ),
        saveCheckpoint: Effect.fn("ChatDeliveryClient.saveCheckpoint")(
          function* (identity, headers, checkpoint) {
            if (!binding) {
              return yield* new ChatDeliveryClientError({
                operation: "ChatDeliveryClient.saveCheckpoint",
                message: "Chat delivery is unavailable",
              });
            }
            const response = yield* Effect.tryPromise({
              try: () =>
                binding
                  .get(binding.idFromName(deliveryObjectName(identity)))
                  .fetch(
                    new Request(deliveryBindingUrl("checkpoint"), {
                      method: "POST",
                      headers,
                      body: encodeCheckpoint(checkpoint),
                    })
                  ),
              catch: (cause) =>
                new ChatDeliveryClientError({
                  operation: "ChatDeliveryClient.saveCheckpoint",
                  message:
                    cause instanceof Error ? cause.message : String(cause),
                  cause,
                }),
            });
            if (!response.ok) {
              return yield* new ChatDeliveryClientError({
                operation: "ChatDeliveryClient.saveCheckpoint",
                message: "Chat response checkpoint rejected",
              });
            }
          }
        ),
        getCheckpoint: Effect.fn("ChatDeliveryClient.getCheckpoint")(
          function* (identity, headers) {
            if (!binding) {
              return yield* new ChatDeliveryClientError({
                operation: "ChatDeliveryClient.getCheckpoint",
                message: "Chat delivery is unavailable",
              });
            }
            const response = yield* Effect.tryPromise({
              try: () =>
                binding
                  .get(binding.idFromName(deliveryObjectName(identity)))
                  .fetch(
                    new Request(deliveryBindingUrl("checkpoint"), {
                      method: "GET",
                      headers,
                    })
                  ),
              catch: (cause) =>
                new ChatDeliveryClientError({
                  operation: "ChatDeliveryClient.getCheckpoint",
                  message:
                    cause instanceof Error ? cause.message : String(cause),
                  cause,
                }),
            });
            if (!response.ok) {
              return yield* new ChatDeliveryClientError({
                operation: "ChatDeliveryClient.getCheckpoint",
                message: "Chat response checkpoint unavailable",
              });
            }
            const input = yield* Effect.tryPromise({
              try: () => response.json() as Promise<unknown>,
              catch: (cause) =>
                new ChatDeliveryClientError({
                  operation: "ChatDeliveryClient.getCheckpoint",
                  message:
                    cause instanceof Error ? cause.message : String(cause),
                  cause,
                }),
            });
            if (input === null) return null;
            const checkpoint = parseCheckpoint(input);
            if (!checkpoint) {
              return yield* new ChatDeliveryClientError({
                operation: "ChatDeliveryClient.getCheckpoint",
                message: "Invalid chat response checkpoint",
              });
            }
            return checkpoint;
          }
        ),
      })
    );

  static testLayer = (
    overrides?: Partial<ChatDeliveryClientInterface>
  ): Layer.Layer<ChatDeliveryClient> => {
    let checkpoint: RecoveryCheckpoint | null = null;
    return Layer.succeed(
      ChatDeliveryClient,
      ChatDeliveryClient.of({
        forward: Effect.fn("ChatDeliveryClient.forward")(() =>
          Effect.succeed(new Response(null, { status: 204 }))
        ),
        beginCommit: Effect.fn("ChatDeliveryClient.beginCommit")(
          () => Effect.void
        ),
        saveCheckpoint: Effect.fn("ChatDeliveryClient.saveCheckpoint")(
          (_id, _headers, value) =>
            Effect.sync(() => {
              checkpoint = value;
            })
        ),
        getCheckpoint: Effect.fn("ChatDeliveryClient.getCheckpoint")(() =>
          Effect.sync(() => checkpoint)
        ),
        ...overrides,
      })
    );
  };
}
