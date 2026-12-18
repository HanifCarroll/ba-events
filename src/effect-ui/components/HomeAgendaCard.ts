/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { barrioPaths } from "#features/discovery/lib/place-pages.ts";
import { HOME_ARTWORK_SIZES } from "#features/events/lib/artwork-delivery.ts";
import { homeDay } from "#features/events/lib/home-feed.ts";
import { isPublicLocation } from "#shared/domain/public-location.ts";
import type { EventKind } from "#shared/lib/event-kind.ts";
import { isEventKind } from "#shared/lib/event-kind.ts";

import { HomeAgendaCardEventSchema } from "../api/BaEventosApi.ts";
import {
  formatDoorsTimeForLocale,
  formatEventKindForLocale,
  formatPriceForLocale,
  formatShortDateForLocale,
  formatTimeForLocale,
  t,
  type MessageKey,
} from "../i18n.ts";
import { TrackAgendaCard } from "../services/BrowserEffects.ts";
import { EventArtwork } from "./EventArtwork.ts";
import { IconArrowUpRight, IconMessageCircle } from "./Icons.ts";

export const HomeAgendaCardProps = Schema.Struct({
  event: HomeAgendaCardEventSchema,
  index: Schema.Finite,
  displayDay: Schema.String,
  surface: Schema.Literals(["home", "discovery"]),
  locale: Schema.Literals(["es", "en"]),
  allowAsk: Schema.optional(Schema.Boolean),
});

export const HomeAgendaCardEvents = UiSchema.TaggedEnum({
  AskClicked: { event: HomeAgendaCardEventSchema },
});

const HomeAgendaCardMessage = UiSchema.TaggedEnum({
  ClickedDetail: {},
  ClickedSource: {},
  ClickedAsk: {},
  HoveredGlossary: { id: Schema.NullOr(Schema.String) },
  ToggledGlossary: { id: Schema.String },
  DismissedGlossary: {},
});

const GLOSSARY_TERMS: ReadonlyArray<{
  readonly term: string;
  readonly key: MessageKey;
}> = [
  { term: "a la gorra", key: "home_glossary_gorra" },
  { term: "peña", key: "home_glossary_pena" },
  { term: "variet[eé]", key: "home_glossary_variete" },
  { term: "jam", key: "home_glossary_jam" },
  { term: "micr[oó]fono abierto|open[ -]mic", key: "home_glossary_mic" },
];

