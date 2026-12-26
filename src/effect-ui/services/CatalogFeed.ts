/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http client boundary (see docs/effect-4.md) */
import { Command, Query } from "@effect/ui";
import { Context, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  NewsletterBarrioSchema,
  NewsletterConfirmResponseSchema,
  NewsletterEventKindSchema,
  NewsletterLocaleSchema,
  NewsletterPreferencesResponseSchema,
  NewsletterPreferencesSchema,
  type NewsletterConfirmResponse,
  type NewsletterPreferencesBody,
  type NewsletterPreferencesResponse,
  type NewsletterSubscribeBody,
} from "#shared/contracts/newsletter.ts";
import { readBrowserLocale } from "#shared/copy/index.ts";

import {
  AboutPagePayloadSchema,
  BarrioIndexPayloadSchema,
  VenueIndexPayloadSchema,
  CompactEventSchema,
  DiscoveryAgendaPayloadSchema,
  FullEventDetailPayloadSchema,
  HappeningSoonResponseSchema,
  HomeAgendaPayloadSchema,
  SessionUserSchema,
  type AboutPagePayload,
  type BarrioIndexPayload,
  type VenueIndexPayload,
  type CompactEvent,
  type DiscoveryAgendaPayload,
  type FullEventDetailPayload,
  ReportIssueTypeSchema,
  type HomeAgendaPayload,
  type ReportIssueType,
  type SessionUser,
} from "../api/BaEventosApi.ts";

export class CatalogUnavailableError extends Schema.TaggedError<
  CatalogUnavailableError,
  { readonly brand: unique symbol }
>()("CatalogUnavailableError", { message: Schema.String }) {}

export class CatalogNotFoundError extends Schema.TaggedError<
  CatalogNotFoundError,
  { readonly brand: unique symbol }
>()("CatalogNotFoundError", { message: Schema.String }) {}

export class FeedbackFailedError extends Schema.TaggedError<
  FeedbackFailedError,
  { readonly brand: unique symbol }
>()("FeedbackFailedError", { message: Schema.String }) {}

export class SavedMutationError extends Schema.TaggedError<
  SavedMutationError,
  { readonly brand: unique symbol }
>()("SavedMutationError", { message: Schema.String }) {}

export type CatalogReadError = CatalogUnavailableError | CatalogNotFoundError;

