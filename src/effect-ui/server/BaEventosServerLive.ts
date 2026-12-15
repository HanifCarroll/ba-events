/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http-api + effect/rpc server layer (see docs/effect-4.md) */
import { AsyncLocalStorage } from "node:async_hooks";

import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import {
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { RpcSerialization, RpcServer } from "effect/rpc";

import { checkApiRateLimit } from "#features/auth/api/rate-limit.server.ts";
import { d1UserStore } from "#features/auth/api/user-store.server.ts";
import { normalizeChatTurn } from "#features/chat/api/agent/shared-turn.server.ts";
import {
  createConversationEffect,
  deleteConversationEffect,
  getConversationEffect,
  listConversationsEffect,
  searchConversationsEffect,
  updateConversationEffect,
} from "#features/chat/api/conversations.server.ts";
import { forwardChatDeliveryEffect } from "#features/chat/api/delivery.server.ts";
import { POST as executeChat } from "#features/chat/api/execute.server.ts";
import { generateAndSaveTitle } from "#features/chat/api/generate-title.server.ts";
import { parseMainChatRequest } from "#features/chat/api/main-request.ts";
import { addMessageEffect } from "#features/chat/api/messages.server.ts";
import { parseChatTurnBootstrapInput } from "#features/chat/api/turn-authority.ts";
import {
  bootstrapChatTurnEffect,
  getConversationTurnsEffect,
} from "#features/chat/api/turns.server.ts";
import {
  parseDeliveryIdentity,
  verifyChatExecution,
} from "#features/chat/lib/delivery-protocol.ts";
import { loadAboutPage } from "#features/discovery/api/about-page.server.ts";
import { loadAgendaPage } from "#features/discovery/api/agenda-page.server.ts";
import {
  loadBarrioIndex,
  loadBarrioPage,
  loadEnglishBarrioPage,
  loadVenueIndex,
  loadVenuePage,
} from "#features/discovery/api/place-page.server.ts";
import type { EnglishBarrioSlug } from "#features/discovery/lib/place-pages.ts";
import {
  serveArtwork,
  type ArtworkBucket,
  type ArtworkImages,
} from "#features/events/api/artwork.server.ts";
import {
  getEventDetailDataEffect,
  getStandaloneEventDetailDataEffect,
} from "#features/events/api/detail.server.ts";
import {
  homeFeedOptions,
  readHomeFeed,
} from "#features/events/api/home-feed.server.ts";
import { submitEventIssueReport } from "#features/events/api/report-issue.server.ts";
import {
  nextHomeViewChange,
  pageHomeView,
  parseHomeFilter,
  selectHomeCollage,
  selectHomeView,
  type HomeAgendaEvent,
} from "#features/events/lib/home-feed.ts";
import { readSitemapUrls } from "#features/sitemap/api/sitemap-urls.server.ts";
import { renderSitemapXml } from "#features/sitemap/lib/sitemap-xml.ts";
import {
  getEnabledInstagramSourceCount,
  getEventArtwork,
  searchEventsWithFilters,
} from "#shared/lib/db/client.server.ts";
import { boundD1, useD1Binding } from "#shared/lib/db/d1-binding.server.ts";
import { isReadOnly } from "#shared/lib/db/read-only.ts";
import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";
import {
  feedbackAlertConfig,
  sendFeedbackAlert,
} from "#shared/lib/feedback/alert.server.ts";
import { proxyPosthogRequest } from "#shared/lib/posthog-proxy.server.ts";
import type { EventWithVenue, Neighborhood } from "#shared/lib/types.ts";

import {
  ApiConflictError,
  ApiNotFoundError,
  ApiRateLimitError,
  ApiUnauthorizedError,
  ApiUnavailableError,
  ApiValidationError,
  BaEventosApi,
  type AboutPagePayload,
  type BarrioIndexPayload,
  type CompactEvent,
  type VenueIndexPayload,
  type DiscoveryAgendaPayload,
  type EventDetail,
  type FullEventDetailPayload,
  type HomeAgendaPayload,
  type ReportEventIssueBody,
  type ReportEventIssueResponse,
} from "../api/BaEventosApi.ts";
import {
  BaEventosRpc,
  type RpcDomainError,
  type UserProfile,
} from "../api/BaEventosRpc.ts";
import { AuthActionError, AuthFeed } from "../services/AuthClient.ts";
import {
  CatalogFeed,
  CatalogNotFoundError,
  CatalogUnavailableError,
  FeedbackFailedError,
  SavedMutationError,
} from "../services/CatalogFeed.ts";
import { ChatBackend, ChatBackendError } from "../services/ChatRuntime.ts";
import {
  BaEventosWorkerEnv,
  type WorkerBindingsEnv as BaseWorkerBindingsEnv,
} from "../worker-env.ts";
import {
  checkRequestSecurity,
  SECURITY_HEADERS_RECORD,
  withSecurityHeaders,
} from "./security.ts";

export interface SessionActor {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly image: string | null;
  readonly locale: "en" | "es";
  readonly isAdmin: boolean;
}

export interface BaEventosBackendService {
  readonly readOnly: () => boolean;
  readonly currentSession: (
    request: Request
  ) => Effect.Effect<SessionActor | null>;
  readonly getHappeningSoon: Effect.Effect<ReadonlyArray<CompactEvent>>;
  readonly getHomeAgenda: (query: {
    readonly f?: string | undefined;
    readonly n?: string | undefined;
  }) => Effect.Effect<HomeAgendaPayload>;
  readonly getDiscoveryAgenda: (query: {
    readonly kind: "agenda" | "barrio" | "en-barrio" | "venue";
    readonly slug: string;
  }) => Effect.Effect<DiscoveryAgendaPayload | null>;
  readonly getBarrioIndex: (query: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<BarrioIndexPayload>;
  readonly getVenueIndex: (query: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<VenueIndexPayload>;
  readonly getAboutPage: (query: {
    readonly lang: "es" | "en";
  }) => Effect.Effect<AboutPagePayload>;
  readonly listEvents: (query: {
    readonly q?: string | undefined;
    readonly neighborhood?: string | undefined;
    readonly category?: string | undefined;
    readonly limit?: number | undefined;
  }) => Effect.Effect<ReadonlyArray<CompactEvent>>;
  readonly getEventById: (id: string) => Effect.Effect<EventDetail | null>;
  readonly getFullEventDetail: (
    id: string
  ) => Effect.Effect<FullEventDetailPayload | null>;
  readonly getSitemapXml: Effect.Effect<string>;
  readonly listSaved: (input: {
    readonly userId: string;
    readonly ids?: ReadonlyArray<string> | undefined;
  }) => Effect.Effect<{
    readonly events?: ReadonlyArray<CompactEvent> | undefined;
    readonly richEvents?: ReadonlyArray<Schema.JsonObject> | undefined;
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
}

const EMPTY_BARRIO_INDEX: BarrioIndexPayload = {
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

const emptyVenueIndex = (lang: "es" | "en"): VenueIndexPayload =>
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

const EMPTY_ABOUT_PAGE: AboutPagePayload = {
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
        currentSession: () => Effect.succeed(null),
        getHappeningSoon: Effect.succeed([]),
        getHomeAgenda: () =>
          Effect.succeed({ homeAgenda: null, sourceCount: 0 }),
        getDiscoveryAgenda: () => Effect.succeed(null),
        getBarrioIndex: ({ lang }) =>
          Effect.succeed({ ...EMPTY_BARRIO_INDEX, lang }),
        getVenueIndex: ({ lang }) => Effect.succeed(emptyVenueIndex(lang)),
        getAboutPage: ({ lang }) =>
          Effect.succeed({ ...EMPTY_ABOUT_PAGE, lang }),
        listEvents: () => Effect.succeed([]),
        getEventById: () => Effect.succeed(null),
        getFullEventDetail: () => Effect.succeed(null),
        getSitemapXml: Effect.succeed(
          '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'
        ),
        listSaved: () => Effect.succeed({ events: [] }),
        saveEvent: () => Effect.succeed("saved"),
        unsaveEvent: () => Effect.void,
        getCfBeaconToken: Effect.undefined,
        reportEventIssue: () =>
          Effect.succeed({
            status: 200,
            body: { ok: true, queuedCheck: false },
          }),
        submitFeedback: () => Effect.succeed("ok"),
        updateDisplayName: () => Effect.succeed(false),
        updateLocale: () => Effect.succeed(false),
        signOut: () => Effect.succeed(true),
        deleteAccount: () => Effect.succeed(false),
        listConversations: () => Effect.succeed([]),
        searchConversations: () => Effect.succeed([]),
        getConversation: () => Effect.succeed(null),
        createConversation: (_user, input) =>
          Effect.succeed({
            id: input.id ?? "conv-1",
            user_id: "user-1",
            title: input.title ?? null,
            created_at: new Date(0).toISOString(),
            updated_at: new Date(0).toISOString(),
          }),
        updateConversation: (_user, input) =>
          Effect.succeed({
            id: input.id,
            user_id: "user-1",
            title: input.title ?? null,
            created_at: new Date(0).toISOString(),
            updated_at: new Date(0).toISOString(),
          }),
        deleteConversation: () => Effect.succeed(true),
        addMessage: (_user, input) =>
          Effect.succeed({
            id: "msg-1",
            conversation_id: input.conversationId,
            role: input.role,
            content: input.content,
            created_at: new Date(0).toISOString(),
          }),
        generateAndSaveTitle: () => Effect.succeed("Buenos Aires plans"),
        passthroughAuth: () =>
          Effect.succeed(new Response("Auth unavailable", { status: 404 })),
        passthroughChat: () =>
          Effect.succeed(new Response("Chat unavailable", { status: 503 })),
        getPublicPosthogKey: Effect.undefined,
        passthroughArtwork: () =>
          Effect.succeed(new Response("Artwork not found", { status: 404 })),
        ...overrides,
      })
    );
}

const mapHomeAgendaEvent = (event: HomeAgendaEvent): CompactEvent => ({
  id: event.id,
  title: event.name,
  venueName: event.venue_name ?? null,
  neighborhood: event.venue_neighborhood ?? null,
  startsAt: event.starts_at,
  category: event.event_kind ?? null,
  isFree: Boolean(event.is_free),
  artworkUrl: event.image_url || null,
});

const toMinimalEvent = (user: SessionActor) =>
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

const rpcInternal = (message: string): RpcDomainError => ({
  _tag: "RpcInternalError",
  message,
});

const rpcAuth = (message = "Not authenticated"): RpcDomainError => ({
  _tag: "RpcAuthError",
  message,
});

interface WorkerBindingsEnv {
  readonly DB?: Parameters<
    typeof import("#features/auth/api/better-auth.server.ts").createBetterAuth
  >[1]["DB"];
  readonly AUTH_SECRET?: string;
  readonly GOOGLE_CLIENT_ID?: string;
  readonly GOOGLE_CLIENT_SECRET?: string;
  readonly EMAIL?: Parameters<
    typeof import("#features/auth/api/better-auth.server.ts").createBetterAuth
  >[1]["EMAIL"];
  readonly IMAGES?: ArtworkImages;
  readonly ARTWORK?: ArtworkBucket;
  readonly VECTORIZE?: unknown;
  readonly DB_READ_ONLY?: string;
  readonly CANONICAL_HOST?: string;
  readonly CHAT_DELIVERY?: unknown;
  readonly CHAT_DELIVERY_SECRET?: string;
  readonly PUBLIC_CF_BEACON_TOKEN?: string;
  readonly PUBLIC_POSTHOG_KEY?: string;
}

const workerEnvStorage = new AsyncLocalStorage<BaseWorkerBindingsEnv>();
let latestWorkerEnv: BaseWorkerBindingsEnv | undefined;

function toPureJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function getTestEnv(): WorkerBindingsEnv | undefined {
  return (globalThis as { readonly __baEventosTestEnv?: WorkerBindingsEnv })
    .__baEventosTestEnv;
}

function applyWorkerBindings(
  env: BaseWorkerBindingsEnv | undefined
): WorkerBindingsEnv | undefined {
  if (env) {
    latestWorkerEnv = env;
    useCloudflareBindings(env);
    useD1Binding(env);
  } else {
    useD1Binding(null);
  }
  return env as WorkerBindingsEnv | undefined;
}

async function readFallbackWorkerEnv(): Promise<
  BaseWorkerBindingsEnv | undefined
> {
  const stored = workerEnvStorage.getStore();
  if (stored) return stored;
  const cfWorkers = (await import("cloudflare:workers").catch(() => null)) as {
    readonly env?: BaseWorkerBindingsEnv;
  } | null;
  return (cfWorkers?.env ?? getTestEnv()) as BaseWorkerBindingsEnv | undefined;
}

const resolveWorkerEnvEffect = (): Effect.Effect<
  WorkerBindingsEnv | undefined
> =>
  Effect.serviceOption(BaEventosWorkerEnv).pipe(
    Effect.flatMap((provided) =>
      Option.isSome(provided)
        ? Effect.succeed(provided.value)
        : Effect.promise(() => readFallbackWorkerEnv())
    ),
    Effect.map(applyWorkerBindings)
  );

async function getWorkerEnv(): Promise<WorkerBindingsEnv | undefined> {
  return applyWorkerBindings(await readFallbackWorkerEnv());
}

const withWorkerEnv = <A, E>(
  run: (env: WorkerBindingsEnv | undefined) => Promise<A>,
  onError: (cause: unknown) => E
): Effect.Effect<A, E> =>
  resolveWorkerEnvEffect().pipe(
    Effect.flatMap((env) =>
      Effect.tryPromise({
        try: () =>
          env
            ? workerEnvStorage.run(env as BaseWorkerBindingsEnv, () => run(env))
            : run(undefined),
        catch: onError,
      })
    )
  );

async function loadWorkerBetterAuth(request: Request) {
  const env = await getWorkerEnv();
  if (!env?.DB || !env.AUTH_SECRET) return null;
  const { createBetterAuth } =
    await import("#features/auth/api/better-auth.server.ts");
  return createBetterAuth(new URL(request.url).origin, {
    DB: env.DB,
    AUTH_SECRET: env.AUTH_SECRET,
    ...(env.GOOGLE_CLIENT_ID !== undefined
      ? { GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID }
      : {}),
    ...(env.GOOGLE_CLIENT_SECRET !== undefined
      ? { GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET }
      : {}),
    ...(env.EMAIL !== undefined ? { EMAIL: env.EMAIL } : {}),
  });
}

function isNotFoundThrown(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 404
  );
}

export const BaEventosBackendLive: Layer.Layer<BaEventosBackend> =
  Layer.succeed(
    BaEventosBackend,
    BaEventosBackend.of({
      readOnly: () =>
        isReadOnly(
          (latestWorkerEnv ?? getTestEnv()) as WorkerBindingsEnv | undefined
        ),
      getCfBeaconToken: withWorkerEnv(
        async (env) =>
          env?.PUBLIC_CF_BEACON_TOKEN ?? process.env.PUBLIC_CF_BEACON_TOKEN,
        () => process.env.PUBLIC_CF_BEACON_TOKEN
      ).pipe(Effect.orElseSucceed(() => process.env.PUBLIC_CF_BEACON_TOKEN)),
      getPublicPosthogKey: withWorkerEnv(
        async (env) =>
          env?.PUBLIC_POSTHOG_KEY ?? process.env.PUBLIC_POSTHOG_KEY,
        () => process.env.PUBLIC_POSTHOG_KEY
      ).pipe(Effect.orElseSucceed(() => process.env.PUBLIC_POSTHOG_KEY)),
      currentSession: Effect.fn("BaEventosBackend.currentSession")(
        function* (request) {
          return yield* withWorkerEnv(
            async () => {
              const auth = await loadWorkerBetterAuth(request);
              if (!auth) return null;
              const session = await auth.api.getSession({
                headers: request.headers,
              });
              if (!session?.user) return null;
              const rawLocale = (session.user as { locale?: unknown }).locale;
              return {
                id: session.user.id,
                name: session.user.name,
                email: session.user.email,
                image: session.user.image ?? null,
                locale: rawLocale === "en" ? "en" : "es",
                isAdmin: false,
              } satisfies SessionActor;
            },
            () => null
          ).pipe(Effect.orElseSucceed(() => null));
        }
      ),

      getHappeningSoon: withWorkerEnv(
        async () => await readHomeFeed({}),
        () => ({ events: [] as HomeAgendaEvent[] })
      ).pipe(
        Effect.orElseSucceed(() => ({ events: [] as HomeAgendaEvent[] })),
        Effect.map((agenda) =>
          agenda.events.slice(0, 6).map(mapHomeAgendaEvent)
        ),
        Effect.withSpan("BaEventosBackend.getHappeningSoon")
      ),

      getHomeAgenda: Effect.fn("BaEventosBackend.getHomeAgenda")(
        function* (query) {
          return yield* withWorkerEnv(
            async () => {
              const filter = parseHomeFilter(query.f ?? null);
              const requested = query.n ?? null;
              const sourceCountPromise = getEnabledInstagramSourceCount().catch(
                () => 0
              );
              const [agenda, sourceCount] = await Promise.all([
                readHomeFeed(homeFeedOptions(undefined)).catch(() => null),
                sourceCountPromise,
              ]);
              if (!agenda) {
                return { homeAgenda: null, sourceCount };
              }
              return {
                homeAgenda: {
                  day: agenda.window.day,
                  view: pageHomeView(selectHomeView(agenda, filter), requested),
                  flyers: selectHomeCollage(agenda),
                  refreshInMs:
                    nextHomeViewChange(agenda, agenda.asOf) - agenda.asOf,
                },
                sourceCount,
              };
            },
            () => ({ homeAgenda: null, sourceCount: 0 })
          ).pipe(
            Effect.orElseSucceed(() => ({ homeAgenda: null, sourceCount: 0 }))
          );
        }
      ),

      getDiscoveryAgenda: Effect.fn("BaEventosBackend.getDiscoveryAgenda")(
        function* ({ kind, slug }) {
          return yield* withWorkerEnv(
            async (): Promise<DiscoveryAgendaPayload | null> => {
              const noopHeaders = () => {};
              if (kind === "agenda") {
                return toPureJson(
                  (await loadAgendaPage(
                    slug,
                    noopHeaders,
                    false
                  )) as unknown as DiscoveryAgendaPayload
                );
              }
              if (kind === "barrio") {
                return toPureJson(
                  (await loadBarrioPage(
                    slug,
                    noopHeaders,
                    false
                  )) as unknown as DiscoveryAgendaPayload
                );
              }
              if (kind === "en-barrio") {
                return toPureJson(
                  (await loadEnglishBarrioPage(
                    slug as EnglishBarrioSlug,
                    noopHeaders,
                    false
                  )) as unknown as DiscoveryAgendaPayload
                );
              }
              return toPureJson(
                (await loadVenuePage(
                  slug,
                  noopHeaders,
                  false
                )) as unknown as DiscoveryAgendaPayload
              );
            },
            (err) => (isNotFoundThrown(err) ? null : null)
          ).pipe(Effect.orElseSucceed(() => null));
        }
      ),

      getBarrioIndex: Effect.fn("BaEventosBackend.getBarrioIndex")(function* ({
        lang,
      }) {
        return yield* withWorkerEnv(
          async () => {
            const raw = await loadBarrioIndex(() => {}, false, lang);
            const mapEntry = (entry: (typeof raw.barrios)[number]) => ({
              slug: entry.slug,
              name: entry.name,
              href: entry.href,
              englishPage: entry.englishPage,
              weeklyCount: entry.weeklyCount,
              todayCount: entry.todayCount,
              laterCount: entry.laterCount,
              totalCount: entry.totalCount,
              venueCount: entry.venueCount,
              nextDateLabel: entry.nextDateLabel,
              kinds: [...entry.topKinds],
              sampleVenues: [] as string[],
            });
            return {
              lang: raw.lang,
              path: raw.path,
              canonical: raw.canonical,
              title: raw.title,
              heading: raw.heading,
              description: raw.description,
              updated: raw.updated,
              intro: raw.intro,
              barrios: raw.barrios.map(mapEntry),
              featured: raw.featured.map(mapEntry),
              activeWeeklyCount: raw.activeWeeklyCount,
              activeUpcomingCount: raw.activeUpcomingCount,
              weeklyEventTotal: raw.weeklyEventTotal,
            } satisfies BarrioIndexPayload;
          },
          () => ({ ...EMPTY_BARRIO_INDEX, lang })
        ).pipe(Effect.orElseSucceed(() => ({ ...EMPTY_BARRIO_INDEX, lang })));
      }),

      getVenueIndex: Effect.fn("BaEventosBackend.getVenueIndex")(function* ({
        lang,
      }) {
        return yield* withWorkerEnv(
          async () => {
            const raw = await loadVenueIndex(() => {}, false, lang);
            return {
              lang: raw.lang,
              path: raw.path,
              canonical: raw.canonical,
              title: raw.title,
              heading: raw.heading,
              description: raw.description,
              updated: raw.updated,
              intro: raw.intro,
              venues: raw.venues.map((entry) => ({
                id: entry.id,
                slug: entry.slug,
                name: entry.name,
                href: entry.href,
                neighborhood: entry.neighborhood,
                address: entry.address,
                upcomingCount: entry.upcomingCount,
                todayCount: entry.todayCount,
                kinds: [...entry.topKinds],
              })),
              totalEvents: raw.totalEvents,
              barrioCount: raw.barrioCount,
            } satisfies VenueIndexPayload;
          },
          () => emptyVenueIndex(lang)
        ).pipe(Effect.orElseSucceed(() => emptyVenueIndex(lang)));
      }),

      getAboutPage: Effect.fn("BaEventosBackend.getAboutPage")(function* ({
        lang,
      }) {
        return yield* withWorkerEnv(
          async () => {
            const path = lang === "en" ? "/en/about" : "/que-es-ba-eventos";
            return (await loadAboutPage(
              path,
              () => {},
              false
            )) as unknown as AboutPagePayload;
          },
          () => ({ ...EMPTY_ABOUT_PAGE, lang })
        ).pipe(Effect.orElseSucceed(() => ({ ...EMPTY_ABOUT_PAGE, lang })));
      }),

      listEvents: Effect.fn("BaEventosBackend.listEvents")(function* (query) {
        const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
        const rows = yield* withWorkerEnv(
          async () => {
            return await searchEventsWithFilters({
              ...(query.neighborhood !== undefined
                ? { neighborhoods: [query.neighborhood as Neighborhood] }
                : {}),
              ...(query.category !== undefined
                ? { categories: [query.category] }
                : {}),
            });
          },
          () => []
        ).pipe(Effect.orElseSucceed(() => []));
        return rows.slice(0, limit).map((row) => ({
          id: row.id,
          title: row.name,
          venueName: row.venue_name ?? null,
          neighborhood: row.venue_neighborhood ?? null,
          startsAt: row.starts_at,
          category: row.event_kind ?? null,
          isFree: Boolean(row.is_free),
          artworkUrl: row.image_url ?? null,
        }));
      }),

      getEventById: Effect.fn("BaEventosBackend.getEventById")(function* (id) {
        return yield* resolveWorkerEnvEffect().pipe(
          Effect.flatMap(() => getEventDetailDataEffect(id)),
          Effect.map((detail): EventDetail | null =>
            detail
              ? {
                  id: detail.event.id,
                  title: detail.event.name,
                  description:
                    detail.event.description_display_es ??
                    detail.event.description_es ??
                    null,
                  venueName: detail.event.venue_name ?? null,
                  neighborhood: detail.event.venue_neighborhood ?? null,
                  address: detail.event.venue_address ?? null,
                  startsAt: detail.event.starts_at,
                  endsAt: detail.event.ends_at ?? null,
                  category: detail.event.event_kind ?? null,
                  isFree: Boolean(detail.event.is_free),
                  ticketUrl: detail.event.ticket_url ?? null,
                  artworkUrl: detail.event.image_url ?? null,
                }
              : null
          ),
          Effect.catchDefect(() => Effect.succeed(null)),
          Effect.orElseSucceed(() => null)
        );
      }),

      getFullEventDetail: Effect.fn("BaEventosBackend.getFullEventDetail")(
        function* (id) {
          return yield* resolveWorkerEnvEffect().pipe(
            Effect.flatMap(() => getStandaloneEventDetailDataEffect(id)),
            Effect.map(
              (detail) =>
                toPureJson(detail) as unknown as FullEventDetailPayload
            ),
            Effect.catchDefect(() => Effect.succeed(null)),
            Effect.orElseSucceed(() => null)
          );
        }
      ),

      getSitemapXml: Effect.tryPromise({
        try: async () => {
          await getWorkerEnv();
          return renderSitemapXml(await readSitemapUrls(new Date()));
        },
        catch: () =>
          '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
      }).pipe(
        Effect.orElseSucceed(
          () =>
            '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'
        )
      ),

      listSaved: Effect.fn("BaEventosBackend.listSaved")(function* ({
        userId,
        ids,
      }) {
        yield* resolveWorkerEnvEffect();
        const db = boundD1();
        if (!db) return { events: [] };
        const store = d1UserStore(db);
        if (ids !== undefined) {
          const set = yield* Effect.tryPromise({
            try: () => store.savedMembership(userId, [...ids]),
            catch: () => new Set<string>(),
          }).pipe(Effect.orElseSucceed(() => new Set<string>()));
          return { savedIds: [...set] };
        }
        const events = yield* Effect.tryPromise({
          try: () => store.savedEvents(userId),
          catch: () => [],
        }).pipe(Effect.orElseSucceed(() => []));
        return {
          events: events.map((event) => ({
            id: event.id,
            title: event.name,
            venueName: event.venue_name ?? null,
            neighborhood: event.venue_neighborhood ?? null,
            startsAt: event.starts_at,
            category: event.event_kind ?? null,
            isFree: Boolean(event.is_free),
            artworkUrl: event.image_url ?? null,
          })),
          richEvents: toPureJson(
            events
          ) as unknown as ReadonlyArray<Schema.JsonObject>,
        };
      }),

      saveEvent: Effect.fn("BaEventosBackend.saveEvent")(
        function* (userId, eventId) {
          yield* resolveWorkerEnvEffect();
          const db = boundD1();
          if (!db) return "event_not_found" as const;
          return yield* Effect.tryPromise({
            try: () => d1UserStore(db).save(userId, eventId),
            catch: () => "event_not_found" as const,
          }).pipe(Effect.orElseSucceed(() => "event_not_found" as const));
        }
      ),

      unsaveEvent: Effect.fn("BaEventosBackend.unsaveEvent")(
        function* (userId, eventId) {
          yield* resolveWorkerEnvEffect();
          const db = boundD1();
          if (!db) return;
          yield* Effect.tryPromise({
            try: () => d1UserStore(db).unsave(userId, eventId),
            catch: () => undefined,
          }).pipe(Effect.orElseSucceed(() => undefined));
        }
      ),

      reportEventIssue: Effect.fn("BaEventosBackend.reportEventIssue")(
        function* ({ eventId, ip, payload }) {
          const env = yield* resolveWorkerEnvEffect();
          const limit = yield* Effect.tryPromise({
            try: () => checkApiRateLimit(ip),
            catch: () => null,
          }).pipe(Effect.orElseSucceed(() => null));
          if (!limit) {
            return {
              status: 503 as const,
              error: "Issue reports are temporarily unavailable.",
            };
          }
          if (!limit.success) {
            return {
              status: 429 as const,
              error: "Too many issue reports. Try again shortly.",
            };
          }
          const db = boundD1();
          if (!db) {
            return {
              status: 503 as const,
              error: "Issue reports are temporarily unavailable.",
            };
          }
          const outcome = yield* Effect.tryPromise({
            try: () =>
              submitEventIssueReport(db, eventId, payload, {
                ip,
                alertConfig: feedbackAlertConfig(
                  env as Parameters<typeof feedbackAlertConfig>[0]
                ),
              }),
            catch: () => null,
          }).pipe(
            Effect.orElseSucceed(() => ({
              status: 503 as const,
              body: { error: "Issue reports are temporarily unavailable." },
            }))
          );
          if (outcome.status === 200) {
            return { status: 200 as const, body: outcome.body };
          }
          return { status: outcome.status, error: outcome.body.error };
        }
      ),

      submitFeedback: Effect.fn("BaEventosBackend.submitFeedback")(function* ({
        ip,
        userId,
        message,
      }) {
        yield* resolveWorkerEnvEffect();
        const limit = yield* Effect.tryPromise({
          try: () => checkApiRateLimit(ip),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null));
        if (!limit) return "unavailable" as const;
        if (!limit.success) return "rate_limited" as const;
        const db = boundD1();
        if (!db) return "unavailable" as const;
        const inserted = yield* Effect.tryPromise({
          try: () =>
            db
              .prepare(
                "INSERT INTO product_feedback (id, user_id, message) VALUES (?, ?, ?)"
              )
              .bind(crypto.randomUUID(), userId, message)
              .run(),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null));
        if (!inserted) return "unavailable" as const;
        yield* Effect.tryPromise({
          try: () => sendFeedbackAlert(message, feedbackAlertConfig(undefined)),
          catch: () => undefined,
        }).pipe(Effect.orElseSucceed(() => undefined));
        return "ok" as const;
      }),

      updateDisplayName: Effect.fn("BaEventosBackend.updateDisplayName")(
        function* (userId, displayName) {
          yield* resolveWorkerEnvEffect();
          const db = boundD1();
          if (!db) return false;
          return yield* Effect.tryPromise({
            try: async () => {
              await d1UserStore(db).updateProfile(userId, {
                display_name: displayName,
              });
              return true;
            },
            catch: () => false,
          }).pipe(Effect.orElseSucceed(() => false));
        }
      ),

      updateLocale: Effect.fn("BaEventosBackend.updateLocale")(
        function* (userId, locale) {
          yield* resolveWorkerEnvEffect();
          const db = boundD1();
          if (!db) return false;
          return yield* Effect.tryPromise({
            try: async () => {
              await d1UserStore(db).updateProfile(userId, { locale });
              return true;
            },
            catch: () => false,
          }).pipe(Effect.orElseSucceed(() => false));
        }
      ),

      signOut: Effect.fn("BaEventosBackend.signOut")(function* (request) {
        return yield* Effect.tryPromise({
          try: async () => {
            const auth = await loadWorkerBetterAuth(request);
            if (!auth) return true;
            await auth.api.signOut({ headers: request.headers });
            return true;
          },
          catch: () => true,
        }).pipe(Effect.orElseSucceed(() => true));
      }),

      deleteAccount: Effect.fn("BaEventosBackend.deleteAccount")(
        function* (userId) {
          yield* resolveWorkerEnvEffect();
          const db = boundD1();
          if (!db) return false;
          return yield* Effect.tryPromise({
            try: async () => {
              await d1UserStore(db).deleteAccount(userId);
              return true;
            },
            catch: () => false,
          }).pipe(Effect.orElseSucceed(() => false));
        }
      ),

      listConversations: (user, limit) =>
        Effect.gen(function* () {
          yield* resolveWorkerEnvEffect();
          const result = yield* listConversationsEffect(
            toMinimalEvent(user),
            limit !== undefined ? { limit } : {}
          );
          return result.conversations.map((item) => ({
            id: item.id,
            title: item.title,
            updated_at: item.updated_at,
            ...(item.preview !== undefined ? { preview: item.preview } : {}),
          }));
        }).pipe(Effect.mapError((error) => rpcInternal(error.message))),

      searchConversations: (user, query, limit) =>
        resolveWorkerEnvEffect().pipe(
          Effect.flatMap(() =>
            searchConversationsEffect(toMinimalEvent(user), {
              query,
              ...(limit !== undefined ? { limit } : {}),
            })
          ),
          Effect.map((items) =>
            items.map((item) => ({
              id: item.id,
              title: item.title,
              updated_at: item.updated_at,
              ...(item.preview !== undefined ? { preview: item.preview } : {}),
            }))
          ),
          Effect.mapError((error) => rpcInternal(error.message))
        ),

      getConversation: (user, id) =>
        Effect.gen(function* () {
          yield* resolveWorkerEnvEffect();
          const minimal = toMinimalEvent(user);
          const detail = yield* getConversationEffect(minimal, { id });
          if (!detail) return null;
          const turns = yield* getConversationTurnsEffect(minimal, id).pipe(
            Effect.orElseSucceed(() => [])
          );
          return {
            conversation: {
              id: detail.id,
              user_id: detail.user_id ?? user.id,
              title: detail.title,
              created_at: detail.created_at,
              updated_at: detail.updated_at,
            },
            messages: detail.messages.map((message) => ({
              id: message.id,
              conversation_id: message.conversation_id,
              role: message.role,
              content: message.content,
              created_at: message.created_at,
              ...(message.client_message_id !== undefined
                ? { client_message_id: message.client_message_id }
                : {}),
              ...(message.visible_content !== undefined
                ? { visible_content: message.visible_content }
                : {}),
              ...(message.execution_trace !== undefined
                ? { execution_trace: message.execution_trace }
                : {}),
              ...(message.attached_data !== undefined
                ? {
                    attached_data: message.attached_data as Record<
                      string,
                      unknown
                    > | null,
                  }
                : {}),
              ...(message.response_contract_version !== undefined
                ? {
                    response_contract_version:
                      message.response_contract_version,
                  }
                : {}),
            })),
            turns: turns.map((turn) => ({
              id: turn.id,
              status: turn.status,
              content: turn.content,
              user_client_message_id: turn.user_client_message_id,
              assistant_client_message_id: turn.assistant_client_message_id,
            })),
          };
        }).pipe(Effect.mapError((error) => rpcInternal(error.message))),

      createConversation: (user, input) =>
        resolveWorkerEnvEffect().pipe(
          Effect.flatMap(() =>
            createConversationEffect(toMinimalEvent(user), {
              id: input.id ?? crypto.randomUUID(),
              ...(input.title !== undefined ? { title: input.title } : {}),
            })
          ),
          Effect.map((conv) => ({
            id: conv.id,
            user_id: conv.user_id ?? user.id,
            title: conv.title,
            created_at: conv.created_at,
            updated_at: conv.updated_at,
          })),
          Effect.mapError((error) => rpcInternal(error.message))
        ),

      updateConversation: (user, input) =>
        resolveWorkerEnvEffect().pipe(
          Effect.flatMap(() =>
            updateConversationEffect(toMinimalEvent(user), {
              id: input.id,
              updates: input.title !== undefined ? { title: input.title } : {},
            })
          ),
          Effect.map((conv) => ({
            id: conv.id,
            user_id: conv.user_id ?? user.id,
            title: conv.title,
            created_at: conv.created_at,
            updated_at: conv.updated_at,
          })),
          Effect.mapError((error) => rpcInternal(error.message))
        ),

      deleteConversation: (user, id) =>
        resolveWorkerEnvEffect().pipe(
          Effect.flatMap(() =>
            deleteConversationEffect(toMinimalEvent(user), { id })
          ),
          Effect.map(({ success }) => success),
          Effect.mapError((error) => rpcInternal(error.message))
        ),

      addMessage: (user, input) =>
        resolveWorkerEnvEffect().pipe(
          Effect.flatMap(() =>
            addMessageEffect(
              toMinimalEvent(user),
              input as Parameters<typeof addMessageEffect>[1]
            )
          ),
          Effect.map((message) => ({
            id: message.id,
            conversation_id: message.conversation_id,
            role: message.role,
            content: message.content,
            created_at: message.created_at,
          })),
          Effect.mapError((error) => rpcInternal(error.message))
        ),

      generateAndSaveTitle: (user, input) =>
        Effect.tryPromise({
          try: async () => {
            await getWorkerEnv();
            const result = await generateAndSaveTitle(
              toMinimalEvent(user),
              input
            );
            return result.title;
          },
          catch: (error) =>
            rpcInternal(
              error instanceof Error
                ? error.message
                : "Failed to generate title"
            ),
        }),

      passthroughAuth: Effect.fn("BaEventosBackend.passthroughAuth")(
        function* (request) {
          return yield* Effect.tryPromise({
            try: async () => {
              const auth = await loadWorkerBetterAuth(request);
              if (!auth) {
                return new Response("Auth configuration unavailable", {
                  status: 503,
                });
              }
              return auth.handler(request);
            },
            catch: () => new Response("Auth handler error", { status: 500 }),
          }).pipe(
            Effect.orElseSucceed(
              () => new Response("Auth handler error", { status: 500 })
            )
          );
        }
      ),

      passthroughChat: Effect.fn("BaEventosBackend.passthroughChat")(
        function* (request, action, turnId) {
          return yield* Effect.gen(function* () {
            const env = yield* resolveWorkerEnvEffect();
            const auth = yield* Effect.tryPromise({
              try: () => loadWorkerBetterAuth(request),
              catch: () => null,
            }).pipe(Effect.orElseSucceed(() => null));
            let sessionActor: SessionActor | null = null;
            if (auth) {
              const session = yield* Effect.tryPromise({
                try: () => auth.api.getSession({ headers: request.headers }),
                catch: () => null,
              }).pipe(Effect.orElseSucceed(() => null));
              if (session?.user) {
                const rawLocale = (session.user as { locale?: unknown }).locale;
                sessionActor = {
                  id: session.user.id,
                  name: session.user.name,
                  email: session.user.email,
                  image: session.user.image ?? null,
                  locale: rawLocale === "en" ? "en" : "es",
                  isAdmin: false,
                };
              }
            }
            const minimalEvent = {
              request,
              url: new URL(request.url),
              params: turnId ? { turnId } : {},
              locals: { user: sessionActor, session: null },
              platform: { env },
              getClientAddress: () =>
                request.headers.get("cf-connecting-ip") ??
                request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
                "127.0.0.1",
            } as unknown as Parameters<typeof forwardChatDeliveryEffect>[0];

            if (action === "bootstrap") {
              if (!sessionActor) {
                return Response.json(
                  { error: "Not authenticated" },
                  { status: 401 }
                );
              }
              const body = yield* Effect.tryPromise({
                try: () => request.json(),
                catch: () => null,
              }).pipe(Effect.orElseSucceed(() => null));
              if (!body || typeof body !== "object") {
                return Response.json(
                  { error: "Invalid request" },
                  { status: 400 }
                );
              }
              const input = parseChatTurnBootstrapInput(body);
              if (!input) {
                return Response.json(
                  { error: "Invalid request" },
                  { status: 400 }
                );
              }
              const normalized = normalizeChatTurn(input.content, input.locale);
              if (!normalized.originalQuery) {
                return Response.json(
                  { error: "Invalid request" },
                  { status: 400 }
                );
              }
              return yield* bootstrapChatTurnEffect(minimalEvent, {
                conversationId: input.conversationId,
                turnId: input.turnId,
                userClientMessageId: input.userClientMessageId,
                assistantClientMessageId: input.assistantClientMessageId,
                content: normalized.originalQuery,
                locale: normalized.locale,
              }).pipe(
                Effect.map((turn) => Response.json({ turn })),
                Effect.orElseSucceed(() =>
                  Response.json(
                    { error: "Unable to save chat turn" },
                    { status: 409 }
                  )
                )
              );
            }

            if (action === "execute") {
              const verified = yield* Effect.tryPromise({
                try: () =>
                  verifyChatExecution(
                    request.headers,
                    env?.CHAT_DELIVERY_SECRET
                  ),
                catch: () => false,
              }).pipe(Effect.orElseSucceed(() => false));
              if (!verified) {
                return new Response(null, { status: 404 });
              }
              return yield* Effect.tryPromise({
                try: () => executeChat(minimalEvent),
                catch: () =>
                  new ApiUnavailableError({ error: "Chat execution failed" }),
              });
            }

            if (action === "start") {
              const uuidRe =
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
              const text = yield* Effect.tryPromise({
                try: () => request.text(),
                catch: () => "",
              });
              if (new TextEncoder().encode(text).byteLength > 128 * 1024) {
                return new Response(null, { status: 413 });
              }
              const parsedBody = yield* Effect.try({
                try: () => parseMainChatRequest(JSON.parse(text)),
                catch: () =>
                  new ApiValidationError({ error: "Invalid JSON payload" }),
              }).pipe(Effect.orElseSucceed(() => null));
              const identity = parseDeliveryIdentity(
                parsedBody?.turnId,
                request.headers
              );
              if (
                !identity ||
                !parsedBody ||
                ![
                  parsedBody.conversationId,
                  parsedBody.userClientMessageId,
                  parsedBody.assistantClientMessageId,
                ].every(
                  (value) => typeof value === "string" && uuidRe.test(value)
                )
              ) {
                return new Response(null, { status: 400 });
              }
              return yield* forwardChatDeliveryEffect(
                minimalEvent,
                identity,
                "start",
                text
              );
            }

            const identity = parseDeliveryIdentity(turnId, request.headers);
            if (!identity) {
              return new Response(null, { status: 400 });
            }
            return yield* forwardChatDeliveryEffect(
              minimalEvent,
              identity,
              action
            );
          }).pipe(
            Effect.orElseSucceed(
              () =>
                new Response(
                  JSON.stringify({ error: "Chat delivery unavailable" }),
                  {
                    status: 503,
                    headers: { "content-type": "application/json" },
                  }
                )
            )
          );
        }
      ),

      passthroughArtwork: Effect.fn("BaEventosBackend.passthroughArtwork")(
        function* (request, id, variant) {
          return yield* withWorkerEnv(
            async (env) =>
              await serveArtwork({
                request,
                id,
                variant,
                images: env?.IMAGES,
                bucket: env?.ARTWORK,
                lookup: getEventArtwork,
              }),
            () => new Response("Artwork unavailable", { status: 404 })
          ).pipe(
            Effect.orElseSucceed(
              () => new Response("Artwork unavailable", { status: 404 })
            )
          );
        }
      ),
    })
  );

const MAX_FEEDBACK_LENGTH = 2000;
const MAX_SAVED_IDS = 100;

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
          Effect.map((data) => ({
            success: true as const,
            data,
            meta: { total: data.length },
          }))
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
        backend.getEventById(params.id).pipe(
          Effect.filterOrFail(
            (detail): detail is EventDetail => detail !== null,
            () => new ApiNotFoundError({ error: "Event not found" })
          )
        )
      )
      .handle("discoveryEvent", ({ params }) =>
        backend.getFullEventDetail(params.id).pipe(
          Effect.filterOrFail(
            (detail): detail is FullEventDetailPayload => detail !== null,
            () => new ApiNotFoundError({ error: "Event not found" })
          )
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
        backend.getAboutPage({ lang: query.lang })
      );
  })
);

