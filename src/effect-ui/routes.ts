/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Route } from "@effect/ui";
import { Schema } from "effect";

import { discoveryAlternate } from "#features/discovery/lib/discovery-links.ts";
import { discoveryLocale } from "#features/discovery/lib/discovery-locale.ts";
import type { HomeFilter } from "#features/events/lib/home-feed.ts";

export const LocaleSchema = Schema.Literals(["es", "en"]);
export type AppLocale = typeof LocaleSchema.Type;

export const HomeFilterSchema = Schema.Literals([
  "hoy",
  "finde",
  "gratis",
  "musica",
  "teatro",
]);

export const wrongDateBookstoreNightPath =
  "/events/1f1b127f-30c9-4ab1-9ccb-3fda6fc640b3";

export const AppRoute = Route.union(
  {
    Home: Route.make("/", {
      search: {
        f: Schema.optional(HomeFilterSchema),
        n: Schema.optional(Schema.String),
        lang: Schema.optional(LocaleSchema),
      },
    }),
    AgendaBarrios: Route.make("/agenda/barrios"),
    AgendaBarrio: Route.make("/agenda/barrio/:slug", {
      params: {
        slug: Schema.String,
      },
    }),
    AgendaSlug: Route.make("/agenda/:slug", {
      params: {
        slug: Schema.String,
      },
    }),
    EnAbout: Route.make("/en/about"),
    EnFreeEvents: Route.make("/en/free-events-this-week"),
    EnNeighborhoods: Route.make("/en/neighborhoods"),
    EnVenues: Route.make("/en/venues"),
    EnLiveMusic: Route.make("/en/live-music"),
    EnJazz: Route.make("/en/jazz"),
    EnMarkets: Route.make("/en/markets"),
    EnTheater: Route.make("/en/theater"),
    EnArtExhibitions: Route.make("/en/art-exhibitions"),
    EnPalermo: Route.make("/en/palermo"),
    EnRecoleta: Route.make("/en/recoleta"),
    EnSanTelmo: Route.make("/en/san-telmo"),
    EnVillaCrespo: Route.make("/en/villa-crespo"),
    EnLaBoca: Route.make("/en/la-boca"),
    EnPuertoMadero: Route.make("/en/puerto-madero"),
    EnWeekend: Route.make("/en/things-to-do-this-weekend"),
    EnToday: Route.make("/en/things-to-do-today"),
    EnThisWeek: Route.make("/en/this-week"),
    Events: Route.make("/events", {
      search: {
        q: Schema.optional(Schema.String),
        lang: Schema.optional(LocaleSchema),
      },
    }),
    EventDetail: Route.make("/events/:id", {
      params: {
        id: Schema.String,
      },
      search: {
        lang: Schema.optional(LocaleSchema),
        from: Schema.optional(Schema.String),
        c: Schema.optional(Schema.String),
      },
    }),
    GuideTeatroEs: Route.make("/guia/teatro-independiente-buenos-aires"),
    GuideMusicaEs: Route.make("/guia/salas-musica-en-vivo-buenos-aires"),
    GuideGratisEs: Route.make("/guia/agenda-cultural-gratis-buenos-aires"),
    EnGuideTheater: Route.make("/en/guides/independent-theater-buenos-aires"),
    EnGuideLiveMusic: Route.make("/en/guides/buenos-aires-live-music-venues"),
    EnGuideFreeCulture: Route.make("/en/guides/free-culture-buenos-aires"),
    VenueIndexEs: Route.make("/lugares"),
    VenueDetail: Route.make("/lugares/:slug", {
      params: {
        slug: Schema.String,
      },
    }),
    AboutEs: Route.make("/que-es-ba-eventos"),
    Privacy: Route.make("/privacy", {
      search: {
        lang: Schema.optional(LocaleSchema),
      },
    }),
    NewsletterConfirm: Route.make("/newsletter/confirm", {
      search: {
        token: Schema.optional(Schema.String),
        lang: Schema.optional(LocaleSchema),
      },
    }),
    Mcp: Route.make("/mcp", {
      search: {
        lang: Schema.optional(LocaleSchema),
      },
    }),
    Login: Route.make("/login", {
      search: {
        redirect: Schema.optional(Schema.String),
        lang: Schema.optional(LocaleSchema),
      },
    }),
    AuthCallback: Route.make("/auth/callback", {
      search: {
        error: Schema.optional(Schema.String),
        lang: Schema.optional(LocaleSchema),
      },
    }),
    Profile: Route.make("/profile", {
      search: {
        lang: Schema.optional(LocaleSchema),
      },
    }),
    Saved: Route.make("/saved", {
      search: {
        lang: Schema.optional(LocaleSchema),
      },
    }),
    Chat: Route.make("/chat", {
      search: {
        q: Schema.optional(Schema.String),
        lang: Schema.optional(LocaleSchema),
      },
    }),
    ChatConversation: Route.make("/chat/:conversationId", {
      params: {
        conversationId: Schema.String,
      },
      search: {
        event: Schema.optional(Schema.String),
        lang: Schema.optional(LocaleSchema),
      },
    }),
    NotFound: Route.make("/*"),
  },
  Route.redirect("/en/today", () => ({
    _tag: "EnToday",
    params: {},
    search: {},
  })),
  Route.redirect("/register", () => ({
    _tag: "Login",
    params: {},
    search: {},
  })),
  Route.redirect(wrongDateBookstoreNightPath, (_, { lang, from, c }) => ({
    _tag: "EventDetail",
    params: { id: "4f7056b9-0795-401c-b42e-f0338e9afc8c" },
    search: {
      lang: lang === "en" || lang === "es" ? lang : undefined,
      from: typeof from === "string" ? from : undefined,
      c: typeof c === "string" ? c : undefined,
    },
  }))
);
export type AppRoute = typeof AppRoute.Type;