export interface CatalogFeedService {
  readonly happeningSoon: Effect.Effect<
    ReadonlyArray<CompactEvent>,
    CatalogUnavailableError
  >;
  readonly getHomeAgenda: (args: {
    readonly f?: string | undefined;
    readonly n?: string | undefined;
  }) => Effect.Effect<HomeAgendaPayload, CatalogUnavailableError>;
  readonly getDiscoveryAgenda: (args: {
    readonly kind: "agenda" | "barrio" | "en-barrio" | "venue";
    readonly slug: string;
  }) => Effect.Effect<DiscoveryAgendaPayload, CatalogReadError>;
  readonly getBarrioIndex: (args: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<BarrioIndexPayload, CatalogUnavailableError>;
  readonly getVenueIndex: (args: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<VenueIndexPayload, CatalogUnavailableError>;
  readonly getAboutPage: (args: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<AboutPagePayload, CatalogUnavailableError>;
  readonly getEventDetail: (args: {
    readonly id: string;
  }) => Effect.Effect<FullEventDetailPayload, CatalogReadError>;
  readonly getSession: Effect.Effect<SessionUser | null, never>;
  readonly getLocale: Effect.Effect<"es" | "en", never>;
  readonly isEventSaved: (args: {
    readonly eventId: string;
    readonly userId: string;
  }) => Effect.Effect<boolean, CatalogUnavailableError>;
  readonly setEventSaved: (args: {
    readonly eventId: string;
    readonly userId: string;
    readonly saved: boolean;
  }) => Effect.Effect<boolean, SavedMutationError>;
  readonly reportEventIssue: (args: {
    readonly eventId: string;
    readonly issueType: ReportIssueType;
    readonly note?: string | undefined;
    readonly locale?: "es" | "en" | undefined;
    readonly website?: string | undefined;
  }) => Effect.Effect<void, FeedbackFailedError>;
  readonly submitFeedback: (args: {
    readonly message: string;
  }) => Effect.Effect<void, FeedbackFailedError>;
  readonly subscribeNewsletter: (
    args: NewsletterSubscribeBody
  ) => Effect.Effect<void, FeedbackFailedError>;
  readonly confirmNewsletter: (args: {
    readonly token: string;
  }) => Effect.Effect<NewsletterConfirmResponse, FeedbackFailedError>;
  readonly updateNewsletterPreferences: (
    args: NewsletterPreferencesBody
  ) => Effect.Effect<NewsletterPreferencesResponse, FeedbackFailedError>;
  readonly signOut: Effect.Effect<void, CatalogUnavailableError>;
  readonly updateLocalePreference: (args: {
    readonly locale: "es" | "en";
  }) => Effect.Effect<void, CatalogUnavailableError>;
}

const SAMPLE_EVENTS: ReadonlyArray<CompactEvent> = [
  {
    id: "ba-sample-malba",
    title: "Noche de Museos en MALBA",
    venueName: "MALBA",
    neighborhood: "Palermo",
    startsAt: "2026-12-12T20:00:00.000Z",
    category: "arte",
    isFree: true,
    artworkUrl: null,
  },
  {
    id: "ba-sample-konex",
    title: "La Bomba de Tiempo",
    venueName: "Ciudad Cultural Konex",
    neighborhood: "Abasto",
    startsAt: "2026-12-12T22:00:00.000Z",
    category: "musica",
    isFree: false,
    artworkUrl: null,
  },
];

export const SAMPLE_HOME_AGENDA: HomeAgendaPayload = {
  homeAgenda: {
    day: "2026-12-12",
    view: {
      events: [
        {
          id: "ba-sample-malba",
          name: "Noche de Museos en MALBA",
          starts_at: "2026-12-12T20:00:00.000Z",
          ends_at: null,
          time_tba: false,
          is_all_day: false,
          image_url: "/og-image-2026.jpg",
          venue_id: "venue-malba",
          venue_name: "MALBA",
          venue_neighborhood: "Palermo",
          price: 0,
          is_free: true,
          location_hidden: false,
          location_tba: false,
          event_kind: "exhibition",
          music: false,
          payWhatYouCan: false,
          sourceUrl: "https://malba.org.ar",
        },
      ],
      empty: null,
      total: 1,
    },
    flyers: [],
    refreshInMs: 60_000,
  },
  sourceCount: 150,
};

const SAMPLE_VENUES: VenueIndexPayload = {
  lang: "es",
  path: "/lugares",
  canonical: "https://baeventos.com/lugares",
  title: "Salas y centros culturales de Buenos Aires | BA Eventos",
  heading: "Salas y centros culturales de Buenos Aires",
  description:
    "Explorá salas de teatro independiente, clubes de música, galerías y centros culturales de Buenos Aires con agenda actualizada.",
  updated: "",
  intro: "",
  venues: [],
  totalEvents: 0,
  barrioCount: 0,
};

const SAMPLE_ABOUT: AboutPagePayload = {
  path: "/que-es-ba-eventos",
  lang: "es",
  canonical: "https://baeventos.com/que-es-ba-eventos",
  title: "Qué es BA Eventos | BA Eventos",
  heading: "Qué es BA Eventos",
  description: "Agenda de cultura independiente en Buenos Aires.",
  updated: "Actualizado",
  blocks: [
    "BA Eventos reúne la agenda de cultura independiente en Buenos Aires.",
  ],
};

const SAMPLE_BARRIOS: BarrioIndexPayload = {
  lang: "es",
  path: "/agenda/barrios",
  canonical: "https://baeventos.com/agenda/barrios",
  title: "Agenda por barrio en Buenos Aires | BA Eventos",
  heading: "Agenda por barrio en Buenos Aires",
  description: "Explorá los 48 barrios de Buenos Aires.",
  updated: "Actualizado",
  intro: "Explorá los 48 barrios de Buenos Aires.",
  barrios: [],
  featured: [],
  activeWeeklyCount: 0,
  activeUpcomingCount: 0,
  weeklyEventTotal: 0,
};

export class CatalogFeed extends Context.Service<
  CatalogFeed,
  CatalogFeedService
>()("@baeventos/CatalogFeed") {
  static readonly sampleService: CatalogFeedService = CatalogFeed.of({
    happeningSoon: Effect.succeed(SAMPLE_EVENTS),
    getHomeAgenda: Effect.fn("CatalogFeed.sample.getHomeAgenda")(() =>
      Effect.succeed(SAMPLE_HOME_AGENDA)
    ),
    getDiscoveryAgenda: Effect.fn("CatalogFeed.sample.getDiscoveryAgenda")(
      ({
        kind,
        slug,
      }: Parameters<CatalogFeedService["getDiscoveryAgenda"]>[0]) =>
        Effect.fail(
          new CatalogNotFoundError({ message: `Not found: ${kind}/${slug}` })
        )
    ),
    getBarrioIndex: Effect.fn("CatalogFeed.sample.getBarrioIndex")(
      ({ lang }: Parameters<CatalogFeedService["getBarrioIndex"]>[0]) =>
        Effect.succeed({
          ...SAMPLE_BARRIOS,
          lang,
          path: lang === "en" ? "/en/neighborhoods" : "/agenda/barrios",
        })
    ),
    getVenueIndex: Effect.fn("CatalogFeed.sample.getVenueIndex")(
      ({ lang }: Parameters<CatalogFeedService["getVenueIndex"]>[0]) =>
        Effect.succeed({
          ...SAMPLE_VENUES,
          lang,
          path: lang === "en" ? "/en/venues" : "/lugares",
        })
    ),
    getAboutPage: Effect.fn("CatalogFeed.sample.getAboutPage")(
      ({ lang }: Parameters<CatalogFeedService["getAboutPage"]>[0]) =>
        Effect.succeed({
          ...SAMPLE_ABOUT,
          lang,
          path: lang === "en" ? "/en/about" : "/que-es-ba-eventos",
        })
    ),
    getEventDetail: Effect.fn("CatalogFeed.sample.getEventDetail")(
      ({ id }: Parameters<CatalogFeedService["getEventDetail"]>[0]) =>
        Effect.fail(new CatalogNotFoundError({ message: `Not found: ${id}` }))
    ),
    getSession: Effect.succeed(null),
    getLocale: Effect.succeed("es"),
    isEventSaved: Effect.fn("CatalogFeed.sample.isEventSaved")(() =>
      Effect.succeed(false)
    ),
    setEventSaved: Effect.fn("CatalogFeed.sample.setEventSaved")(
      ({ saved }: Parameters<CatalogFeedService["setEventSaved"]>[0]) =>
        Effect.succeed(saved)
    ),
    reportEventIssue: Effect.fn("CatalogFeed.sample.reportEventIssue")(
      () => Effect.void
    ),
    submitFeedback: Effect.fn("CatalogFeed.sample.submitFeedback")(
      () => Effect.void
    ),
    subscribeNewsletter: Effect.fn("CatalogFeed.sample.subscribeNewsletter")(
      () => Effect.void
    ),
    confirmNewsletter: Effect.fn("CatalogFeed.sample.confirmNewsletter")(() =>
      Effect.succeed({
        ok: true as const,
        locale: "es" as const,
        prefsToken: "sample-prefs-token-0000000000000000",
        preferences: { barrios: [], kinds: [], preferFree: false },
      })
    ),
    updateNewsletterPreferences: Effect.fn(
      "CatalogFeed.sample.updateNewsletterPreferences"
    )(({ barrios, kinds, preferFree }) =>
      Effect.succeed({
        ok: true as const,
        preferences: { barrios, kinds, preferFree },
      })
    ),
    signOut: Effect.void,
    updateLocalePreference: Effect.fn(
      "CatalogFeed.sample.updateLocalePreference"
    )(() => Effect.void),
  });

  static readonly layerSample: Layer.Layer<CatalogFeed> = Layer.succeed(
    CatalogFeed,
    CatalogFeed.sampleService
  );

  static readonly layerTest = (
    overrides: Partial<CatalogFeedService> = {}
  ): Layer.Layer<CatalogFeed> =>
    Layer.succeed(
      CatalogFeed,
      CatalogFeed.of({ ...CatalogFeed.sampleService, ...overrides })
    );

  static readonly layerHttp: Layer.Layer<
    CatalogFeed,
    never,
    HttpClient.HttpClient
  > = Layer.effect(
    CatalogFeed,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;

      const fetchJson = <A, I>(
        request: HttpClientRequest.HttpClientRequest,
        schema: Schema.Codec<A, I>,
        errorMessage: string
      ): Effect.Effect<A, CatalogUnavailableError> =>
        client.execute(request).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
          Effect.mapError(
            () => new CatalogUnavailableError({ message: errorMessage })
          )
        );

      const fetchJsonOrNotFound = <A, I>(
        request: HttpClientRequest.HttpClientRequest,
        schema: Schema.Codec<A, I>,
        errorMessage: string
      ): Effect.Effect<A, CatalogReadError> =>
        client.execute(request).pipe(
          Effect.mapError(
            (): CatalogReadError =>
              new CatalogUnavailableError({ message: errorMessage })
          ),
          Effect.flatMap((response) => {
            if (response.status === 404) {
              return Effect.fail<CatalogReadError>(
                new CatalogNotFoundError({ message: errorMessage })
              );
            }
            return HttpClientResponse.schemaBodyJson(schema)(response).pipe(
              Effect.mapError(
                (): CatalogReadError =>
                  new CatalogUnavailableError({ message: errorMessage })
              )
            );
          })
        );

      return CatalogFeed.of({
        happeningSoon: fetchJson(
          HttpClientRequest.get("/api/events/happening-soon"),
          HappeningSoonResponseSchema,
          "Unable to load events feed"
        ).pipe(
          Effect.map((response) => response.data),
          Effect.withSpan("CatalogFeed.happeningSoon")
        ),

        getHomeAgenda: Effect.fn("CatalogFeed.getHomeAgenda")(
          ({ f, n }: Parameters<CatalogFeedService["getHomeAgenda"]>[0]) => {
            const params = new URLSearchParams();
            if (f) params.set("f", f);
            if (n) params.set("n", n);
            const qs = params.toString();
            return fetchJson(
              HttpClientRequest.get(`/api/home-agenda${qs ? `?${qs}` : ""}`),
              HomeAgendaPayloadSchema,
              "Unable to load home agenda"
            );
          }
        ),

        getDiscoveryAgenda: Effect.fn("CatalogFeed.getDiscoveryAgenda")(
          ({
            kind,
            slug,
          }: Parameters<CatalogFeedService["getDiscoveryAgenda"]>[0]) => {
            const params = new URLSearchParams({ kind, slug });
            return fetchJsonOrNotFound(
              HttpClientRequest.get(
                `/api/discovery/agenda?${params.toString()}`
              ),
              DiscoveryAgendaPayloadSchema,
              "Discovery agenda not found"
            );
          }
        ),

        getBarrioIndex: Effect.fn("CatalogFeed.getBarrioIndex")(
          ({ lang }: Parameters<CatalogFeedService["getBarrioIndex"]>[0]) =>
            fetchJson(
              HttpClientRequest.get(`/api/discovery/barrios?lang=${lang}`),
              BarrioIndexPayloadSchema,
              "Unable to load neighborhood directory"
            )
        ),

        getVenueIndex: Effect.fn("CatalogFeed.getVenueIndex")(
          ({ lang }: Parameters<CatalogFeedService["getVenueIndex"]>[0]) =>
            fetchJson(
              HttpClientRequest.get(`/api/discovery/venues?lang=${lang}`),
              VenueIndexPayloadSchema,
              "Unable to load venue directory"
            )
        ),

        getAboutPage: Effect.fn("CatalogFeed.getAboutPage")(
          ({ lang }: Parameters<CatalogFeedService["getAboutPage"]>[0]) =>
            fetchJson(
              HttpClientRequest.get(`/api/discovery/about?lang=${lang}`),
              AboutPagePayloadSchema,
              "Unable to load about page"
            )
        ),

        getEventDetail: Effect.fn("CatalogFeed.getEventDetail")(
          ({ id }: Parameters<CatalogFeedService["getEventDetail"]>[0]) =>
            fetchJsonOrNotFound(
              HttpClientRequest.get(
                `/api/discovery/event/${encodeURIComponent(id)}`
              ),
              FullEventDetailPayloadSchema,
              "Event not found"
            )
        ),

        getLocale: Effect.sync(() => readBrowserLocale()),
        getSession: client.get("/api/session").pipe(
          Effect.flatMap(
            HttpClientResponse.schemaBodyJson(
              Schema.Struct({ user: Schema.NullOr(SessionUserSchema) })
            )
          ),
          Effect.map((body) => body.user),
          Effect.orElseSucceed(() => null)
        ),

        isEventSaved: Effect.fn("CatalogFeed.isEventSaved")(
          ({
            eventId,
            userId,
          }: Parameters<CatalogFeedService["isEventSaved"]>[0]) => {
            const params = new URLSearchParams({
              ids: eventId,
              expectedUserId: userId,
            });
            return fetchJson(
              HttpClientRequest.get(`/api/saved?${params.toString()}`),
              Schema.Struct({ savedIds: Schema.Array(Schema.String) }),
              "Unable to read saved status"
            ).pipe(Effect.map((res) => res.savedIds.includes(eventId)));
          }
        ),

        setEventSaved: Effect.fn("CatalogFeed.setEventSaved")(
          ({
            eventId,
            userId,
            saved,
          }: Parameters<CatalogFeedService["setEventSaved"]>[0]) => {
            const req = (
              saved
                ? HttpClientRequest.post("/api/saved")
                : HttpClientRequest.delete("/api/saved")
            ).pipe(
              HttpClientRequest.bodyJsonUnsafe({
                eventId,
                expectedUserId: userId,
              })
            );
            return client.execute(req).pipe(
              Effect.flatMap((res) =>
                res.status >= 200 && res.status < 300
                  ? Effect.succeed(saved)
                  : Effect.fail(
                      new SavedMutationError({
                        message: `Saved-event request failed (${res.status})`,
                      })
                    )
              ),
              Effect.catchTag("HttpClientError", () =>
                Effect.fail(
                  new SavedMutationError({
                    message: "Saved-event request failed",
                  })
                )
              )
            );
          }
        ),

        reportEventIssue: Effect.fn("CatalogFeed.reportEventIssue")(
          ({
            eventId,
            issueType,
            note,
            locale,
            website,
          }: Parameters<CatalogFeedService["reportEventIssue"]>[0]) => {
            const req = HttpClientRequest.post(
              `/api/events/${encodeURIComponent(eventId)}/report`
            ).pipe(
              HttpClientRequest.bodyJsonUnsafe({
                issueType,
                ...(note !== undefined ? { note } : {}),
                ...(locale !== undefined ? { locale } : {}),
                ...(website !== undefined ? { website } : {}),
              })
            );
            return client.execute(req).pipe(
              Effect.flatMap((res) =>
                res.status >= 200 && res.status < 300
                  ? Effect.void
                  : Effect.fail(
                      new FeedbackFailedError({
                        message: "Event issue report failed",
                      })
                    )
              ),
              Effect.catchTag("HttpClientError", () =>
                Effect.fail(
                  new FeedbackFailedError({
                    message: "Event issue report failed",
                  })
                )
              )
            );
          }
        ),

        submitFeedback: Effect.fn("CatalogFeed.submitFeedback")(
          ({
            message,
          }: Parameters<CatalogFeedService["submitFeedback"]>[0]) => {
            const req = HttpClientRequest.post("/api/feedback").pipe(
              HttpClientRequest.bodyJsonUnsafe({ message })
            );
            return client.execute(req).pipe(
              Effect.flatMap((res) =>
                res.status >= 200 && res.status < 300
                  ? Effect.void
                  : Effect.fail(
                      new FeedbackFailedError({
                        message: "Feedback submission failed",
                      })
                    )
              ),
              Effect.catchTag("HttpClientError", () =>
                Effect.fail(
                  new FeedbackFailedError({
                    message: "Feedback submission failed",
                  })
                )
              )
            );
          }
        ),

        subscribeNewsletter: Effect.fn("CatalogFeed.subscribeNewsletter")(
          (
            payload: Parameters<CatalogFeedService["subscribeNewsletter"]>[0]
          ) => {
            const req = HttpClientRequest.post(
              "/api/newsletter/subscribe"
            ).pipe(HttpClientRequest.bodyJsonUnsafe(payload));
            return client.execute(req).pipe(
              Effect.flatMap((res) => {
                if (res.status >= 200 && res.status < 300) return Effect.void;
                if (res.status === 429) {
                  return Effect.fail(
                    new FeedbackFailedError({ message: "rate_limited" })
                  );
                }
                if (res.status === 400) {
                  return Effect.fail(
                    new FeedbackFailedError({ message: "invalid_email" })
                  );
                }
                return Effect.fail(
                  new FeedbackFailedError({
                    message: "Newsletter signup failed",
                  })
                );
              }),
              Effect.catchTag("HttpClientError", () =>
                Effect.fail(
                  new FeedbackFailedError({
                    message: "Newsletter signup failed",
                  })
                )
              )
            );
          }
        ),

        confirmNewsletter: Effect.fn("CatalogFeed.confirmNewsletter")(
          ({
            token,
          }: Parameters<CatalogFeedService["confirmNewsletter"]>[0]) => {
            const req = HttpClientRequest.post("/api/newsletter/confirm").pipe(
              HttpClientRequest.bodyJsonUnsafe({ token })
            );
            return client.execute(req).pipe(
              Effect.mapError(
                () =>
                  new FeedbackFailedError({
                    message: "temporary_error",
                  })
              ),
              Effect.flatMap((res) => {
                if (res.status >= 200 && res.status < 300) {
                  return HttpClientResponse.schemaBodyJson(
                    NewsletterConfirmResponseSchema
                  )(res).pipe(
                    Effect.mapError(
                      () =>
                        new FeedbackFailedError({
                          message: "temporary_error",
                        })
                    )
                  );
                }
                if (res.status === 400 || res.status === 404) {
                  return Effect.fail(
                    new FeedbackFailedError({ message: "invalid_token" })
                  );
                }
                return Effect.fail(
                  new FeedbackFailedError({ message: "temporary_error" })
                );
              })
            );
          }
        ),

        updateNewsletterPreferences: Effect.fn(
          "CatalogFeed.updateNewsletterPreferences"
        )(
          (
            payload: Parameters<
              CatalogFeedService["updateNewsletterPreferences"]
            >[0]
          ) => {
            const req = HttpClientRequest.post(
              "/api/newsletter/preferences"
            ).pipe(HttpClientRequest.bodyJsonUnsafe(payload));
            return client.execute(req).pipe(
              Effect.mapError(
                () =>
                  new FeedbackFailedError({
                    message: "Could not save preferences",
                  })
              ),
              Effect.flatMap((res) =>
                res.status >= 200 && res.status < 300
                  ? HttpClientResponse.schemaBodyJson(
                      NewsletterPreferencesResponseSchema
                    )(res).pipe(
                      Effect.mapError(
                        () =>
                          new FeedbackFailedError({
                            message: "Could not save preferences",
                          })
                      )
                    )
                  : Effect.fail(
                      new FeedbackFailedError({
                        message: "Could not save preferences",
                      })
                    )
              )
            );
          }
        ),

        signOut: client
          .execute(
            HttpClientRequest.post("/api/auth/sign-out").pipe(
              HttpClientRequest.bodyJsonUnsafe({})
            )
          )
          .pipe(
            Effect.flatMap((res) =>
              res.status >= 200 && res.status < 300
                ? Effect.void
                : Effect.fail(
                    new CatalogUnavailableError({ message: "Sign out failed" })
                  )
            ),
            Effect.catchTag("HttpClientError", () =>
              Effect.fail(
                new CatalogUnavailableError({ message: "Sign out failed" })
              )
            )
          ),

        updateLocalePreference: Effect.fn("CatalogFeed.updateLocalePreference")(
          ({
            locale,
          }: Parameters<CatalogFeedService["updateLocalePreference"]>[0]) =>
            client
              .execute(
                HttpClientRequest.post("/api/rpc").pipe(
                  HttpClientRequest.bodyJsonUnsafe({
                    _tag: "Request",
                    id: "updateLocalePreference",
                    tag: "updateLocalePreference",
                    payload: { locale },
                  })
                )
              )
              .pipe(
                Effect.flatMap((res) =>
                  res.status >= 200 && res.status < 300
                    ? Effect.void
                    : Effect.fail(
                        new CatalogUnavailableError({
                          message: "Locale preference update failed",
                        })
                      )
                ),
                Effect.catchTag("HttpClientError", () =>
                  Effect.fail(
                    new CatalogUnavailableError({
                      message: "Locale preference update failed",
                    })
                  )
                )
              )
        ),
      });
    })
  );
}