const SavedHandlers = HttpApiBuilder.group(
  BaEventosApi,
  "saved",
  Effect.fn(function* (handlers) {
    const backend = yield* BaEventosBackend;
    const requireSession = (
      request: HttpServerRequest.HttpServerRequest,
      expectedUserId: string | undefined
    ) =>
      Effect.gen(function* () {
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

const rpcSyntheticRequest = (
  headers: Readonly<Record<string, string | undefined>>
) => {
  const webHeaders = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) webHeaders.set(key, value);
  }
  const host = webHeaders.get("host") ?? "baeventos.com";
  return new Request(`https://${host}/api/rpc`, { headers: webHeaders });
};

const BaEventosRpcHandlers = BaEventosRpc.toLayer(
  Effect.gen(function* () {
    const backend = yield* BaEventosBackend;
    const currentUser = (
      headers: Readonly<Record<string, string | undefined>>
    ) => backend.currentSession(rpcSyntheticRequest(headers));
    const requireUser = (
      headers: Readonly<Record<string, string | undefined>>
    ) =>
      currentUser(headers).pipe(
        Effect.filterOrFail(
          (user): user is SessionActor => user !== null,
          () => rpcAuth()
        )
      );

    return {
      getProfile: (_payload, { headers }) =>
        currentUser(headers).pipe(
          Effect.map((user): UserProfile | null =>
            user
              ? {
                  id: user.id,
                  name: user.name,
                  email: user.email,
                  image: user.image,
                  locale: user.locale,
                  isAdmin: user.isAdmin,
                }
              : null
          )
        ),
      updateDisplayName: ({ displayName }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) =>
            backend.updateDisplayName(user.id, displayName.trim())
          ),
          Effect.map((ok) => ({ ok }))
        ),
      updateLocalePreference: ({ locale }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.updateLocale(user.id, locale)),
          Effect.map((ok) => ({ ok }))
        ),
      signOut: (_payload, { headers }) =>
        backend
          .signOut(rpcSyntheticRequest(headers))
          .pipe(Effect.map((ok) => ({ ok }))),
      deleteAccount: (_payload, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.deleteAccount(user.id)),
          Effect.map((ok) => ({ ok }))
        ),
      listConversations: ({ limit }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.listConversations(user, limit))
        ),
      searchConversations: ({ query, limit }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) =>
            backend.searchConversations(user, query, limit)
          )
        ),
      getConversation: ({ id }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.getConversation(user, id))
        ),
      createConversation: (input, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.createConversation(user, input))
        ),
      updateConversation: (input, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.updateConversation(user, input))
        ),
      deleteConversation: ({ id }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.deleteConversation(user, id)),
          Effect.map((deleted) => ({ deleted }))
        ),
      addMessage: (input, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.addMessage(user, input))
        ),
      generateAndSaveTitle: (input, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.generateAndSaveTitle(user, input)),
          Effect.map((title) => ({ title }))
        ),
    };
  })
);

