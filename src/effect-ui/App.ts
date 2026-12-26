/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, Head, Router, UiSchema } from "@effect/ui";
import { Toaster, ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { Html, HtmlHead } from "@effect/ui/html";
import { Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { MainLayoutChrome } from "./components/MainLayout.ts";
import { t, type AppLocale } from "./i18n.ts";
const HomePage = Component.lazy("HomePage", () =>
  import("./pages/HomePage.ts").then((m) => m.HomePage)
);
const AgendaPage = Component.lazy("AgendaPage", () =>
  import("./pages/AgendaPage.ts").then((m) => m.AgendaPage)
);
const BarrioIndexPage = Component.lazy("BarrioIndexPage", () =>
  import("./pages/BarrioIndexPage.ts").then((m) => m.BarrioIndexPage)
);
const VenueIndexPage = Component.lazy("VenueIndexPage", () =>
  import("./pages/VenueIndexPage.ts").then((m) => m.VenueIndexPage)
);
const AboutPage = Component.lazy("AboutPage", () =>
  import("./pages/AboutPage.ts").then((m) => m.AboutPage)
);
const GuidePage = Component.lazy("GuidePage", () =>
  import("./pages/GuidePage.ts").then((m) => m.GuidePage)
);
const EventDetailPage = Component.lazy("EventDetailPage", () =>
  import("./pages/EventDetailPage.ts").then((m) => m.EventDetailPage)
);
const ChatPage = Component.lazy("ChatPage", () =>
  import("./pages/ChatPage.ts").then((m) => m.ChatPage)
);
const LoginPage = Component.lazy("LoginPage", () =>
  import("./pages/LoginPage.ts").then((m) => m.LoginPage)
);
const AuthCallbackPage = Component.lazy("AuthCallbackPage", () =>
  import("./pages/AuthCallbackPage.ts").then((m) => m.AuthCallbackPage)
);
const ProfilePage = Component.lazy("ProfilePage", () =>
  import("./pages/ProfilePage.ts").then((m) => m.ProfilePage)
);
const SavedPage = Component.lazy("SavedPage", () =>
  import("./pages/SavedPage.ts").then((m) => m.SavedPage)
);
const PrivacyPage = Component.lazy("PrivacyPage", () =>
  import("./pages/StaticPages.ts").then((m) => m.PrivacyPage)
);
const NewsletterConfirmPage = Component.lazy("NewsletterConfirmPage", () =>
  import("./pages/NewsletterConfirmPage.ts").then(
    (m) => m.NewsletterConfirmPage
  )
);
const McpPage = Component.lazy("McpPage", () =>
  import("./pages/StaticPages.ts").then((m) => m.McpPage)
);
const NotFoundPage = Component.lazy("NotFoundPage", () =>
  import("./pages/StaticPages.ts").then((m) => m.NotFoundPage)
);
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
    SelectedHomePrompt: ($, { pinnedEvent }) =>
      $.evolve({
        pinnedEvent,
        ...(pinnedEvent ? { chatResetKey: (n) => n + 1 } : {}),
      }),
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
      ...(model.route._tag === "Events"
        ? [HtmlHead.meta({ name: "robots", content: "noindex, nofollow" })]
        : []),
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

    const lazyFallback = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
      result._tag === "Failure"
        ? h.div
            .class(
              "mx-auto flex h-full max-w-md flex-col items-center justify-center gap-3 px-6 text-center text-sm text-[#ccccd4]"
            )
            .children(
              h.p.children(t(locale, "app_load_view_error")),
              h.a
                .attr("href", AppRoute.print(model.route))
                .class(
                  "inline-flex min-h-10 items-center rounded-full border border-[#3b3b42] px-4 text-xs font-medium text-[#f6f6f7] hover:border-[#d0ff36]"
                )
                .children(t(locale, "app_reload"))
            )
        : h.div.attr("aria-busy", "true").class("h-full w-full bg-[#101012]");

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
            fallback: lazyFallback,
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
            fallback: lazyFallback,
          }),

        AgendaBarrios: () =>
          BarrioIndexPage(h, {
            key: "barrios-es",
            props: { lang: "es" },
            fallback: lazyFallback,
          }),

        AgendaBarrio: ({ params }) =>
          AgendaPage(h, {
            key: `barrio-${params.slug}`,
            props: {
              kind: "barrio",
              slug: params.slug,
              fallbackLocale: "es",
            },
            fallback: lazyFallback,
          }),

        EnAbout: () =>
          AboutPage(h, {
            key: "about-en",
            props: { lang: "en" },
            fallback: lazyFallback,
          }),

        EnFreeEvents: () =>
          AgendaPage(h, {
            key: "en-free",
            props: {
              kind: "agenda",
              slug: "/en/free-events-this-week",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnNeighborhoods: () =>
          BarrioIndexPage(h, {
            key: "barrios-en",
            props: { lang: "en" },
            fallback: lazyFallback,
          }),

        EnVenues: () =>
          VenueIndexPage(h, {
            key: "venues-en",
            props: { lang: "en" },
            fallback: lazyFallback,
          }),

        EnLiveMusic: () =>
          AgendaPage(h, {
            key: "en-live-music",
            props: {
              kind: "agenda",
              slug: "/en/live-music",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnJazz: () =>
          AgendaPage(h, {
            key: "en-jazz",
            props: {
              kind: "agenda",
              slug: "/en/jazz",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnMarkets: () =>
          AgendaPage(h, {
            key: "en-markets",
            props: {
              kind: "agenda",
              slug: "/en/markets",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnTheater: () =>
          AgendaPage(h, {
            key: "en-theater",
            props: {
              kind: "agenda",
              slug: "/en/theater",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnArtExhibitions: () =>
          AgendaPage(h, {
            key: "en-art-exhibitions",
            props: {
              kind: "agenda",
              slug: "/en/art-exhibitions",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnPalermo: () =>
          AgendaPage(h, {
            key: "en-palermo",
            props: {
              kind: "en-barrio",
              slug: "palermo",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnRecoleta: () =>
          AgendaPage(h, {
            key: "en-recoleta",
            props: {
              kind: "en-barrio",
              slug: "recoleta",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnSanTelmo: () =>
          AgendaPage(h, {
            key: "en-san-telmo",
            props: {
              kind: "en-barrio",
              slug: "san-telmo",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnVillaCrespo: () =>
          AgendaPage(h, {
            key: "en-villa-crespo",
            props: {
              kind: "en-barrio",
              slug: "villa-crespo",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnLaBoca: () =>
          AgendaPage(h, {
            key: "en-la-boca",
            props: {
              kind: "en-barrio",
              slug: "la-boca",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnPuertoMadero: () =>
          AgendaPage(h, {
            key: "en-puerto-madero",
            props: {
              kind: "en-barrio",
              slug: "puerto-madero",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnWeekend: () =>
          AgendaPage(h, {
            key: "en-weekend",
            props: {
              kind: "agenda",
              slug: "/en/things-to-do-this-weekend",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnToday: () =>
          AgendaPage(h, {
            key: "en-today",
            props: {
              kind: "agenda",
              slug: "/en/things-to-do-today",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnThisWeek: () =>
          AgendaPage(h, {
            key: "en-week",
            props: {
              kind: "agenda",
              slug: "/en/this-week",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EventDetail: ({ params, search }) =>
          EventDetailPage(h, {
            key: `event-${params.id}-${locale}`,
            props: {
              eventId: params.id,
              locale,
              user,
              fromChat: search.from === "chat",
              ...(search.c ? { chatConversationId: search.c } : {}),
            },
            fallback: lazyFallback,
            onEmit: {
              AskedEvent: ({ pinnedEvent }) =>
                AppMessage.SelectedHomePrompt({ pinnedEvent }),
            },
          }),

        GuideTeatroEs: () =>
          GuidePage(h, {
            key: "guide-teatro-es",
            props: { path: "/guia/teatro-independiente-buenos-aires" },
            fallback: lazyFallback,
          }),

        GuideMusicaEs: () =>
          GuidePage(h, {
            key: "guide-musica-es",
            props: { path: "/guia/salas-musica-en-vivo-buenos-aires" },
            fallback: lazyFallback,
          }),

        GuideGratisEs: () =>
          GuidePage(h, {
            key: "guide-gratis-es",
            props: { path: "/guia/agenda-cultural-gratis-buenos-aires" },
            fallback: lazyFallback,
          }),

        EnGuideTheater: () =>
          GuidePage(h, {
            key: "guide-theater-en",
            props: { path: "/en/guides/independent-theater-buenos-aires" },
            fallback: lazyFallback,
          }),

        EnGuideLiveMusic: () =>
          GuidePage(h, {
            key: "guide-live-music-en",
            props: { path: "/en/guides/buenos-aires-live-music-venues" },
            fallback: lazyFallback,
          }),

        EnGuideFreeCulture: () =>
          GuidePage(h, {
            key: "guide-free-culture-en",
            props: { path: "/en/guides/free-culture-buenos-aires" },
            fallback: lazyFallback,
          }),

        VenueIndexEs: () =>
          VenueIndexPage(h, {
            key: "venues-es",
            props: { lang: "es" },
            fallback: lazyFallback,
          }),

        VenueDetail: ({ params }) =>
          AgendaPage(h, {
            key: `venue-${params.slug}`,
            props: {
              kind: "venue",
              slug: params.slug,
              fallbackLocale: "es",
            },
            fallback: lazyFallback,
          }),

        AboutEs: () =>
          AboutPage(h, {
            key: "about-es",
            props: { lang: "es" },
            fallback: lazyFallback,
          }),

        Privacy: () =>
          PrivacyPage(h, {
            key: `privacy-${locale}`,
            props: { locale },
            fallback: lazyFallback,
          }),

        NewsletterConfirm: ({ search }) =>
          NewsletterConfirmPage(h, {
            key: `newsletter-confirm-${search.token ?? "none"}`,
            props: {
              locale,
              ...(search.token ? { token: search.token } : {}),
            },
            fallback: lazyFallback,
          }),

        Mcp: () =>
          McpPage(h, {
            key: `mcp-${locale}`,
            props: { locale },
            fallback: lazyFallback,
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
            fallback: lazyFallback,
          }),
        AuthCallback: ({ search }) =>
          AuthCallbackPage(h, {
            key: `auth-callback-${locale}`,
            props: {
              locale,
              ...(search.error ? { error: search.error } : {}),
            },
            fallback: lazyFallback,
          }),
        Profile: () =>
          ProfilePage(h, {
            key: `profile-${user?.id ?? "anon"}-${locale}`,
            props: { user, locale },
            fallback: lazyFallback,
          }),
        Saved: () =>
          SavedPage(h, {
            key: `saved-${user?.id ?? "anon"}-${locale}`,
            props: { user, locale },
            fallback: lazyFallback,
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
            fallback: lazyFallback,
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
            fallback: lazyFallback,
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
            fallback: lazyFallback,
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
              .attrs({ id: "main-content", tabindex: "-1" })
              .class(
                "relative flex min-h-0 flex-1 flex-col overflow-hidden focus:outline-none"
              )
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

export const preloadLazyRoutesForTest = () =>
  Promise.all([
    HomePage.preload(),
    AgendaPage.preload(),
    BarrioIndexPage.preload(),
    VenueIndexPage.preload(),
    AboutPage.preload(),
    GuidePage.preload(),
    EventDetailPage.preload(),
    ChatPage.preload(),
    LoginPage.preload(),
    AuthCallbackPage.preload(),
    ProfilePage.preload(),
    SavedPage.preload(),
    PrivacyPage.preload(),
    McpPage.preload(),
    NotFoundPage.preload(),
  ]);