export class HappeningSoonQuery extends Query.Service<HappeningSoonQuery>()(
  "ba-events/HappeningSoon",
  {
    args: {},
    success: Schema.Array(CompactEventSchema),
    error: CatalogUnavailableError,
    staleTime: "1 minute",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => () => feed.happeningSoon)
  );
}

export class HomeAgendaQuery extends Query.Service<HomeAgendaQuery>()(
  "ba-events/HomeAgenda",
  {
    args: {
      f: Schema.optional(Schema.String),
      n: Schema.optional(Schema.String),
    },
    success: HomeAgendaPayloadSchema,
    error: CatalogUnavailableError,
    staleTime: "1 minute",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => (args) => feed.getHomeAgenda(args))
  );
}

export class DiscoveryAgendaQuery extends Query.Service<DiscoveryAgendaQuery>()(
  "ba-events/DiscoveryAgenda",
  {
    args: {
      kind: Schema.Literals(["agenda", "barrio", "en-barrio", "venue"]),
      slug: Schema.String,
    },
    success: DiscoveryAgendaPayloadSchema,
    error: Schema.Union([CatalogUnavailableError, CatalogNotFoundError]),
    staleTime: "1 minute",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => (args) => feed.getDiscoveryAgenda(args))
  );
}

export class BarrioIndexQuery extends Query.Service<BarrioIndexQuery>()(
  "ba-events/BarrioIndex",
  {
    args: {
      lang: Schema.Literals(["es", "en"]),
    },
    success: BarrioIndexPayloadSchema,
    error: CatalogUnavailableError,
    staleTime: "1 minute",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => (args) => feed.getBarrioIndex(args))
  );
}