const PassthroughRoutes = HttpRouter.addAll(
  Effect.gen(function* () {
    const backend = yield* BaEventosBackend;
    return [
      HttpRouter.route("*", "/api/auth/*", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughAuth(webRequest);
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/chat", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(webRequest, "start");
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/chat/bootstrap", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(
            webRequest,
            "bootstrap"
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/chat/execute", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(
            webRequest,
            "execute"
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("GET", "/api/chat/:turnId/stream", (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(
            webRequest,
            "stream",
            params.turnId
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("POST", "/api/chat/:turnId/stop", (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughChat(
            webRequest,
            "stop",
            params.turnId
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("GET", "/api/event-artwork/:id/:variant", (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* backend.passthroughArtwork(
            webRequest,
            params.id ?? "",
            params.variant ?? ""
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("GET", "/sitemap.xml", () =>
        Effect.gen(function* () {
          const xml = yield* backend.getSitemapXml;
          return HttpServerResponse.text(xml, {
            status: 200,
            contentType: "application/xml",
            headers: { "cache-control": "public, max-age=3600" },
          });
        })
      ),
      HttpRouter.route("*", "/_m", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* Effect.promise(() =>
            proxyPosthogRequest(webRequest)
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("*", "/_m/*", (request) =>
        Effect.gen(function* () {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
            Effect.orDie
          );
          const response = yield* Effect.promise(() =>
            proxyPosthogRequest(webRequest)
          );
          return HttpServerResponse.fromWeb(response);
        })
      ),
      HttpRouter.route("GET", "/20:rest", () =>
        Effect.succeed(
          HttpServerResponse.text("Gone", {
            status: 410,
            headers: { "cache-control": "public, max-age=86400" },
          })
        )
      ),
    ];
  })
);

export const BaEventosApiLayer = HttpApiBuilder.layer(BaEventosApi).pipe(
  Layer.provide([
    SystemHandlers,
    EventsHandlers,
    DiscoveryHandlers,
    SavedHandlers,
    FeedbackHandlers,
    HttpServer.layerServices,
  ])
);

export const BaEventosRpcLayer = RpcServer.layerHttp({
  group: BaEventosRpc,
  path: "/api/rpc",
  protocol: "http",
}).pipe(Layer.provide([BaEventosRpcHandlers, RpcSerialization.layerJson]));

export const BaEventosServerRoutes = Layer.mergeAll(
  BaEventosApiLayer,
  BaEventosRpcLayer,
  PassthroughRoutes
);

export function makeRequestCatalogFeedLayer(
  backend: BaEventosBackendService,
  options: {
    readonly request: Request;
    readonly locale: "es" | "en";
    readonly session: SessionActor | null;
    readonly onNotFound?: () => void;
  }
): Layer.Layer<CatalogFeed> {
  return Layer.succeed(
    CatalogFeed,
    CatalogFeed.of({
      happeningSoon: backend.getHappeningSoon,
      getHomeAgenda: (args) => backend.getHomeAgenda(args),
      getDiscoveryAgenda: (args) =>
        backend.getDiscoveryAgenda(args).pipe(
          Effect.filterOrFail(
            (data): data is DiscoveryAgendaPayload => data !== null,
            () => {
              options.onNotFound?.();
              return new CatalogNotFoundError({ message: "Not found" });
            }
          )
        ),
      getBarrioIndex: (args) => backend.getBarrioIndex(args),
      getVenueIndex: (args) => backend.getVenueIndex(args),
      getAboutPage: (args) => backend.getAboutPage(args),
      getEventDetail: ({ id }) =>
        backend.getFullEventDetail(id).pipe(
          Effect.filterOrFail(
            (detail): detail is FullEventDetailPayload => detail !== null,
            () => {
              options.onNotFound?.();
              return new CatalogNotFoundError({ message: "Event not found" });
            }
          )
        ),
      getSession: Effect.succeed(options.session),
      getLocale: Effect.succeed(options.locale),
      isEventSaved: ({ eventId, userId }) =>
        backend.listSaved({ userId, ids: [eventId] }).pipe(
          Effect.map((res) => (res.savedIds ?? []).includes(eventId)),
          Effect.mapError(
            () =>
              new CatalogUnavailableError({
                message: "Unable to read saved status",
              })
          )
        ),
      setEventSaved: ({ eventId, userId, saved }) =>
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
          : backend.unsaveEvent(userId, eventId).pipe(Effect.as(false)),
      reportEventIssue: ({ eventId, ...payload }) =>
        backend
          .reportEventIssue({
            eventId,
            ip: options.request.headers.get("cf-connecting-ip") ?? "127.0.0.1",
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
          ),
      submitFeedback: ({ message }) =>
        backend
          .submitFeedback({
            ip: options.request.headers.get("cf-connecting-ip") ?? "127.0.0.1",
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
          ),
      signOut: backend.signOut(options.request).pipe(Effect.asVoid),
      updateLocalePreference: ({ locale }) =>
        options.session
          ? backend.updateLocale(options.session.id, locale).pipe(Effect.asVoid)
          : Effect.void,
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
      sendMagicLink: () =>
        Effect.fail(new AuthActionError({ message: "Browser only" })),
      signInWithGoogle: () =>
        Effect.fail(new AuthActionError({ message: "Browser only" })),
      updateDisplayName: () =>
        Effect.fail(new AuthActionError({ message: "Browser only" })),
      deleteAccount: Effect.fail(
        new AuthActionError({ message: "Browser only" })
      ),
      signOut: Effect.void,
      listSavedEvents: backend.listSaved({ userId: session.id }).pipe(
        Effect.map(
          (res) =>
            (res.richEvents ?? []) as unknown as ReadonlyArray<EventWithVenue>
        ),
        Effect.mapError(
          () => new AuthActionError({ message: "Unable to load saved events" })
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
      listConversations: (limit) =>
        backend.listConversations(session, limit).pipe(
          Effect.mapError(
            () =>
              new ChatBackendError({
                message: "Unable to load conversations",
              })
          )
        ),
      getConversation: (id) =>
        backend
          .getConversation(session, id)
          .pipe(
            Effect.mapError(
              () =>
                new ChatBackendError({ message: "Unable to load conversation" })
            )
          ),
      deleteConversation: (id) =>
        backend.deleteConversation(session, id).pipe(
          Effect.mapError(
            () =>
              new ChatBackendError({
                message: "Unable to delete conversation",
              })
          )
        ),
      addMessage: (input) =>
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
          ),
      generateTitle: () =>
        Effect.fail(new ChatBackendError({ message: "Browser only" })),
      bootstrapTurn: () =>
        Effect.fail(new ChatBackendError({ message: "Browser only" })),
      stopTurn: () =>
        Effect.fail(new ChatBackendError({ message: "Browser only" })),
      streamTurn: () => Stream.empty,
    })
  );
}

export function wrapWithBaEventosSecurity(
  inner: (request: Request) => Promise<Response>,
  options: {
    readonly canonicalHost?: string | undefined;
    readonly getEnv?: (() => Promise<unknown>) | undefined;
  } = {}
): (request: Request) => Promise<Response> {
  return async (request: Request) => {
    const env = options.getEnv ? await options.getEnv() : undefined;
    const blocked = checkRequestSecurity(request, {
      ...(env !== undefined ? { env } : {}),
      ...(options.canonicalHost !== undefined
        ? { canonicalHost: options.canonicalHost }
        : {}),
    });
    if (blocked) return blocked;
    const response = await inner(request);
    return withSecurityHeaders(response);
  };
}

export const BaEventosSecurityMiddleware = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const webRequest = yield* HttpServerRequest.toWeb(request).pipe(
        Effect.orDie
      );
      const workerEnv = yield* resolveWorkerEnvEffect();
      const canonicalHost =
        workerEnv?.CANONICAL_HOST?.trim() || "baeventos.com";
      const blocked = checkRequestSecurity(webRequest, {
        ...(workerEnv !== undefined ? { env: workerEnv } : {}),
        canonicalHost,
      });
      if (blocked) {
        return HttpServerResponse.fromWeb(blocked);
      }
      const response = yield* httpEffect;

      return HttpServerResponse.setHeaders(response, SECURITY_HEADERS_RECORD);
    }),
  { global: true }
);
