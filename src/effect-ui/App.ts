/* oxlint-disable no-redeclare */
import { Command, Component, Head, Router, UiSchema } from "@effect/ui";
import { Button, NavigationLinks } from "@effect/ui-kit";
import { Html, HtmlHead } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  AppRoute,
  localeOfRoute,
  searchQueryOfRoute,
  type AppLocale,
} from "./routes.ts";
import { HappeningSoonQuery } from "./services/CatalogFeed.ts";

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  UpdatedSearch: { value: Schema.String },
  SubmittedSearch: {},
  RequestedToggleLocale: {},
  RequestedRefreshFeed: {},
});
export type AppMessage = typeof AppMessage.Type;

export const AppModel = Schema.Struct({
  route: AppRoute,
  searchInput: Schema.String,
});
export type AppModel = typeof AppModel.Type;

const RefreshHappeningSoon = Command.make(
  "ba-events/RefreshHappeningSoon",
  { args: {} },
  () => Effect.as(HappeningSoonQuery.invalidate(), Component.noop)
);

const copy = {
  es: {
    brand: "BA Eventos",
    navHome: "Inicio",
    navEvents: "Agenda",
    navSaved: "Guardados",
    navPrivacy: "Privacidad",
    langButton: "EN",
    heroTitle: "Descubre qué hacer hoy en Buenos Aires",
    heroSubtitle:
      "Música, arte, cine y vida nocturna curados cada día en toda la ciudad.",
    searchPlaceholder: "Buscar eventos, barrios o salas",
    searchButton: "Buscar",
    refreshButton: "Actualizar",
    loadingFeed: "Cargando agenda...",
    emptyFeed: "No hay eventos próximos todavía.",
    freeTag: "Gratis",
    eventsTitle: "Agenda de eventos",
    searchEmpty: "Ingresá un término para buscar en la agenda.",
    eventDetailTitle: "Detalle del evento",
    savedTitle: "Eventos guardados",
    savedBody: "Tus eventos guardados aparecen aquí cuando iniciás sesión.",
    privacyTitle: "Política de privacidad",
    privacyBody:
      "BA Eventos solo almacena tu sesión, idioma preferido y eventos guardados.",
    notFoundTitle: "Página no encontrada",
  },
  en: {
    brand: "BA Eventos",
    navHome: "Home",
    navEvents: "Events",
    navSaved: "Saved",
    navPrivacy: "Privacy",
    langButton: "ES",
    heroTitle: "Discover what to do tonight in Buenos Aires",
    heroSubtitle:
      "Music, art, cinema, and nightlife curated every day across the city.",
    searchPlaceholder: "Search events, neighborhoods, or venues",
    searchButton: "Search",
    refreshButton: "Refresh",
    loadingFeed: "Loading agenda...",
    emptyFeed: "No upcoming events yet.",
    freeTag: "Free",
    eventsTitle: "Events agenda",
    searchEmpty: "Enter a query to search the Buenos Aires agenda.",
    eventDetailTitle: "Event detail",
    savedTitle: "Saved events",
    savedBody: "Your saved events appear here once you sign in.",
    privacyTitle: "Privacy policy",
    privacyBody:
      "BA Eventos only stores your session, preferred language, and saved events.",
    notFoundTitle: "Page not found",
  },
} as const;

const routeTitle = (route: AppRoute, locale: AppLocale): string => {
  const t = copy[locale];
  return AppRoute.match(route, {
    Home: () => `${t.brand} — ${t.navHome}`,
    Events: () => `${t.eventsTitle} | ${t.brand}`,
    EventDetail: ({ params }) => `${params.id} | ${t.brand}`,
    Saved: () => `${t.savedTitle} | ${t.brand}`,
    Privacy: () => `${t.privacyTitle} | ${t.brand}`,
    NotFound: () => `${t.notFoundTitle} | ${t.brand}`,
  });
};

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: AppModel,
  message: AppMessage,
  queries: {
    happeningSoon: {
      query: HappeningSoonQuery,
      args: ({ model }) =>
        model.route._tag === "Home" || model.route._tag === "Events"
          ? {}
          : undefined,
    },
  },
});

