import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { DirectionsData } from "#shared/lib/types.ts";

import { t, type AppLocale } from "../../i18n.ts";
import { IconExternalLink, IconMapPin, IconNavigation } from "../Icons.ts";

export function DirectionsCard<M>(
  h: Html.H<M>,
  options: {
    readonly directions: DirectionsData;
    readonly locale: AppLocale;
    readonly onOpenMaps?: ((mapsUrl: string) => M) | undefined;
  }
): View.Content<M> {
  const { directions, locale, onOpenMaps } = options;

  return h.div
    .attr("data-section", "directions-card")
    .class("rounded-2xl border border-border bg-card p-4 sm:p-5")
    .children(
      h.div.class("flex items-start gap-3").children(
        h.div
          .class(
            "flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary-tint text-primary"
          )
          .children(IconNavigation(h, "size-4")),
        h.div.class("min-w-0 flex-1").children(
          directions.eventName &&
            h.p
              .class("mb-0.5 truncate text-xs font-medium text-primary")
              .children(t(locale, "chat_directions_title")),
          h.h4
            .class(
              "font-display text-lg leading-tight font-semibold text-foreground sm:text-xl"
            )
            .children(directions.venueName),
          h.div
            .class(
              "mt-1.5 flex items-start gap-2 text-sm text-muted-foreground"
            )
            .children(
              IconMapPin(h, "mt-0.5 size-4 shrink-0 text-ink-faint"),
              h.span.class("leading-relaxed").children(directions.address)
            ),
          directions.origin &&
            h.p.class("mt-1.5 text-xs font-medium text-ink-subtle").children(
              t(locale, "chat_directions_from", {
                origin: directions.origin,
              })
            )
        )
      ),
      h.a
        .attrs({
          href: directions.mapsUrl,
          target: "_blank",
          rel: "noopener noreferrer",
        })
        .class(
          "mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-primary-foreground bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:w-auto"
        )
        .on(
          "click",
          () => (onOpenMaps ? onOpenMaps(directions.mapsUrl) : undefined),
          { preventDefault: Boolean(onOpenMaps) }
        )
        .children(
          IconNavigation(h, "size-4 shrink-0"),
          h.span.children(
            directions.origin
              ? t(locale, "chat_open_transit_maps")
              : t(locale, "chat_open_google_maps")
          ),
          IconExternalLink(h, "size-3.5 shrink-0 opacity-80")
        )
    );
}
