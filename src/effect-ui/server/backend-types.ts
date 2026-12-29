import { Context, Effect, Layer } from "effect";

import type { listConversationsEffect } from "#features/chat/api/conversations.server.ts";
import {
  PublicEventNotFound,
  type PublicEventReadError,
} from "#features/events/api/crud.server.ts";
import type { HomeAgendaEvent } from "#features/events/lib/home-feed.ts";
import type {
  NewsletterConfirmResponse,
  NewsletterPreferencesBody,
  NewsletterPreferencesResponse,
  NewsletterSubscribeBody,
  NewsletterSubscribeResponse,
} from "#shared/contracts/newsletter.ts";
import type { PublicRichEvent } from "#shared/contracts/public-catalog.ts";
import type { SessionUser } from "#shared/contracts/user.ts";

import type {
  AboutPagePayload,
  BarrioIndexPayload,
  CompactEvent,
  DiscoveryAgendaPayload,
  EventDetail,
  FullEventDetailPayload,
  HomeAgendaPayload,
  ReportEventIssueBody,
  ReportEventIssueResponse,
  VenueIndexPayload,
} from "../api/BaEventosApi.ts";
import type { RpcDomainError } from "../api/BaEventosRpc.ts";
import type { CatalogUnavailableError } from "../services/CatalogFeed.ts";
import type { WorkerBindingsEnv } from "../worker-env.ts";

export type SessionActor = SessionUser;

