import { Effect, Layer } from "effect";
import {
  HttpEffect,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import type { PublicEventReadError } from "#features/events/api/crud.server.ts";
import { HOME_FEED_HEADERS } from "#features/events/lib/home-feed.ts";
import { MAX_FEEDBACK_LENGTH } from "#shared/contracts/public-catalog.ts";

import {
  ApiConflictError,
  ApiNotFoundError,
  ApiRateLimitError,
  ApiUnauthorizedError,
  ApiUnavailableError,
  ApiValidationError,
  BaEventosApi,
  type DiscoveryAgendaPayload,
} from "../api/BaEventosApi.ts";
import { BaEventosBackend } from "./backend-types.ts";
import {
  EVENT_UNAVAILABLE_MESSAGE,
  readEventForResponse,
  UNAVAILABLE_HEADERS,
} from "./event-response.ts";

const MAX_SAVED_IDS = 100;

function eventDetailResponse<A>(
  read: () => Effect.Effect<A, PublicEventReadError>,
  surface: "api" | "discovery-api"
) {
  return readEventForResponse(read, surface).pipe(
    Effect.catchTags({
      PublicEventNotFound: () =>
        Effect.fail(new ApiNotFoundError({ error: "Event not found" })),
      CatalogUnavailableError: Effect.fnUntraced(function* () {
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(
            HttpServerResponse.setHeaders(response, UNAVAILABLE_HEADERS)
          )
        );
        return yield* new ApiUnavailableError({
          error: EVENT_UNAVAILABLE_MESSAGE,
        });
      }),
    })
  );
}

const SystemHandlers = HttpApiBuilder.group(
  BaEventosApi,
  "system",
  Effect.fn(function* (handlers) {
    const backend = yield* BaEventosBackend;
    return handlers
      .handle("health", () =>
        Effect.succeed({
          ok: true,
          runtime: "effect-ui" as const,
          readOnly: backend.readOnly(),
        })
      )
      .handle("session", ({ request }) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const user = yield* backend.currentSession(webRequest);
          return { user };
        })
      );
  })
);

const EventsHandlers = HttpApiBuilder.group(
  BaEventosApi,
  "events",
  Effect.fn(function* (handlers) {
    const backend = yield* BaEventosBackend;
    return handlers
      .handle("happeningSoon", () =>
        backend.getHappeningSoon.pipe(
          Effect.map((data) =>
            HttpServerResponse.jsonUnsafe(
              {
                success: true as const,
                data,
                meta: { total: data.length },
              },
              { headers: HOME_FEED_HEADERS }
            )
          ),
          Effect.mapError(
            () => new ApiUnavailableError({ error: "Service unavailable" })
          )
        )
      )
      .handle("homeAgenda", ({ query }) =>
        backend.getHomeAgenda({
          ...(query.f !== undefined ? { f: query.f } : {}),
          ...(query.n !== undefined ? { n: query.n } : {}),
        })
      )
      .handle("list", ({ query }) => {
        const parsedLimit = query.limit ? Number(query.limit) : undefined;
        return backend
          .listEvents({
            ...(query.q !== undefined ? { q: query.q } : {}),
            ...(query.neighborhood !== undefined
              ? { neighborhood: query.neighborhood }
              : {}),
            ...(query.category !== undefined
              ? { category: query.category }
              : {}),
            ...(parsedLimit !== undefined && Number.isFinite(parsedLimit)
              ? { limit: parsedLimit }
              : {}),
          })
          .pipe(
            Effect.map((data) => ({
              success: true as const,
              data,
              meta: { total: data.length },
            }))
          );
      })
      .handle("byId", ({ params }) =>
        eventDetailResponse(() => backend.getEventById(params.id), "api")
      )
      .handle("discoveryEvent", ({ params }) =>
        eventDetailResponse(
          () => backend.getFullEventDetail(params.id),
          "discovery-api"
        )
      )
      .handle("reportIssue", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const ip =
            webRequest.headers.get("cf-connecting-ip") ??
            webRequest.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
            "127.0.0.1";
          const outcome = yield* backend.reportEventIssue({
            eventId: params.id,
            ip,
            payload,
          });
          if (outcome.status === 200) return outcome.body;
          if (outcome.status === 400) {
            return yield* new ApiValidationError({ error: outcome.error });
          }
          if (outcome.status === 404) {
            return yield* new ApiNotFoundError({ error: outcome.error });
          }
          if (outcome.status === 429) {
            return yield* new ApiRateLimitError({ error: outcome.error });
          }
          return yield* new ApiUnavailableError({ error: outcome.error });
        })
      );
  })
);

const DiscoveryHandlers = HttpApiBuilder.group(
  BaEventosApi,
  "discovery",
  Effect.fn(function* (handlers) {
    const backend = yield* BaEventosBackend;
    return handlers
      .handle("agenda", ({ query }) =>
        backend.getDiscoveryAgenda(query).pipe(
          Effect.mapError(
            () => new ApiUnavailableError({ error: "Service unavailable" })
          ),
          Effect.filterOrFail(
            (data): data is DiscoveryAgendaPayload => data !== null,
            () => new ApiNotFoundError({ error: "Discovery agenda not found" })
          )
        )
      )
      .handle("barrios", ({ query }) =>
        backend.getBarrioIndex({ lang: query.lang })
      )
      .handle("venues", ({ query }) =>
        backend.getVenueIndex({ lang: query.lang })
      )
      .handle("about", ({ query }) =>
        backend
          .getAboutPage({ lang: query.lang })
          .pipe(
            Effect.mapError(
              () => new ApiUnavailableError({ error: "Service unavailable" })
            )
          )
      );
  })
);

