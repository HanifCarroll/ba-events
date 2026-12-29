import { Component, Head } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { discoveryAlternate } from "#features/discovery/lib/discovery-links.ts";
import { buildAboutPageJsonLd } from "#features/discovery/lib/seo-schema.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import { CopyText, DiscoveryShell } from "../components/DiscoveryComponents.ts";
import { t } from "../i18n.ts";
import { AboutPageQuery } from "../services/CatalogFeed.ts";

const AboutPageDef = Html.component({
  name: "AboutPage",
  props: Schema.Struct({ lang: Schema.Literals(["es", "en"]) }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    page: {
      query: AboutPageQuery,
      args: ({ props }) => ({ lang: props.lang }),
    },
  },
});

export const AboutPageNoDeps = AboutPageDef.make({
  init: () => null,
  update: ($) => $.model,

  head: ({ queries }) => {
    if (queries.page._tag !== "Success") {
      return [Head.title("BA Eventos")];
    }
    const data = queries.page.value;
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
        buildAboutPageJsonLd({
          origin,
          path: data.path,
          lang: data.lang,
          title: data.title,
          heading: data.heading,
          description: data.description,
        }),
        { key: `about-jsonld-${data.lang}` }
      ),
    ];
  },

  view: (h, _model) => {
    const props = h.props;
    const queries = h.queries;
    return AsyncResult.match(queries.page, {
      onInitial: () =>
        h.div
          .attr("role", "status")
          .class(
            "mx-auto max-w-[90rem] px-4 py-12 text-sm text-muted-foreground"
          )
          .children(getSurfaceCopy(props.lang).discovery.about.loading),

      onFailure: () =>
        h.section
          .attr("role", "alert")
          .class(
            "mx-auto max-w-[90rem] space-y-4 px-4 py-12 text-foreground-soft sm:px-8 lg:px-12"
          )
          .children(
            h.p
              .class("text-sm text-foreground-secondary")
              .children(t(props.lang, "page_unavailable")),
            h.div.class("flex flex-wrap items-center gap-4 text-sm").children(
              h.a
                .attr(
                  "href",
                  props.lang === "en" ? "/en/about" : "/que-es-ba-eventos"
                )
                // Bypass the router so the link requests a fresh document.
                .attr("target", "_top")
                .class(
                  "inline-flex min-h-11 items-center rounded-full bg-primary px-5 font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                )
                .children(t(props.lang, "app_reload")),
              h.a
                .attr("href", props.lang === "en" ? "/?lang=en" : "/")
                .class(
                  "inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
                )
                .children(t(props.lang, "nav_home"))
            )
          ),

      onSuccess: ({ value: data }) =>
        DiscoveryShell(h, {
          heading: data.heading,
          path: data.path,
          lang: data.lang,
          updated: data.updated,
          children: [
            h.article
              .class(
                "mx-auto max-w-[90rem] space-y-4 px-4 pb-10 leading-relaxed sm:px-8 lg:px-12"
              )
              .children(
                data.blocks.map((block, index) => {
                  if (block.startsWith("### ")) {
                    return h.h2
                      .key(`h-${index}`)
                      .class("mt-6 text-xl font-semibold")
                      .children(block.slice(4));
                  }
                  if (block.startsWith("- ")) {
                    return h.ul
                      .key(`ul-${index}`)
                      .class("max-w-prose list-disc space-y-2 pl-6")
                      .children(
                        block
                          .split("\n")
                          .map((line, liIdx) =>
                            h.li
                              .key(`li-${liIdx}`)
                              .children(CopyText(h, line.slice(2)))
                          )
                      );
                  }
                  return h.p
                    .key(`p-${index}`)
                    .class("max-w-prose")
                    .children(CopyText(h, block));
                })
              ),
          ],
        }),
    });
  },
});

export const AboutPage = AboutPageNoDeps.pipe(
  Component.provide(AboutPageQuery.layer)
);
