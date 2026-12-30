import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import {
  dateNavigation,
  discoveryAlternate,
  footerGroups,
  topicNavigation,
} from "#features/discovery/lib/discovery-links.ts";
import {
  formatVenueProfileChips,
  type PublicVenueProfile,
} from "#features/discovery/lib/venue-profile-card.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";

import { t, type AppLocale } from "../i18n.ts";
import { BaButton } from "./BaButton.ts";
import { IconCamera, IconMessageSquare, IconSend } from "./Icons.ts";
import { PageShell } from "./PageShell.ts";
import { pillClasses } from "./Pill.ts";

export function CopyText<M>(
  h: Html.H<M>,
  text: string
): ReadonlyArray<View.Content<M>> {
  const parts = text.split(
    /(\[[^\]\n]+\]\((?:\/(?!\/)|https:\/\/)[^\s)]+\)|\*\*[^*\n]+\*\*)/g
  );
  return parts.map((part, index) => {
    if (index % 2 === 0) return h.text(part);
    if (part.startsWith("**")) {
      return h.strong.key(`bold-${index}`).children(part.slice(2, -2));
    }
    const separator = part.indexOf("](");
    const href = part.slice(separator + 2, -1);
    const label = part.slice(1, separator);
    return h.a
      .key(`link-${index}`)
      .attr("href", href)
      .class("text-primary underline underline-offset-4")
      .children(label);
  });
}

export function DiscoveryCta<M>(
  h: Html.H<M>,
  options: {
    readonly lang: AppLocale;
    readonly heading?: string | undefined;
    readonly subtitle?: string | undefined;
    readonly onTelegramClick?: (() => M) | undefined;
  }
): View.Content<M> {
  const { lang, onTelegramClick } = options;
  const baseCta = getSurfaceCopy(lang).discovery.cta;
  const cta = {
    heading: options.heading ?? baseCta.defaultHeading,
    subtitle: options.subtitle ?? baseCta.defaultSubtitle,
    chat: baseCta.chat,
    instagram: baseCta.instagram,
    telegram: baseCta.telegram,
    external: baseCta.external,
  };

  return PageShell(h, {
    width: "wide",
    tag: "section",
    attrs: {
      "data-section": "discovery-cta",
      "aria-labelledby": "discovery-cta-heading",
    },
    class: "pb-10",
    children: h.div
      .class(
        "rounded-2xl border border-border bg-card p-5 sm:flex sm:items-center sm:justify-between sm:gap-6 sm:p-6"
      )
      .children(
        h.div
          .class("space-y-1")
          .children(
            h.h2
              .attr("id", "discovery-cta-heading")
              .class("text-lg font-semibold text-foreground")
              .children(cta.heading),
            h.p
              .class("text-sm text-foreground-secondary")
              .children(cta.subtitle)
          ),
        h.div
          .class("mt-4 flex flex-wrap items-center gap-3 sm:mt-0 sm:shrink-0")
          .children(
            BaButton(h, {
              variant: "primary",
              size: "pill",
              href: "/chat",
              children: [
                IconMessageSquare(h, "size-4 shrink-0"),
                h.span.children(cta.chat),
              ],
            }),
            BaButton(h, {
              variant: "tint",
              size: "pill",
              href: "https://www.instagram.com/baeventos.app/",
              target: "_blank",
              rel: "noopener noreferrer",
              children: [
                IconCamera(h, "size-4 shrink-0"),
                h.span.children(cta.instagram),
                h.span.class("sr-only").children(cta.external),
              ],
            }),
            BaButton(h, {
              variant: "tint",
              size: "pill",
              href: "https://t.me/BAEventosBot?start=website",
              target: "_blank",
              rel: "noopener noreferrer",
              onClick: () => (onTelegramClick ? onTelegramClick() : undefined),
              children: [
                IconSend(h, "size-4 shrink-0"),
                h.span.children(cta.telegram),
                h.span.class("sr-only").children(cta.external),
              ],
            })
          )
      ),
  });
}

export function DiscoveryFooter<M>(h: Html.H<M>): View.Content<M> {
  return h.nav
    .attr("aria-label", "Agenda")
    .class("mb-4 flex flex-wrap gap-x-10 gap-y-5")
    .children(
      footerGroups.map((group) =>
        h.section
          .key(group.heading)
          .attr("lang", group.lang)
          .children(
            h.h2.class("text-sm font-semibold").children(group.heading),
            h.ul
              .class(
                "mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground"
              )
              .children(
                group.links.map((link) =>
                  h.li
                    .key(link.href)
                    .children(
                      h.a
                        .attr("href", link.href)
                        .class(
                          "inline-flex min-h-11 items-center underline-offset-4 hover:underline focus-visible:underline"
                        )
                        .children(link.label)
                    )
                )
              )
          )
      )
    );
}

