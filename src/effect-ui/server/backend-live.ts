/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http-api + effect/rpc server layer (see docs/effect-4.md) */
import { Clock, Effect, Layer, Schema } from "effect";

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
import { loadAboutPage } from "#features/discovery/api/about-page.server.ts";
import { loadAgendaPage } from "#features/discovery/api/agenda-page.server.ts";
import {
  loadBarrioIndex,
  loadBarrioPage,
  loadEnglishBarrioPage,
  loadVenueIndex,
  loadVenuePage,
} from "#features/discovery/api/place-page.server.ts";
import { getStandaloneEventDetailDataEffect } from "#features/discovery/api/standalone-event-detail.server.ts";
import type { EnglishBarrioSlug } from "#features/discovery/lib/place-pages.ts";
import { serveArtwork } from "#features/events/api/artwork.server.ts";
import { getEventDetailDataEffect } from "#features/events/api/detail.server.ts";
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
import {
  confirmNewsletterSubscription,
  createNewsletterDeps,
  handleResendWebhook,
  publishWeeklyNewsletter,
  resolveResendConfig,
  subscribeToNewsletter,
  updateNewsletterPreferences,
} from "#features/newsletter/api/newsletter-service.server.ts";
import { makeD1NewsletterStore } from "#features/newsletter/api/newsletter-store.server.ts";
import { readSitemapUrls } from "#features/sitemap/api/sitemap-urls.server.ts";
import { renderSitemapXml } from "#features/sitemap/lib/sitemap-xml.ts";
import {
  parseDeliveryIdentity,
  verifyChatExecution,
} from "#shared/contracts/chat-delivery.ts";
import { NewsletterPublishBodySchema } from "#shared/contracts/newsletter.ts";
import { isUuid } from "#shared/contracts/primitives.ts";
import { toPublicRichEvent } from "#shared/contracts/public-catalog.ts";
import { redactEventLocation } from "#shared/domain/public-location.ts";
import {
  getEnabledInstagramSourceCount,
  getEventArtwork,
  searchEventsWithFilters,
} from "#shared/lib/db/client.server.ts";
import { isReadOnly } from "#shared/lib/db/read-only.ts";
import { readAppConfig } from "#shared/lib/effect/config.ts";
import {
  feedbackAlertConfig,
  sendFeedbackAlert,
} from "#shared/lib/feedback/alert.server.ts";
import type { Neighborhood } from "#shared/lib/types.ts";

import {
  ApiUnavailableError,
  ApiValidationError,
  type AboutPagePayload,
  type BarrioIndexPayload,
  type DiscoveryAgendaPayload,
  type EventDetail,
  type FullEventDetailPayload,
  type VenueIndexPayload,
} from "../api/BaEventosApi.ts";
import {
  BaEventosBackend,
  EMPTY_ABOUT_PAGE,
  EMPTY_BARRIO_INDEX,
  emptyVenueIndex,
  mapHomeAgendaEvent,
  rpcInternal,
  toMinimalEvent,
  type SessionActor,
} from "./backend-types.ts";
import {
  currentStoredWorkerEnv,
  isNotFoundThrown,
  loadWorkerBetterAuth,
  resolveD1,
  toPureJson,
  withResolvedBindings,
  withWorkerEnv,
} from "./worker-context.ts";

const EMPTY_SITEMAP_XML =
  '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>';