export const isFixedDiscoveryRoute = (route: AppRoute): boolean =>
  discoveryLocale(AppRoute.printPath(route)) !== undefined;

export const localeOfRoute = (
  route: AppRoute,
  fallbackLocale: AppLocale = "es"
): AppLocale => {
  const path = AppRoute.printPath(route);
  const pinned = discoveryLocale(path);
  if (pinned) return pinned;
  if ("search" in route && route.search && "lang" in route.search) {
    if (route.search.lang === "en") return "en";
    if (route.search.lang === "es") return "es";
  }
  return fallbackLocale;
};

export const searchQueryOfRoute = (route: AppRoute): string =>
  route._tag === "Events" ? (route.search.q ?? "") : "";

export const homeFilterOfRoute = (route: AppRoute): HomeFilter | null =>
  route._tag === "Home" ? (route.search.f ?? null) : null;

export const homeRequestedCountOfRoute = (route: AppRoute): string | null =>
  route._tag === "Home" ? (route.search.n ?? null) : null;

export const alternateOfRoute = (route: AppRoute) =>
  discoveryAlternate(AppRoute.printPath(route));

export const withRouteLocale = (
  route: AppRoute,
  nextLocale: AppLocale
): AppRoute => {
  const alternate = alternateOfRoute(route);
  if (alternate) {
    const parsed = AppRoute.parse(alternate.href);
    if (parsed._tag === "Some") return parsed.value;
  }
  return AppRoute.match(route, {
    Home: ({ search }) =>
      AppRoute.Home({ search: { ...search, lang: nextLocale } }),
    Events: ({ search }) =>
      AppRoute.Events({ search: { ...search, lang: nextLocale } }),
    EventDetail: ({ params, search }) =>
      AppRoute.EventDetail({ params, search: { ...search, lang: nextLocale } }),
    Privacy: () => AppRoute.Privacy({ search: { lang: nextLocale } }),
    NewsletterConfirm: ({ search }) =>
      AppRoute.NewsletterConfirm({ search: { ...search, lang: nextLocale } }),
    Mcp: () => AppRoute.Mcp({ search: { lang: nextLocale } }),
    Login: ({ search }) =>
      AppRoute.Login({ search: { ...search, lang: nextLocale } }),
    AuthCallback: ({ search }) =>
      AppRoute.AuthCallback({ search: { ...search, lang: nextLocale } }),
    Profile: () => AppRoute.Profile({ search: { lang: nextLocale } }),
    Saved: () => AppRoute.Saved({ search: { lang: nextLocale } }),
    Chat: ({ search }) =>
      AppRoute.Chat({ search: { ...search, lang: nextLocale } }),
    ChatConversation: ({ params, search }) =>
      AppRoute.ChatConversation({
        params,
        search: { ...search, lang: nextLocale },
      }),
    AgendaBarrios: (r) => r,
    AgendaBarrio: (r) => r,
    AgendaSlug: (r) => r,
    EnAbout: (r) => r,
    EnFreeEvents: (r) => r,
    EnNeighborhoods: (r) => r,
    EnVenues: (r) => r,
    EnLiveMusic: (r) => r,
    EnJazz: (r) => r,
    EnMarkets: (r) => r,
    EnTheater: (r) => r,
    EnArtExhibitions: (r) => r,
    EnPalermo: (r) => r,
    EnRecoleta: (r) => r,
    EnSanTelmo: (r) => r,
    EnVillaCrespo: (r) => r,
    EnLaBoca: (r) => r,
    EnPuertoMadero: (r) => r,
    EnWeekend: (r) => r,
    EnToday: (r) => r,
    EnThisWeek: (r) => r,
    GuideTeatroEs: (r) => r,
    GuideMusicaEs: (r) => r,
    GuideGratisEs: (r) => r,
    EnGuideTheater: (r) => r,
    EnGuideLiveMusic: (r) => r,
    EnGuideFreeCulture: (r) => r,
    VenueIndexEs: (r) => r,
    VenueDetail: (r) => r,
    AboutEs: (r) => r,
    NotFound: (r) => r,
  });
};
