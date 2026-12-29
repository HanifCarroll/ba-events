import { Effect, Layer, Stream } from "effect";

import type { EventWithVenue } from "#shared/lib/types.ts";

import type { DiscoveryAgendaPayload } from "../api/BaEventosApi.ts";
import { AuthActionError, AuthFeed } from "../services/AuthClient.ts";
import {
  CatalogFeed,
  CatalogNotFoundError,
  CatalogUnavailableError,
  FeedbackFailedError,
  SavedMutationError,
  type CatalogFeedService,
} from "../services/CatalogFeed.ts";
import {
  ChatBackend,
  ChatBackendError,
  type ChatBackendService,
} from "../services/ChatRuntime.ts";
import type { BaEventosBackendService, SessionActor } from "./backend-types.ts";
import { readEventForResponse } from "./event-response.ts";

export function makeRequestCatalogFeedLayer(
  backend: BaEventosBackendService,
  options: {
    readonly request: Request;
    readonly locale: "es" | "en";
    readonly session: SessionActor | null;
    readonly onNotFound?: () => void;
    readonly onUnavailable?: () => void;
    readonly onEventRead?: (status: 200 | 404 | 503) => void;
  }
): Layer.Layer<CatalogFeed> {
  return Layer.succeed(
    CatalogFeed,
    CatalogFeed.of({
      happeningSoon: backend.getHappeningSoon.pipe(
        Effect.tapError(() => Effect.sync(() => options.onUnavailable?.()))
      ),
      getHomeAgenda: Effect.fn("RequestCatalogFeed.getHomeAgenda")(
        (args: Parameters<CatalogFeedService["getHomeAgenda"]>[0]) =>
          backend.getHomeAgenda(args)
      ),
      getDiscoveryAgenda: Effect.fn("RequestCatalogFeed.getDiscoveryAgenda")(
        (args: Parameters<CatalogFeedService["getDiscoveryAgenda"]>[0]) =>
          backend.getDiscoveryAgenda(args).pipe(
            Effect.tapError(() => Effect.sync(() => options.onUnavailable?.())),
            Effect.filterOrFail(
              (data): data is DiscoveryAgendaPayload => data !== null,
              () => {
                options.onNotFound?.();
                return new CatalogNotFoundError({ message: "Not found" });
              }
            )
          )
      ),
      getBarrioIndex: Effect.fn("RequestCatalogFeed.getBarrioIndex")(
        (args: Parameters<CatalogFeedService["getBarrioIndex"]>[0]) =>
          backend.getBarrioIndex(args)
      ),
      getVenueIndex: Effect.fn("RequestCatalogFeed.getVenueIndex")(
        (args: Parameters<CatalogFeedService["getVenueIndex"]>[0]) =>
          backend.getVenueIndex(args)
      ),
      getAboutPage: Effect.fn("RequestCatalogFeed.getAboutPage")(
        (args: Parameters<CatalogFeedService["getAboutPage"]>[0]) =>
          backend
            .getAboutPage(args)
            .pipe(
              Effect.tapError(() =>
                Effect.sync(() => options.onUnavailable?.())
              )
            )
      ),
      getEventDetail: Effect.fn("RequestCatalogFeed.getEventDetail")(
        ({ id }: Parameters<CatalogFeedService["getEventDetail"]>[0]) =>
          readEventForResponse(
            () => backend.getFullEventDetail(id),
            "page"
          ).pipe(
            Effect.tap(() => Effect.sync(() => options.onEventRead?.(200))),
            Effect.mapError((error) => {
              if (error._tag === "PublicEventNotFound") {
                options.onEventRead?.(404);
                return new CatalogNotFoundError({ message: "Event not found" });
              }
              options.onEventRead?.(503);
              return error;
            })
          )
      ),
      getSession: Effect.succeed(options.session),
      getLocale: Effect.succeed(options.locale),
      isEventSaved: Effect.fn("RequestCatalogFeed.isEventSaved")(
        ({
          eventId,
          userId,
        }: Parameters<CatalogFeedService["isEventSaved"]>[0]) =>
          backend.listSaved({ userId, ids: [eventId] }).pipe(
            Effect.map((res) => (res.savedIds ?? []).includes(eventId)),
            Effect.mapError(
              () =>
                new CatalogUnavailableError({
                  message: "Unable to read saved status",
                })
            )
          )
      ),
      setEventSaved: Effect.fn("RequestCatalogFeed.setEventSaved")(
        ({
          eventId,
          userId,
          saved,
        }: Parameters<CatalogFeedService["setEventSaved"]>[0]) =>
          saved
            ? backend
                .saveEvent(userId, eventId)
                .pipe(
                  Effect.flatMap((outcome) =>
                    outcome === "event_not_found"
                      ? Effect.fail(
                          new SavedMutationError({ message: "Event not found" })
                        )
                      : Effect.succeed(true)
                  )
                )
            : backend.unsaveEvent(userId, eventId).pipe(Effect.as(false))
      ),
      reportEventIssue: Effect.fn("RequestCatalogFeed.reportEventIssue")(
        ({
          eventId,
          ...payload
        }: Parameters<CatalogFeedService["reportEventIssue"]>[0]) =>
          backend
            .reportEventIssue({
              eventId,
              ip:
                options.request.headers.get("cf-connecting-ip") ?? "127.0.0.1",
              payload,
            })
            .pipe(
              Effect.flatMap((outcome) =>
                outcome.status === 200
                  ? Effect.void
                  : Effect.fail(
                      new FeedbackFailedError({ message: outcome.error })
                    )
              )
            )
      ),
      submitFeedback: Effect.fn("RequestCatalogFeed.submitFeedback")(
        ({ message }: Parameters<CatalogFeedService["submitFeedback"]>[0]) =>
          backend
            .submitFeedback({
              ip:
                options.request.headers.get("cf-connecting-ip") ?? "127.0.0.1",
              userId: options.session?.id ?? null,
              message,
            })
            .pipe(
              Effect.flatMap((status) =>
                status === "ok"
                  ? Effect.void
                  : Effect.fail(
                      new FeedbackFailedError({
                        message: "Feedback submission failed",
                      })
                    )
              )
            )
      ),
      subscribeNewsletter: Effect.fn("RequestCatalogFeed.subscribeNewsletter")(
        (payload: Parameters<CatalogFeedService["subscribeNewsletter"]>[0]) =>
          backend
            .subscribeNewsletter({
              ip:
                options.request.headers.get("cf-connecting-ip") ?? "127.0.0.1",
              origin: new URL(options.request.url).origin,
              payload,
            })
            .pipe(
              Effect.flatMap((outcome) =>
                outcome.status === 200
                  ? Effect.void
                  : Effect.fail(
                      new FeedbackFailedError({
                        message:
                          outcome.status === 429
                            ? "rate_limited"
                            : outcome.status === 400
                              ? "invalid_email"
                              : outcome.error,
                      })
                    )
              )
            )
      ),
      confirmNewsletter: Effect.fn("RequestCatalogFeed.confirmNewsletter")(
        ({ token }: Parameters<CatalogFeedService["confirmNewsletter"]>[0]) =>
          backend.confirmNewsletter({ token }).pipe(
            Effect.flatMap((outcome) =>
              outcome.status === 200
                ? Effect.succeed(outcome.body)
                : Effect.fail(
                    new FeedbackFailedError({
                      message:
                        outcome.status === 400 || outcome.status === 404
                          ? "invalid_token"
                          : "temporary_error",
                    })
                  )
            )
          )
      ),
      updateNewsletterPreferences: Effect.fn(
        "RequestCatalogFeed.updateNewsletterPreferences"
      )(
        (
          payload: Parameters<
            CatalogFeedService["updateNewsletterPreferences"]
          >[0]
        ) =>
          backend
            .updateNewsletterPreferences({ payload })
            .pipe(
              Effect.flatMap((outcome) =>
                outcome.status === 200
                  ? Effect.succeed(outcome.body)
                  : Effect.fail(
                      new FeedbackFailedError({ message: outcome.error })
                    )
              )
            )
      ),
      signOut: backend.signOut(options.request).pipe(Effect.asVoid),
      updateLocalePreference: Effect.fn(
        "RequestCatalogFeed.updateLocalePreference"
      )(
        ({
          locale,
        }: Parameters<CatalogFeedService["updateLocalePreference"]>[0]) =>
          options.session
            ? backend
                .updateLocale(options.session.id, locale)
                .pipe(Effect.asVoid)
            : Effect.void
      ),
    })
  );
}