const GLOSSARY_COMPILED = GLOSSARY_TERMS.map(({ term, key }) => ({
  pattern: new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${term})(?![\\p{L}\\p{N}])`,
    "giu"
  ),
  key,
}));

function glossaryParts(text: string) {
  const line = text.normalize();
  const matches = GLOSSARY_COMPILED.flatMap(({ pattern, key }) =>
    Array.from(line.matchAll(pattern), (match) => ({
      index: match.index ?? 0,
      word: match[0],
      key,
    }))
  ).sort((a, b) => a.index - b.index);
  let end = 0;
  const parts = matches.map((match) => {
    const before = line.slice(end, match.index);
    end = match.index + match.word.length;
    return { ...match, before };
  });
  return { parts, rest: line.slice(end) };
}

export const HomeAgendaCard = Html.component({
  name: "HomeAgendaCard",
  props: HomeAgendaCardProps,
  model: Schema.Struct({
    expanded: Schema.NullOr(Schema.String),
    hovered: Schema.NullOr(Schema.String),
  }),
  message: HomeAgendaCardMessage,
  events: HomeAgendaCardEvents,
}).make({
  init: () => ({ expanded: null, hovered: null }),

  update: {
    ClickedDetail: ($) =>
      $.run(
        TrackAgendaCard.make({
          eventId: $.props.event.id,
          surface: $.props.surface,
          linkType: "event_detail",
        })
      ),

    ClickedSource: ($) =>
      $.run(
        TrackAgendaCard.make({
          eventId: $.props.event.id,
          surface: $.props.surface,
          linkType: "source",
        })
      ),

    ClickedAsk: ($) =>
      $.emit(HomeAgendaCardEvents.AskClicked({ event: $.props.event })),

    HoveredGlossary: ($, { id }) => $.evolve({ hovered: id }),

    ToggledGlossary: ($, { id }) =>
      $.evolve({ expanded: $.model.expanded === id ? null : id }),

    DismissedGlossary: ($) => $.evolve({ expanded: null, hovered: null }),
  },

  view: (h, model) => {
    const props = h.props;
    const { event, index, displayDay, locale } = props;
    const visibleTooltip = model.hovered ?? model.expanded;
    const sourceIsPost =
      /^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel)\/[\w-]+\/?(?:[?#].*)?$/i.test(
        event.sourceUrl ?? ""
      );
    const hasTime = event.time_tba || !event.is_all_day;
    const ongoingFromEarlierDay = homeDay(event.starts_at) < displayDay;
    const eventKind: EventKind | null =
      event.event_kind && isEventKind(event.event_kind)
        ? event.event_kind
        : null;
    const kindLabel = eventKind
      ? formatEventKindForLocale(eventKind, locale)
      : null;
    const price = event.payWhatYouCan
      ? t(locale, "home_price_pay_what_you_can")
      : formatPriceForLocale(
          event.price,
          event.is_free,
          Boolean(event.priceAdvance),
          locale
        );
    const barrioLink =
      isPublicLocation(event) && event.venue_neighborhood
        ? barrioPaths.get(event.venue_neighborhood)
        : undefined;
    const venue = event.location_hidden
      ? t(locale, "event_location_hidden")
      : event.location_tba
        ? t(locale, "concierge_location_tba")
        : [event.venue_name, event.venue_neighborhood]
            .filter(Boolean)
            .join(" · ") || t(locale, "concierge_location_tba");

    const renderGlossaryText = (
      text: string,
      field: "title" | "meta" | "price"
    ): ReadonlyArray<View.Content<typeof HomeAgendaCardMessage.Type>> => {
      const { parts, rest } = glossaryParts(text);
      const nodes: Array<View.Content<typeof HomeAgendaCardMessage.Type>> = [];
      for (const { before, word, index: matchIndex, key } of parts) {
        if (before) nodes.push(h.text(before));
        const id = `gloss-${event.id}-${field}-${matchIndex}`;
        const isOpen = visibleTooltip === id;
        nodes.push(
          h.span
            .key(id)
            .attr("role", "group")
            .on("pointerenter", (e) =>
              e.pointerType === "mouse"
                ? HomeAgendaCardMessage.HoveredGlossary({ id })
                : undefined
            )
            .on("pointerleave", () =>
              model.hovered === id
                ? HomeAgendaCardMessage.HoveredGlossary({ id: null })
                : undefined
            )
            .children(
              h.button
                .attr("type", "button")
                .attrs({
                  "aria-expanded": isOpen ? "true" : "false",
                  "aria-controls": id,
                  "aria-describedby": id,
                })
                .class(
                  `relative z-10 inline cursor-help text-left decoration-dotted underline-offset-4 ${
                    field === "title"
                      ? "hover:underline focus-visible:underline"
                      : "underline"
                  }`
                )
                .on("click", HomeAgendaCardMessage.ToggledGlossary({ id }))
                .children(word),
              h.span
                .attrs({ id, role: "tooltip" })
                .attr("hidden", isOpen ? undefined : "")
                .class(
                  "absolute inset-x-0 top-full z-20 border-l-2 border-[#d0ff36] bg-[#28282f] px-3 py-2 text-sm font-normal text-[#eeeeef]"
                )
                .children(t(locale, key))
            )
        );
      }
      if (rest) nodes.push(h.text(rest));
      return nodes;
    };

    const startDateNodes = (): ReadonlyArray<
      View.Content<typeof HomeAgendaCardMessage.Type>
    > => [
      h.time
        .attr("datetime", event.starts_at)
        .children(formatShortDateForLocale(event.starts_at, locale)),
      ...(hasTime ? [h.text(" · ")] : []),
    ];

    const timeNodes = (): ReadonlyArray<
      View.Content<typeof HomeAgendaCardMessage.Type>
    > => {
      if (event.slotStarts && event.slotStarts.length > 0) {
        return event.slotStarts.flatMap((slot, idx) => [
          ...(idx > 0 ? [h.text(" · ")] : []),
          h.time
            .key(slot)
            .attr("datetime", slot)
            .children(formatTimeForLocale(slot, locale)),
        ]);
      }
      if (event.time_tba) {
        if (event.doors_at) {
          return [
            h.time
              .attr("datetime", event.doors_at)
              .children(
                formatDoorsTimeForLocale(
                  event.doors_at,
                  event.starts_at,
                  locale
                )
              ),
          ];
        }
        return [h.text(t(locale, "concierge_time_tba"))];
      }
      if (hasTime) {
        return [
          h.time
            .attr("datetime", event.starts_at)
            .children(formatTimeForLocale(event.starts_at, locale)),
        ];
      }
      return [];
    };

    return h.article
      .attr("data-section", "event-card")
      .class("agenda-card flex min-w-0 flex-col border-b border-[#3b3b42] pb-3")
      .on("keydown", (e) =>
        e.key === "Escape" && visibleTooltip
          ? HomeAgendaCardMessage.DismissedGlossary()
          : undefined
      )
      .children(
        h.div.class("card-content group relative").children(
          h.a
            .attr("href", `/events/${encodeURIComponent(event.id)}`)
            .class("card-art block after:absolute after:inset-0 after:z-1")
            .on("click", HomeAgendaCardMessage.ClickedDetail())
            .children(
              EventArtwork(h, {
                key: `art-${event.id}`,
                props: {
                  eventId: event.id,
                  imageUrl: event.image_url,
                  imageWidth: event.image_width ?? null,
                  imageHeight: event.image_height ?? null,
                  sizes: HOME_ARTWORK_SIZES,
                  aspectRatio: "4 / 5",
                  blurFill: true,
                  alt: event.name,
                  loading: index < 4 ? "eager" : "lazy",
                  fetchpriority: index === 0 ? "high" : "auto",
                  className: "w-full rounded-none! bg-[#1d1d23]!",
                },
              })
            ),
          h.div.class("card-copy space-y-1 pt-2 wrap-anywhere").children(
            h.div
              .class(
                `flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums sm:text-sm ${
                  !kindLabel && !hasTime && !ongoingFromEarlierDay
                    ? "hidden md:flex"
                    : ""
                }`
              )
              .children(
                kindLabel &&
                  h.span
                    .attr("data-event-kind", eventKind ?? "")
                    .class(
                      "inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[#ccccd4]"
                    )
                    .children(kindLabel),
                h.div
                  .class(
                    `text-[#d0ff36] ${
                      !hasTime && !ongoingFromEarlierDay
                        ? "hidden md:inline"
                        : ""
                    }`
                  )
                  .children(
                    ongoingFromEarlierDay
                      ? h.span.children(
                          h.span.children(t(locale, "home_ongoing")),
                          " · ",
                          ...startDateNodes()
                        )
                      : h.span
                          .class("hidden md:inline")
                          .children(startDateNodes()),
                    ...timeNodes()
                  )
              ),
            h.div
              .class("relative")
              .children(
                h.h2
                  .class(
                    "line-clamp-2 text-base leading-tight font-semibold has-[:focus-visible]:line-clamp-none has-[[aria-expanded=true]]:line-clamp-none group-has-[a:hover]:underline group-has-[a:focus-visible]:underline"
                  )
                  .children(renderGlossaryText(event.name, "title"))
              ),
            h.p.class("relative text-xs leading-snug text-[#ccccd4]").children(
              ...(barrioLink
                ? [
                    ...(event.venue_name
                      ? [
                          ...renderGlossaryText(event.venue_name, "meta"),
                          h.text(" · "),
                        ]
                      : []),
                    h.a
                      .attr("href", barrioLink)
                      .class(
                        "relative z-10 underline-offset-4 hover:underline focus-visible:underline"
                      )
                      .children(event.venue_neighborhood ?? ""),
                  ]
                : renderGlossaryText(venue, "meta")),
              h.span.class("hidden md:inline").children(" · "),
              h.span
                .class("block text-[#f6f6f7] md:inline md:text-inherit")
                .children(renderGlossaryText(price, "price"))
            )
          )
        ),
        h.div
          .class(
            "card-actions mt-auto flex flex-wrap items-center gap-x-2 pt-1 text-xs max-[360px]:gap-x-1 md:gap-x-2.5"
          )
          .children(
            event.sourceUrl &&
              h.a
                .attrs({
                  href: event.sourceUrl,
                  target: "_blank",
                  rel: "noopener noreferrer",
                  "aria-label": sourceIsPost
                    ? t(locale, "home_view_post_for_event", {
                        name: event.name,
                      })
                    : t(locale, "home_view_event_named", { name: event.name }),
                })
                .class(
                  "action-link inline-flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap text-[#ccccd4] underline-offset-4 hover:text-white hover:underline focus-visible:underline"
                )
                .on("click", HomeAgendaCardMessage.ClickedSource())
                .children(
                  h.span
                    .class(
                      "action-pill action-pill-source inline-flex items-center gap-1"
                    )
                    .children(
                      IconArrowUpRight(h, "size-3.5 shrink-0"),
                      h.span.children(
                        sourceIsPost
                          ? t(locale, "home_view_post")
                          : t(locale, "home_view_event")
                      )
                    )
                ),
            props.allowAsk &&
              h.button
                .attrs({
                  type: "button",
                  "aria-label": t(locale, "home_ask_event", {
                    name: event.name,
                  }),
                })
                .class(
                  "action-ask inline-flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap text-[#d0ff36] underline-offset-4 hover:underline focus-visible:underline"
                )
                .on("click", HomeAgendaCardMessage.ClickedAsk())
                .children(
                  h.span
                    .class(
                      "action-pill action-pill-ask inline-flex items-center gap-1"
                    )
                    .children(
                      IconMessageCircle(h, "size-3.5 shrink-0"),
                      h.span.children(t(locale, "home_ask"))
                    )
                )
          )
      );
  },
});
