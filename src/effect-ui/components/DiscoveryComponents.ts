import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import {
  dateNavigation,
  discoveryAlternate,
  footerGroups,
} from "#features/discovery/lib/discovery-links.ts";
import {
  formatVenueProfileChips,
  type PublicVenueProfile,
} from "#features/discovery/lib/venue-profile-card.ts";

import type { AppLocale } from "../i18n.ts";
import { IconCamera, IconMessageSquare, IconSend } from "./Icons.ts";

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
      .class("text-[#d0ff36] underline underline-offset-4")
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
  const cta =
    lang === "en"
      ? {
          heading:
            options.heading ??
            "Looking for another neighborhood, day, or vibe?",
          subtitle:
            options.subtitle ??
            "Ask the chat in English or follow our daily and weekend picks.",
          chat: "Ask the chat",
          instagram: "Daily & weekend picks on Instagram",
          telegram: "Ask on Telegram",
          external: "(opens in a new tab)",
        }
      : {
          heading: options.heading ?? "¿Buscás otro barrio, día o plan?",
          subtitle:
            options.subtitle ??
            "Preguntale al chat o seguí la selección diaria y del finde.",
          chat: "Preguntar en el chat",
          instagram: "Selección diaria en Instagram",
          telegram: "Preguntar en Telegram",
          external: "(se abre en una pestaña nueva)",
        };

  return h.section
    .attrs({
      "data-section": "discovery-cta",
      "aria-labelledby": "discovery-cta-heading",
    })
    .class("mx-auto max-w-[90rem] px-4 pb-10 sm:px-8 lg:px-12")
    .children(
      h.div
        .class(
          "rounded-2xl border border-[#3b3b42] bg-[#19191d] p-5 sm:flex sm:items-center sm:justify-between sm:gap-6 sm:p-6"
        )
        .children(
          h.div
            .class("space-y-1")
            .children(
              h.h2
                .attr("id", "discovery-cta-heading")
                .class("text-lg font-semibold text-[#f6f6f7]")
                .children(cta.heading),
              h.p.class("text-sm text-[#d5d5db]").children(cta.subtitle)
            ),
          h.div
            .class("mt-4 flex flex-wrap items-center gap-3 sm:mt-0 sm:shrink-0")
            .children(
              h.a
                .attr("href", "/chat")
                .class(
                  "inline-flex min-h-11 items-center gap-2 rounded-full bg-[#d0ff36] px-4 text-sm font-semibold text-[#171a0c] transition-colors hover:bg-[#bde62f]"
                )
                .children(
                  IconMessageSquare(h, "size-4 shrink-0"),
                  h.span.children(cta.chat)
                ),
              h.a
                .attrs({
                  href: "https://www.instagram.com/baeventos.app/",
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex min-h-11 items-center gap-2 rounded-full border border-[#3b3b42] px-4 text-sm font-medium text-[#d0ff36] hover:border-[#d0ff36] hover:bg-[#29320c]"
                )
                .children(
                  IconCamera(h, "size-4 shrink-0"),
                  h.span.children(cta.instagram),
                  h.span.class("sr-only").children(cta.external)
                ),
              h.a
                .attrs({
                  href: "https://t.me/BAEventosBot?start=website",
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex min-h-11 items-center gap-2 rounded-full border border-[#3b3b42] px-4 text-sm font-medium text-[#d0ff36] hover:border-[#d0ff36] hover:bg-[#29320c]"
                )
                .on("click", () =>
                  onTelegramClick ? onTelegramClick() : undefined
                )
                .children(
                  IconSend(h, "size-4 shrink-0"),
                  h.span.children(cta.telegram),
                  h.span.class("sr-only").children(cta.external)
                )
            )
        )
    );
}

export function DiscoveryFooter<M>(h: Html.H<M>): View.Content<M> {
  return h.nav
    .attr("aria-label", "Agenda")
    .class("mb-4 flex flex-wrap gap-x-10 gap-y-5")
    .children(
      footerGroups.map((group) =>
        h.section
          .key(group.heading)
          .attr("lang", group.heading === "In English" ? "en" : "es")
          .children(
            h.h2.class("text-sm font-semibold").children(group.heading),
            h.ul
              .class(
                "mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[#ccccd4]"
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
  const alternate = discoveryAlternate(path);

  return h.div
    .attrs({ lang, "data-section": "discovery-page" })
    .class("h-full overflow-y-auto bg-[#101012] text-[#eeeeef]")
    .children(
      h.header
        .class(
          "mx-auto max-w-[90rem] space-y-2 px-4 pt-4 pb-3 sm:space-y-3 sm:px-8 sm:pt-10 sm:pb-6 lg:px-12"
        )
        .children(
          h.h1
            .class("font-display text-2xl leading-tight font-bold sm:text-4xl")
            .children(heading),
          (updated || alternate) &&
            h.div
              .class("flex flex-wrap items-center gap-x-4 gap-y-1 text-sm")
              .children(
                updated && h.p.class("text-[#ccccd4]").children(updated),
                alternate &&
                  h.a
                    .attrs({
                      lang: alternate.language,
                      href: alternate.href,
                    })
                    .class(
                      "inline-flex min-h-11 items-center text-[#d0ff36] underline underline-offset-4"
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
                          "inline-flex min-h-11 shrink-0 items-center text-[#d0ff36] underline-offset-4 hover:underline"
                        )
                        .children(link.label),
                ])
              )
        ),
      ...children,
      h.footer
        .class(
          "mx-auto max-w-[90rem] border-t border-[#3b3b42] px-4 py-6 sm:px-8 lg:px-12"
        )
        .children(DiscoveryFooter(h))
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
  const newTabHint =
    lang === "es" ? " (se abre en una pestaña nueva)" : " (opens in a new tab)";

  return h.section
    .attrs({
      "aria-labelledby": headingId,
      "data-section": "venue-profile",
    })
    .class("mx-auto mb-10 max-w-[90rem] px-4 sm:px-8 lg:px-12")
    .children(
      h.div.class("max-w-[68ch]").children(
        h.h2
          .attr("id", headingId)
          .class(
            "text-[11px] font-semibold tracking-[0.12em] text-[#8f8f9b] uppercase"
          )
          .children(lang === "es" ? "Sobre el lugar" : "About the venue"),
        h.p
          .attrs(summaryLang ? { lang: summaryLang } : {})
          .class("mt-2.5 text-sm leading-[1.68] text-[#d5d5db] sm:text-[15px]")
          .children(summary),
        chips.length > 0 &&
          h.ul
            .attr("aria-label", lang === "es" ? "Características" : "Features")
            .class(
              "mt-3.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9c9ca8]"
            )
            .children(
              chips.flatMap((chip, idx) => [
                ...(idx > 0
                  ? [
                      h.li
                        .key(`sep-${idx}`)
                        .attr("aria-hidden", "true")
                        .class("text-[#5e5e69] select-none")
                        .children("·"),
                    ]
                  : []),
                h.li.key(chip).children(chip),
              ])
            ),
        profile.sources.length > 0 &&
          h.p
            .class(
              "mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#8f8f9b]"
            )
            .children(
              h.span.children(lang === "es" ? "Fuentes:" : "Sources:"),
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
                    "underline-offset-4 transition-colors hover:text-[#ccccd4] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  )
                  .children(
                    src.domain,
                    h.span.class("sr-only").children(newTabHint)
                  ),
              ])
            )
      )
    );
}
