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

interface LazyPage {
  readonly loadInitial: () => Promise<void>;
}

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

type GuidePath =
  | "/guia/teatro-independiente-buenos-aires"
  | "/guia/salas-musica-en-vivo-buenos-aires"
  | "/guia/agenda-cultural-gratis-buenos-aires"
  | "/en/guides/independent-theater-buenos-aires"
  | "/en/guides/buenos-aires-live-music-venues"
  | "/en/guides/free-culture-buenos-aires";

type RouteSpec =
  | {
      readonly mode: "static-agenda";
      readonly page: typeof AgendaPage;
      readonly key: string;
      readonly props: {
        readonly kind: "agenda" | "en-barrio";
        readonly slug: string;
        readonly fallbackLocale: "es" | "en";
      };
    }
  | {
      readonly mode: "guide";
      readonly page: typeof GuidePage;
      readonly key: string;
      readonly path: GuidePath;
    }
  | {
      readonly mode: "barrio-index";
      readonly page: typeof BarrioIndexPage;
      readonly key: string;
      readonly lang: "es" | "en";
    }
  | {
      readonly mode: "venue-index";
      readonly page: typeof VenueIndexPage;
      readonly key: string;
      readonly lang: "es" | "en";
    }
  | {
      readonly mode: "about";
      readonly page: typeof AboutPage;
      readonly key: string;
      readonly lang: "es" | "en";
    }
  | {
      readonly mode: "locale-page";
      readonly page: typeof PrivacyPage | typeof McpPage;
      readonly keyPrefix: "privacy" | "mcp";
    }
  | {
      readonly mode: "user-page";
      readonly page: typeof ProfilePage | typeof SavedPage;
      readonly keyPrefix: "profile" | "saved";
    }
  | {
      readonly mode: "dynamic";
      readonly page: LazyPage | null;
    };

