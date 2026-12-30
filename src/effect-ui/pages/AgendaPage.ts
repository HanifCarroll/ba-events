import { Component, Head, UiSchema } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Cause, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { discoveryAlternate } from "#features/discovery/lib/discovery-links.ts";
import { getGuideByParentHub } from "#features/discovery/lib/guide-pages.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import {
  CopyText,
  DiscoveryCta,
  DiscoveryShell,
  VenueProfileCard,
} from "../components/DiscoveryComponents.ts";
import { renderHomeAgenda } from "../components/HomeAgenda.ts";
import { NewsletterSignupBox } from "../components/NewsletterSignupBox.ts";
import { t } from "../i18n.ts";
import { AppRoute } from "../routes.ts";
import { TrackAnalytics } from "../services/BrowserEffects.ts";
import { DiscoveryAgendaQuery } from "../services/CatalogFeed.ts";

export const AgendaPageProps = Schema.Struct({
  kind: Schema.Literals(["agenda", "barrio", "en-barrio", "venue"]),
  slug: Schema.String,
  fallbackLocale: Schema.Literals(["es", "en"]),
});

const AgendaPageMessage = UiSchema.TaggedEnum({
  ClickedVenueExternalLink: {
    linkType: Schema.Literals(["venue_instagram", "venue_website"]),
  },
});

const AgendaPageDef = Html.component({
  name: "AgendaPage",
  props: AgendaPageProps,
  model: Schema.Null,
  message: AgendaPageMessage,
  queries: {
    page: {
      query: DiscoveryAgendaQuery,
      args: ({ props }) => ({ kind: props.kind, slug: props.slug }),
    },
  },
});