export class VenueIndexQuery extends Query.Service<VenueIndexQuery>()(
  "ba-events/VenueIndex",
  {
    args: {
      lang: Schema.Literals(["es", "en"]),
    },
    success: VenueIndexPayloadSchema,
    error: CatalogUnavailableError,
    staleTime: "1 minute",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => (args) => feed.getVenueIndex(args))
  );
}

export class AboutPageQuery extends Query.Service<AboutPageQuery>()(
  "ba-events/AboutPage",
  {
    args: {
      lang: Schema.Literals(["es", "en"]),
    },
    success: AboutPagePayloadSchema,
    error: CatalogUnavailableError,
    staleTime: "5 minutes",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => (args) => feed.getAboutPage(args))
  );
}

export class FullEventDetailQuery extends Query.Service<FullEventDetailQuery>()(
  "ba-events/FullEventDetail",
  {
    args: {
      id: Schema.String,
    },
    success: FullEventDetailPayloadSchema,
    error: Schema.Union([CatalogUnavailableError, CatalogNotFoundError]),
    staleTime: "1 minute",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => (args) => feed.getEventDetail(args))
  );
}

export class LocalePreferenceQuery extends Query.Service<LocalePreferenceQuery>()(
  "ba-events/LocalePreference",
  {
    args: {},
    success: Schema.Literals(["es", "en"]),
    staleTime: "Infinity",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => () => feed.getLocale)
  );
}

