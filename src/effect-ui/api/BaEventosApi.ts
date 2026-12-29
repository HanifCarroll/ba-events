import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import {
  NewsletterConfirmResponseSchema,
  NewsletterPreferencesBodySchema,
  NewsletterPreferencesResponseSchema,
  NewsletterSubscribeBodySchema,
  NewsletterSubscribeResponseSchema,
  type NewsletterConfirmResponse,
  type NewsletterPreferencesBody,
  type NewsletterPreferencesResponse,
  type NewsletterSubscribeBody,
  type NewsletterSubscribeResponse,
} from "#shared/contracts/newsletter.ts";
import {
  CompactEventSchema,
  EventDetailSchema,
  FeedbackBodySchema,
  FeedbackResponseSchema,
  PublicRichEventSchema,
  ReportEventIssueBodySchema,
  ReportEventIssueResponseSchema,
  ReportIssueTypeSchema,
  type CompactEvent,
  type EventDetail,
  type PublicRichEvent,
  type ReportEventIssueBody,
  type ReportEventIssueResponse,
  type ReportIssueType,
} from "#shared/contracts/public-catalog.ts";
import { SessionUserSchema, type SessionUser } from "#shared/contracts/user.ts";

export {
  CompactEventSchema,
  EventDetailSchema,
  FeedbackBodySchema,
  FeedbackResponseSchema,
  NewsletterConfirmResponseSchema,
  NewsletterPreferencesBodySchema,
  NewsletterPreferencesResponseSchema,
  NewsletterSubscribeBodySchema,
  NewsletterSubscribeResponseSchema,
  PublicRichEventSchema,
  ReportEventIssueBodySchema,
  ReportEventIssueResponseSchema,
  ReportIssueTypeSchema,
  SessionUserSchema,
  type CompactEvent,
  type EventDetail,
  type NewsletterConfirmResponse,
  type NewsletterPreferencesBody,
  type NewsletterPreferencesResponse,
  type NewsletterSubscribeBody,
  type NewsletterSubscribeResponse,
  type PublicRichEvent,
  type ReportEventIssueBody,
  type ReportEventIssueResponse,
  type ReportIssueType,
  type SessionUser,
};

export const HomeAgendaCardEventSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  starts_at: Schema.String,
  ends_at: Schema.NullOr(Schema.String),
  doors_at: Schema.optional(Schema.NullOr(Schema.String)),
  time_tba: Schema.Boolean,
  is_all_day: Schema.Boolean,
  image_url: Schema.String,
  image_width: Schema.optional(Schema.NullOr(Schema.Finite)),
  image_height: Schema.optional(Schema.NullOr(Schema.Finite)),
  venue_id: Schema.NullOr(Schema.String),
  venue_name: Schema.NullOr(Schema.String),
  venue_neighborhood: Schema.NullOr(Schema.String),
  price: Schema.NullOr(Schema.Finite),
  is_free: Schema.Boolean,
  location_hidden: Schema.Boolean,
  location_tba: Schema.Boolean,
  event_kind: Schema.optional(Schema.NullOr(Schema.String)),
  music: Schema.Boolean,
  payWhatYouCan: Schema.Boolean,
  priceAdvance: Schema.optional(Schema.Boolean),
  sourceUrl: Schema.NullOr(Schema.String),
  slotStarts: Schema.optional(Schema.Array(Schema.String)),
});
export type HomeAgendaCardItem = typeof HomeAgendaCardEventSchema.Type;

export const HomeViewPageSchema = Schema.Struct({
  events: Schema.Array(HomeAgendaCardEventSchema),
  empty: Schema.NullOr(
    Schema.Literals(["feed", "hoy", "finde", "gratis", "musica", "teatro"])
  ),
  total: Schema.Finite,
});

export const HomeAgendaPayloadSchema = Schema.Struct({
  homeAgenda: Schema.NullOr(
    Schema.Struct({
      day: Schema.String,
      view: HomeViewPageSchema,
      flyers: Schema.Array(HomeAgendaCardEventSchema),
      refreshInMs: Schema.Finite,
    })
  ),
  sourceCount: Schema.Finite,
});
export type HomeAgendaPayload = typeof HomeAgendaPayloadSchema.Type;

