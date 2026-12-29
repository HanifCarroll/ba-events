import { Component, Head, Router, UiSchema } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { discoveryAlternate } from "#features/discovery/lib/discovery-links.ts";
import { buildVenueIndexJsonLd } from "#features/discovery/lib/seo-schema.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";
import { isEventKind } from "#shared/lib/event-kind.ts";
import { normalizeText } from "#shared/lib/utils/normalize-text.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import type { VenueIndexPayload } from "../api/BaEventosApi.ts";
import {
  DiscoveryCta,
  DiscoveryShell,
} from "../components/DiscoveryComponents.ts";
import { IconSearch, IconX } from "../components/Icons.ts";
import { formatEventKindForLocale } from "../i18n.ts";
import { VenueIndexQuery } from "../services/CatalogFeed.ts";

type VenueEntry = VenueIndexPayload["venues"][number];

const VenueIndexMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { value: Schema.String },
  ClearedQuery: {},
  ChangedSort: { sortBy: Schema.Literals(["alpha", "events"]) },
});

function sortVenues(
  entries: ReadonlyArray<VenueEntry>,
  mode: "alpha" | "events"
): ReadonlyArray<VenueEntry> {
  if (mode === "alpha") return entries;
  return entries.toSorted(
    (a, b) =>
      b.upcomingCount - a.upcomingCount ||
      b.todayCount - a.todayCount ||
      a.name.localeCompare(b.name, "es")
  );
}

const VenueIndexDef = Html.component({
  name: "VenueIndexPage",
  props: Schema.Struct({ lang: Schema.Literals(["es", "en"]) }),
  model: Schema.Struct({
    query: Schema.String,
    sortBy: Schema.Literals(["alpha", "events"]),
  }),
  message: VenueIndexMessage,
  queries: {
    index: {
      query: VenueIndexQuery,
      args: ({ props }) => ({ lang: props.lang }),
    },
  },
});