export class SessionStatusQuery extends Query.Service<SessionStatusQuery>()(
  "ba-events/SessionStatus",
  {
    args: {},
    success: Schema.NullOr(SessionUserSchema),
    staleTime: "1 minute",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => () => feed.getSession)
  );
}

export class EventSavedQuery extends Query.Service<EventSavedQuery>()(
  "ba-events/EventSaved",
  {
    args: {
      eventId: Schema.String,
      userId: Schema.String,
    },
    success: Schema.Boolean,
    error: CatalogUnavailableError,
    staleTime: "30 seconds",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => (args) => feed.isEventSaved(args))
  );
}

export const ReportEventIssueResult = Schema.Union([
  Schema.TaggedStruct("ReportIssueSucceeded", {}),
  Schema.TaggedStruct("ReportIssueFailed", { message: Schema.String }),
]);

export class ReportEventIssueCommand extends Command.Service<ReportEventIssueCommand>()(
  "ba-events/ReportEventIssue",
  {
    args: {
      eventId: Schema.String,
      issueType: ReportIssueTypeSchema,
      note: Schema.optional(Schema.String),
      locale: Schema.optional(Schema.Literals(["es", "en"])),
      website: Schema.optional(Schema.String),
    },
    success: ReportEventIssueResult,
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync(
      (feed) => (args) =>
        feed.reportEventIssue(args).pipe(
          Effect.match({
            onSuccess: () => ({ _tag: "ReportIssueSucceeded" as const }),
            onFailure: (error) => ({
              _tag: "ReportIssueFailed" as const,
              message: error.message,
            }),
          })
        )
    )
  );
}