export const DiscoveryInfoItemSchema = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
  href: Schema.optional(Schema.String),
});

export const PublicBackgroundSourceSchema = Schema.Struct({
  title: Schema.String,
  domain: Schema.String,
  url: Schema.String,
});

export const PublicVenueProfileSchema = Schema.Struct({
  summaryEs: Schema.NullOr(Schema.String),
  summaryEn: Schema.NullOr(Schema.String),
  spaceType: Schema.NullOr(Schema.String),
  logistics: Schema.Struct({
    seating: Schema.optional(Schema.Literals(["seated", "standing", "mixed"])),
    hasBarOrFood: Schema.optional(Schema.Boolean),
    indoorOutdoor: Schema.optional(
      Schema.Literals(["indoor", "outdoor", "both"])
    ),
    vibeTags: Schema.Array(Schema.String),
  }),
  sources: Schema.Array(PublicBackgroundSourceSchema),
});

export const DiscoverySectionSchema = Schema.Struct({
  heading: Schema.optional(Schema.String),
  cards: Schema.Array(HomeAgendaCardEventSchema),
});

export const DiscoveryFaqItemSchema = Schema.Struct({
  question: Schema.String,
  answer: Schema.String,
});

export const DiscoveryAgendaPayloadSchema = Schema.Struct({
  path: Schema.String,
  lang: Schema.Literals(["es", "en"]),
  canonical: Schema.String,
  title: Schema.String,
  heading: Schema.String,
  description: Schema.String,
  updated: Schema.String,
  intro: Schema.String,
  day: Schema.String,
  info: Schema.Array(DiscoveryInfoItemSchema),
  venueProfile: Schema.NullOr(PublicVenueProfileSchema),
  sections: Schema.Array(DiscoverySectionSchema),
  faq: Schema.Array(DiscoveryFaqItemSchema),
  jsonLd: Schema.JsonObject,
});
export type DiscoveryAgendaPayload = typeof DiscoveryAgendaPayloadSchema.Type;

export const BarrioIndexEntrySchema = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  href: Schema.String,
  englishPage: Schema.Boolean,
  weeklyCount: Schema.Finite,
  todayCount: Schema.Finite,
  laterCount: Schema.Finite,
  totalCount: Schema.Finite,
  venueCount: Schema.Finite,
  nextDateLabel: Schema.NullOr(Schema.String),
  kinds: Schema.Array(Schema.String),
  sampleVenues: Schema.Array(Schema.String),
});

export const BarrioIndexPayloadSchema = Schema.Struct({
  lang: Schema.Literals(["es", "en"]),
  path: Schema.String,
  canonical: Schema.String,
  title: Schema.String,
  heading: Schema.String,
  description: Schema.String,
  updated: Schema.String,
  intro: Schema.String,
  barrios: Schema.Array(BarrioIndexEntrySchema),
  featured: Schema.Array(BarrioIndexEntrySchema),
  activeWeeklyCount: Schema.Finite,
  activeUpcomingCount: Schema.Finite,
  weeklyEventTotal: Schema.Finite,
});
export type BarrioIndexPayload = typeof BarrioIndexPayloadSchema.Type;

export const VenueIndexEntrySchema = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  href: Schema.String,
  neighborhood: Schema.NullOr(Schema.String),
  address: Schema.NullOr(Schema.String),
  upcomingCount: Schema.Finite,
  todayCount: Schema.Finite,
  kinds: Schema.Array(Schema.String),
});

export const VenueIndexPayloadSchema = Schema.Struct({
  lang: Schema.Literals(["es", "en"]),
  path: Schema.String,
  canonical: Schema.String,
  title: Schema.String,
  heading: Schema.String,
  description: Schema.String,
  updated: Schema.String,
  intro: Schema.String,
  venues: Schema.Array(VenueIndexEntrySchema),
  totalEvents: Schema.Finite,
  barrioCount: Schema.Finite,
});
export type VenueIndexPayload = typeof VenueIndexPayloadSchema.Type;

