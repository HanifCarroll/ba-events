import { Command, Query } from "@effect/ui";
import { Context, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { RpcClient } from "effect/rpc";

import type { EventWithVenue } from "#shared/lib/types.ts";

import { BaEventosRpc } from "../api/BaEventosRpc.ts";
import { SessionStatusQuery } from "./CatalogFeed.ts";

export const AuthErrorCodeSchema = Schema.Literals([
  "invalid_email",
  "magic_link_failed",
  "google_failed",
  "rate_limited",
  "display_name_failed",
  "delete_failed",
  "sign_out_failed",
  "saved_load_failed",
]);
export type AuthErrorCode = typeof AuthErrorCodeSchema.Type;

export class AuthActionError extends Schema.TaggedError<
  AuthActionError,
  { readonly brand: unique symbol }
>()("AuthActionError", {
  code: AuthErrorCodeSchema,
}) {}

export const AuthCommandResult = Schema.Union([
  Schema.TaggedStruct("AuthSucceeded", {}),
  Schema.TaggedStruct("AuthFailed", { code: AuthErrorCodeSchema }),
]);

export const DeleteAccountResult = Schema.Union([
  Schema.TaggedStruct("AccountDeleted", {}),
  Schema.TaggedStruct("AccountSignOutFailed", { code: AuthErrorCodeSchema }),
  Schema.TaggedStruct("AccountDeleteFailed", { code: AuthErrorCodeSchema }),
]);

export interface AuthFeedService {
  readonly sendMagicLink: (input: {
    readonly email: string;
    readonly locale: "es" | "en";
    readonly redirectTo?: string | undefined;
  }) => Effect.Effect<void, AuthActionError>;
  readonly signInWithGoogle: (input: {
    readonly redirectTo?: string | undefined;
  }) => Effect.Effect<string | null, AuthActionError>;
  readonly updateDisplayName: (input: {
    readonly displayName: string;
  }) => Effect.Effect<void, AuthActionError>;
  readonly deleteAccount: Effect.Effect<void, AuthActionError>;
  readonly signOut: Effect.Effect<void, AuthActionError>;
  readonly listSavedEvents: Effect.Effect<
    ReadonlyArray<EventWithVenue>,
    AuthActionError
  >;
}

const classifyAuthErrorCode = (
  status: number,
  body: unknown,
  fallbackCode: AuthErrorCode
): AuthErrorCode => {
  if (status === 429) return "rate_limited";
  if (typeof body === "object" && body !== null) {
    const rawCode =
      "code" in body && typeof (body as { code?: unknown }).code === "string"
        ? (body as { code: string }).code.toLowerCase()
        : "";
    const rawMessage =
      "message" in body &&
      typeof (body as { message?: unknown }).message === "string"
        ? (body as { message: string }).message.toLowerCase()
        : "";
    if (rawCode.includes("rate_limit") || rawCode.includes("too_many")) {
      return "rate_limited";
    }
    if (
      status === 400 &&
      (rawCode.includes("invalid_email") ||
        rawMessage.includes("invalid email"))
    ) {
      return "invalid_email";
    }
  }
  return fallbackCode;
};

export class AuthFeed extends Context.Service<AuthFeed, AuthFeedService>()(
  "@baeventos/AuthFeed"
) {
  static readonly sampleService: AuthFeedService = AuthFeed.of({
    sendMagicLink: Effect.fn("AuthFeed.sample.sendMagicLink")(
      () => Effect.void
    ),
    signInWithGoogle: Effect.fn("AuthFeed.sample.signInWithGoogle")(() =>
      Effect.succeed(null)
    ),
    updateDisplayName: Effect.fn("AuthFeed.sample.updateDisplayName")(
      () => Effect.void
    ),
    deleteAccount: Effect.void,
    signOut: Effect.void,
    listSavedEvents: Effect.succeed([]),
  });

  static readonly layerSample: Layer.Layer<AuthFeed> = Layer.succeed(
    AuthFeed,
    AuthFeed.sampleService
  );

  static readonly layerTest = (
    overrides: Partial<AuthFeedService> = {}
  ): Layer.Layer<AuthFeed> =>
    Layer.succeed(
      AuthFeed,
      AuthFeed.of({ ...AuthFeed.sampleService, ...overrides })
    );

  static readonly layerHttp: Layer.Layer<
    AuthFeed,
    never,
    HttpClient.HttpClient | RpcClient.Protocol
  > = Layer.effect(
    AuthFeed,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const rpc = yield* RpcClient.make(BaEventosRpc);

      const postAuth = <A>(
        path: string,
        payload: unknown,
        fallbackCode: AuthErrorCode
      ): Effect.Effect<A, AuthActionError> =>
        client
          .execute(
            HttpClientRequest.post(`/api/auth${path}`).pipe(
              HttpClientRequest.bodyJsonUnsafe(payload)
            )
          )
          .pipe(
            Effect.mapError(() => new AuthActionError({ code: fallbackCode })),
            Effect.flatMap((response) =>
              Effect.gen(function* () {
                const data = yield* response.json.pipe(
                  Effect.orElseSucceed(() => null)
                );
                if (response.status >= 200 && response.status < 300) {
                  return data as A;
                }
                return yield* new AuthActionError({
                  code: classifyAuthErrorCode(
                    response.status,
                    data,
                    fallbackCode
                  ),
                });
              })
            )
          );

      return AuthFeed.of({
        sendMagicLink: Effect.fn("AuthFeed.sendMagicLink")(
          ({
            email,
            locale,
            redirectTo,
          }: Parameters<AuthFeedService["sendMagicLink"]>[0]) =>
            postAuth<unknown>(
              "/sign-in/magic-link",
              {
                email: email.trim().toLowerCase(),
                callbackURL: redirectTo || "/",
                errorCallbackURL: "/auth/callback",
                metadata: { locale },
              },
              "magic_link_failed"
            ).pipe(Effect.asVoid)
        ),

        signInWithGoogle: Effect.fn("AuthFeed.signInWithGoogle")(
          ({
            redirectTo,
          }: Parameters<AuthFeedService["signInWithGoogle"]>[0]) =>
            postAuth<{ url?: string }>(
              "/sign-in/social",
              {
                provider: "google",
                callbackURL: redirectTo || "/",
                errorCallbackURL: "/auth/callback",
              },
              "google_failed"
            ).pipe(
              Effect.tap((data) =>
                Effect.sync(() => {
                  if (typeof window !== "undefined" && data?.url) {
                    window.location.assign(data.url);
                  }
                })
              ),
              Effect.map((data) => data?.url ?? null)
            )
        ),

        updateDisplayName: Effect.fn("AuthFeed.updateDisplayName")(
          ({
            displayName,
          }: Parameters<AuthFeedService["updateDisplayName"]>[0]) =>
            rpc.updateDisplayName({ displayName }).pipe(
              Effect.mapError(
                () => new AuthActionError({ code: "display_name_failed" })
              ),
              Effect.asVoid
            )
        ),

        deleteAccount: rpc.deleteAccount({}).pipe(
          Effect.mapError(() => new AuthActionError({ code: "delete_failed" })),
          Effect.asVoid
        ),

        signOut: postAuth("/sign-out", {}, "sign_out_failed").pipe(
          Effect.asVoid
        ),

        listSavedEvents: client
          .execute(HttpClientRequest.get("/api/saved"))
          .pipe(
            Effect.mapError(
              () => new AuthActionError({ code: "saved_load_failed" })
            ),
            Effect.flatMap((res) =>
              res.status >= 200 && res.status < 300
                ? res.json.pipe(
                    Effect.map((raw) => {
                      const data = raw as {
                        readonly richEvents?: ReadonlyArray<EventWithVenue>;
                      };
                      return data?.richEvents ?? [];
                    }),
                    Effect.mapError(
                      () => new AuthActionError({ code: "saved_load_failed" })
                    )
                  )
                : Effect.fail(
                    new AuthActionError({ code: "saved_load_failed" })
                  )
            )
          ),
      });
    })
  );
}