const SavedHandlers = HttpApiBuilder.group(
  BaEventosApi,
  "saved",
  Effect.fn(function* (handlers) {
    const backend = yield* BaEventosBackend;
    const requireSession = Effect.fn("SavedHandlers.requireSession")(function* (
      request: HttpServerRequest.HttpServerRequest,
      expectedUserId: string | undefined
    ) {
      const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
        Effect.orDie
      );
      const user = yield* backend.currentSession(webRequest);
      if (!user) {
        return yield* new ApiUnauthorizedError({
          error: "Not authenticated",
        });
      }
      if (expectedUserId && expectedUserId !== user.id) {
        return yield* new ApiConflictError({
          error: "Session user does not match page user",
        });
      }
      return user;
    });

    return handlers
      .handle("list", ({ query, request }) =>
        Effect.gen(function* () {
          const user = yield* requireSession(request, query.expectedUserId);
          const ids = query.ids
            ? query.ids
                .split(",")
                .map((id) => id.trim())
                .filter(Boolean)
                .slice(0, MAX_SAVED_IDS)
            : undefined;
          return yield* backend.listSaved({
            userId: user.id,
            ...(ids !== undefined ? { ids } : {}),
          });
        })
      )
      .handle("save", ({ payload, request }) =>
        Effect.gen(function* () {
          const user = yield* requireSession(request, payload.expectedUserId);
          const outcome = yield* backend.saveEvent(user.id, payload.eventId);
          if (outcome === "event_not_found") {
            return yield* new ApiNotFoundError({ error: "Event not found" });
          }
          return { saved: true };
        })
      )
      .handle("unsave", ({ payload, request }) =>
        Effect.gen(function* () {
          const user = yield* requireSession(request, payload.expectedUserId);
          yield* backend.unsaveEvent(user.id, payload.eventId);
          return { saved: false };
        })
      );
  })
);

const FeedbackHandlers = HttpApiBuilder.group(
  BaEventosApi,
  "feedback",
  Effect.fn(function* (handlers) {
    const backend = yield* BaEventosBackend;
    return handlers.handle("submit", ({ payload, request }) =>
      Effect.gen(function* () {
        const message = payload.message?.trim() ?? "";
        if (!message) {
          return yield* new ApiValidationError({
            error: "Feedback message is required",
          });
        }
        if (message.length > MAX_FEEDBACK_LENGTH) {
          return yield* new ApiValidationError({
            error: "Feedback message is too long",
          });
        }
        const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
          Effect.orDie
        );
        const user = yield* backend.currentSession(webRequest);
        const ip =
          webRequest.headers.get("cf-connecting-ip") ??
          webRequest.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
          "127.0.0.1";
        const status = yield* backend.submitFeedback({
          ip,
          userId: user?.id ?? null,
          message,
        });
        if (status === "rate_limited") {
          return yield* new ApiRateLimitError({
            error: "Too many feedback submissions",
          });
        }
        if (status === "unavailable") {
          return yield* new ApiUnavailableError({
            error: "Service unavailable",
          });
        }
        return { success: true as const };
      })
    );
  })
);

const NewsletterHandlers = HttpApiBuilder.group(
  BaEventosApi,
  "newsletter",
  Effect.fn(function* (handlers) {
    const backend = yield* BaEventosBackend;
    return handlers
      .handle("subscribe", ({ payload, request }) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const ip =
            webRequest.headers.get("cf-connecting-ip") ??
            webRequest.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
            "127.0.0.1";
          const origin = new URL(webRequest.url).origin;
          const outcome = yield* backend.subscribeNewsletter({
            ip,
            origin,
            payload,
          });
          if (outcome.status === 200) return outcome.body;
          if (outcome.status === 400) {
            return yield* new ApiValidationError({ error: outcome.error });
          }
          if (outcome.status === 429) {
            return yield* new ApiRateLimitError({ error: outcome.error });
          }
          return yield* new ApiUnavailableError({ error: outcome.error });
        })
      )
      .handle("confirm", ({ payload }) =>
        Effect.gen(function* () {
          const outcome = yield* backend.confirmNewsletter({
            token: payload.token,
          });
          if (outcome.status === 200) return outcome.body;
          if (outcome.status === 400) {
            return yield* new ApiValidationError({ error: outcome.error });
          }
          if (outcome.status === 404) {
            return yield* new ApiNotFoundError({ error: outcome.error });
          }
          return yield* new ApiUnavailableError({ error: outcome.error });
        })
      )
      .handle("preferences", ({ payload }) =>
        Effect.gen(function* () {
          const outcome = yield* backend.updateNewsletterPreferences({
            payload,
          });
          if (outcome.status === 200) return outcome.body;
          if (outcome.status === 400) {
            return yield* new ApiValidationError({ error: outcome.error });
          }
          if (outcome.status === 404) {
            return yield* new ApiNotFoundError({ error: outcome.error });
          }
          return yield* new ApiUnavailableError({ error: outcome.error });
        })
      );
  })
);

export const BaEventosApiLayer = HttpApiBuilder.layer(BaEventosApi).pipe(
  Layer.provide([
    SystemHandlers,
    EventsHandlers,
    DiscoveryHandlers,
    SavedHandlers,
    FeedbackHandlers,
    NewsletterHandlers,
    HttpServer.layerServices,
  ])
);