export const AboutPagePayloadSchema = Schema.Struct({
  path: Schema.String,
  lang: Schema.Literals(["es", "en"]),
  canonical: Schema.String,
  title: Schema.String,
  heading: Schema.String,
  description: Schema.String,
  updated: Schema.String,
  blocks: Schema.Array(Schema.String),
});
export type AboutPagePayload = typeof AboutPagePayloadSchema.Type;

export const PublicEventBackgroundSchema = Schema.Struct({
  eyebrowKind: Schema.Literals([
    "film",
    "theater",
    "music",
    "exhibition",
    "literature",
    "other",
  ]),
  contextEs: Schema.NullOr(Schema.String),
  contextEn: Schema.NullOr(Schema.String),
  facts: Schema.Struct({
    creator: Schema.optional(Schema.String),
    year: Schema.optional(Schema.Finite),
    country: Schema.optional(Schema.String),
    durationMinutes: Schema.optional(Schema.Finite),
    originalLanguage: Schema.optional(Schema.String),
    genres: Schema.Array(Schema.String),
    genresEn: Schema.optional(Schema.Array(Schema.String)),
    vibeTags: Schema.Array(Schema.String),
  }),
  previewLinks: Schema.Struct({
    audioPreviewUrl: Schema.optional(Schema.String),
    appleMusicUrl: Schema.optional(Schema.String),
    bandcampUrl: Schema.optional(Schema.String),
    youtubeTrailerUrl: Schema.optional(Schema.String),
  }),
  sources: Schema.Array(PublicBackgroundSourceSchema),
});

export const FullEventDetailPayloadSchema = Schema.Struct({
  event: PublicRichEventSchema,
  meta: Schema.Struct({
    title: Schema.String,
    description: Schema.String,
    imageUrl: Schema.String,
    eventUrl: Schema.String,
    jsonLd: Schema.JsonObject,
  }),
  agendaFollowUp: Schema.Struct({
    href: Schema.String,
    kind: Schema.Literals(["barrio", "city"]),
    ended: Schema.Boolean,
  }),
  relatedAgenda: Schema.NullOr(
    Schema.Struct({
      scope: Schema.Literals(["barrio", "nearby", "city"]),
      barrio: Schema.NullOr(Schema.String),
      href: Schema.String,
      cards: Schema.Array(HomeAgendaCardEventSchema),
    })
  ),
  background: Schema.NullOr(PublicEventBackgroundSchema),
});
export type FullEventDetailPayload = typeof FullEventDetailPayloadSchema.Type;

export const SessionStatusResponseSchema = Schema.Struct({
  user: Schema.NullOr(SessionUserSchema),
});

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
  richEvents: Schema.optional(Schema.Array(PublicRichEventSchema)),
  savedIds: Schema.optional(Schema.Array(Schema.String)),
});

export const SavedMutationBodySchema = Schema.Struct({
  eventId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  expectedUserId: Schema.optional(Schema.String),
});

