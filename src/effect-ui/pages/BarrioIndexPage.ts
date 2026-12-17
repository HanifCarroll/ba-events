/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Component, Head, Router, UiSchema } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { discoveryAlternate } from "#features/discovery/lib/discovery-links.ts";
import { buildBarrioIndexJsonLd } from "#features/discovery/lib/seo-schema.ts";
import { EVENT_KIND_LABELS, type EventKind } from "#shared/lib/event-kind.ts";
import { normalizeText } from "#shared/lib/utils/normalize-text.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import type { BarrioIndexPayload } from "../api/BaEventosApi.ts";
import { BarrioMiniMap } from "../components/BarrioMiniMap.ts";
import {
  DiscoveryCta,
  DiscoveryShell,
} from "../components/DiscoveryComponents.ts";
import { IconChevronDown, IconSearch, IconX } from "../components/Icons.ts";
import { BarrioIndexQuery } from "../services/CatalogFeed.ts";

type BarrioEntry = BarrioIndexPayload["barrios"][number];

const BarrioIndexMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { value: Schema.String },
  ClearedQuery: {},
  ChangedSort: { sortBy: Schema.Literals(["alpha", "events"]) },
  ToggledQuiet: { open: Schema.Boolean },
});

function sortEntries(
  entries: ReadonlyArray<BarrioEntry>,
  mode: "alpha" | "events"
): ReadonlyArray<BarrioEntry> {
  if (mode === "alpha") return entries;
  return entries.toSorted(
    (a, b) =>
      b.weeklyCount - a.weeklyCount ||
      b.todayCount - a.todayCount ||
      b.laterCount - a.laterCount ||
      a.name.localeCompare(b.name, "es")
  );
}

const BarrioIndexDef = Html.component({
  name: "BarrioIndexPage",
  props: Schema.Struct({ lang: Schema.Literals(["es", "en"]) }),
  model: Schema.Struct({
    query: Schema.String,
    sortBy: Schema.Literals(["alpha", "events"]),
    quietOpen: Schema.Boolean,
  }),
  message: BarrioIndexMessage,
  queries: {
    index: {
      query: BarrioIndexQuery,
      args: ({ props }) => ({ lang: props.lang }),
    },
  },
});