// Single exhaustive registry pairing each AppRoute tag with its lazy chunk loader and route descriptor.
const RouteTable = {
  Home: { mode: "dynamic", page: HomePage },
  AgendaSlug: { mode: "dynamic", page: AgendaPage },
  AgendaBarrios: {
    mode: "barrio-index",
    page: BarrioIndexPage,
    key: "barrios-es",
    lang: "es",
  },
  AgendaBarrio: { mode: "dynamic", page: AgendaPage },
  EnAbout: {
    mode: "about",
    page: AboutPage,
    key: "about-en",
    lang: "en",
  },
  EnFreeEvents: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-free",
    props: {
      kind: "agenda",
      slug: "/en/free-events-this-week",
      fallbackLocale: "en",
    },
  },
  EnNeighborhoods: {
    mode: "barrio-index",
    page: BarrioIndexPage,
    key: "barrios-en",
    lang: "en",
  },
  EnVenues: {
    mode: "venue-index",
    page: VenueIndexPage,
    key: "venues-en",
    lang: "en",
  },
  EnLiveMusic: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-live-music",
    props: { kind: "agenda", slug: "/en/live-music", fallbackLocale: "en" },
  },
  EnJazz: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-jazz",
    props: { kind: "agenda", slug: "/en/jazz", fallbackLocale: "en" },
  },
  EnMarkets: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-markets",
    props: { kind: "agenda", slug: "/en/markets", fallbackLocale: "en" },
  },
  EnTheater: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-theater",
    props: { kind: "agenda", slug: "/en/theater", fallbackLocale: "en" },
  },
  EnArtExhibitions: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-art-exhibitions",
    props: {
      kind: "agenda",
      slug: "/en/art-exhibitions",
      fallbackLocale: "en",
    },
  },
  EnPalermo: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-palermo",
    props: { kind: "en-barrio", slug: "palermo", fallbackLocale: "en" },
  },
  EnRecoleta: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-recoleta",
    props: { kind: "en-barrio", slug: "recoleta", fallbackLocale: "en" },
  },
  EnSanTelmo: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-san-telmo",
    props: { kind: "en-barrio", slug: "san-telmo", fallbackLocale: "en" },
  },
  EnVillaCrespo: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-villa-crespo",
    props: { kind: "en-barrio", slug: "villa-crespo", fallbackLocale: "en" },
  },
  EnLaBoca: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-la-boca",
    props: { kind: "en-barrio", slug: "la-boca", fallbackLocale: "en" },
  },
  EnPuertoMadero: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-puerto-madero",
    props: { kind: "en-barrio", slug: "puerto-madero", fallbackLocale: "en" },
  },
  EnWeekend: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-weekend",
    props: {
      kind: "agenda",
      slug: "/en/things-to-do-this-weekend",
      fallbackLocale: "en",
    },
  },
  EnToday: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-today",
    props: {
      kind: "agenda",
      slug: "/en/things-to-do-today",
      fallbackLocale: "en",
    },
  },
  EnThisWeek: {
    mode: "static-agenda",
    page: AgendaPage,
    key: "en-week",
    props: { kind: "agenda", slug: "/en/this-week", fallbackLocale: "en" },
  },
  EventDetail: { mode: "dynamic", page: EventDetailPage },
  GuideTeatroEs: {
    mode: "guide",
    page: GuidePage,
    key: "guide-teatro-es",
    path: "/guia/teatro-independiente-buenos-aires",
  },
  GuideMusicaEs: {
    mode: "guide",
    page: GuidePage,
    key: "guide-musica-es",
    path: "/guia/salas-musica-en-vivo-buenos-aires",
  },
  GuideGratisEs: {
    mode: "guide",
    page: GuidePage,
    key: "guide-gratis-es",
    path: "/guia/agenda-cultural-gratis-buenos-aires",
  },
  EnGuideTheater: {
    mode: "guide",
    page: GuidePage,
    key: "guide-theater-en",
    path: "/en/guides/independent-theater-buenos-aires",
  },
  EnGuideLiveMusic: {
    mode: "guide",
    page: GuidePage,
    key: "guide-live-music-en",
    path: "/en/guides/buenos-aires-live-music-venues",
  },
  EnGuideFreeCulture: {
    mode: "guide",
    page: GuidePage,
    key: "guide-free-culture-en",
    path: "/en/guides/free-culture-buenos-aires",
  },
  VenueIndexEs: {
    mode: "venue-index",
    page: VenueIndexPage,
    key: "venues-es",
    lang: "es",
  },
  VenueDetail: { mode: "dynamic", page: AgendaPage },
  AboutEs: {
    mode: "about",
    page: AboutPage,
    key: "about-es",
    lang: "es",
  },
  Privacy: { mode: "locale-page", page: PrivacyPage, keyPrefix: "privacy" },
  NewsletterConfirm: { mode: "dynamic", page: NewsletterConfirmPage },
  Mcp: { mode: "locale-page", page: McpPage, keyPrefix: "mcp" },
  Events: { mode: "dynamic", page: null },
  Login: { mode: "dynamic", page: LoginPage },
  AuthCallback: { mode: "dynamic", page: AuthCallbackPage },
  Profile: { mode: "user-page", page: ProfilePage, keyPrefix: "profile" },
  Saved: { mode: "user-page", page: SavedPage, keyPrefix: "saved" },
  Chat: { mode: "dynamic", page: ChatPage },
  ChatConversation: { mode: "dynamic", page: ChatPage },
  NotFound: { mode: "dynamic", page: NotFoundPage },
} as const satisfies Record<AppRoute["_tag"], RouteSpec>;