export const VenueIndexPageNoDeps = VenueIndexDef.make({
  init: () => ({ query: "", sortBy: "events" }),

  update: {
    UpdatedQuery: ($, { value }) => $.evolve({ query: value }),
    ClearedQuery: ($) => $.evolve({ query: "" }),
    ChangedSort: ($, { sortBy }) => $.evolve({ sortBy }),
  },

  head: ({ queries }) => {
    if (queries.index._tag !== "Success") {
      return [Head.title("BA Eventos")];
    }
    const data = queries.index.value;
    const alternate = discoveryAlternate(data.path);
    const origin = new URL(data.canonical).origin;
    const ogImage = resolveSiteUrl("/og-image-2026.jpg");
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
      HtmlHead.meta({ property: "og:image", content: ogImage }),
      HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
      HtmlHead.meta({ name: "twitter:title", content: data.title }),
      HtmlHead.meta({ name: "twitter:description", content: data.description }),
      HtmlHead.meta({ name: "twitter:image", content: ogImage }),
      HtmlHead.jsonLd(
        buildVenueIndexJsonLd({
          origin,
          path: data.path,
          lang: data.lang,
          title: data.title,
          heading: data.heading,
          description: data.description,
          venues: data.venues,
        }),
        { key: `venues-jsonld-${data.lang}` }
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
          .class(
            "mx-auto max-w-[90rem] px-4 py-12 text-sm text-muted-foreground"
          )
          .children(getSurfaceCopy(props.lang).discovery.venueIndex.loading),

      onFailure: () =>
        h.div
          .attr("role", "alert")
          .class("mx-auto max-w-[90rem] px-4 py-12 text-sm text-destructive")
          .children(getSurfaceCopy(props.lang).discovery.venueIndex.loadError),

      onSuccess: ({ value: data }) => {
        const normalizedQuery = normalizeText(model.query);
        const filtered = normalizedQuery
          ? data.venues.filter(
              (entry) =>
                normalizeText(entry.name).includes(normalizedQuery) ||
                normalizeText(entry.neighborhood ?? "").includes(
                  normalizedQuery
                )
            )
          : data.venues;
        const visible = sortVenues(filtered, model.sortBy);

        const text = getSurfaceCopy(data.lang).discovery.venueIndex;
        const copy = {
          ...text,
          kindLabel: (kind: string) =>
            isEventKind(kind)
              ? formatEventKindForLocale(kind, data.lang)
              : kind,
          barriosHref:
            data.lang === "en" ? "/en/neighborhoods" : "/agenda/barrios",
        };

        return DiscoveryShell<typeof VenueIndexMessage.Type, Router.Push>(h, {
          heading: data.heading,
          path: data.path,
          lang: data.lang,
          updated: data.updated,
          agenda: true,
          children: [
            h.div
              .class(
                "mx-auto max-w-[90rem] space-y-6 px-4 pb-10 sm:px-8 lg:px-12"
              )
              .children(
                h.div.class("space-y-4").children(
                  h.p
                    .class(
                      "max-w-3xl text-base leading-relaxed text-foreground-secondary"
                    )
                    .children(data.intro),
                  h.div.class("flex flex-wrap items-end gap-3").children(
                    h.div.class("min-w-60 flex-1 space-y-1.5").children(
                      h.label
                        .attr("for", "venue-index-search")
                        .class(
                          "block text-xs font-medium text-foreground-secondary"
                        )
                        .children(copy.searchLabel),
                      h.div.class("relative").children(
                        h.span
                          .class(
                            "pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-faint"
                          )
                          .children(IconSearch(h, "size-4")),
                        h.input
                          .attrs({
                            id: "venue-index-search",
                            type: "search",
                            placeholder: copy.searchPlaceholder,
                          })
                          .prop("value", model.query)
                          .class(
                            "min-h-11 w-full rounded-full border border-border bg-card pr-10 pl-10 text-sm text-foreground placeholder:text-ink-faint focus:border-primary focus:outline-none"
                          )
                          .on("input", (e: { readonly value: string }) =>
                            VenueIndexMessage.UpdatedQuery({ value: e.value })
                          ),
                        model.query &&
                          h.button
                            .attrs({
                              type: "button",
                              "aria-label": copy.clearSearch,
                            })
                            .class(
                              "absolute top-1/2 right-2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-subtle hover:text-white"
                            )
                            .on("click", VenueIndexMessage.ClearedQuery())
                            .children(IconX(h, "size-4"))
                      )
                    ),
                    h.div
                      .attr("role", "group")
                      .attr("aria-label", copy.sortLabel)
                      .class(
                        "inline-flex rounded-full border border-border bg-card p-1"
                      )
                      .children(
                        h.button
                          .attrs({
                            type: "button",
                            "aria-pressed":
                              model.sortBy === "events" ? "true" : "false",
                          })
                          .class(
                            `min-h-9 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                              model.sortBy === "events"
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-white"
                            }`
                          )
                          .on(
                            "click",
                            VenueIndexMessage.ChangedSort({ sortBy: "events" })
                          )
                          .children(copy.sortEvents),
                        h.button
                          .attrs({
                            type: "button",
                            "aria-pressed":
                              model.sortBy === "alpha" ? "true" : "false",
                          })
                          .class(
                            `min-h-9 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                              model.sortBy === "alpha"
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-white"
                            }`
                          )
                          .on(
                            "click",
                            VenueIndexMessage.ChangedSort({ sortBy: "alpha" })
                          )
                          .children(copy.sortAlpha)
                      ),
                    h.a
                      .attr("href", copy.barriosHref)
                      .class(
                        "inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4 hover:text-primary-hover"
                      )
                      .children(copy.browseBarrios)
                  )
                ),
                visible.length === 0
                  ? h.div
                      .class(
                        "rounded-2xl border border-border bg-card p-6 text-center"
                      )
                      .children(
                        h.p
                          .class("text-sm text-foreground-secondary")
                          .children(copy.noMatches),
                        model.query &&
                          h.button
                            .attr("type", "button")
                            .class(
                              "mt-3 inline-flex min-h-10 items-center rounded-full border border-primary px-4 text-xs font-semibold text-primary"
                            )
                            .on("click", VenueIndexMessage.ClearedQuery())
                            .children(copy.resetFilter)
                      )
                  : h.div
                      .class(
                        "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
                      )
                      .children(
                        visible.map((entry) =>
                          h.a
                            .key(entry.slug)
                            .attrs({
                              href: entry.href,
                              hreflang: "es",
                              "data-venue-card": entry.slug,
                            })
                            .class(
                              "group flex min-h-11 flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary hover:bg-primary-tint-subtle"
                            )
                            .children(
                              h.div
                                .class("flex items-start justify-between gap-2")
                                .children(
                                  h.h2
                                    .class(
                                      "text-base font-semibold text-foreground group-hover:text-primary"
                                    )
                                    .children(entry.name),
                                  entry.todayCount > 0 &&
                                    h.span
                                      .class(
                                        "shrink-0 rounded-full bg-primary-tint px-2 py-0.5 text-[11px] font-semibold text-primary"
                                      )
                                      .children(
                                        copy.todayBadge(entry.todayCount)
                                      )
                                ),
                              h.p
                                .class("text-sm text-primary")
                                .children(
                                  [
                                    copy.eventCount(entry.upcomingCount),
                                    ...(entry.neighborhood
                                      ? [entry.neighborhood]
                                      : []),
                                  ].join(" · ")
                                ),
                              entry.kinds.length > 0 &&
                                h.p
                                  .class("text-xs text-muted-foreground")
                                  .children(
                                    entry.kinds
                                      .map((kind) => copy.kindLabel(kind))
                                      .join(" · ")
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

export const VenueIndexPage = VenueIndexPageNoDeps.pipe(
  Component.provide(VenueIndexQuery.layer)
);