export const SubmitFeedbackResult = Schema.Union([
  Schema.TaggedStruct("FeedbackSucceeded", {}),
  Schema.TaggedStruct("FeedbackFailed", { message: Schema.String }),
]);

export class SubmitFeedback extends Command.Service<SubmitFeedback>()(
  "ba-events/SubmitFeedback",
  {
    args: { message: Schema.String },
    success: SubmitFeedbackResult,
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync(
      (feed) =>
        ({ message }) =>
          feed.submitFeedback({ message }).pipe(
            Effect.match({
              onSuccess: () => ({ _tag: "FeedbackSucceeded" as const }),
              onFailure: (error) => ({
                _tag: "FeedbackFailed" as const,
                message: error.message,
              }),
            })
          )
    )
  );
}

export const ToggleSavedResult = Schema.Union([
  Schema.TaggedStruct("SavedToggled", { saved: Schema.Boolean }),
  Schema.TaggedStruct("SavedToggleFailed", { message: Schema.String }),
]);

export class ToggleSaved extends Command.Service<ToggleSaved>()(
  "ba-events/ToggleSaved",
  {
    args: {
      eventId: Schema.String,
      userId: Schema.String,
      saved: Schema.Boolean,
    },
    success: ToggleSavedResult,
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync(
      (feed) =>
        ({ eventId, userId, saved }) =>
          feed.setEventSaved({ eventId, userId, saved }).pipe(
            Effect.match({
              onSuccess: (next) => ({
                _tag: "SavedToggled" as const,
                saved: next,
              }),
              onFailure: (error) => ({
                _tag: "SavedToggleFailed" as const,
                message: error.message,
              }),
            })
          )
    )
  );
}