export const AppNoDeps = AppDef.make({
  init: ($) => ({
    route: $.props.route,
    searchInput: searchQueryOfRoute($.props.route),
  }),

  update: {
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        searchInput: searchQueryOfRoute(route),
      }),

    UpdatedSearch: ($, { value }) => $.evolve({ searchInput: value }),

    SubmittedSearch: ($) => {
      const q = $.model.searchInput.trim();
      const lang = localeOfRoute($.model.route);
      return $.run(
        Router.push(
          AppRoute,
          AppRoute.Events({
            search: {
              ...(q ? { q } : {}),
              ...(lang === "en" ? { lang } : {}),
            },
          })
        ).pipe(Command.asNoop)
      );
    },

    RequestedToggleLocale: ($) => {
      const current = localeOfRoute($.model.route);
      const next: AppLocale = current === "es" ? "en" : "es";
      if ($.model.route._tag === "NotFound") {
        return $.run(
          Router.push(
            AppRoute,
            AppRoute.Home({ search: next === "en" ? { lang: "en" } : {} })
          ).pipe(Command.asNoop)
        );
      }
      return $.run(
        Router.patchSearch(AppRoute, $.model.route, {
          lang: next === "en" ? "en" : undefined,
        }).pipe(Command.asNoop)
      );
    },

    RequestedRefreshFeed: ($) => $.run(RefreshHappeningSoon.make({})),
  },

  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) =>
      AppMessage.ChangedRoute({ route })
    ),
  ],

  head: ({ model }) => {
    const locale = localeOfRoute(model.route);
    return [
      Head.title(routeTitle(model.route, locale)),
      HtmlHead.lang(locale),
      HtmlHead.meta({ name: "color-scheme", content: "dark" }),
      HtmlHead.meta({ name: "theme-color", content: "#0c0a09" }),
      HtmlHead.meta({
        name: "description",
        content: copy[locale].heroSubtitle,
      }),
    ];
  },

  view: (h, model) => {
    const locale = localeOfRoute(model.route);
    const t = copy[locale];
    const langSuffix = locale === "en" ? "?lang=en" : "";

    const navItems = [
      {
        label: t.navHome,
        href: AppRoute.Home.href() + langSuffix,
        active: model.route._tag === "Home",
      },
      {
        label: t.navEvents,
        href: AppRoute.Events.href() + langSuffix,
        active:
          model.route._tag === "Events" || model.route._tag === "EventDetail",
      },
      {
        label: t.navSaved,
        href: AppRoute.Saved.href() + langSuffix,
        active: model.route._tag === "Saved",
      },
      {
        label: t.navPrivacy,
        href: AppRoute.Privacy.href() + langSuffix,
        active: model.route._tag === "Privacy",
      },
    ];

    const feedResult = h.queries.happeningSoon;
    const renderFeed = () => {
      if (
        AsyncResult.isInitial(feedResult) ||
        AsyncResult.isWaiting(feedResult)
      ) {
        return h.p
          .attr("role", "status")
          .class("text-sm text-stone-400")
          .children(t.loadingFeed);
      }
      if (AsyncResult.isFailure(feedResult)) {
        return h.p
          .attr("role", "alert")
          .class("text-sm text-amber-400")
          .children(t.emptyFeed);
      }
      const events = feedResult.value;
      if (events.length === 0) {
        return h.p.class("text-sm text-stone-400").children(t.emptyFeed);
      }
      return h.ul
        .attr("aria-label", t.eventsTitle)
        .class("grid gap-4 sm:grid-cols-2")
        .children(
          events.map((event) =>
            h.li
              .key(event.id)
              .class(
                "rounded-xl border border-stone-800 bg-stone-900/70 p-4 transition hover:border-stone-700"
              )
              .children(
                h.a
                  .attr(
                    "href",
                    `/events/${encodeURIComponent(event.id)}${langSuffix}`
                  )
                  .class("block space-y-1")
                  .children(
                    h.h3
                      .class("text-base font-semibold text-stone-100")
                      .children(event.title),
                    h.p
                      .class("text-xs text-stone-400")
                      .children(
                        [event.venueName, event.neighborhood]
                          .filter(Boolean)
                          .join(" · ") || "Buenos Aires"
                      ),
                    event.isFree &&
                      h.span
                        .class(
                          "inline-block rounded-full bg-emerald-950 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
                        )
                        .children(t.freeTag)
                  )
              )
          )
        );
    };

    const renderPage = () =>
      AppRoute.match(model.route, {
        Home: () =>
          h.section.class("space-y-8").children(
            h.div
              .class("space-y-3")
              .children(
                h.h1
                  .class("text-3xl font-semibold tracking-tight text-stone-50")
                  .children(t.heroTitle),
                h.p.class("text-base text-stone-300").children(t.heroSubtitle)
              ),
            h.form
              .attr("role", "search")
              .class("flex gap-2")
              .on("submit", AppMessage.SubmittedSearch(), {
                preventDefault: true,
              })
              .children(
                h.input
                  .attrs({
                    type: "search",
                    name: "q",
                    "aria-label": t.searchPlaceholder,
                    placeholder: t.searchPlaceholder,
                  })
                  .class(
                    "flex-1 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500"
                  )
                  .value(model.searchInput)
                  .on("input", ({ value }) =>
                    AppMessage.UpdatedSearch({ value })
                  ),
                Button(h, {
                  props: { type: "submit" },
                })
                  .class(
                    "rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-400"
                  )
                  .children(t.searchButton)
              ),
            h.div.class("space-y-3").children(
              h.div.class("flex items-center justify-between").children(
                h.h2
                  .class("text-lg font-medium text-stone-200")
                  .children(t.eventsTitle),
                Button(h, {
                  onPress: AppMessage.RequestedRefreshFeed(),
                })
                  .class(
                    "rounded-md border border-stone-700 px-2.5 py-1 text-xs text-stone-300 hover:border-stone-500"
                  )
                  .children(t.refreshButton)
              ),
              renderFeed()
            )
          ),

        Events: ({ search }) =>
          h.section
            .class("space-y-6")
            .children(
              h.h1
                .class("text-2xl font-semibold text-stone-50")
                .children(
                  search.q ? `${t.eventsTitle}: ${search.q}` : t.eventsTitle
                ),
              !search.q &&
                h.p.class("text-sm text-stone-400").children(t.searchEmpty),
              renderFeed()
            ),

        EventDetail: ({ params }) =>
          h.section
            .class("space-y-4")
            .children(
              h.h1
                .class("text-2xl font-semibold text-stone-50")
                .children(`${t.eventDetailTitle}: ${params.id}`)
            ),

        Saved: () =>
          h.section
            .class("space-y-3")
            .children(
              h.h1
                .class("text-2xl font-semibold text-stone-50")
                .children(t.savedTitle),
              h.p.class("text-sm text-stone-300").children(t.savedBody)
            ),

        Privacy: () =>
          h.section
            .class("space-y-3")
            .children(
              h.h1
                .class("text-2xl font-semibold text-stone-50")
                .children(t.privacyTitle),
              h.p.class("text-sm text-stone-300").children(t.privacyBody)
            ),

        NotFound: () =>
          h.section
            .class("space-y-3")
            .children(
              h.h1
                .class("text-2xl font-semibold text-stone-50")
                .children(t.notFoundTitle),
              h.p
                .class("text-sm text-stone-400")
                .children(AppRoute.printPath(model.route))
            ),
      });

    return h.div
      .class("min-h-screen bg-stone-950 text-stone-100 antialiased")
      .attr("data-ba-shell", "effect-ui")
      .children(
        h.header.class("border-b border-stone-800/80 bg-stone-950/90").children(
          h.div
            .class(
              "mx-auto flex max-w-4xl items-center justify-between px-4 py-3"
            )
            .children(
              h.a
                .attr("href", AppRoute.Home.href() + langSuffix)
                .class("text-base font-semibold tracking-tight text-amber-400")
                .children(t.brand),
              NavigationLinks(h, {
                view: (navigationLinks) =>
                  navigationLinks
                    .root(h.nav.attr("aria-label", "Primary"))
                    .children(
                      navigationLinks
                        .list(h.ul.class("flex items-center gap-4 list-none"))
                        .children(
                          navItems.map((item) =>
                            navigationLinks.item(h.li.key(item.label)).children(
                              navigationLinks
                                .link({
                                  element: h.a
                                    .attr("href", item.href)
                                    .class(
                                      "text-sm text-stone-300 transition hover:text-stone-50 data-active:font-semibold data-active:text-amber-300"
                                    ),
                                  active: item.active,
                                })
                                .children(item.label)
                            )
                          )
                        )
                    ),
              }),
              Button(h, {
                onPress: AppMessage.RequestedToggleLocale(),
              })
                .attr("aria-label", `Switch language (${t.langButton})`)
                .class(
                  "rounded border border-stone-700 px-2 py-1 text-xs font-medium text-stone-200 hover:border-stone-500"
                )
                .children(t.langButton)
            )
        ),
        h.main
          .attr("id", "main")
          .class("mx-auto max-w-4xl px-4 py-8")
          .children(renderPage())
      );
  },
});

export const App = AppNoDeps.pipe(Component.provide(HappeningSoonQuery.layer));