const pathnameForPage = (page: object) => {
  if (typeof window === "undefined") return;
  const { pathname, search } = window.location;
  const route = AppRoute.parse(pathname + search);
  // A script can settle after the visitor moves to a different page.
  if (Option.isSome(route) && RouteTable[route.value._tag].page === page) {
    return pathname;
  }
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

    const renderPage = () => {
      const route = model.route;
      if (route._tag === "Home") {
        return RouteTable.Home.page(h, {
          key: `home-${locale}-${route.search.f ?? "all"}-${route.search.n ?? "24"}`,
          props: {
            filter: homeFilterOfRoute(route),
            requestedCount: homeRequestedCountOfRoute(route),
            locale,
            ...(route.search.lang ? { langParam: route.search.lang } : {}),
            user,
          },
          fallback: lazyFallback,
          onEmit: {
            SelectedPrompt: ({ pinnedEvent }) =>
              AppMessage.SelectedHomePrompt({
                pinnedEvent: pinnedEvent ?? null,
              }),
          },
        });
      }
      if (route._tag === "AgendaSlug") {
        return RouteTable.AgendaSlug.page(h, {
          key: `agenda-${route.params.slug}`,
          props: {
            kind: "agenda",
            slug: `/agenda/${route.params.slug}`,
            fallbackLocale: "es",
          },
          fallback: lazyFallback,
        });
      }
      if (route._tag === "AgendaBarrio") {
        return RouteTable.AgendaBarrio.page(h, {
          key: `barrio-${route.params.slug}`,
          props: {
            kind: "barrio",
            slug: route.params.slug,
            fallbackLocale: "es",
          },
          fallback: lazyFallback,
        });
      }
      if (route._tag === "VenueDetail") {
        return RouteTable.VenueDetail.page(h, {
          key: `venue-${route.params.slug}`,
          props: {
            kind: "venue",
            slug: route.params.slug,
            fallbackLocale: "es",
          },
          fallback: lazyFallback,
        });
      }
      if (route._tag === "EventDetail") {
        return RouteTable.EventDetail.page(h, {
          key: `event-${route.params.id}-${locale}`,
          props: {
            eventId: route.params.id,
            locale,
            user,
            fromChat: route.search.from === "chat",
            ...(route.search.c ? { chatConversationId: route.search.c } : {}),
          },
          fallback: lazyFallback,
          onEmit: {
            AskedEvent: ({ pinnedEvent }) =>
              AppMessage.SelectedHomePrompt({ pinnedEvent }),
          },
        });
      }
      if (route._tag === "NewsletterConfirm") {
        return RouteTable.NewsletterConfirm.page(h, {
          key: `newsletter-confirm-${route.search.token ?? "none"}`,
          props: {
            locale,
            ...(route.search.token ? { token: route.search.token } : {}),
          },
          fallback: lazyFallback,
        });
      }
      if (route._tag === "Events") {
        const items = AsyncResult.match(queries.happeningSoon, {
          onInitial: () => [],
          onFailure: () => [],
          onSuccess: (s) => s.value,
        });
        const queryText = route.search.q?.trim().toLowerCase() ?? "";
        const filtered = queryText
          ? items.filter(
              (item) =>
                item.title.toLowerCase().includes(queryText) ||
                (item.venueName ?? "").toLowerCase().includes(queryText) ||
                (item.neighborhood ?? "").toLowerCase().includes(queryText)
            )
          : items;

        const isLoading = queries.happeningSoon._tag === "Initial";
        const loadFailed = queries.happeningSoon._tag === "Failure";
        const queryRaw = route.search.q?.trim() ?? "";
        const homeHref = locale === "en" ? "/?lang=en" : "/";
        const chatParams = new URLSearchParams();
        if (queryRaw) chatParams.set("q", queryRaw);
        if (locale === "en") chatParams.set("lang", "en");
        const chatSearch = chatParams.toString();
        const chatHref = chatSearch ? `/chat?${chatSearch}` : "/chat";

        return h.section
          .class("mx-auto max-w-4xl space-y-6 px-4 py-8")
          .children(
            h.h1
              .class("font-display text-3xl font-semibold text-foreground")
              .children(
                queryRaw
                  ? t(locale, "events_search_heading", { query: queryRaw })
                  : t(locale, "home_title")
              ),
            isLoading
              ? h.div
                  .attr("role", "status")
                  .class("text-sm text-muted-foreground")
                  .children(t(locale, "events_search_loading"))
              : loadFailed
                ? h.div
                    .attr("role", "alert")
                    .class("space-y-3 text-sm text-muted-foreground")
                    .children(
                      h.p.children(t(locale, "home_empty_feed")),
                      h.a
                        .attr("href", AppRoute.print(model.route))
                        // Bypass the router so the link requests a fresh document.
                        .attr("target", "_top")
                        .class(
                          "inline-flex font-medium text-primary underline underline-offset-4"
                        )
                        .children(t(locale, "app_reload"))
                    )
                : filtered.length === 0
                  ? h.div
                      .class("space-y-3 text-sm text-muted-foreground")
                      .children(
                        h.p.children(
                          queryRaw
                            ? t(locale, "events_search_empty", {
                                query: queryRaw,
                              })
                            : t(locale, "home_empty_category")
                        ),
                        h.div
                          .class("flex flex-wrap items-center gap-4")
                          .children(
                            h.a
                              .attr("href", homeHref)
                              .class(
                                "font-medium text-primary underline underline-offset-4"
                              )
                              .children(t(locale, "home_empty_clear_filter")),
                            h.a
                              .attr("href", chatHref)
                              .class(
                                "font-medium text-foreground-secondary underline underline-offset-4 hover:text-foreground"
                              )
                              .children(t(locale, "nav_ask_chat"))
                          )
                      )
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
      }
      if (route._tag === "Login") {
        return RouteTable.Login.page(h, {
          key: `login-${locale}`,
          props: {
            locale,
            ...(route.search.redirect
              ? { redirectTo: route.search.redirect }
              : {}),
          },
          fallback: lazyFallback,
        });
      }
      if (route._tag === "AuthCallback") {
        return RouteTable.AuthCallback.page(h, {
          key: `auth-callback-${locale}`,
          props: {
            locale,
            ...(route.search.error ? { error: route.search.error } : {}),
          },
          fallback: lazyFallback,
        });
      }
      if (route._tag === "Chat") {
        return RouteTable.Chat.page(h, {
          key: `chat-${model.chatResetKey}`,
          props: {
            conversationId: null,
            initialQuery: route.search.q ?? null,
            pinnedEvent: model.pinnedEvent,
            user,
            locale,
            resetKey: model.chatResetKey,
          },
          fallback: lazyFallback,
          onEmit: {
            ClearedPinnedEvent: () => AppMessage.ClearedPinnedEvent(),
          },
        });
      }
      if (route._tag === "ChatConversation") {
        return RouteTable.ChatConversation.page(h, {
          key: `chat-${model.chatResetKey}`,
          props: {
            conversationId: route.params.conversationId,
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
        });
      }
      if (route._tag === "NotFound") {
        return RouteTable.NotFound.page(h, {
          key: `not-found-${AppRoute.printPath(route)}`,
          props: {
            path: AppRoute.printPath(route),
            locale,
          },
          fallback: lazyFallback,
        });
      }

      const spec = RouteTable[route._tag];
      switch (spec.mode) {
        case "static-agenda":
          return spec.page(h, {
            key: spec.key,
            props: spec.props,
            fallback: lazyFallback,
          });
        case "guide":
          return spec.page(h, {
            key: spec.key,
            props: { path: spec.path },
            fallback: lazyFallback,
          });
        case "barrio-index":
          return spec.page(h, {
            key: spec.key,
            props: { lang: spec.lang },
            fallback: lazyFallback,
          });
        case "venue-index":
          return spec.page(h, {
            key: spec.key,
            props: { lang: spec.lang },
            fallback: lazyFallback,
          });
        case "about":
          return spec.page(h, {
            key: spec.key,
            props: { lang: spec.lang },
            fallback: lazyFallback,
          });
        case "locale-page":
          return spec.keyPrefix === "privacy"
            ? RouteTable.Privacy.page(h, {
                key: `privacy-${locale}`,
                props: { locale },
                fallback: lazyFallback,
              })
            : RouteTable.Mcp.page(h, {
                key: `mcp-${locale}`,
                props: { locale },
                fallback: lazyFallback,
              });
        case "user-page":
          return spec.keyPrefix === "profile"
            ? RouteTable.Profile.page(h, {
                key: `profile-${user?.id ?? "anon"}-${locale}`,
                props: { user, locale },
                fallback: lazyFallback,
              })
            : RouteTable.Saved.page(h, {
                key: `saved-${user?.id ?? "anon"}-${locale}`,
                props: { user, locale },
                fallback: lazyFallback,
              });
      }
    };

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
  RouteTable[route._tag].page?.loadInitial();

export const preloadLazyRoutesForTest = () =>
  Promise.all(
    Array.from(new Set(Object.values(RouteTable).map((e) => e.page))).flatMap(
      (page) => (page ? [page.loadInitial()] : [])
    )
  );