export const BarrioIndexPageNoDeps = BarrioIndexDef.make({
  init: () => ({ query: "", sortBy: "alpha", quietOpen: false }),

  update: {
    UpdatedQuery: ($, { value }) => $.evolve({ query: value }),
    ClearedQuery: ($) => $.evolve({ query: "" }),
    ChangedSort: ($, { sortBy }) => $.evolve({ sortBy }),
    ToggledQuiet: ($, { open }) => $.evolve({ quietOpen: open }),
  },

  head: ({ queries }) => {
    if (queries.index._tag !== "Success") {
      return [Head.title("BA Eventos")];
    }
    const data = queries.index.value;
    const alternate = discoveryAlternate(data.path);
    const origin = new URL(data.canonical).origin;
    return [
      Head.title(data.title),
      HtmlHead.lang(data.lang),
      HtmlHead.meta({ name: "description", content: data.description }),
      HtmlHead.link({ rel: "canonical", href: data.canonical }),
      ...(alternate
        ? [
            HtmlHead.link({
              key: `hreflang-${data.lang}`,
              rel: "alternate",
              hreflang: data.lang,
              href: data.canonical,
            }),
            HtmlHead.link({
              key: `hreflang-${alternate.language}`,
              rel: "alternate",
              hreflang: alternate.language,
              href: origin + alternate.href,
            }),
          ]
        : []),
      HtmlHead.meta({ property: "og:type", content: "website" }),
      HtmlHead.meta({ property: "og:site_name", content: "BA Eventos" }),
      HtmlHead.meta({ property: "og:title", content: data.title }),
      HtmlHead.meta({ property: "og:description", content: data.description }),
      HtmlHead.meta({ property: "og:url", content: data.canonical }),
      HtmlHead.meta({
        property: "og:locale",
        content: data.lang === "es" ? "es_AR" : "en_US",
      }),
      HtmlHead.meta({
        property: "og:image",
        content: resolveSiteUrl("/og-image-2026.jpg"),
      }),
      HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
      HtmlHead.meta({ name: "twitter:title", content: data.title }),
      HtmlHead.meta({ name: "twitter:description", content: data.description }),
      HtmlHead.meta({
        name: "twitter:image",
        content: resolveSiteUrl("/og-image-2026.jpg"),
      }),
      HtmlHead.jsonLd(
        buildBarrioIndexJsonLd({
          origin,
          path: data.path,
          lang: data.lang,
          title: data.title,
          heading: data.heading,
          description: data.description,
          barrios: data.barrios,
        }),
        { key: `barrios-jsonld-${data.lang}` }
      ),
    ];
  },

  view: (h, model) => {
    const props = h.props;
    const queries = h.queries;
    return AsyncResult.match(queries.index, {
      onInitial: () =>
        h.div
          .attr("role", "status")
          .class("mx-auto max-w-[90rem] px-4 py-12 text-sm text-[#ccccd4]")
          .children(
            props.lang === "en"
              ? "Loading neighborhoods..."
              : "Cargando barrios..."
          ),

      onFailure: () =>
        h.div
          .attr("role", "alert")
          .class("mx-auto max-w-[90rem] px-4 py-12 text-sm text-destructive")
          .children(
            props.lang === "en"
              ? "Could not load neighborhoods."
              : "No pudimos cargar los barrios."
          ),

      onSuccess: ({ value: data }) => {
        const normalizedQuery = normalizeText(model.query);
        const filteredBarrios = normalizedQuery
          ? data.barrios.filter((entry) =>
              normalizeText(entry.name).includes(normalizedQuery)
            )
          : data.barrios;
        const matchedSlugs = normalizedQuery
          ? filteredBarrios.map((entry) => entry.slug)
          : null;

        const weeklyBarrios = sortEntries(
          filteredBarrios.filter((entry) => entry.weeklyCount > 0),
          model.sortBy
        );
        const laterBarrios = sortEntries(
          filteredBarrios.filter(
            (entry) => entry.weeklyCount === 0 && entry.laterCount > 0
          ),
          model.sortBy
        );
        const quietBarrios = filteredBarrios.filter(
          (entry) => entry.totalCount === 0
        );

        const copy =
          data.lang === "en"
            ? {
                featuredHeading: "Most active this week",
                searchLabel: "Filter neighborhoods",
                searchPlaceholder: "Filter neighborhoods…",
                clearSearch: "Clear filter",
                sortLabel: "Sort order",
                sortAlpha: "A–Z",
                sortEvents: "Most events",
                weeklyHeading: "This week by neighborhood",
                laterHeading: "Coming up later",
                quietToggle: (n: number) =>
                  `See the other ${n} Buenos Aires neighborhoods (with nearby suggestions)`,
                quietFilteredHeading: "No events this week · see nearby",
                quietBadge: "Nearby events",
                noMatches: "No neighborhood matches that search.",
                resetFilter: "Show all 48 neighborhoods",
                ctaHeading:
                  "Looking for a specific neighborhood, day, or vibe?",
                ctaSubtitle:
                  "Ask the chat in English or follow our daily and weekend picks.",
                eventCount: (n: number) =>
                  `${n} ${n === 1 ? "event" : "events"}`,
                todayBadge: (n: number) => `${n} today`,
                venueCount: (n: number) =>
                  `${n} ${n === 1 ? "venue" : "venues"}`,
                upcomingCount: (n: number) => `${n} upcoming`,
                nextDate: (date: string) => `Next: ${date}`,
                kindLabel: (kind: EventKind) =>
                  EVENT_KIND_LABELS[kind]?.en ?? kind,
                pageBadge: (englishPage: boolean) =>
                  englishPage ? "EN" : "ES",
              }
            : {
                featuredHeading: "Más actividad esta semana",
                searchLabel: "Buscar barrio",
                searchPlaceholder: "Buscar barrio…",
                clearSearch: "Limpiar búsqueda",
                sortLabel: "Orden",
                sortAlpha: "A–Z",
                sortEvents: "Más eventos",
                weeklyHeading: "Esta semana por barrio",
                laterHeading: "Próximamente",
                quietToggle: (n: number) =>
                  `Ver los otros ${n} barrios de CABA (con sugerencias cercanas)`,
                quietFilteredHeading: "Sin eventos esta semana · ver cercanos",
                quietBadge: "Ver cercanos",
                noMatches: "No encontramos un barrio con ese nombre.",
                resetFilter: "Ver los 48 barrios",
                ctaHeading: "¿Buscás otro barrio, día o plan?",
                ctaSubtitle:
                  "Preguntale al chat por zona o seguí la selección diaria y del finde.",
                eventCount: (n: number) =>
                  `${n} ${n === 1 ? "evento" : "eventos"}`,
                todayBadge: (n: number) => `${n} hoy`,
                venueCount: (n: number) =>
                  `${n} ${n === 1 ? "lugar" : "lugares"}`,
                upcomingCount: (n: number) =>
                  `${n} ${n === 1 ? "próximo" : "próximos"}`,
                nextDate: (date: string) => `Próximo: ${date}`,
                kindLabel: (kind: EventKind) =>
                  EVENT_KIND_LABELS[kind]?.es ?? kind,
                pageBadge: (_englishPage: boolean) => null,
              };

        const renderBarrioCard = (entry: BarrioEntry) => {
          const badge = copy.pageBadge(entry.englishPage);
          const countLine = [
            copy.eventCount(entry.weeklyCount),
            ...(entry.venueCount > 0
              ? [copy.venueCount(entry.venueCount)]
              : []),
          ].join(" · ");
          return h.a
            .key(entry.slug)
            .attrs({ href: entry.href, "data-barrio-card": entry.slug })
            .class(
              "group flex min-h-11 flex-col justify-between gap-2 rounded-xl border border-[#3b3b42] bg-[#19191d] p-4 transition-colors hover:border-[#d0ff36] hover:bg-[#1f2217]"
            )
            .children(
              h.div
                .class("flex items-start justify-between gap-2")
                .children(
                  h.h3
                    .class(
                      "text-base font-semibold text-[#f6f6f7] group-hover:text-[#d0ff36]"
                    )
                    .children(entry.name),
                  h.div
                    .class("flex shrink-0 items-center gap-1.5")
                    .children(
                      entry.todayCount > 0 &&
                        h.span
                          .class(
                            "rounded-full bg-[#29320c] px-2 py-0.5 text-[11px] font-semibold text-[#d0ff36]"
                          )
                          .children(copy.todayBadge(entry.todayCount)),
                      badge &&
                        h.span
                          .class(
                            "rounded-full border border-[#3b3b42] px-2 py-0.5 text-[11px] font-medium text-[#ccccd4]"
                          )
                          .children(badge)
                    )
                ),
              h.p.class("text-sm text-[#d0ff36]").children(countLine),
              entry.kinds.length > 0 &&
                h.p
                  .class("text-xs text-[#ccccd4]")
                  .children(
                    entry.kinds
                      .map((kind) => copy.kindLabel(kind as EventKind))
                      .join(" · ")
                  ),
              entry.sampleVenues.length > 0 &&
                h.p
                  .class("truncate text-xs text-[#9c9ca8]")
                  .children(entry.sampleVenues.join(", "))
            );
        };

        return DiscoveryShell<typeof BarrioIndexMessage.Type, Router.Push>(h, {
          heading: data.heading,
          path: data.path,
          lang: data.lang,
          updated: data.updated,
          agenda: true,
          children: [
            h.div
              .class(
                "mx-auto max-w-[90rem] space-y-8 px-4 pb-10 sm:px-8 lg:px-12"
              )
              .children(
                h.div
                  .class(
                    "grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start"
                  )
                  .children(
                    h.div.class("space-y-6").children(
                      h.p
                        .class("text-base leading-relaxed text-[#d5d5db]")
                        .children(data.intro),
                      h.div.class("flex flex-wrap items-center gap-3").children(
                        h.div.class("relative min-w-60 flex-1").children(
                          h.span
                            .class(
                              "pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[#9c9ca8]"
                            )
                            .children(IconSearch(h, "size-4")),
                          h.input
                            .attrs({
                              type: "search",
                              placeholder: copy.searchPlaceholder,
                              "aria-label": copy.searchLabel,
                            })
                            .prop("value", model.query)
                            .class(
                              "min-h-11 w-full rounded-full border border-[#3b3b42] bg-[#19191d] pr-10 pl-10 text-sm text-[#f6f6f7] placeholder:text-[#8f8f9b] focus:border-[#d0ff36] focus:outline-none"
                            )
                            .on("input", (e: { readonly value: string }) =>
                              BarrioIndexMessage.UpdatedQuery({
                                value: e.value,
                              })
                            ),
                          model.query &&
                            h.button
                              .attrs({
                                type: "button",
                                "aria-label": copy.clearSearch,
                              })
                              .class(
                                "absolute top-1/2 right-2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-[#a5a5b2] hover:text-white"
                              )
                              .on("click", BarrioIndexMessage.ClearedQuery())
                              .children(IconX(h, "size-4"))
                        ),
                        h.div
                          .attr("role", "group")
                          .attr("aria-label", copy.sortLabel)
                          .class(
                            "inline-flex rounded-full border border-[#3b3b42] bg-[#19191d] p-1"
                          )
                          .children(
                            h.button
                              .attrs({
                                type: "button",
                                "aria-pressed":
                                  model.sortBy === "alpha" ? "true" : "false",
                              })
                              .class(
                                `min-h-9 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                                  model.sortBy === "alpha"
                                    ? "bg-[#d0ff36] text-[#171a0c]"
                                    : "text-[#ccccd4] hover:text-white"
                                }`
                              )
                              .on(
                                "click",
                                BarrioIndexMessage.ChangedSort({
                                  sortBy: "alpha",
                                })
                              )
                              .children(copy.sortAlpha),
                            h.button
                              .attrs({
                                type: "button",
                                "aria-pressed":
                                  model.sortBy === "events" ? "true" : "false",
                              })
                              .class(
                                `min-h-9 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                                  model.sortBy === "events"
                                    ? "bg-[#d0ff36] text-[#171a0c]"
                                    : "text-[#ccccd4] hover:text-white"
                                }`
                              )
                              .on(
                                "click",
                                BarrioIndexMessage.ChangedSort({
                                  sortBy: "events",
                                })
                              )
                              .children(copy.sortEvents)
                          )
                      ),
                      !normalizedQuery &&
                        data.featured.length > 0 &&
                        h.section
                          .class("space-y-3")
                          .children(
                            h.h2
                              .class(
                                "text-xs font-semibold tracking-wider text-[#8f8f9b] uppercase"
                              )
                              .children(copy.featuredHeading),
                            h.div
                              .class("grid gap-3 sm:grid-cols-2 xl:grid-cols-3")
                              .children(data.featured.map(renderBarrioCard))
                          )
                    ),
                    BarrioMiniMap(h, {
                      key: "barrio-minimap",
                      props: {
                        barrios: data.barrios,
                        lang: data.lang,
                        matchedSlugs,
                      },
                    })
                  ),
                filteredBarrios.length === 0
                  ? h.div
                      .class(
                        "rounded-2xl border border-[#3b3b42] bg-[#19191d] p-6 text-center"
                      )
                      .children(
                        h.p
                          .class("text-sm text-[#d5d5db]")
                          .children(copy.noMatches),
                        h.button
                          .attr("type", "button")
                          .class(
                            "mt-3 inline-flex min-h-10 items-center rounded-full border border-[#d0ff36] px-4 text-xs font-semibold text-[#d0ff36]"
                          )
                          .on("click", BarrioIndexMessage.ClearedQuery())
                          .children(copy.resetFilter)
                      )
                  : h.div.class("space-y-8").children(
                      weeklyBarrios.length > 0 &&
                        h.section
                          .class("space-y-3")
                          .children(
                            h.h2
                              .class("text-lg font-semibold text-[#f6f6f7]")
                              .children(copy.weeklyHeading),
                            h.div
                              .class(
                                "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
                              )
                              .children(weeklyBarrios.map(renderBarrioCard))
                          ),
                      laterBarrios.length > 0 &&
                        h.section.class("space-y-3").children(
                          h.h2
                            .class("text-lg font-semibold text-[#f6f6f7]")
                            .children(copy.laterHeading),
                          h.div
                            .class(
                              "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
                            )
                            .children(
                              laterBarrios.map((entry) =>
                                h.a
                                  .key(entry.slug)
                                  .attrs({
                                    href: entry.href,
                                    "data-barrio-card": entry.slug,
                                  })
                                  .class(
                                    "flex min-h-11 flex-col justify-between gap-1 rounded-xl border border-[#3b3b42] bg-[#19191d] p-4 transition-colors hover:border-[#d0ff36]"
                                  )
                                  .children(
                                    h.h3
                                      .class(
                                        "text-base font-semibold text-[#f6f6f7]"
                                      )
                                      .children(entry.name),
                                    h.p
                                      .class("text-xs text-[#ccccd4]")
                                      .children(
                                        [
                                          copy.upcomingCount(entry.laterCount),
                                          ...(entry.nextDateLabel
                                            ? [
                                                copy.nextDate(
                                                  entry.nextDateLabel
                                                ),
                                              ]
                                            : []),
                                        ].join(" · ")
                                      )
                                  )
                              )
                            )
                        ),
                      quietBarrios.length > 0 &&
                        h.section.class("space-y-3").children(
                          h.details
                            .attrs({
                              open:
                                normalizedQuery || model.quietOpen
                                  ? ""
                                  : undefined,
                            })
                            .children(
                              h.summary
                                .class(
                                  "inline-flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-[#d0ff36] hover:underline [&::-webkit-details-marker]:hidden"
                                )
                                .on(
                                  "click",
                                  () =>
                                    normalizedQuery
                                      ? undefined
                                      : BarrioIndexMessage.ToggledQuiet({
                                          open: !model.quietOpen,
                                        }),
                                  { preventDefault: true }
                                )
                                .children(
                                  h.span.children(
                                    normalizedQuery
                                      ? copy.quietFilteredHeading
                                      : copy.quietToggle(quietBarrios.length)
                                  ),
                                  IconChevronDown(
                                    h,
                                    `size-4 transition-transform ${
                                      normalizedQuery || model.quietOpen
                                        ? "rotate-180"
                                        : ""
                                    }`
                                  )
                                ),
                              h.div
                                .class(
                                  "mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
                                )
                                .children(
                                  quietBarrios.map((entry) =>
                                    h.a
                                      .key(entry.slug)
                                      .attrs({
                                        href: entry.href,
                                        "data-barrio-card": entry.slug,
                                      })
                                      .class(
                                        "flex min-h-11 items-center justify-between gap-2 rounded-xl border border-[#2d2d34] bg-[#141418] px-4 py-2.5 text-sm text-[#ccccd4] hover:border-[#d0ff36] hover:text-white"
                                      )
                                      .children(
                                        h.span.children(entry.name),
                                        h.span
                                          .class("text-xs text-[#8f8f9b]")
                                          .children(copy.quietBadge)
                                      )
                                  )
                                )
                            )
                        )
                    )
              ),
            DiscoveryCta(h, {
              lang: data.lang,
              heading: copy.ctaHeading,
              subtitle: copy.ctaSubtitle,
            }),
          ],
        });
      },
    });
  },
});

export const BarrioIndexPage = BarrioIndexPageNoDeps.pipe(
  Component.provide(BarrioIndexQuery.layer)
);