export interface BaEventosBackendService {
  readonly readOnly: () => boolean;
  readonly currentSession: (
    request: Request
  ) => Effect.Effect<SessionActor | null>;
  readonly getHappeningSoon: Effect.Effect<
    ReadonlyArray<CompactEvent>,
    CatalogUnavailableError
  >;
  readonly getHomeAgenda: (query: {
    readonly f?: string | undefined;
    readonly n?: string | undefined;
  }) => Effect.Effect<HomeAgendaPayload>;
  readonly getDiscoveryAgenda: (query: {
    readonly kind: "agenda" | "barrio" | "en-barrio" | "venue";
    readonly slug: string;
  }) => Effect.Effect<DiscoveryAgendaPayload | null, CatalogUnavailableError>;
  readonly getBarrioIndex: (query: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<BarrioIndexPayload>;
  readonly getVenueIndex: (query: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<VenueIndexPayload>;
  readonly getAboutPage: (query: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<AboutPagePayload, CatalogUnavailableError>;
  readonly listEvents: (query: {
    readonly q?: string | undefined;
    readonly neighborhood?: string | undefined;
    readonly category?: string | undefined;
    readonly limit?: number | undefined;
  }) => Effect.Effect<ReadonlyArray<CompactEvent>>;
  readonly getEventById: (
    id: string
  ) => Effect.Effect<EventDetail, PublicEventReadError>;
  readonly getFullEventDetail: (
    id: string
  ) => Effect.Effect<FullEventDetailPayload, PublicEventReadError>;
  readonly getSitemapXml: Effect.Effect<string>;
  readonly listSaved: (input: {
    readonly userId: string;
    readonly ids?: ReadonlyArray<string> | undefined;
  }) => Effect.Effect<{
    readonly events?: ReadonlyArray<CompactEvent> | undefined;
    readonly richEvents?: ReadonlyArray<PublicRichEvent> | undefined;
    readonly savedIds?: ReadonlyArray<string> | undefined;
  }>;
  readonly saveEvent: (
    userId: string,
    eventId: string
  ) => Effect.Effect<"saved" | "event_not_found">;
  readonly unsaveEvent: (
    userId: string,
    eventId: string
  ) => Effect.Effect<void>;
  readonly getCfBeaconToken: Effect.Effect<string | undefined>;
  readonly getPublicPosthogKey: Effect.Effect<string | undefined>;
  readonly reportEventIssue: (input: {
    readonly eventId: string;
    readonly ip: string;
    readonly payload: ReportEventIssueBody;
  }) => Effect.Effect<
    | { readonly status: 200; readonly body: ReportEventIssueResponse }
    | { readonly status: 400 | 404 | 429 | 503; readonly error: string }
  >;
  readonly submitFeedback: (input: {
    readonly ip: string;
    readonly userId: string | null;
    readonly message: string;
  }) => Effect.Effect<"ok" | "rate_limited" | "unavailable">;
  readonly updateDisplayName: (
    userId: string,
    displayName: string
  ) => Effect.Effect<boolean>;
  readonly updateLocale: (
    userId: string,
    locale: "en" | "es"
  ) => Effect.Effect<boolean>;
  readonly signOut: (request: Request) => Effect.Effect<boolean>;
  readonly deleteAccount: (userId: string) => Effect.Effect<boolean>;
  readonly listConversations: (
    user: SessionActor,
    limit?: number
  ) => Effect.Effect<
    ReadonlyArray<{
      readonly id: string;
      readonly title: string | null;
      readonly updated_at: string;
      readonly preview?: string | undefined;
    }>,
    RpcDomainError
  >;
  readonly searchConversations: (
    user: SessionActor,
    query: string,
    limit?: number
  ) => Effect.Effect<
    ReadonlyArray<{
      readonly id: string;
      readonly title: string | null;
      readonly updated_at: string;
      readonly preview?: string | undefined;
    }>,
    RpcDomainError
  >;
  readonly getConversation: (
    user: SessionActor,
    id: string
  ) => Effect.Effect<
    {
      readonly conversation: {
        readonly id: string;
        readonly user_id: string;
        readonly title: string | null;
        readonly created_at: string;
        readonly updated_at: string;
      };
      readonly messages: ReadonlyArray<{
        readonly id: string;
        readonly conversation_id: string;
        readonly role: "user" | "assistant" | "system";
        readonly content: string;
        readonly created_at: string;
      }>;
    } | null,
    RpcDomainError
  >;
  readonly createConversation: (
    user: SessionActor,
    input: {
      readonly id?: string | undefined;
      readonly title?: string | undefined;
    }
  ) => Effect.Effect<
    {
      readonly id: string;
      readonly user_id: string;
      readonly title: string | null;
      readonly created_at: string;
      readonly updated_at: string;
    },
    RpcDomainError
  >;
  readonly updateConversation: (
    user: SessionActor,
    input: {
      readonly id: string;
      readonly title?: string | undefined;
      readonly pinned?: boolean | undefined;
    }
  ) => Effect.Effect<
    {
      readonly id: string;
      readonly user_id: string;
      readonly title: string | null;
      readonly created_at: string;
      readonly updated_at: string;
    },
    RpcDomainError
  >;
  readonly deleteConversation: (
    user: SessionActor,
    id: string
  ) => Effect.Effect<boolean, RpcDomainError>;
  readonly addMessage: (
    user: SessionActor,
    input: {
      readonly conversationId: string;
      readonly role: "user" | "assistant" | "system";
      readonly content: string;
      readonly visibleContent?: string | undefined;
      readonly clientMessageId?: string | undefined;
      readonly parentMessageId?: string | undefined;
      readonly executionTrace?: ReadonlyArray<unknown> | undefined;
      readonly responseContractVersion?: number | undefined;
      readonly attachedData?: Readonly<Record<string, unknown>> | undefined;
    }
  ) => Effect.Effect<
    {
      readonly id: string;
      readonly conversation_id: string;
      readonly role: "user" | "assistant" | "system";
      readonly content: string;
      readonly created_at: string;
    },
    RpcDomainError
  >;
  readonly generateAndSaveTitle: (
    user: SessionActor,
    input: {
      readonly conversationId: string;
      readonly firstMessage: string;
    }
  ) => Effect.Effect<string, RpcDomainError>;
  readonly passthroughAuth: (request: Request) => Effect.Effect<Response>;
  readonly passthroughChat: (
    request: Request,
    action: "start" | "bootstrap" | "stream" | "stop" | "execute",
    turnId?: string
  ) => Effect.Effect<Response>;
  readonly passthroughArtwork: (
    request: Request,
    id: string,
    variant: string
  ) => Effect.Effect<Response>;
  readonly subscribeNewsletter: (input: {
    readonly ip: string;
    readonly origin: string;
    readonly payload: NewsletterSubscribeBody;
  }) => Effect.Effect<
    | { readonly status: 200; readonly body: NewsletterSubscribeResponse }
    | { readonly status: 400 | 429 | 503; readonly error: string }
  >;
  readonly confirmNewsletter: (input: {
    readonly token: string;
  }) => Effect.Effect<
    | { readonly status: 200; readonly body: NewsletterConfirmResponse }
    | { readonly status: 400 | 404 | 503; readonly error: string }
  >;
  readonly updateNewsletterPreferences: (input: {
    readonly payload: NewsletterPreferencesBody;
  }) => Effect.Effect<
    | { readonly status: 200; readonly body: NewsletterPreferencesResponse }
    | { readonly status: 400 | 404 | 503; readonly error: string }
  >;
  readonly passthroughNewsletterWebhook: (
    request: Request
  ) => Effect.Effect<Response>;
  readonly passthroughNewsletterPublish: (
    request: Request
  ) => Effect.Effect<Response>;
}

export const EMPTY_BARRIO_INDEX: BarrioIndexPayload = {
  lang: "es",
  path: "/agenda/barrios",
  canonical: "https://baeventos.com/agenda/barrios",
  title: "Agenda por barrio en Buenos Aires | BA Eventos",
  heading: "Agenda por barrio en Buenos Aires",
  description: "Explorá los 48 barrios de Buenos Aires.",
  updated: "",
  intro: "",
  barrios: [],
  featured: [],
  activeWeeklyCount: 0,
  activeUpcomingCount: 0,
  weeklyEventTotal: 0,
};

export const emptyVenueIndex = (lang: "es" | "en"): VenueIndexPayload =>
  lang === "en"
    ? {
        lang: "en",
        path: "/en/venues",
        canonical: "https://baeventos.com/en/venues",
        title: "Buenos Aires cultural venues & clubs | BA Eventos",
        heading: "Cultural venues and clubs in Buenos Aires",
        description:
          "Browse independent theaters, jazz clubs, cultural centers, and live music venues across Buenos Aires with live schedules.",
        updated: "",
        intro: "",
        venues: [],
        totalEvents: 0,
        barrioCount: 0,
      }
    : {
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

export const EMPTY_ABOUT_PAGE: AboutPagePayload = {
  path: "/que-es-ba-eventos",
  lang: "es",
  canonical: "https://baeventos.com/que-es-ba-eventos",
  title: "Qué es BA Eventos | BA Eventos",
  heading: "Qué es BA Eventos",
  description: "Agenda de cultura independiente en Buenos Aires.",
  updated: "",
  blocks: [],
};

export class BaEventosBackend extends Context.Service<
  BaEventosBackend,
  BaEventosBackendService
>()("@baeventos/EffectUIBackend") {
  static testLayer = (
    overrides: Partial<BaEventosBackendService> = {}
  ): Layer.Layer<BaEventosBackend> =>
    Layer.succeed(
      BaEventosBackend,
      BaEventosBackend.of({
        readOnly: () => false,
        currentSession: Effect.fn("BaEventosBackend.test.currentSession")(() =>
          Effect.succeed(null)
        ),
        getHappeningSoon: Effect.succeed([]),
        getHomeAgenda: Effect.fn("BaEventosBackend.test.getHomeAgenda")(() =>
          Effect.succeed({ homeAgenda: null, sourceCount: 0 })
        ),
        getDiscoveryAgenda: Effect.fn(
          "BaEventosBackend.test.getDiscoveryAgenda"
        )(() => Effect.succeed(null)),
        getBarrioIndex: Effect.fn("BaEventosBackend.test.getBarrioIndex")(
          ({ lang }: { readonly lang: "es" | "en" }) =>
            Effect.succeed({ ...EMPTY_BARRIO_INDEX, lang })
        ),
        getVenueIndex: Effect.fn("BaEventosBackend.test.getVenueIndex")(
          ({ lang }: { readonly lang: "es" | "en" }) =>
            Effect.succeed(emptyVenueIndex(lang))
        ),
        getAboutPage: Effect.fn("BaEventosBackend.test.getAboutPage")(
          ({ lang }: { readonly lang: "es" | "en" }) =>
            Effect.succeed({ ...EMPTY_ABOUT_PAGE, lang })
        ),
        listEvents: Effect.fn("BaEventosBackend.test.listEvents")(() =>
          Effect.succeed([])
        ),
        getEventById: Effect.fn("BaEventosBackend.test.getEventById")(() =>
          Effect.fail(new PublicEventNotFound())
        ),
        getFullEventDetail: Effect.fn(
          "BaEventosBackend.test.getFullEventDetail"
        )(() => Effect.fail(new PublicEventNotFound())),
        getSitemapXml: Effect.succeed(
          '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'
        ),
        listSaved: Effect.fn("BaEventosBackend.test.listSaved")(() =>
          Effect.succeed({ events: [] })
        ),
        saveEvent: Effect.fn("BaEventosBackend.test.saveEvent")(() =>
          Effect.succeed("saved" as const)
        ),
        unsaveEvent: Effect.fn("BaEventosBackend.test.unsaveEvent")(
          () => Effect.void
        ),
        getCfBeaconToken: Effect.undefined,
        reportEventIssue: Effect.fn("BaEventosBackend.test.reportEventIssue")(
          () =>
            Effect.succeed({
              status: 200 as const,
              body: { ok: true, queuedCheck: false },
            })
        ),
        submitFeedback: Effect.fn("BaEventosBackend.test.submitFeedback")(() =>
          Effect.succeed("ok" as const)
        ),
        updateDisplayName: Effect.fn("BaEventosBackend.test.updateDisplayName")(
          () => Effect.succeed(false)
        ),
        updateLocale: Effect.fn("BaEventosBackend.test.updateLocale")(() =>
          Effect.succeed(false)
        ),
        signOut: Effect.fn("BaEventosBackend.test.signOut")(() =>
          Effect.succeed(true)
        ),
        deleteAccount: Effect.fn("BaEventosBackend.test.deleteAccount")(() =>
          Effect.succeed(false)
        ),
        listConversations: Effect.fn("BaEventosBackend.test.listConversations")(
          () => Effect.succeed([])
        ),
        searchConversations: Effect.fn(
          "BaEventosBackend.test.searchConversations"
        )(() => Effect.succeed([])),
        getConversation: Effect.fn("BaEventosBackend.test.getConversation")(
          () => Effect.succeed(null)
        ),
        createConversation: Effect.fn(
          "BaEventosBackend.test.createConversation"
        )(
          (
            _user: SessionActor,
            input: {
              readonly id?: string | undefined;
              readonly title?: string | undefined;
            }
          ) =>
            Effect.succeed({
              id: input.id ?? "conv-1",
              user_id: "user-1",
              title: input.title ?? null,
              created_at: new Date(0).toISOString(),
              updated_at: new Date(0).toISOString(),
            })
        ),
        updateConversation: Effect.fn(
          "BaEventosBackend.test.updateConversation"
        )(
          (
            _user: SessionActor,
            input: {
              readonly id: string;
              readonly title?: string | undefined;
            }
          ) =>
            Effect.succeed({
              id: input.id,
              user_id: "user-1",
              title: input.title ?? null,
              created_at: new Date(0).toISOString(),
              updated_at: new Date(0).toISOString(),
            })
        ),
        deleteConversation: Effect.fn(
          "BaEventosBackend.test.deleteConversation"
        )(() => Effect.succeed(true)),
        addMessage: Effect.fn("BaEventosBackend.test.addMessage")(
          (
            _user: SessionActor,
            input: Parameters<BaEventosBackendService["addMessage"]>[1]
          ) =>
            Effect.succeed({
              id: "msg-1",
              conversation_id: input.conversationId,
              role: input.role,
              content: input.content,
              created_at: new Date(0).toISOString(),
            })
        ),
        generateAndSaveTitle: Effect.fn(
          "BaEventosBackend.test.generateAndSaveTitle"
        )(() => Effect.succeed("Buenos Aires plans")),
        passthroughAuth: Effect.fn("BaEventosBackend.test.passthroughAuth")(
          () =>
            Effect.succeed(new Response("Auth unavailable", { status: 404 }))
        ),
        passthroughChat: Effect.fn("BaEventosBackend.test.passthroughChat")(
          () =>
            Effect.succeed(new Response("Chat unavailable", { status: 503 }))
        ),
        getPublicPosthogKey: Effect.undefined,
        passthroughArtwork: Effect.fn(
          "BaEventosBackend.test.passthroughArtwork"
        )(() =>
          Effect.succeed(new Response("Artwork not found", { status: 404 }))
        ),
        subscribeNewsletter: Effect.fn(
          "BaEventosBackend.test.subscribeNewsletter"
        )(() =>
          Effect.succeed({ status: 200 as const, body: { ok: true as const } })
        ),
        confirmNewsletter: Effect.fn("BaEventosBackend.test.confirmNewsletter")(
          () =>
            Effect.succeed({
              status: 404 as const,
              error: "Invalid confirmation token.",
            })
        ),
        updateNewsletterPreferences: Effect.fn(
          "BaEventosBackend.test.updateNewsletterPreferences"
        )(({ payload }) =>
          Effect.succeed({
            status: 200 as const,
            body: {
              ok: true as const,
              preferences: {
                barrios: payload.barrios,
                kinds: payload.kinds,
                preferFree: payload.preferFree,
              },
            },
          })
        ),
        passthroughNewsletterWebhook: Effect.fn(
          "BaEventosBackend.test.passthroughNewsletterWebhook"
        )(() =>
          Effect.succeed(
            Response.json({ error: "Webhook unavailable" }, { status: 503 })
          )
        ),
        passthroughNewsletterPublish: Effect.fn(
          "BaEventosBackend.test.passthroughNewsletterPublish"
        )(() =>
          Effect.succeed(
            Response.json({ error: "Publish unavailable" }, { status: 403 })
          )
        ),
        ...overrides,
      })
    );
}

export const mapHomeAgendaEvent = (event: HomeAgendaEvent): CompactEvent => ({
  id: event.id,
  title: event.name,
  venueName: event.venue_name ?? null,
  neighborhood: event.venue_neighborhood ?? null,
  startsAt: event.starts_at,
  category: event.event_kind ?? null,
  isFree: Boolean(event.is_free),
  artworkUrl: event.image_url || null,
});

export const toMinimalEvent = (user: SessionActor) =>
  ({
    locals: {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
        locale: user.locale,
        isAdmin: user.isAdmin,
      },
    },
  }) as unknown as Parameters<typeof listConversationsEffect>[0];

export const rpcInternal = (message: string): RpcDomainError => ({
  _tag: "RpcInternalError",
  message,
});

export const rpcAuth = (message = "Not authenticated"): RpcDomainError => ({
  _tag: "RpcAuthError",
  message,
});

export type ServerWorkerBindingsEnv = WorkerBindingsEnv;