export class SignOutCommand extends Command.Service<SignOutCommand>()(
  "ba-events/SignOut",
  {
    args: {},
    success: Schema.Boolean,
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync(
      (feed) => () =>
        feed.signOut.pipe(
          Effect.tap(() => SessionStatusQuery.invalidate()),
          Effect.isSuccess
        )
    )
  );
}

export class UpdateLocaleCommand extends Command.Service<UpdateLocaleCommand>()(
  "ba-events/UpdateLocalePreference",
  {
    args: { locale: Schema.Literals(["es", "en"]) },
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync(
      (feed) =>
        ({ locale }) =>
          feed.updateLocalePreference({ locale }).pipe(Effect.ignore)
    )
  );
}

export const SubscribeNewsletterResult = Schema.Union([
  Schema.TaggedStruct("NewsletterSubscribed", {}),
  Schema.TaggedStruct("NewsletterSubscribeFailed", { message: Schema.String }),
]);

export class SubscribeNewsletterCommand extends Command.Service<SubscribeNewsletterCommand>()(
  "ba-events/SubscribeNewsletter",
  {
    args: {
      email: Schema.String,
      locale: NewsletterLocaleSchema,
      signupPath: Schema.optional(Schema.NullOr(Schema.String)),
      signupBarrio: Schema.optional(Schema.NullOr(Schema.String)),
      website: Schema.optional(Schema.NullOr(Schema.String)),
    },
    success: SubscribeNewsletterResult,
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync(
      (feed) => (args) =>
        feed.subscribeNewsletter(args).pipe(
          Effect.match({
            onSuccess: () => ({ _tag: "NewsletterSubscribed" as const }),
            onFailure: (error) => ({
              _tag: "NewsletterSubscribeFailed" as const,
              message: error.message,
            }),
          })
        )
    )
  );
}

