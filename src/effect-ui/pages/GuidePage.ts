/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Head } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";

import { discoveryAlternate } from "#features/discovery/lib/discovery-links.ts";
import {
  getRelatedGuides,
  guidePages,
} from "#features/discovery/lib/guide-pages.ts";
import { buildGuidePageJsonLd } from "#features/discovery/lib/seo-schema.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";
import { baDayStartLocalIso } from "#shared/domain/ba-time.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import {
  CopyText,
  DiscoveryCta,
  DiscoveryShell,
} from "../components/DiscoveryComponents.ts";
import { t } from "../i18n.ts";

const GuidePageProps = Schema.Struct({
  path: Schema.Literals([
    "/guia/teatro-independiente-buenos-aires",
    "/guia/salas-musica-en-vivo-buenos-aires",
    "/guia/agenda-cultural-gratis-buenos-aires",
    "/en/guides/independent-theater-buenos-aires",
    "/en/guides/buenos-aires-live-music-venues",
    "/en/guides/free-culture-buenos-aires",
  ]),
});

const GuidePageDef = Html.component({
  name: "GuidePage",
  props: GuidePageProps,
  model: Schema.Null,
  message: Schema.Never,
});

export const GuidePage = GuidePageDef.make({
  init: () => null,
  update: ($) => $.model,

  head: ({ props }) => {
    const guide = guidePages[props.path];
    const canonical = resolveSiteUrl(guide.path);
    const origin = new URL(canonical).origin;
    const alternate = discoveryAlternate(guide.path);
    const ogImage = resolveSiteUrl("/og-image-2026.jpg");
    const faq = guide.sections.flatMap((section) =>
      section.capsule
        ? [{ question: section.heading, answer: section.capsule }]
        : []
    );

    return [
      Head.title(guide.title),
      HtmlHead.lang(guide.lang),
      HtmlHead.meta({ name: "description", content: guide.description }),
      HtmlHead.link({ rel: "canonical", href: canonical }),
      ...(alternate
        ? [
            HtmlHead.link({
              key: `hreflang-${guide.lang}`,
              rel: "alternate",
              hreflang: guide.lang,
              href: canonical,
            }),
            HtmlHead.link({
              key: `hreflang-${alternate.language}`,
              rel: "alternate",
              hreflang: alternate.language,
              href: origin + alternate.href,
            }),
          ]
        : []),
      HtmlHead.meta({ property: "og:type", content: "article" }),
      HtmlHead.meta({ property: "og:site_name", content: "BA Eventos" }),
      HtmlHead.meta({ property: "og:title", content: guide.title }),
      HtmlHead.meta({ property: "og:description", content: guide.description }),
      HtmlHead.meta({ property: "og:url", content: canonical }),
      HtmlHead.meta({
        property: "og:locale",
        content: guide.lang === "es" ? "es_AR" : "en_US",
      }),
      HtmlHead.meta({ property: "og:image", content: ogImage }),
      HtmlHead.meta({
        property: "article:published_time",
        content: baDayStartLocalIso(guide.publishedAt),
      }),
      HtmlHead.meta({
        property: "article:modified_time",
        content: baDayStartLocalIso(guide.updatedAt),
      }),
      HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
      HtmlHead.meta({ name: "twitter:title", content: guide.title }),
      HtmlHead.meta({
        name: "twitter:description",
        content: guide.description,
      }),
      HtmlHead.meta({ name: "twitter:image", content: ogImage }),
      HtmlHead.jsonLd(
        buildGuidePageJsonLd({
          origin,
          path: guide.path,
          lang: guide.lang,
          title: guide.title,
          heading: guide.heading,
          description: guide.description,
          publishedAt: guide.publishedAt,
          updatedAt: guide.updatedAt,
          image: ogImage,
          parentHub: {
            label: guide.parentHub.label,
            href: guide.parentHub.href,
          },
          faq,
        }),
        { key: `guide-jsonld-${guide.path}` }
      ),
    ];
  },

  view: (h, _model) => {
    const guide = guidePages[h.props.path];
    const related = getRelatedGuides(guide);
    const isEn = guide.lang === "en";
    const guideCopy = getSurfaceCopy(guide.lang).discovery.guide;
    const newTabHint = t(guide.lang, "event_bg_new_tab_hint");

    return DiscoveryShell(h, {
      heading: guide.heading,
      path: guide.path,
      lang: guide.lang,
      updated: guide.updatedLabel,
      children: [
        h.div
          .class("mx-auto max-w-[90rem] px-4 pb-10 sm:px-8 lg:px-12")
          .children(
            h.nav
              .attr("aria-label", guideCopy.breadcrumbAria)
              .class("mb-6 text-sm text-ink-subtle")
              .children(
                h.ol.class("flex flex-wrap items-center gap-2").children(
                  h.li.children(
                    h.a
                      .attr("href", isEn ? "/en/this-week" : "/")
                      .class(
                        "hover:text-white hover:underline underline-offset-4"
                      )
                      .children("BA Eventos")
                  ),
                  h.li.attr("aria-hidden", "true").children("/"),
                  h.li.children(
                    h.a
                      .attr("href", guide.parentHub.href)
                      .class(
                        "hover:text-white hover:underline underline-offset-4"
                      )
                      .children(guide.parentHub.label)
                  ),
                  h.li.attr("aria-hidden", "true").children("/"),
                  h.li
                    .attr("aria-current", "page")
                    .class("text-foreground-soft")
                    .children(guide.shortLabel)
                )
              ),

            h.article
              .attr("data-section", "guide-article")
              .class("max-w-[46rem] space-y-10 leading-relaxed")
              .children(
                h.div
                  .class(
                    "space-y-4 rounded-2xl border border-border-subtle bg-surface-subtle p-5 sm:p-6"
                  )
                  .children(
                    h.p
                      .class("text-base text-foreground-soft")
                      .children(guide.intro),
                    h.div.class("flex flex-wrap items-center gap-3").children(
                      h.a
                        .attr("href", guide.parentHub.href)
                        .class(
                          "inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                        )
                        .children(guide.parentHub.ctaLabel),
                      h.a
                        .attr("href", isEn ? "/en/venues" : "/lugares")
                        .class(
                          "inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-medium text-primary transition-colors hover:border-primary hover:bg-primary-tint"
                        )
                        .children(guideCopy.browseActiveVenues)
                    )
                  ),

                ...guide.sections.map((section) =>
                  h.section
                    .key(section.id)
                    .attr("aria-labelledby", `guide-${section.id}`)
                    .class("space-y-4")
                    .children(
                      h.h2
                        .attr("id", `guide-${section.id}`)
                        .class(
                          "font-display text-2xl font-bold text-foreground sm:text-[1.65rem]"
                        )
                        .children(section.heading),
                      section.capsule &&
                        h.p
                          .attr("data-capsule", "true")
                          .class(
                            "text-base font-medium leading-relaxed text-foreground"
                          )
                          .children(section.capsule),
                      ...section.paragraphs.map((paragraph, index) =>
                        h.p
                          .key(`${section.id}-p-${index}`)
                          .class("text-foreground-secondary")
                          .children(CopyText(h, paragraph))
                      ),
                      section.table &&
                        h.div
                          .class(
                            "overflow-x-auto rounded-xl border border-border-subtle bg-surface-recessed"
                          )
                          .children(
                            h.table
                              .class("w-full border-collapse text-left text-sm")
                              .children(
                                h.caption
                                  .class(
                                    "border-b border-border-subtle px-4 py-3 text-left text-xs font-medium text-ink-subtle"
                                  )
                                  .children(section.table.caption),
                                h.thead.children(
                                  h.tr
                                    .class(
                                      "border-b border-border-subtle bg-card"
                                    )
                                    .children(
                                      section.table.columns.map((column) =>
                                        h.th
                                          .key(column)
                                          .attr("scope", "col")
                                          .class(
                                            "px-4 py-3 font-semibold text-foreground"
                                          )
                                          .children(column)
                                      )
                                    )
                                ),
                                h.tbody.children(
                                  section.table.rows.map((row, rowIndex) =>
                                    h.tr
                                      .key(`row-${rowIndex}`)
                                      .class(
                                        "border-b border-border-subtle last:border-b-0"
                                      )
                                      .children(
                                        row.map((cell, cellIndex) =>
                                          h.td
                                            .key(
                                              `cell-${rowIndex}-${cellIndex}`
                                            )
                                            .class(
                                              cellIndex === 0
                                                ? "px-4 py-3 font-medium text-foreground"
                                                : "px-4 py-3 text-foreground-secondary"
                                            )
                                            .children(
                                              cell.href
                                                ? h.a
                                                    .attr("href", cell.href)
                                                    .class(
                                                      "text-primary underline underline-offset-4 hover:text-white"
                                                    )
                                                    .children(cell.text)
                                                : cell.text
                                            )
                                        )
                                      )
                                  )
                                )
                              )
                          ),
                      section.venues &&
                        h.ul.class("grid gap-3 sm:grid-cols-2").children(
                          section.venues.map((venue) =>
                            h.li.key(venue.href).children(
                              h.a
                                .attr("href", venue.href)
                                .class(
                                  "flex h-full flex-col justify-between gap-2 rounded-xl border border-border-subtle bg-surface-subtle p-4 transition-colors hover:border-primary/60 hover:bg-popover"
                                )
                                .children(
                                  h.div
                                    .class("space-y-1")
                                    .children(
                                      h.div
                                        .class(
                                          "flex items-baseline justify-between gap-2"
                                        )
                                        .children(
                                          h.span
                                            .class(
                                              "font-semibold text-foreground"
                                            )
                                            .children(venue.name),
                                          h.span
                                            .class(
                                              "shrink-0 text-xs text-ink-subtle"
                                            )
                                            .children(venue.barrio)
                                        ),
                                      h.p
                                        .class("text-sm text-muted-foreground")
                                        .children(venue.note)
                                    ),
                                  h.span
                                    .class("text-xs font-medium text-primary")
                                    .children(guideCopy.upcomingScheduleLink)
                                )
                            )
                          )
                        )
                    )
                ),

                h.section
                  .attr("aria-labelledby", "guide-sources-heading")
                  .class("space-y-3 border-t border-border-subtle pt-6")
                  .children(
                    h.h2
                      .attr("id", "guide-sources-heading")
                      .class("text-lg font-semibold text-foreground")
                      .children(guideCopy.sourcesHeading),
                    h.ul
                      .class("space-y-2 text-sm text-muted-foreground")
                      .children(
                        guide.sources.map((source) =>
                          h.li.key(source.href).children(
                            h.a
                              .attrs({
                                href: source.href,
                                target: "_blank",
                                rel: "noopener noreferrer",
                              })
                              .class(
                                "inline-flex min-h-11 items-center gap-2 text-primary underline underline-offset-4 hover:text-white"
                              )
                              .children(
                                h.span.children(source.label),
                                h.span
                                  .class("text-xs text-ink-subtle no-underline")
                                  .children(`(${source.domain})`),
                                h.span.class("sr-only").children(newTabHint)
                              )
                          )
                        )
                      )
                  ),

                h.section
                  .attr("aria-labelledby", "guide-related-heading")
                  .class("space-y-3 border-t border-border-subtle pt-6")
                  .children(
                    h.h2
                      .attr("id", "guide-related-heading")
                      .class("text-lg font-semibold text-foreground")
                      .children(guideCopy.moreGuidesHeading),
                    h.ul
                      .class("grid gap-3 sm:grid-cols-2")
                      .children(
                        related.map((item) =>
                          h.li
                            .key(item.path)
                            .children(
                              h.a
                                .attr("href", item.path)
                                .class(
                                  "flex h-full flex-col justify-between gap-2 rounded-xl border border-border-subtle bg-surface-subtle p-4 transition-colors hover:border-primary/60 hover:bg-popover"
                                )
                                .children(
                                  h.span
                                    .class("font-semibold text-foreground")
                                    .children(item.heading),
                                  h.span
                                    .class("text-xs font-medium text-primary")
                                    .children(guideCopy.readGuideLink)
                                )
                            )
                        )
                      )
                  )
              )
          ),
        DiscoveryCta(h, { lang: guide.lang }),
      ],
    });
  },
});