export function makeRequestAuthFeedLayer(
  backend: BaEventosBackendService,
  session: SessionActor | null
): Layer.Layer<AuthFeed> {
  if (!session) return AuthFeed.layerSample;
  return Layer.succeed(
    AuthFeed,
    AuthFeed.of({
      sendMagicLink: Effect.fn("RequestAuthFeed.sendMagicLink")(() =>
        Effect.fail(new AuthActionError({ code: "magic_link_failed" }))
      ),
      signInWithGoogle: Effect.fn("RequestAuthFeed.signInWithGoogle")(() =>
        Effect.fail(new AuthActionError({ code: "google_failed" }))
      ),
      updateDisplayName: Effect.fn("RequestAuthFeed.updateDisplayName")(() =>
        Effect.fail(new AuthActionError({ code: "display_name_failed" }))
      ),
      deleteAccount: Effect.fail(
        new AuthActionError({ code: "delete_failed" })
      ),
      signOut: Effect.void,
      listSavedEvents: backend.listSaved({ userId: session.id }).pipe(
        Effect.map(
          (res) =>
            (res.richEvents ?? []) as unknown as ReadonlyArray<EventWithVenue>
        ),
        Effect.mapError(
          () => new AuthActionError({ code: "saved_load_failed" })
        )
      ),
    })
  );
}