export class SavedEventsQuery extends Query.Service<SavedEventsQuery>()(
  "ba-events/SavedEvents",
  {
    args: { userId: Schema.String },
    success: Schema.Array(Schema.Unknown),
    error: AuthActionError,
    staleTime: "30 seconds",
  }
) {
  static readonly layer = this.toLayer(
    AuthFeed.useSync(
      (feed) => () =>
        feed.listSavedEvents as Effect.Effect<
          ReadonlyArray<unknown>,
          AuthActionError
        >
    )
  );
}

export class SendMagicLinkCommand extends Command.Service<SendMagicLinkCommand>()(
  "ba-events/SendMagicLink",
  {
    args: {
      email: Schema.String,
      locale: Schema.Literals(["es", "en"]),
      redirectTo: Schema.optional(Schema.String),
    },
    success: AuthCommandResult,
  }
) {
  static readonly layer = this.toLayer(
    AuthFeed.useSync(
      (feed) => (args) =>
        feed.sendMagicLink(args).pipe(
          Effect.match({
            onSuccess: () => ({ _tag: "AuthSucceeded" as const }),
            onFailure: (error) => ({
              _tag: "AuthFailed" as const,
              code: error.code,
            }),
          })
        )
    )
  );
}

export class SignInWithGoogleCommand extends Command.Service<SignInWithGoogleCommand>()(
  "ba-events/SignInWithGoogle",
  {
    args: {
      redirectTo: Schema.optional(Schema.String),
    },
    success: AuthCommandResult,
  }
) {
  static readonly layer = this.toLayer(
    AuthFeed.useSync(
      (feed) => (args) =>
        feed.signInWithGoogle(args).pipe(
          Effect.match({
            onSuccess: () => ({ _tag: "AuthSucceeded" as const }),
            onFailure: (error) => ({
              _tag: "AuthFailed" as const,
              code: error.code,
            }),
          })
        )
    )
  );
}

