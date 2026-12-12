/* oxlint-disable no-redeclare */
import { Command, Component, Head, Router, UiSchema } from "@effect/ui";
import { Toaster, ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { Html, HtmlHead } from "@effect/ui/html";
import { Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { MainLayoutChrome } from "./components/MainLayout.ts";
import { t, type AppLocale } from "./i18n.ts";
import { AboutPage } from "./pages/AboutPage.ts";
import { AgendaPage } from "./pages/AgendaPage.ts";
import { AuthCallbackPage } from "./pages/AuthCallbackPage.ts";
import { BarrioIndexPage } from "./pages/BarrioIndexPage.ts";
import { ChatPage } from "./pages/ChatPage.ts";
import { EventDetailPage } from "./pages/EventDetailPage.ts";
import { HomePage } from "./pages/HomePage.ts";
import { LoginPage } from "./pages/LoginPage.ts";
import { ProfilePage } from "./pages/ProfilePage.ts";
import { SavedPage } from "./pages/SavedPage.ts";
import { McpPage, NotFoundPage, PrivacyPage } from "./pages/StaticPages.ts";
import {
  AppRoute,
  homeFilterOfRoute,
  homeRequestedCountOfRoute,
  localeOfRoute,
} from "./routes.ts";
import {
  CatalogQueriesLayer,
  HappeningSoonQuery,
  LocalePreferenceQuery,
  SessionStatusQuery,
} from "./services/CatalogFeed.ts";

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  DismissedToast: { id: Schema.String },
  RequestedStartNewChat: {},
  SelectedHomePrompt: { pinnedEvent: Schema.NullOr(Schema.Unknown) },
  ClearedPinnedEvent: {},
});
export type AppMessage = typeof AppMessage.Type;

export const AppModel = Schema.Struct({
  route: AppRoute,
  pinnedEvent: Schema.NullOr(Schema.Unknown),
  chatResetKey: Schema.Finite,
});
export type AppModel = typeof AppModel.Type;

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: AppModel,
  message: AppMessage,
  queries: {
    localePref: {
      query: LocalePreferenceQuery,
      args: () => ({}),
    },
    session: {
      query: SessionStatusQuery,
      args: () => ({}),
    },
    happeningSoon: {
      query: HappeningSoonQuery,
      args: ({ model }) => (model.route._tag === "Events" ? {} : undefined),
    },
  },
});