export function makeBaEventosBackendLive(
  sessionOverride?: (request: Request) => SessionActor | null
): Layer.Layer<BaEventosBackend> {
  return Layer.succeed(
    BaEventosBackend,
    BaEventosBackend.of({
      readOnly: () => isReadOnly(currentStoredWorkerEnv()),
      getCfBeaconToken: withWorkerEnv(
        async (env) =>
          readAppConfig(env as Record<string, unknown> | undefined)
            .publicCfBeaconToken,
        () => readAppConfig().publicCfBeaconToken
      ).pipe(Effect.orElseSucceed(() => readAppConfig().publicCfBeaconToken)),
      getPublicPosthogKey: withWorkerEnv(
        async (env) =>
          readAppConfig(env as Record<string, unknown> | undefined)
            .publicPosthogKey,
        () => readAppConfig().publicPosthogKey
      ).pipe(Effect.orElseSucceed(() => readAppConfig().publicPosthogKey)),

      currentSession: Effect.fn("BaEventosBackend.currentSession")(
        function* (request) {
          if (sessionOverride) {
            return sessionOverride(request);
          }
          return yield* withWorkerEnv(
            async (env) => {
              const auth = await loadWorkerBetterAuth(request, env);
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
          async () =>
            await searchEventsWithFilters({
              ...(query.neighborhood !== undefined
                ? { neighborhoods: [query.neighborhood as Neighborhood] }
                : {}),
              ...(query.category !== undefined
                ? { categories: [query.category] }
                : {}),
            }),
          () => []
        ).pipe(Effect.orElseSucceed(() => []));
        return rows.slice(0, limit).map((rawRow) => {
          const row = redactEventLocation(rawRow);
          return {
            id: row.id,
            title: row.name,
            venueName: row.venue_name ?? null,
            neighborhood: row.venue_neighborhood ?? null,
            startsAt: row.starts_at,
            category: row.event_kind ?? null,
            isFree: Boolean(row.is_free),
            artworkUrl: row.image_url ?? null,
          };
        });
      }),

      getEventById: Effect.fn("BaEventosBackend.getEventById")(function* (id) {
        return yield* withResolvedBindings(() =>
          getEventDetailDataEffect(id)
        ).pipe(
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
          return yield* withResolvedBindings(() =>
            getStandaloneEventDetailDataEffect(id)
          ).pipe(
            Effect.map(
              (detail) =>
                toPureJson({
                  ...detail,
                  event: toPublicRichEvent(detail.event),
                }) as unknown as FullEventDetailPayload
            ),
            Effect.catchDefect(() => Effect.succeed(null)),
            Effect.orElseSucceed(() => null)
          );
        }
      ),

      getSitemapXml: Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        return yield* withWorkerEnv(
          async () => renderSitemapXml(await readSitemapUrls(new Date(nowMs))),
          () => EMPTY_SITEMAP_XML
        ).pipe(Effect.orElseSucceed(() => EMPTY_SITEMAP_XML));
      }),

      listSaved: Effect.fn("BaEventosBackend.listSaved")(function* ({
        userId,
        ids,
      }) {
        return yield* withResolvedBindings((env) =>
          Effect.gen(function* () {
            const db = resolveD1(env);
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
            const richEvents = events.map(toPublicRichEvent);
            return {
              events: richEvents.map((event) => ({
                id: event.id,
                title: event.name,
                venueName: event.venue_name ?? null,
                neighborhood: event.venue_neighborhood ?? null,
                startsAt: event.starts_at,
                category: event.event_kind ?? null,
                isFree: Boolean(event.is_free),
                artworkUrl: event.image_url ?? null,
              })),
              richEvents,
            };
          })
        );
      }),

      saveEvent: Effect.fn("BaEventosBackend.saveEvent")(
        function* (userId, eventId) {
          return yield* withResolvedBindings((env) => {
            const db = resolveD1(env);
            if (!db) return Effect.succeed("event_not_found" as const);
            return Effect.tryPromise({
              try: () => d1UserStore(db).save(userId, eventId),
              catch: () => "event_not_found" as const,
            }).pipe(Effect.orElseSucceed(() => "event_not_found" as const));
          });
        }
      ),

      unsaveEvent: Effect.fn("BaEventosBackend.unsaveEvent")(
        function* (userId, eventId) {
          yield* withResolvedBindings((env) => {
            const db = resolveD1(env);
            if (!db) return Effect.void;
            return Effect.tryPromise({
              try: () => d1UserStore(db).unsave(userId, eventId),
              catch: () => undefined,
            }).pipe(Effect.orElseSucceed(() => undefined));
          });
        }
      ),

      reportEventIssue: Effect.fn("BaEventosBackend.reportEventIssue")(
        function* ({ eventId, ip, payload }) {
          return yield* withResolvedBindings((env) =>
            Effect.gen(function* () {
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
              const db = resolveD1(env);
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
                  body: {
                    error: "Issue reports are temporarily unavailable.",
                  },
                }))
              );
              if (outcome.status === 200) {
                return { status: 200 as const, body: outcome.body };
              }
              return { status: outcome.status, error: outcome.body.error };
            })
          );
        }
      ),

      submitFeedback: Effect.fn("BaEventosBackend.submitFeedback")(function* ({
        ip,
        userId,
        message,
      }) {
        return yield* withResolvedBindings((env) =>
          Effect.gen(function* () {
            const limit = yield* Effect.tryPromise({
              try: () => checkApiRateLimit(ip),
              catch: () => null,
            }).pipe(Effect.orElseSucceed(() => null));
            if (!limit) return "unavailable" as const;
            if (!limit.success) return "rate_limited" as const;
            const db = resolveD1(env);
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
              try: () =>
                sendFeedbackAlert(
                  message,
                  feedbackAlertConfig(
                    env as Parameters<typeof feedbackAlertConfig>[0]
                  )
                ),
              catch: () => undefined,
            }).pipe(Effect.orElseSucceed(() => undefined));
            return "ok" as const;
          })
        );
      }),

      updateDisplayName: Effect.fn("BaEventosBackend.updateDisplayName")(
        function* (userId, displayName) {
          return yield* withResolvedBindings((env) => {
            const db = resolveD1(env);
            if (!db) return Effect.succeed(false);
            return Effect.tryPromise({
              try: async () => {
                await d1UserStore(db).updateProfile(userId, {
                  display_name: displayName,
                });
                return true;
              },
              catch: () => false,
            }).pipe(Effect.orElseSucceed(() => false));
          });
        }
      ),

      updateLocale: Effect.fn("BaEventosBackend.updateLocale")(
        function* (userId, locale) {
          return yield* withResolvedBindings((env) => {
            const db = resolveD1(env);
            if (!db) return Effect.succeed(false);
            return Effect.tryPromise({
              try: async () => {
                await d1UserStore(db).updateProfile(userId, { locale });
                return true;
              },
              catch: () => false,
            }).pipe(Effect.orElseSucceed(() => false));
          });
        }
      ),

      signOut: Effect.fn("BaEventosBackend.signOut")(function* (request) {
        return yield* withWorkerEnv(
          async (env) => {
            const auth = await loadWorkerBetterAuth(request, env);
            if (!auth) return true;
            await auth.api.signOut({ headers: request.headers });
            return true;
          },
          () => true
        ).pipe(Effect.orElseSucceed(() => true));
      }),

      deleteAccount: Effect.fn("BaEventosBackend.deleteAccount")(
        function* (userId) {
          return yield* withResolvedBindings((env) => {
            const db = resolveD1(env);
            if (!db) return Effect.succeed(false);
            return Effect.tryPromise({
              try: async () => {
                await d1UserStore(db).deleteAccount(userId);
                return true;
              },
              catch: () => false,
            }).pipe(Effect.orElseSucceed(() => false));
          });
        }
      ),

      listConversations: Effect.fn("BaEventosBackend.listConversations")(
        function* (user, limit) {
          return yield* withResolvedBindings(() =>
            listConversationsEffect(
              toMinimalEvent(user),
              limit !== undefined ? { limit } : {}
            )
          ).pipe(
            Effect.map((result) =>
              result.conversations.map((item) => ({
                id: item.id,
                title: item.title,
                updated_at: item.updated_at,
                ...(item.preview !== undefined
                  ? { preview: item.preview }
                  : {}),
              }))
            ),
            Effect.mapError((error) => rpcInternal(error.message))
          );
        }
      ),

      searchConversations: Effect.fn("BaEventosBackend.searchConversations")(
        function* (user, query, limit) {
          return yield* withResolvedBindings(() =>
            searchConversationsEffect(toMinimalEvent(user), {
              query,
              ...(limit !== undefined ? { limit } : {}),
            })
          ).pipe(
            Effect.map((items) =>
              items.map((item) => ({
                id: item.id,
                title: item.title,
                updated_at: item.updated_at,
                ...(item.preview !== undefined
                  ? { preview: item.preview }
                  : {}),
              }))
            ),
            Effect.mapError((error) => rpcInternal(error.message))
          );
        }
      ),

      getConversation: Effect.fn("BaEventosBackend.getConversation")(
        function* (user, id) {
          return yield* withResolvedBindings(() =>
            Effect.gen(function* () {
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
            })
          ).pipe(Effect.mapError((error) => rpcInternal(error.message)));
        }
      ),

      createConversation: Effect.fn("BaEventosBackend.createConversation")(
        function* (user, input) {
          return yield* withResolvedBindings(() =>
            createConversationEffect(toMinimalEvent(user), {
              id: input.id ?? crypto.randomUUID(),
              ...(input.title !== undefined ? { title: input.title } : {}),
            })
          ).pipe(
            Effect.map((conv) => ({
              id: conv.id,
              user_id: conv.user_id ?? user.id,
              title: conv.title,
              created_at: conv.created_at,
              updated_at: conv.updated_at,
            })),
            Effect.mapError((error) => rpcInternal(error.message))
          );
        }
      ),

      updateConversation: Effect.fn("BaEventosBackend.updateConversation")(
        function* (user, input) {
          return yield* withResolvedBindings(() =>
            updateConversationEffect(toMinimalEvent(user), {
              id: input.id,
              updates: input.title !== undefined ? { title: input.title } : {},
            })
          ).pipe(
            Effect.map((conv) => ({
              id: conv.id,
              user_id: conv.user_id ?? user.id,
              title: conv.title,
              created_at: conv.created_at,
              updated_at: conv.updated_at,
            })),
            Effect.mapError((error) => rpcInternal(error.message))
          );
        }
      ),

      deleteConversation: Effect.fn("BaEventosBackend.deleteConversation")(
        function* (user, id) {
          return yield* withResolvedBindings(() =>
            deleteConversationEffect(toMinimalEvent(user), { id })
          ).pipe(
            Effect.map(({ success }) => success),
            Effect.mapError((error) => rpcInternal(error.message))
          );
        }
      ),

      addMessage: Effect.fn("BaEventosBackend.addMessage")(
        function* (user, input) {
          return yield* withResolvedBindings(() =>
            addMessageEffect(
              toMinimalEvent(user),
              input as Parameters<typeof addMessageEffect>[1]
            )
          ).pipe(
            Effect.map((message) => ({
              id: message.id,
              conversation_id: message.conversation_id,
              role: message.role,
              content: message.content,
              created_at: message.created_at,
            })),
            Effect.mapError((error) => rpcInternal(error.message))
          );
        }
      ),

      generateAndSaveTitle: Effect.fn("BaEventosBackend.generateAndSaveTitle")(
        function* (user, input) {
          return yield* withWorkerEnv(
            async () => {
              const result = await generateAndSaveTitle(
                toMinimalEvent(user),
                input
              );
              return result.title;
            },
            (error) =>
              rpcInternal(
                error instanceof Error
                  ? error.message
                  : "Failed to generate title"
              )
          );
        }
      ),

      passthroughAuth: Effect.fn("BaEventosBackend.passthroughAuth")(
        function* (request) {
          return yield* withWorkerEnv(
            async (env) => {
              const auth = await loadWorkerBetterAuth(request, env);
              if (!auth) {
                return new Response("Auth configuration unavailable", {
                  status: 503,
                });
              }
              return auth.handler(request);
            },
            () => new Response("Auth handler error", { status: 500 })
          ).pipe(
            Effect.orElseSucceed(
              () => new Response("Auth handler error", { status: 500 })
            )
          );
        }
      ),

      passthroughChat: Effect.fn("BaEventosBackend.passthroughChat")(
        function* (request, action, turnId) {
          return yield* withResolvedBindings((env) =>
            Effect.gen(function* () {
              let sessionActor: SessionActor | null = null;
              if (sessionOverride) {
                sessionActor = sessionOverride(request);
              } else {
                const auth = yield* Effect.tryPromise({
                  try: () => loadWorkerBetterAuth(request, env),
                  catch: () => null,
                }).pipe(Effect.orElseSucceed(() => null));
                if (auth) {
                  const session = yield* Effect.tryPromise({
                    try: () =>
                      auth.api.getSession({ headers: request.headers }),
                    catch: () => null,
                  }).pipe(Effect.orElseSucceed(() => null));
                  if (session?.user) {
                    const rawLocale = (session.user as { locale?: unknown })
                      .locale;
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
              }
              const minimalEvent = {
                request,
                url: new URL(request.url),
                params: turnId ? { turnId } : {},
                locals: { user: sessionActor, session: null },
                platform: { env },
                getClientAddress: () =>
                  request.headers.get("cf-connecting-ip") ??
                  request.headers
                    .get("x-forwarded-for")
                    ?.split(",")[0]
                    ?.trim() ??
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
                  try: () => request.json() as Promise<unknown>,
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
                const normalized = normalizeChatTurn(
                  input.content,
                  input.locale
                );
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
                  ].every((value) => typeof value === "string" && isUuid(value))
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
            })
          ).pipe(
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

      subscribeNewsletter: Effect.fn("BaEventosBackend.subscribeNewsletter")(
        function* ({ ip, origin, payload }) {
          return yield* withResolvedBindings((env) =>
            Effect.gen(function* () {
              const limit = yield* Effect.tryPromise({
                try: () => checkApiRateLimit(ip),
                catch: () => null,
              }).pipe(Effect.orElseSucceed(() => null));
              if (!limit) {
                return {
                  status: 503 as const,
                  error: "Newsletter signup is temporarily unavailable.",
                };
              }
              if (!limit.success) {
                return {
                  status: 429 as const,
                  error: "Too many signup attempts. Try again shortly.",
                };
              }
              const db = resolveD1(env);
              if (!db || !env?.EMAIL) {
                return {
                  status: 503 as const,
                  error: "Newsletter signup is temporarily unavailable.",
                };
              }
              const resendConfig = resolveResendConfig(env);
              const outcome = yield* subscribeToNewsletter({
                store: makeD1NewsletterStore(db),
                mailer: env.EMAIL,
                ...(resendConfig
                  ? {
                      resend: createNewsletterDeps(db, resendConfig).resend,
                    }
                  : {}),
                body: payload,
                origin,
              });
              if (outcome.status === 200) {
                return { status: 200 as const, body: { ok: true as const } };
              }
              return { status: outcome.status, error: outcome.error };
            })
          );
        }
      ),

      confirmNewsletter: Effect.fn("BaEventosBackend.confirmNewsletter")(
        function* ({ token }) {
          return yield* withResolvedBindings((env) =>
            Effect.gen(function* () {
              const db = resolveD1(env);
              const resendConfig = env ? resolveResendConfig(env) : null;
              if (!db || !resendConfig) {
                return {
                  status: 503 as const,
                  error: "Confirmation is temporarily unavailable.",
                };
              }
              const { store, resend } = createNewsletterDeps(db, resendConfig);
              const outcome = yield* confirmNewsletterSubscription({
                store,
                resend,
                token,
              });
              if (outcome.status === 200) {
                return {
                  status: 200 as const,
                  body: {
                    ok: true as const,
                    locale: outcome.locale,
                    prefsToken: outcome.prefsToken,
                    preferences: outcome.preferences,
                  },
                };
              }
              return { status: outcome.status, error: outcome.error };
            })
          );
        }
      ),

      updateNewsletterPreferences: Effect.fn(
        "BaEventosBackend.updateNewsletterPreferences"
      )(function* ({ payload }) {
        return yield* withResolvedBindings((env) =>
          Effect.gen(function* () {
            const db = resolveD1(env);
            if (!db) {
              return {
                status: 503 as const,
                error: "Could not save preferences right now.",
              };
            }
            const outcome = yield* updateNewsletterPreferences({
              store: makeD1NewsletterStore(db),
              prefsToken: payload.prefsToken,
              preferences: {
                barrios: payload.barrios,
                kinds: payload.kinds,
                preferFree: payload.preferFree,
              },
            });
            if (outcome.status === 200) {
              return {
                status: 200 as const,
                body: { ok: true as const, preferences: outcome.preferences },
              };
            }
            return { status: outcome.status, error: outcome.error };
          })
        );
      }),

      passthroughNewsletterWebhook: Effect.fn(
        "BaEventosBackend.passthroughNewsletterWebhook"
      )(function* (request) {
        return yield* withResolvedBindings((env) =>
          Effect.gen(function* () {
            const db = resolveD1(env);
            const webhookSecret = env?.RESEND_WEBHOOK_SECRET?.trim();
            if (!db || !webhookSecret) {
              return Response.json(
                { error: "Newsletter webhook unavailable" },
                { status: 503 }
              );
            }
            const rawBody = yield* Effect.tryPromise({
              try: () => request.text(),
              catch: () => "",
            }).pipe(Effect.orElseSucceed(() => ""));
            const outcome = yield* handleResendWebhook({
              store: makeD1NewsletterStore(db),
              rawBody,
              svixId: request.headers.get("svix-id"),
              svixTimestamp: request.headers.get("svix-timestamp"),
              svixSignature: request.headers.get("svix-signature"),
              webhookSecret,
            });
            if (outcome.status === 200) {
              return Response.json(
                { ok: true, handled: outcome.handled },
                { status: 200 }
              );
            }
            return Response.json(
              { error: outcome.error },
              { status: outcome.status }
            );
          })
        );
      }),

      passthroughNewsletterPublish: Effect.fn(
        "BaEventosBackend.passthroughNewsletterPublish"
      )(function* (request) {
        return yield* withResolvedBindings((env) =>
          Effect.gen(function* () {
            const expectedToken = env?.NEWSLETTER_PUBLISH_TOKEN?.trim();
            if (!expectedToken) {
              return Response.json(
                { error: "Newsletter publish auth not configured" },
                { status: 403 }
              );
            }
            const authHeader = request.headers.get("authorization") ?? "";
            const prefix = "Bearer ";
            const supplied = authHeader.startsWith(prefix)
              ? authHeader.slice(prefix.length).trim()
              : "";
            if (supplied.length !== expectedToken.length) {
              return Response.json({ error: "Forbidden" }, { status: 403 });
            }
            let diff = 0;
            for (let i = 0; i < expectedToken.length; i++) {
              diff |=
                (expectedToken.codePointAt(i) ?? 0) ^
                (supplied.codePointAt(i) ?? 0);
            }
            if (diff !== 0) {
              return Response.json({ error: "Forbidden" }, { status: 403 });
            }

            const db = resolveD1(env);
            const resendConfig = env ? resolveResendConfig(env) : null;
            if (!db || !resendConfig) {
              return Response.json(
                { error: "Newsletter publish service unavailable" },
                { status: 503 }
              );
            }

            const rawJson: unknown = yield* Effect.tryPromise({
              try: () => request.json(),
              catch: () => null,
            }).pipe(Effect.orElseSucceed(() => null));

            const decoded = Schema.decodeUnknownResult(
              NewsletterPublishBodySchema
            )(rawJson);
            if (decoded._tag === "Failure") {
              return Response.json(
                { error: "Invalid publish payload" },
                { status: 400 }
              );
            }

            const { store, resend } = createNewsletterDeps(db, resendConfig);
            const outcome = yield* publishWeeklyNewsletter({
              store,
              resend,
              body: decoded.success,
            });
            if (outcome.status === "error") {
              return Response.json(
                { ...outcome, error: outcome.reason ?? "Newsletter error" },
                { status: 503 }
              );
            }
            return Response.json(outcome, { status: 200 });
          })
        );
      }),
    })
  );
}

export const BaEventosBackendLive: Layer.Layer<BaEventosBackend> =
  makeBaEventosBackendLive();