export function DiscoveryShell<M, R>(
  h: Html.H<M>,
  options: {
    readonly heading: string;
    readonly path: string;
    readonly lang: AppLocale;
    readonly updated: string;
    readonly agenda?: boolean;
    readonly children: ReadonlyArray<
      View.Content<M, R> | false | null | undefined
    >;
  }
): View.Content<M, R> {
  const { heading, path, lang, updated, agenda = false, children } = options;
  const navigation = dateNavigation(lang);
  const rawTopics = topicNavigation(lang);
  const activeTopic = rawTopics.find((topic) => topic.href === path);
  const topics = activeTopic
    ? [activeTopic, ...rawTopics.filter((topic) => topic.href !== path)]
    : rawTopics;
  const alternate = discoveryAlternate(path);

  return h.div
    .attrs({ lang, "data-section": "discovery-page" })
    .class("h-full overflow-y-auto bg-background text-foreground-soft")
    .children(
      PageShell(h, {
        width: "wide",
        tag: "header",
        class: "space-y-2 pt-4 pb-3 sm:space-y-3 sm:pt-10 sm:pb-6",
        children: [
          h.h1
            .class("font-display text-2xl leading-tight font-bold sm:text-4xl")
            .children(heading),
          (updated || alternate) &&
            h.div
              .class("flex flex-wrap items-center gap-x-4 gap-y-1 text-sm")
              .children(
                updated && h.p.class("text-muted-foreground").children(updated),
                alternate &&
                  h.a
                    .attrs({
                      lang: alternate.language,
                      href: alternate.href,
                    })
                    .class(
                      "inline-flex min-h-11 items-center text-primary underline underline-offset-4"
                    )
                    .children(alternate.label)
              ),
          agenda &&
            h.nav
              .attr("aria-label", navigation.label)
              .class(
                "flex items-center gap-x-2 overflow-x-auto whitespace-nowrap text-sm sm:flex-wrap"
              )
              .children(
                navigation.links.flatMap((link, index) => [
                  ...(index > 0
                    ? [
                        h.span
                          .key(`sep-${index}`)
                          .attr("aria-hidden", "true")
                          .class("shrink-0")
                          .children("·"),
                      ]
                    : []),
                  link.href === path
                    ? h.span
                        .key(link.href)
                        .attr("aria-current", "page")
                        .class("shrink-0")
                        .children(link.label)
                    : h.a
                        .key(link.href)
                        .attr("href", link.href)
                        .class(
                          "inline-flex min-h-11 shrink-0 items-center text-primary underline-offset-4 hover:underline"
                        )
                        .children(link.label),
                ])
              ),
          agenda &&
            h.nav
              .attrs({
                "aria-label": t(lang, "agenda_topics_nav_label"),
                "data-section": "agenda-topic-pills",
              })
              .class(
                "flex items-center gap-2 overflow-x-auto pb-1 whitespace-nowrap sm:flex-wrap"
              )
              .children(
                topics.map((topic) =>
                  topic.href === path
                    ? h.span
                        .key(topic.href)
                        .attr("aria-current", "page")
                        .class(
                          pillClasses({
                            variant: "active",
                            size: "md",
                            class: "shrink-0 whitespace-nowrap",
                          })
                        )
                        .children(topic.label)
                    : h.a
                        .key(topic.href)
                        .attr("href", topic.href)
                        .class(
                          pillClasses({
                            variant: "default",
                            size: "md",
                            class: "shrink-0 whitespace-nowrap",
                          })
                        )
                        .children(topic.label)
                )
              ),
        ],
      }),
      ...children,
      PageShell(h, {
        width: "wide",
        tag: "footer",
        class: "border-t border-border py-6",
        children: DiscoveryFooter(h),
      })
    );
}

export function VenueProfileCard<M>(
  h: Html.H<M>,
  options: {
    readonly profile: PublicVenueProfile;
    readonly lang: AppLocale;
  }
): View.Content<M> | null {
  const { profile, lang } = options;
  const headingId = "venue-profile-heading";
  const summary =
    lang === "en"
      ? (profile.summaryEn ?? profile.summaryEs ?? "")
      : (profile.summaryEs ?? profile.summaryEn ?? "");
  if (!summary) return null;

  const summaryLang =
    lang === "en" && !profile.summaryEn && profile.summaryEs
      ? "es"
      : lang === "es" && !profile.summaryEs && profile.summaryEn
        ? "en"
        : undefined;
  const chips = formatVenueProfileChips(profile, lang);
  const venueCopy = getSurfaceCopy(lang).discovery.venueProfile;
  const newTabHint = t(lang, "event_bg_new_tab_hint");

  return PageShell(h, {
    width: "wide",
    tag: "section",
    attrs: {
      "aria-labelledby": headingId,
      "data-section": "venue-profile",
    },
    class: "mb-10",
    children: h.div.class("max-w-[68ch]").children(
      h.h2
        .attr("id", headingId)
        .class(
          "text-[11px] font-semibold tracking-[0.12em] text-ink-faint uppercase"
        )
        .children(venueCopy.heading),
      h.p
        .attrs(summaryLang ? { lang: summaryLang } : {})
        .class(
          "mt-2.5 text-sm leading-[1.68] text-foreground-secondary sm:text-[15px]"
        )
        .children(summary),
      chips.length > 0 &&
        h.ul
          .attr("aria-label", venueCopy.featuresAria)
          .class(
            "mt-3.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint"
          )
          .children(
            chips.flatMap((chip, idx) => [
              ...(idx > 0
                ? [
                    h.li
                      .key(`sep-${idx}`)
                      .attr("aria-hidden", "true")
                      .class("text-ink-dim select-none")
                      .children("·"),
                  ]
                : []),
              h.li.key(chip).children(chip),
            ])
          ),
      profile.sources.length > 0 &&
        h.p
          .class(
            "mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint"
          )
          .children(
            h.span.children(venueCopy.sourcesLabel),
            ...profile.sources.flatMap((src, idx) => [
              ...(idx > 0
                ? [
                    h.span
                      .key(`src-sep-${idx}`)
                      .attr("aria-hidden", "true")
                      .children("·"),
                  ]
                : []),
              h.a
                .key(src.url)
                .attrs({
                  href: src.url,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "underline-offset-4 transition-colors hover:text-muted-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                )
                .children(
                  src.domain,
                  h.span.class("sr-only").children(newTabHint)
                ),
            ])
          )
    ),
  });
}
