/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http-api contract (see docs/effect-4.md) */
import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";

export const CompactEventSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  venueName: Schema.NullOr(Schema.String),
  neighborhood: Schema.NullOr(Schema.String),
  startsAt: Schema.String,
  category: Schema.NullOr(Schema.String),
  isFree: Schema.Boolean,
  artworkUrl: Schema.NullOr(Schema.String),
});
export type CompactEvent = typeof CompactEventSchema.Type;

export const EventDetailSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  venueName: Schema.NullOr(Schema.String),
  neighborhood: Schema.NullOr(Schema.String),
  address: Schema.NullOr(Schema.String),
  startsAt: Schema.String,
  endsAt: Schema.NullOr(Schema.String),
  category: Schema.NullOr(Schema.String),
  isFree: Schema.Boolean,
  ticketUrl: Schema.NullOr(Schema.String),
  artworkUrl: Schema.NullOr(Schema.String),
});
export type EventDetail = typeof EventDetailSchema.Type;

export const ApiMetaSchema = Schema.Struct({
  total: Schema.Finite,
  page: Schema.optional(Schema.Finite),
  pageSize: Schema.optional(Schema.Finite),
  hasMore: Schema.optional(Schema.Boolean),
});

export const HappeningSoonResponseSchema = Schema.Struct({
  success: Schema.Literal(true),
  data: Schema.Array(CompactEventSchema),
  meta: ApiMetaSchema,
});

export const EventsListResponseSchema = Schema.Struct({
  success: Schema.Literal(true),
  data: Schema.Array(CompactEventSchema),
  meta: ApiMetaSchema,
});

export const HealthResponseSchema = Schema.Struct({
  ok: Schema.Boolean,
  runtime: Schema.Literal("effect-ui"),
  readOnly: Schema.Boolean,
});

export const SavedListResponseSchema = Schema.Struct({
  events: Schema.optional(Schema.Array(CompactEventSchema)),
  savedIds: Schema.optional(Schema.Array(Schema.String)),
});

export const SavedMutationBodySchema = Schema.Struct({
  eventId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  expectedUserId: Schema.optional(Schema.String),
});

export const SavedMutationResponseSchema = Schema.Struct({
  saved: Schema.Boolean,
});

export const FeedbackBodySchema = Schema.Struct({
  message: Schema.optional(Schema.String),
});

export const FeedbackResponseSchema = Schema.Struct({
  success: Schema.Literal(true),
});

export class ApiValidationError extends Schema.TaggedError<
  ApiValidationError,
  { readonly brand: unique symbol }
>()("ApiValidationError", { error: Schema.String }) {}

export class ApiUnauthorizedError extends Schema.TaggedError<
  ApiUnauthorizedError,
  { readonly brand: unique symbol }
>()("ApiUnauthorizedError", { error: Schema.String }) {}

export class ApiNotFoundError extends Schema.TaggedError<
  ApiNotFoundError,
  { readonly brand: unique symbol }
>()("ApiNotFoundError", { error: Schema.String }) {}

export class ApiConflictError extends Schema.TaggedError<
  ApiConflictError,
  { readonly brand: unique symbol }
>()("ApiConflictError", { error: Schema.String }) {}

export class ApiRateLimitError extends Schema.TaggedError<
  ApiRateLimitError,
  { readonly brand: unique symbol }
>()("ApiRateLimitError", { error: Schema.String }) {}

export class ApiUnavailableError extends Schema.TaggedError<
  ApiUnavailableError,
  { readonly brand: unique symbol }
>()("ApiUnavailableError", { error: Schema.String }) {}

export class BaEventosApi extends HttpApi.make("ba-events")
  .add(
    HttpApiGroup.make("system").add(
      HttpApiEndpoint.get("health", "/api/health", {
        success: HealthResponseSchema,
      })
    )
  )
  .add(
    HttpApiGroup.make("events")
      .add(
        HttpApiEndpoint.get("happeningSoon", "/api/events/happening-soon", {
          success: HappeningSoonResponseSchema,
        })
      )
      .add(
        HttpApiEndpoint.get("list", "/api/events", {
          query: {
            q: Schema.optional(Schema.String),
            neighborhood: Schema.optional(Schema.String),
            category: Schema.optional(Schema.String),
            limit: Schema.optional(Schema.String),
          },
          success: EventsListResponseSchema,
        })
      )
      .add(
        HttpApiEndpoint.get("byId", "/api/events/:id", {
          params: {
            id: Schema.String,
          },
          success: EventDetailSchema,
          error: [ApiNotFoundError.pipe(HttpApiSchema.status(404))],
        })
      )
  )
  .add(
    HttpApiGroup.make("saved")
      .add(
        HttpApiEndpoint.get("list", "/api/saved", {
          query: {
            ids: Schema.optional(Schema.String),
            expectedUserId: Schema.optional(Schema.String),
          },
          success: SavedListResponseSchema,
          error: [
            ApiUnauthorizedError.pipe(HttpApiSchema.status(401)),
            ApiConflictError.pipe(HttpApiSchema.status(409)),
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
          ],
        })
      )
      .add(
        HttpApiEndpoint.post("save", "/api/saved", {
          payload: SavedMutationBodySchema,
          success: SavedMutationResponseSchema,
          error: [
            ApiUnauthorizedError.pipe(HttpApiSchema.status(401)),
            ApiConflictError.pipe(HttpApiSchema.status(409)),
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
          ],
        })
      )
      .add(
        HttpApiEndpoint.delete("unsave", "/api/saved", {
          payload: SavedMutationBodySchema,
          success: SavedMutationResponseSchema,
          error: [
            ApiUnauthorizedError.pipe(HttpApiSchema.status(401)),
            ApiConflictError.pipe(HttpApiSchema.status(409)),
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
          ],
        })
      )
  )
  .add(
    HttpApiGroup.make("feedback").add(
      HttpApiEndpoint.post("submit", "/api/feedback", {
        payload: FeedbackBodySchema,
        success: FeedbackResponseSchema,
        error: [
          ApiValidationError.pipe(HttpApiSchema.status(400)),
          ApiRateLimitError.pipe(HttpApiSchema.status(429)),
          ApiUnavailableError.pipe(HttpApiSchema.status(503)),
        ],
      })
    )
  ) {}