export const AgendaPageNoDeps = AgendaPageDef.make({
  init: () => null,
  update: {
    ClickedVenueExternalLink: ($, { linkType }) =>
      $.run(
        TrackAnalytics.make({
          event: "event:link_clicked",
          props: {
            venue_slug: $.props.slug,
            link_type: linkType,
            surface: "venue_page",
          },
        })
      ),
  },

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
      HtmlHead.jsonLd(data.jsonLd, { key: `agenda-jsonld-${data.path}` }),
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
          .children(
            getSurfaceCopy(props.fallbackLocale).discovery.agenda.loading
          ),

      onFailure: ({ cause }) => {
        const error = Cause.findErrorOption(cause);
        const notFound =
          Option.isSome(error) && error.value._tag === "CatalogNotFoundError";
        const locale = props.fallbackLocale;
        const exits =
          locale === "en"
            ? [
                {
                  href: "/en/things-to-do-today",
                  label: t(locale, "landing_today"),
                },
                {
                  href: "/en/things-to-do-this-weekend",
                  label: t(locale, "home_filter_weekend"),
                },
                {
                  href: "/en/neighborhoods",
                  label: t(locale, "home_filter_neighborhoods"),
                },
                {
                  href: `/chat?lang=${locale}`,
                  label: t(locale, "nav_ask_chat"),
                },
              ]
            : [
                { href: "/agenda/hoy", label: t(locale, "landing_today") },
                {
                  href: "/agenda/fin-de-semana",
                  label: t(locale, "home_filter_weekend"),
                },
                {
                  href: "/agenda/barrios",
                  label: t(locale, "home_filter_neighborhoods"),
                },
                {
                  href: `/chat?lang=${locale}`,
                  label: t(locale, "nav_ask_chat"),
                },
              ];
        const reloadHref =
          props.kind === "agenda"
            ? props.slug
            : props.kind === "barrio"
              ? AppRoute.print(
                  AppRoute.AgendaBarrio({ params: { slug: props.slug } })
                )
              : props.kind === "en-barrio"
                ? `/en/${encodeURIComponent(props.slug)}`
                : AppRoute.print(
                    AppRoute.VenueDetail({ params: { slug: props.slug } })
                  );
        return h.section
          .class(
            "h-full overflow-y-auto bg-background px-4 py-12 text-foreground-soft sm:px-8 lg:px-12"
          )
          .children(
            h.div.class("mx-auto max-w-[90rem] space-y-4").children(
              h.h1
                .class("font-display text-3xl font-bold sm:text-4xl")
                .children(
                  notFound
                    ? t(
                        locale,
                        props.kind === "venue"
                          ? "agenda_not_found_venue"
                          : "agenda_not_found_page"
                      )
                    : t(locale, "page_unavailable")
                ),
              notFound &&
                h.p
                  .class("max-w-xl text-sm text-foreground-secondary")
                  .children(t(locale, "not_found_body")),
              !notFound &&
                h.div.class("pt-1").children(
                  h.a
                    .attr("href", reloadHref)
                    // Bypass the router so the link requests a fresh document.
                    .attr("target", "_top")
                    .class(
                      "inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                    )
                    .children(t(locale, "app_reload"))
                ),
              h.nav
                .attr("aria-label", t(locale, "landing_nav_label"))
                .class("flex flex-wrap gap-3 pt-2")
                .children(
                  exits.map((exit) =>
                    h.a
                      .key(exit.href)
                      .attr("href", exit.href)
                      .class(
                        "inline-flex min-h-11 items-center rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-primary hover:text-primary"
                      )
                      .children(exit.label)
                  )
                )
            )
          );
      },

      onSuccess: ({ value: data }) =>
        DiscoveryShell(h, {
          heading: data.heading,
          path: data.path,
          lang: data.lang,
          updated: data.updated,
          agenda: data.lang === "en" || data.path.startsWith("/agenda/"),
          children: [
            h.p
              .class(
                "mx-auto mb-3 max-w-[90rem] px-4 text-sm leading-relaxed text-foreground-secondary sm:mb-6 sm:px-8 sm:text-base lg:px-12"
              )
              .children(CopyText(h, data.intro)),
            data.info.length > 0 &&
              h.dl
                .class(
                  "mx-auto mb-6 grid max-w-[90rem] gap-2 px-4 sm:px-8 lg:px-12"
                )
                .children(
                  data.info.map((item) => {
                    const isExternal = Boolean(item.href?.startsWith("http"));
                    return h.div
                      .key(item.label)
                      .class("flex flex-wrap gap-x-2")
                      .children(
                        h.dt.class("font-semibold").children(`${item.label}:`),
                        h.dd.children(
                          item.href
                            ? h.a
                                .attrs({
                                  href: item.href,
                                  ...(isExternal
                                    ? {
                                        target: "_blank",
                                        rel: "noopener noreferrer",
                                      }
                                    : {}),
                                })
                                .class("text-primary underline")
                                .on("click", () =>
                                  isExternal
                                    ? AgendaPageMessage.ClickedVenueExternalLink(
                                        {
                                          linkType: item.href?.includes(
                                            "instagram.com"
                                          )
                                            ? "venue_instagram"
                                            : "venue_website",
                                        }
                                      )
                                    : undefined
                                )
                                .children(
                                  item.value,
                                  isExternal &&
                                    h.span
                                      .class("sr-only")
                                      .children(
                                        t(data.lang, "event_bg_new_tab_hint")
                                      )
                                )
                            : item.value
                        )
                      );
                  })
                ),
            data.venueProfile &&
              VenueProfileCard(h, {
                profile: data.venueProfile as never,
                lang: data.lang,
              }),
            ...data.sections.map((section, index) =>
              h.div.key(`section-${index}`).children(
                section.heading &&
                  h.h2
                    .class(
                      "mx-auto max-w-[90rem] px-4 pb-4 text-xl font-semibold sm:px-8 lg:px-12"
                    )
                    .children(section.heading),
                renderHomeAgenda(h, {
                  view: {
                    events: section.cards,
                    empty: null,
                    total: section.cards.length,
                  },
                  filter: null,
                  basePath: data.path,
                  day: data.day,
                  locale: data.lang,
                  listingOnly: true,
                })
              )
            ),
            (() => {
              const relatedGuideOption = getGuideByParentHub(data.path);
              if (Option.isNone(relatedGuideOption)) return false;
              const relatedGuide = relatedGuideOption.value;
              return h.section
                .attrs({
                  "data-section": "related-guide-callout",
                  "aria-labelledby": "related-guide-heading",
                })
                .class("mx-auto max-w-[90rem] px-4 pb-6 sm:px-8 lg:px-12")
                .children(
                  h.div
                    .class(
                      "rounded-2xl border border-border-subtle bg-surface-subtle p-5 sm:flex sm:items-center sm:justify-between sm:gap-6"
                    )
                    .children(
                      h.div
                        .class("space-y-1")
                        .children(
                          h.h2
                            .attr("id", "related-guide-heading")
                            .class("text-base font-semibold text-foreground")
                            .children(relatedGuide.parentHub.hubBannerTitle),
                          h.p
                            .class("text-sm text-muted-foreground")
                            .children(relatedGuide.parentHub.hubBannerCopy)
                        ),
                      h.a
                        .attr("href", relatedGuide.path)
                        .class(
                          "mt-4 inline-flex min-h-11 shrink-0 items-center rounded-full border border-primary/60 bg-primary-tint px-4 text-sm font-semibold text-primary transition-colors hover:border-primary hover:bg-primary-tint-hover sm:mt-0"
                        )
                        .children(
                          getSurfaceCopy(relatedGuide.lang).discovery.agenda
                            .readGuideLink
                        )
                    )
                );
            })(),
            NewsletterSignupBox(h, {
              key: `newsletter-${data.path}-${data.lang}`,
              props: {
                locale: data.lang,
                signupPath: data.path,
                signupBarrio:
                  h.props.kind === "barrio" || h.props.kind === "en-barrio"
                    ? h.props.slug
                    : null,
                variant: "band",
              },
            }),
            DiscoveryCta(h, { lang: data.lang }),
            data.faq.length > 0 &&
              h.section
                .class(
                  "mx-auto max-w-[90rem] space-y-5 px-4 pb-10 sm:px-8 lg:px-12"
                )
                .children(
                  data.faq.map((item) =>
                    h.div
                      .key(item.question)
                      .class("max-w-prose space-y-1")
                      .children(
                        h.h2
                          .class("text-lg font-semibold")
                          .children(item.question),
                        h.p.children(CopyText(h, item.answer))
                      )
                  )
                ),
          ],
        }),
    });
  },
});

export const AgendaPage = AgendaPageNoDeps.pipe(
  Component.provide(DiscoveryAgendaQuery.layer)
);