export const ConfirmNewsletterResult = Schema.Union([
  Schema.TaggedStruct("NewsletterConfirmed", {
    locale: NewsletterLocaleSchema,
    prefsToken: Schema.String,
    preferences: NewsletterPreferencesSchema,
  }),
  Schema.TaggedStruct("NewsletterConfirmFailed", { message: Schema.String }),
]);

export class ConfirmNewsletterCommand extends Command.Service<ConfirmNewsletterCommand>()(
  "ba-events/ConfirmNewsletter",
  {
    args: { token: Schema.String },
    success: ConfirmNewsletterResult,
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync(
      (feed) =>
        ({ token }) =>
          feed.confirmNewsletter({ token }).pipe(
            Effect.match({
              onSuccess: (res) => ({
                _tag: "NewsletterConfirmed" as const,
                locale: res.locale,
                prefsToken: res.prefsToken,
                preferences: res.preferences,
              }),
              onFailure: (error) => ({
                _tag: "NewsletterConfirmFailed" as const,
                message: error.message,
              }),
            })
          )
    )
  );
}

export const UpdateNewsletterPreferencesResult = Schema.Union([
  Schema.TaggedStruct("NewsletterPreferencesSaved", {
    preferences: NewsletterPreferencesSchema,
  }),
  Schema.TaggedStruct("NewsletterPreferencesFailed", {
    message: Schema.String,
  }),
]);

export class UpdateNewsletterPreferencesCommand extends Command.Service<UpdateNewsletterPreferencesCommand>()(
  "ba-events/UpdateNewsletterPreferences",
  {
    args: {
      prefsToken: Schema.String,
      barrios: Schema.Array(NewsletterBarrioSchema),
      kinds: Schema.Array(NewsletterEventKindSchema),
      preferFree: Schema.Boolean,
    },
    success: UpdateNewsletterPreferencesResult,
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync(
      (feed) => (args) =>
        feed.updateNewsletterPreferences(args).pipe(
          Effect.match({
            onSuccess: (res) => ({
              _tag: "NewsletterPreferencesSaved" as const,
              preferences: res.preferences,
            }),
            onFailure: (error) => ({
              _tag: "NewsletterPreferencesFailed" as const,
              message: error.message,
            }),
          })
        )
    )
  );
}

export const CatalogQueriesLayer = Layer.mergeAll(
  HappeningSoonQuery.layer,
  HomeAgendaQuery.layer,
  DiscoveryAgendaQuery.layer,
  BarrioIndexQuery.layer,
  VenueIndexQuery.layer,
  AboutPageQuery.layer,
  FullEventDetailQuery.layer,
  LocalePreferenceQuery.layer,
  SessionStatusQuery.layer,
  EventSavedQuery.layer,
  ReportEventIssueCommand.layer,
  SubmitFeedback.layer,
  SubscribeNewsletterCommand.layer,
  ConfirmNewsletterCommand.layer,
  UpdateNewsletterPreferencesCommand.layer,
  ToggleSaved.layer,
  SignOutCommand.layer,
  UpdateLocaleCommand.layer
);