export class UpdateDisplayNameCommand extends Command.Service<UpdateDisplayNameCommand>()(
  "ba-events/UpdateDisplayName",
  {
    args: { displayName: Schema.String },
    success: AuthCommandResult,
  }
) {
  static readonly layer = this.toLayer(
    AuthFeed.useSync(
      (feed) => (args) =>
        feed.updateDisplayName(args).pipe(
          Effect.tap(() => SessionStatusQuery.invalidate()),
          Effect.match({
            onSuccess: () => ({ _tag: "AuthSucceeded" as const }),
            onFailure: (error) => ({
              _tag: "AuthFailed" as const,
              code: error.code,
            }),
          })
        )
    )
  );
}

export class DeleteAccountCommand extends Command.Service<DeleteAccountCommand>()(
  "ba-events/DeleteAccount",
  {
    args: { retrySignOutOnly: Schema.Boolean },
    success: DeleteAccountResult,
  }
) {
  static readonly layer = this.toLayer(
    AuthFeed.useSync(
      (feed) =>
        ({ retrySignOutOnly }) =>
          (retrySignOutOnly ? Effect.void : feed.deleteAccount).pipe(
            Effect.matchEffect({
              onFailure: (error) =>
                Effect.succeed({
                  _tag: "AccountDeleteFailed" as const,
                  code: error.code,
                }),
              onSuccess: () =>
                feed.signOut.pipe(
                  Effect.tap(() => SessionStatusQuery.invalidate()),
                  Effect.match({
                    onSuccess: () => ({ _tag: "AccountDeleted" as const }),
                    onFailure: (error) => ({
                      _tag: "AccountSignOutFailed" as const,
                      code: error.code,
                    }),
                  })
                ),
            })
          )
    )
  );
}

export class RefreshSavedEventsCommand extends Command.Service<RefreshSavedEventsCommand>()(
  "ba-events/RefreshSavedEvents",
  {
    args: {},
    success: Schema.Boolean,
  }
) {
  static readonly layer = this.toLayer(() =>
    SavedEventsQuery.invalidate().pipe(Effect.as(true))
  );
}

export const AuthLayer = Layer.mergeAll(
  SavedEventsQuery.layer,
  RefreshSavedEventsCommand.layer,
  SendMagicLinkCommand.layer,
  SignInWithGoogleCommand.layer,
  UpdateDisplayNameCommand.layer,
  DeleteAccountCommand.layer
);