export const AppNoDeps = AppDef.make({
  init: ($) => ({ route: $.props.route, pinnedEvent: null, chatResetKey: 0 }),

  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
    DismissedToast: ($) => $.model,
    RequestedStartNewChat: ($) =>
      $.evolve({
        pinnedEvent: null,
        chatResetKey: (n) => n + 1,
      }).run(
        Router.push(AppRoute, AppRoute.Chat({ search: {} })).pipe(
          Command.asNoop
        )
      ),
    SelectedHomePrompt: ($, { pinnedEvent }) => $.evolve({ pinnedEvent }),
    ClearedPinnedEvent: ($) => $.evolve({ pinnedEvent: null }),
  },

  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) =>
      AppMessage.ChangedRoute({ route })
    ),
  ],

  head: ({ model, queries }) => {
    const baseLocale: AppLocale =
      queries.localePref._tag === "Success" ? queries.localePref.value : "es";
    const locale = localeOfRoute(model.route, baseLocale);
    return [
      Head.title("BA Eventos"),
      HtmlHead.lang(locale),
      HtmlHead.dir("ltr"),
    ];
  },

  view: (h, model) => {
    const queries = h.queries;
    const baseLocale: AppLocale = AsyncResult.match(queries.localePref, {
      onInitial: () => "es",
      onFailure: () => "es",
      onSuccess: (s) => s.value,
    });
    const locale = localeOfRoute(model.route, baseLocale);
    const user = AsyncResult.match(queries.session, {
      onInitial: () => null,
      onFailure: () => null,
      onSuccess: (s) => s.value,
    });

    const renderPage = () =>
      AppRoute.match(model.route, {
        Home: ({ search }) =>
          HomePage(h, {
            key: `home-${locale}-${search.f ?? "all"}-${search.n ?? "24"}`,
            props: {
              filter: homeFilterOfRoute(model.route),
              requestedCount: homeRequestedCountOfRoute(model.route),
              locale,
              ...(search.lang ? { langParam: search.lang } : {}),
              user,
            },
            onEmit: {
              SelectedPrompt: ({ pinnedEvent }) =>
                AppMessage.SelectedHomePrompt({
                  pinnedEvent: pinnedEvent ?? null,
                }),
            },
          }),

        AgendaSlug: ({ params }) =>
          AgendaPage(h, {
            key: `agenda-${params.slug}`,
            props: {
              kind: "agenda",
              slug: `/agenda/${params.slug}`,
              fallbackLocale: "es",
            },
          }),

        AgendaBarrios: () =>
          BarrioIndexPage(h, {
            key: "barrios-es",
            props: { lang: "es" },
          }),

        AgendaBarrio: ({ params }) =>
          AgendaPage(h, {
            key: `barrio-${params.slug}`,
            props: {
              kind: "barrio",
              slug: params.slug,
              fallbackLocale: "es",
            },
          }),

        EnAbout: () =>
          AboutPage(h, {
            key: "about-en",
            props: { lang: "en" },
          }),

        EnFreeEvents: () =>
          AgendaPage(h, {
            key: "en-free",
            props: {
              kind: "agenda",
              slug: "/en/free-events-this-week",
              fallbackLocale: "en",
            },
          }),

        EnNeighborhoods: () =>
          BarrioIndexPage(h, {
            key: "barrios-en",
            props: { lang: "en" },
          }),

        EnPalermo: () =>
          AgendaPage(h, {
            key: "en-palermo",
            props: {
              kind: "en-barrio",
              slug: "palermo",
              fallbackLocale: "en",
            },
          }),

        EnRecoleta: () =>
          AgendaPage(h, {
            key: "en-recoleta",
            props: {
              kind: "en-barrio",
              slug: "recoleta",
              fallbackLocale: "en",
            },
          }),

        EnSanTelmo: () =>
          AgendaPage(h, {
            key: "en-san-telmo",
            props: {
              kind: "en-barrio",
              slug: "san-telmo",
              fallbackLocale: "en",
            },
          }),

        EnWeekend: () =>
          AgendaPage(h, {
            key: "en-weekend",
            props: {
              kind: "agenda",
              slug: "/en/things-to-do-this-weekend",
              fallbackLocale: "en",
            },
          }),

        EnToday: () =>
          AgendaPage(h, {
            key: "en-today",
            props: {
              kind: "agenda",
              slug: "/en/things-to-do-today",
              fallbackLocale: "en",
            },
          }),

        EnThisWeek: () =>
          AgendaPage(h, {
            key: "en-week",
            props: {
              kind: "agenda",
              slug: "/en/this-week",
              fallbackLocale: "en",
            },
          }),

        EventDetail: ({ params, search }) =>
          EventDetailPage(h, {
            key: `event-${params.id}-${locale}`,
            props: {
              eventId: params.id,
              locale,
              user,
              fromChat: search.from === "chat",
            },
          }),

        VenueDetail: ({ params }) =>
          AgendaPage(h, {
            key: `venue-${params.slug}`,
            props: {
              kind: "venue",
              slug: params.slug,
              fallbackLocale: "es",
            },
          }),

        AboutEs: () =>
          AboutPage(h, {
            key: "about-es",
            props: { lang: "es" },
          }),

        Privacy: () =>
          PrivacyPage(h, {
            key: `privacy-${locale}`,
            props: { locale },
          }),

        Mcp: () =>
          McpPage(h, {
            key: `mcp-${locale}`,
            props: { locale },
          }),

        Events: ({ search }) => {
          const items = AsyncResult.match(queries.happeningSoon, {
            onInitial: () => [],
            onFailure: () => [],
            onSuccess: (s) => s.value,
          });
          const queryText = search.q?.trim().toLowerCase() ?? "";
          const filtered = queryText
            ? items.filter(
                (item) =>
                  item.title.toLowerCase().includes(queryText) ||
                  (item.venueName ?? "").toLowerCase().includes(queryText) ||
                  (item.neighborhood ?? "").toLowerCase().includes(queryText)
              )
            : items;

          return h.section
            .class("mx-auto max-w-4xl space-y-6 px-4 py-8")
            .children(
              h.h1
                .class("font-display text-3xl font-semibold text-[#f6f6f7]")
                .children(
                  search.q
                    ? `${t(locale, "nav_saved")}: ${search.q}`
                    : t(locale, "home_title")
                ),
              filtered.length === 0
                ? h.p
                    .class("text-sm text-[#ccccd4]")
                    .children(t(locale, "home_empty_feed"))
                : h.ul.class("grid gap-4 sm:grid-cols-2").children(
                    filtered.map((item) =>
                      h.li
                        .key(item.id)
                        .class(
                          "rounded-xl border border-[#3b3b42] bg-[#19191d] p-4"
                        )
                        .children(
                          h.a
                            .attr(
                              "href",
                              `/events/${encodeURIComponent(item.id)}`
                            )
                            .class(
                              "font-semibold text-[#f6f6f7] hover:text-[#d0ff36]"
                            )
                            .children(item.title),
                          h.p
                            .class("mt-1 text-xs text-[#ccccd4]")
                            .children(
                              [item.venueName, item.neighborhood]
                                .filter(Boolean)
                                .join(" · ")
                            )
                        )
                    )
                  )
            );
        },

        Login: ({ search }) =>
          LoginPage(h, {
            key: `login-${locale}`,
            props: {
              locale,
              ...(search.redirect ? { redirectTo: search.redirect } : {}),
            },
          }),
        AuthCallback: ({ search }) =>
          AuthCallbackPage(h, {
            key: `auth-callback-${locale}`,
            props: {
              locale,
              ...(search.error ? { error: search.error } : {}),
            },
          }),
        Profile: () =>
          ProfilePage(h, {
            key: `profile-${user?.id ?? "anon"}-${locale}`,
            props: { user, locale },
          }),
        Saved: () =>
          SavedPage(h, {
            key: `saved-${user?.id ?? "anon"}-${locale}`,
            props: { user, locale },
          }),
        Chat: ({ search }) =>
          ChatPage(h, {
            key: `chat-${model.chatResetKey}`,
            props: {
              conversationId: null,
              initialQuery: search.q ?? null,
              pinnedEvent: model.pinnedEvent,
              user,
              locale,
              resetKey: model.chatResetKey,
            },
            onEmit: {
              ClearedPinnedEvent: () => AppMessage.ClearedPinnedEvent(),
            },
          }),
        ChatConversation: ({ params }) =>
          ChatPage(h, {
            key: `chat-${model.chatResetKey}`,
            props: {
              conversationId: params.conversationId,
              initialQuery: null,
              pinnedEvent: model.pinnedEvent,
              user,
              locale,
              resetKey: model.chatResetKey,
            },
            onEmit: {
              ClearedPinnedEvent: () => AppMessage.ClearedPinnedEvent(),
            },
          }),

        NotFound: () =>
          NotFoundPage(h, {
            key: `not-found-${AppRoute.printPath(model.route)}`,
            props: {
              path: AppRoute.printPath(model.route),
              locale,
            },
          }),
      });

    return ToastProvider(h, {
      props: { timeout: 4000, limit: 4 },
      onEmit: {
        Dismissed: ({ id }) => AppMessage.DismissedToast({ id }),
      },
      view: (toastProvider) =>
        h.div
          .attr("data-ba-shell", "effect-ui")
          .class("relative flex h-full flex-col overflow-hidden bg-[#101012]")
          .children(
            ToasterRelay(h, {}),
            MainLayoutChrome(h, {
              key: "main-layout-chrome",
              props: { route: model.route, locale, user },
              onEmit: {
                RequestedStartNewChat: () => AppMessage.RequestedStartNewChat(),
              },
            }),
            h.main
              .attr("id", "main")
              .class("relative flex min-h-0 flex-1 flex-col overflow-hidden")
              .children(renderPage()),
            toastProvider
              .viewport(
                h.div.class(
                  "fixed right-4 bottom-4 z-50 flex max-w-sm flex-col gap-2"
                )
              )
              .children(
                toastProvider.toasts.map((toast) =>
                  toastProvider
                    .root({
                      element: h.div.class(
                        "rounded-xl border border-[#3b3b42] bg-[#19191d] px-4 py-3 text-sm text-[#f6f6f7] shadow-xl"
                      ),
                      toast,
                    })
                    .children(
                      toast.title !== undefined &&
                        toastProvider
                          .title({ element: h.p.class("font-medium"), toast })
                          .children(toast.title),
                      toast.description !== undefined &&
                        toastProvider
                          .description({
                            element: h.p.class("text-xs text-[#ccccd4]"),
                            toast,
                          })
                          .children(toast.description)
                    )
                )
              )
          ),
    });
  },
});

export const App = AppNoDeps.pipe(
  Component.provide(Layer.mergeAll(CatalogQueriesLayer, Toaster.layer))
);
