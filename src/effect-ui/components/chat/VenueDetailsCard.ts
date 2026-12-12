import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { VenueDetailsData } from "#shared/lib/types.ts";

import { t, type AppLocale } from "../../i18n.ts";
import { IconAtSign, IconCalendar, IconGlobe, IconMapPin } from "../Icons.ts";

function safeHref(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

export function VenueDetailsCard<M>(
  h: Html.H<M>,
  options: {
    readonly venue: VenueDetailsData;
    readonly locale: AppLocale;
  }
): View.Content<M> {
  const { venue, locale } = options;
  const venueListingsHref =
    venue.venuePath && venue.venuePath.startsWith("/lugares/")
      ? venue.venuePath
      : null;
  const websiteHref = safeHref(venue.website);
  const instagramHref =
    safeHref(venue.instagram) ??
    (venue.instagram
      ? `https://instagram.com/${venue.instagram.replace(/^@/, "").trim()}`
      : null);

  return h.div
    .attr("data-section", "venue-details-card")
    .class("rounded-2xl border border-[#3b3b42] bg-[#19191d] p-4 sm:p-5")
    .children(
      h.div
        .class("flex items-start gap-3")
        .children(
          h.div
            .class(
              "flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#d0ff36]/30 bg-[#29320c] text-[#d0ff36]"
            )
            .children(IconMapPin(h, "size-4")),
          h.div
            .class("min-w-0 flex-1")
            .children(
              h.h4
                .class(
                  "font-display text-lg leading-tight font-semibold text-[#f6f6f7] sm:text-xl"
                )
                .children(venue.venueName),
              (venue.neighborhood || venue.address) &&
                h.p
                  .class("mt-1 text-sm leading-relaxed text-[#ccccd4]")
                  .children(
                    [venue.address, venue.neighborhood]
                      .filter(Boolean)
                      .join(" · ")
                  )
            )
        ),
      (venueListingsHref || websiteHref || instagramHref) &&
        h.div.class("mt-4 flex flex-wrap gap-2").children(
          venueListingsHref &&
            h.a
              .attr("href", venueListingsHref)
              .class(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#d0ff36]/50 bg-[#29320c]/60 px-4 text-xs font-medium text-[#d0ff36] transition-colors hover:border-[#d0ff36] hover:bg-[#29320c]"
              )
              .children(
                IconCalendar(h, "size-3.5 shrink-0"),
                h.span.children(t(locale, "chat_venue_listings"))
              ),
          websiteHref &&
            h.a
              .attrs({
                href: websiteHref,
                target: "_blank",
                rel: "noopener noreferrer",
              })
              .class(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-transparent px-4 text-xs font-medium text-[#f6f6f7] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36]"
              )
              .children(
                IconGlobe(h, "size-3.5 shrink-0"),
                h.span.children(t(locale, "chat_venue_website"))
              ),
          instagramHref &&
            h.a
              .attrs({
                href: instagramHref,
                target: "_blank",
                rel: "noopener noreferrer",
              })
              .class(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-transparent px-4 text-xs font-medium text-[#f6f6f7] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36]"
              )
              .children(
                IconAtSign(h, "size-3.5 shrink-0"),
                h.span.children(t(locale, "nav_instagram"))
              )
        )
    );
}