export function makeRequestChatBackendLayer(
  backend: BaEventosBackendService,
  session: SessionActor | null
): Layer.Layer<ChatBackend> {
  if (!session) return ChatBackend.layerSample;
  return Layer.succeed(
    ChatBackend,
    ChatBackend.of({
      listConversations: Effect.fn("RequestChatBackend.listConversations")(
        (limit?: number) =>
          backend.listConversations(session, limit).pipe(
            Effect.mapError(
              () =>
                new ChatBackendError({
                  message: "Unable to load conversations",
                })
            )
          )
      ),
      getConversation: Effect.fn("RequestChatBackend.getConversation")(
        (id: string) =>
          backend.getConversation(session, id).pipe(
            Effect.mapError(
              () =>
                new ChatBackendError({
                  message: "Unable to load conversation",
                })
            )
          )
      ),
      deleteConversation: Effect.fn("RequestChatBackend.deleteConversation")(
        (id: string) =>
          backend.deleteConversation(session, id).pipe(
            Effect.mapError(
              () =>
                new ChatBackendError({
                  message: "Unable to delete conversation",
                })
            )
          )
      ),
      addMessage: Effect.fn("RequestChatBackend.addMessage")(
        (input: Parameters<ChatBackendService["addMessage"]>[0]) =>
          backend
            .addMessage(session, {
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
                ? { attachedData: input.attachedData }
                : {}),
            })
            .pipe(
              Effect.asVoid,
              Effect.mapError(
                () => new ChatBackendError({ message: "Unable to add message" })
              )
            )
      ),
      generateTitle: Effect.fn("RequestChatBackend.generateTitle")(() =>
        Effect.fail(new ChatBackendError({ message: "Browser only" }))
      ),
      bootstrapTurn: Effect.fn("RequestChatBackend.bootstrapTurn")(() =>
        Effect.fail(new ChatBackendError({ message: "Browser only" }))
      ),
      stopTurn: Effect.fn("RequestChatBackend.stopTurn")(() =>
        Effect.fail(new ChatBackendError({ message: "Browser only" }))
      ),
      streamTurn: () => Stream.empty,
    })
  );
}