export const SavedMutationResponseSchema = Schema.Struct({
  saved: Schema.Boolean,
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
    HttpApiGroup.make("system")
      .add(
        HttpApiEndpoint.get("health", "/api/health", {
          success: HealthResponseSchema,
        })
      )
      .add(
        HttpApiEndpoint.get("session", "/api/session", {
          success: SessionStatusResponseSchema,
        })
      )
  )
  .add(
    HttpApiGroup.make("events")
      .add(
        HttpApiEndpoint.get("happeningSoon", "/api/events/happening-soon", {
          success: HappeningSoonResponseSchema,
          error: [ApiUnavailableError.pipe(HttpApiSchema.status(503))],
        })
      )
      .add(
        HttpApiEndpoint.get("homeAgenda", "/api/home-agenda", {
          query: {
            f: Schema.optional(Schema.String),
            n: Schema.optional(Schema.String),
          },
          success: HomeAgendaPayloadSchema,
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
          error: [
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
            ApiUnavailableError.pipe(HttpApiSchema.status(503)),
          ],
        })
      )
      .add(
        HttpApiEndpoint.get("discoveryEvent", "/api/discovery/event/:id", {
          params: {
            id: Schema.String,
          },
          success: FullEventDetailPayloadSchema,
          error: [
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
            ApiUnavailableError.pipe(HttpApiSchema.status(503)),
          ],
        })
      )
      .add(
        HttpApiEndpoint.post("reportIssue", "/api/events/:id/report", {
          params: {
            id: Schema.String,
          },
          payload: ReportEventIssueBodySchema,
          success: ReportEventIssueResponseSchema,
          error: [
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
            ApiRateLimitError.pipe(HttpApiSchema.status(429)),
            ApiUnavailableError.pipe(HttpApiSchema.status(503)),
          ],
        })
      )
  )
  .add(
    HttpApiGroup.make("discovery")
      .add(
        HttpApiEndpoint.get("agenda", "/api/discovery/agenda", {
          query: {
            kind: Schema.Literals(["agenda", "barrio", "en-barrio", "venue"]),
            slug: Schema.String,
          },
          success: DiscoveryAgendaPayloadSchema,
          error: [
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
            ApiUnavailableError.pipe(HttpApiSchema.status(503)),
          ],
        })
      )
      .add(
        HttpApiEndpoint.get("barrios", "/api/discovery/barrios", {
          query: {
            lang: Schema.Literals(["es", "en"]),
          },
          success: BarrioIndexPayloadSchema,
        })
      )
      .add(
        HttpApiEndpoint.get("venues", "/api/discovery/venues", {
          query: {
            lang: Schema.Literals(["es", "en"]),
          },
          success: VenueIndexPayloadSchema,
        })
      )
      .add(
        HttpApiEndpoint.get("about", "/api/discovery/about", {
          query: {
            lang: Schema.Literals(["es", "en"]),
          },
          success: AboutPagePayloadSchema,
          error: [ApiUnavailableError.pipe(HttpApiSchema.status(503))],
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
          ],
        })
      )
      .add(
        HttpApiEndpoint.post("save", "/api/saved", {
          payload: SavedMutationBodySchema,
          success: SavedMutationResponseSchema,
          error: [
            ApiUnauthorizedError.pipe(HttpApiSchema.status(401)),
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
            ApiConflictError.pipe(HttpApiSchema.status(409)),
          ],
        })
      )
      .add(
        HttpApiEndpoint.delete("unsave", "/api/saved", {
          payload: SavedMutationBodySchema,
          success: SavedMutationResponseSchema,
          error: [
            ApiUnauthorizedError.pipe(HttpApiSchema.status(401)),
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiConflictError.pipe(HttpApiSchema.status(409)),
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
  )
  .add(
    HttpApiGroup.make("newsletter")
      .add(
        HttpApiEndpoint.post("subscribe", "/api/newsletter/subscribe", {
          payload: NewsletterSubscribeBodySchema,
          success: NewsletterSubscribeResponseSchema,
          error: [
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiRateLimitError.pipe(HttpApiSchema.status(429)),
            ApiUnavailableError.pipe(HttpApiSchema.status(503)),
          ],
        })
      )
      .add(
        HttpApiEndpoint.post("confirm", "/api/newsletter/confirm", {
          payload: Schema.Struct({
            token: Schema.String.check(
              Schema.isMinLength(16),
              Schema.isMaxLength(160)
            ),
          }),
          success: NewsletterConfirmResponseSchema,
          error: [
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
            ApiUnavailableError.pipe(HttpApiSchema.status(503)),
          ],
        })
      )
      .add(
        HttpApiEndpoint.post("preferences", "/api/newsletter/preferences", {
          payload: NewsletterPreferencesBodySchema,
          success: NewsletterPreferencesResponseSchema,
          error: [
            ApiValidationError.pipe(HttpApiSchema.status(400)),
            ApiNotFoundError.pipe(HttpApiSchema.status(404)),
            ApiUnavailableError.pipe(HttpApiSchema.status(503)),
          ],
        })
      )
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "BA Eventos Public API",
      version: "1.0.0",
      description:
        "Public agenda, event, neighborhood, venue, and feedback API for Buenos Aires cultural events.",
    })
  ) {}
