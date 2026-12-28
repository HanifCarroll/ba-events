/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, Head, Router, UiSchema } from "@effect/ui";
import { Toaster, ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { Html, HtmlHead } from "@effect/ui/html";
import { Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { MainLayoutChrome } from "./components/MainLayout.ts";
import { t, type AppLocale } from "./i18n.ts";
import { clearPageReloadAttempt, reloadPageOnce } from "./page-script-retry.ts";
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

const lazyPage = <C extends Component.Any>(
  name: string,
  load: () => Promise<C>
) => {
  let imported: Promise<C> | undefined;
  const page = Component.lazy(name, (): Promise<C> => {
    imported = Promise.resolve()
      .then(load)
      .then(
        (component) => {
          const pathname = pathnameForPage(page);
          if (pathname !== undefined) clearPageReloadAttempt(pathname);
          return component;
        },
        (error: unknown) => {
          const pathname = pathnameForPage(page);
          if (pathname !== undefined) reloadPageOnce(pathname);
          throw error;
        }
      );
    return imported;
  });
  return Object.assign(page, {
    async loadInitial() {
      // The framework's preload settles even if the import rejects.
      await page.preload();
      await imported;
    },
  });
};

const HomePage = lazyPage("HomePage", () =>
  import("./pages/HomePage.ts").then((m) => m.HomePage)
);
const AgendaPage = lazyPage("AgendaPage", () =>
  import("./pages/AgendaPage.ts").then((m) => m.AgendaPage)
);
const BarrioIndexPage = lazyPage("BarrioIndexPage", () =>
  import("./pages/BarrioIndexPage.ts").then((m) => m.BarrioIndexPage)
);
const VenueIndexPage = lazyPage("VenueIndexPage", () =>
  import("./pages/VenueIndexPage.ts").then((m) => m.VenueIndexPage)
);
const AboutPage = lazyPage("AboutPage", () =>
  import("./pages/AboutPage.ts").then((m) => m.AboutPage)
);
const GuidePage = lazyPage("GuidePage", () =>
  import("./pages/GuidePage.ts").then((m) => m.GuidePage)
);
const EventDetailPage = lazyPage("EventDetailPage", () =>
  import("./pages/EventDetailPage.ts").then((m) => m.EventDetailPage)
);
const ChatPage = lazyPage("ChatPage", () =>
  import("./pages/ChatPage.ts").then((m) => m.ChatPage)
);
const LoginPage = lazyPage("LoginPage", () =>
  import("./pages/LoginPage.ts").then((m) => m.LoginPage)
);
const AuthCallbackPage = lazyPage("AuthCallbackPage", () =>
  import("./pages/AuthCallbackPage.ts").then((m) => m.AuthCallbackPage)
);
const ProfilePage = lazyPage("ProfilePage", () =>
  import("./pages/ProfilePage.ts").then((m) => m.ProfilePage)
);
const SavedPage = lazyPage("SavedPage", () =>
  import("./pages/SavedPage.ts").then((m) => m.SavedPage)
);
const PrivacyPage = lazyPage("PrivacyPage", () =>
  import("./pages/StaticPages.ts").then((m) => m.PrivacyPage)
);
const NewsletterConfirmPage = lazyPage("NewsletterConfirmPage", () =>
  import("./pages/NewsletterConfirmPage.ts").then(
    (m) => m.NewsletterConfirmPage
  )
);
const McpPage = lazyPage("McpPage", () =>
  import("./pages/StaticPages.ts").then((m) => m.McpPage)
);
const NotFoundPage = lazyPage("NotFoundPage", () =>
  import("./pages/StaticPages.ts").then((m) => m.NotFoundPage)
);

const Pages = {
  Home: HomePage,
  AgendaSlug: AgendaPage,
  AgendaBarrios: BarrioIndexPage,
  AgendaBarrio: AgendaPage,
  EnAbout: AboutPage,
  EnFreeEvents: AgendaPage,
  EnNeighborhoods: BarrioIndexPage,
  EnVenues: VenueIndexPage,
  EnLiveMusic: AgendaPage,
  EnJazz: AgendaPage,
  EnMarkets: AgendaPage,
  EnTheater: AgendaPage,
  EnArtExhibitions: AgendaPage,
  EnPalermo: AgendaPage,
  EnRecoleta: AgendaPage,
  EnSanTelmo: AgendaPage,
  EnVillaCrespo: AgendaPage,
  EnLaBoca: AgendaPage,
  EnPuertoMadero: AgendaPage,
  EnWeekend: AgendaPage,
  EnToday: AgendaPage,
  EnThisWeek: AgendaPage,
  EventDetail: EventDetailPage,
  GuideTeatroEs: GuidePage,
  GuideMusicaEs: GuidePage,
  GuideGratisEs: GuidePage,
  EnGuideTheater: GuidePage,
  EnGuideLiveMusic: GuidePage,
  EnGuideFreeCulture: GuidePage,
  VenueIndexEs: VenueIndexPage,
  VenueDetail: AgendaPage,
  AboutEs: AboutPage,
  Privacy: PrivacyPage,
  NewsletterConfirm: NewsletterConfirmPage,
  Mcp: McpPage,
  Login: LoginPage,
  AuthCallback: AuthCallbackPage,
  Profile: ProfilePage,
  Saved: SavedPage,
  Chat: ChatPage,
  ChatConversation: ChatPage,
  NotFound: NotFoundPage,
  Events: null,
} satisfies Record<
  AppRoute["_tag"],
  { loadInitial: () => Promise<void> } | null
>;

const pathnameForPage = (page: object) => {
  if (typeof window === "undefined") return;
  const { pathname, search } = window.location;
  const route = AppRoute.parse(pathname + search);
  // A script can settle after the visitor moves to a different page.
  if (Option.isSome(route) && Pages[route.value._tag] === page) return pathname;
};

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
              "mx-auto flex h-full max-w-md flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground"
            )
            .children(
              h.p.children(t(locale, "app_load_view_error")),
              h.a
                .attr("href", AppRoute.print(model.route))
                // Bypass the router so the link requests a fresh document.
                .attr("target", "_top")
                .class(
                  "inline-flex min-h-10 items-center rounded-full border border-border px-4 text-xs font-medium text-foreground hover:border-primary"
                )
                .children(t(locale, "app_reload"))
            )
        : h.div.attr("aria-busy", "true").class("h-full w-full bg-background");

    const renderPage = () =>
      AppRoute.match(model.route, {
        Home: ({ search }) =>
          Pages.Home(h, {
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
          Pages.AgendaSlug(h, {
            key: `agenda-${params.slug}`,
            props: {
              kind: "agenda",
              slug: `/agenda/${params.slug}`,
              fallbackLocale: "es",
            },
            fallback: lazyFallback,
          }),

        AgendaBarrios: () =>
          Pages.AgendaBarrios(h, {
            key: "barrios-es",
            props: { lang: "es" },
            fallback: lazyFallback,
          }),

        AgendaBarrio: ({ params }) =>
          Pages.AgendaBarrio(h, {
            key: `barrio-${params.slug}`,
            props: {
              kind: "barrio",
              slug: params.slug,
              fallbackLocale: "es",
            },
            fallback: lazyFallback,
          }),

        EnAbout: () =>
          Pages.EnAbout(h, {
            key: "about-en",
            props: { lang: "en" },
            fallback: lazyFallback,
          }),

        EnFreeEvents: () =>
          Pages.EnFreeEvents(h, {
            key: "en-free",
            props: {
              kind: "agenda",
              slug: "/en/free-events-this-week",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnNeighborhoods: () =>
          Pages.EnNeighborhoods(h, {
            key: "barrios-en",
            props: { lang: "en" },
            fallback: lazyFallback,
          }),

        EnVenues: () =>
          Pages.EnVenues(h, {
            key: "venues-en",
            props: { lang: "en" },
            fallback: lazyFallback,
          }),

        EnLiveMusic: () =>
          Pages.EnLiveMusic(h, {
            key: "en-live-music",
            props: {
              kind: "agenda",
              slug: "/en/live-music",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnJazz: () =>
          Pages.EnJazz(h, {
            key: "en-jazz",
            props: {
              kind: "agenda",
              slug: "/en/jazz",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnMarkets: () =>
          Pages.EnMarkets(h, {
            key: "en-markets",
            props: {
              kind: "agenda",
              slug: "/en/markets",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnTheater: () =>
          Pages.EnTheater(h, {
            key: "en-theater",
            props: {
              kind: "agenda",
              slug: "/en/theater",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnArtExhibitions: () =>
          Pages.EnArtExhibitions(h, {
            key: "en-art-exhibitions",
            props: {
              kind: "agenda",
              slug: "/en/art-exhibitions",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnPalermo: () =>
          Pages.EnPalermo(h, {
            key: "en-palermo",
            props: {
              kind: "en-barrio",
              slug: "palermo",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnRecoleta: () =>
          Pages.EnRecoleta(h, {
            key: "en-recoleta",
            props: {
              kind: "en-barrio",
              slug: "recoleta",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnSanTelmo: () =>
          Pages.EnSanTelmo(h, {
            key: "en-san-telmo",
            props: {
              kind: "en-barrio",
              slug: "san-telmo",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnVillaCrespo: () =>
          Pages.EnVillaCrespo(h, {
            key: "en-villa-crespo",
            props: {
              kind: "en-barrio",
              slug: "villa-crespo",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnLaBoca: () =>
          Pages.EnLaBoca(h, {
            key: "en-la-boca",
            props: {
              kind: "en-barrio",
              slug: "la-boca",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnPuertoMadero: () =>
          Pages.EnPuertoMadero(h, {
            key: "en-puerto-madero",
            props: {
              kind: "en-barrio",
              slug: "puerto-madero",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnWeekend: () =>
          Pages.EnWeekend(h, {
            key: "en-weekend",
            props: {
              kind: "agenda",
              slug: "/en/things-to-do-this-weekend",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnToday: () =>
          Pages.EnToday(h, {
            key: "en-today",
            props: {
              kind: "agenda",
              slug: "/en/things-to-do-today",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EnThisWeek: () =>
          Pages.EnThisWeek(h, {
            key: "en-week",
            props: {
              kind: "agenda",
              slug: "/en/this-week",
              fallbackLocale: "en",
            },
            fallback: lazyFallback,
          }),

        EventDetail: ({ params, search }) =>
          Pages.EventDetail(h, {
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
          Pages.GuideTeatroEs(h, {
            key: "guide-teatro-es",
            props: { path: "/guia/teatro-independiente-buenos-aires" },
            fallback: lazyFallback,
          }),

        GuideMusicaEs: () =>
          Pages.GuideMusicaEs(h, {
            key: "guide-musica-es",
            props: { path: "/guia/salas-musica-en-vivo-buenos-aires" },
            fallback: lazyFallback,
          }),

        GuideGratisEs: () =>
          Pages.GuideGratisEs(h, {
            key: "guide-gratis-es",
            props: { path: "/guia/agenda-cultural-gratis-buenos-aires" },
            fallback: lazyFallback,
          }),

        EnGuideTheater: () =>
          Pages.EnGuideTheater(h, {
            key: "guide-theater-en",
            props: { path: "/en/guides/independent-theater-buenos-aires" },
            fallback: lazyFallback,
          }),

        EnGuideLiveMusic: () =>
          Pages.EnGuideLiveMusic(h, {
            key: "guide-live-music-en",
            props: { path: "/en/guides/buenos-aires-live-music-venues" },
            fallback: lazyFallback,
          }),

        EnGuideFreeCulture: () =>
          Pages.EnGuideFreeCulture(h, {
            key: "guide-free-culture-en",
            props: { path: "/en/guides/free-culture-buenos-aires" },
            fallback: lazyFallback,
          }),

        VenueIndexEs: () =>
          Pages.VenueIndexEs(h, {
            key: "venues-es",
            props: { lang: "es" },
            fallback: lazyFallback,
          }),

        VenueDetail: ({ params }) =>
          Pages.VenueDetail(h, {
            key: `venue-${params.slug}`,
            props: {
              kind: "venue",
              slug: params.slug,
              fallbackLocale: "es",
            },
            fallback: lazyFallback,
          }),

        AboutEs: () =>
          Pages.AboutEs(h, {
            key: "about-es",
            props: { lang: "es" },
            fallback: lazyFallback,
          }),

        Privacy: () =>
          Pages.Privacy(h, {
            key: `privacy-${locale}`,
            props: { locale },
            fallback: lazyFallback,
          }),

        NewsletterConfirm: ({ search }) =>
          Pages.NewsletterConfirm(h, {
            key: `newsletter-confirm-${search.token ?? "none"}`,
            props: {
              locale,
              ...(search.token ? { token: search.token } : {}),
            },
            fallback: lazyFallback,
          }),

        Mcp: () =>
          Pages.Mcp(h, {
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
                .class("font-display text-3xl font-semibold text-foreground")
                .children(
                  search.q
                    ? `${t(locale, "nav_saved")}: ${search.q}`
                    : t(locale, "home_title")
                ),
              filtered.length === 0
                ? h.p
                    .class("text-sm text-muted-foreground")
                    .children(t(locale, "home_empty_feed"))
                : h.ul.class("grid gap-4 sm:grid-cols-2").children(
                    filtered.map((item) =>
                      h.li
                        .key(item.id)
                        .class("rounded-xl border border-border bg-card p-4")
                        .children(
                          h.a
                            .attr(
                              "href",
                              `/events/${encodeURIComponent(item.id)}`
                            )
                            .class(
                              "font-semibold text-foreground hover:text-primary"
                            )
                            .children(item.title),
                          h.p
                            .class("mt-1 text-xs text-muted-foreground")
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
          Pages.Login(h, {
            key: `login-${locale}`,
            props: {
              locale,
              ...(search.redirect ? { redirectTo: search.redirect } : {}),
            },
            fallback: lazyFallback,
          }),
        AuthCallback: ({ search }) =>
          Pages.AuthCallback(h, {
            key: `auth-callback-${locale}`,
            props: {
              locale,
              ...(search.error ? { error: search.error } : {}),
            },
            fallback: lazyFallback,
          }),
        Profile: () =>
          Pages.Profile(h, {
            key: `profile-${user?.id ?? "anon"}-${locale}`,
            props: { user, locale },
            fallback: lazyFallback,
          }),
        Saved: () =>
          Pages.Saved(h, {
            key: `saved-${user?.id ?? "anon"}-${locale}`,
            props: { user, locale },
            fallback: lazyFallback,
          }),
        Chat: ({ search }) =>
          Pages.Chat(h, {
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
          Pages.ChatConversation(h, {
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
          Pages.NotFound(h, {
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
          .class("relative flex h-full flex-col overflow-hidden bg-background")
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
                        "rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground shadow-xl"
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
                            element: h.p.class("text-xs text-muted-foreground"),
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

export const preloadInitialPage = (route: AppRoute) =>
  Pages[route._tag]?.loadInitial();

export const preloadLazyRoutesForTest = () =>
  Promise.all(
    Array.from(new Set(Object.values(Pages))).flatMap((page) =>
      page ? [page.loadInitial()] : []
    )
  );
