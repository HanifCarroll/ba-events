/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, UiSchema, type View } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { pickDescriptionSummary } from "#features/events/lib/description-presentation.ts";
import {
  getExternalActionKind,
  getExternalEventUrl,
  getExternalLinkType,
  getSourceLabel,
} from "#features/events/lib/source-presentation.ts";
import { isPublicLocation } from "#shared/domain/public-location.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";
import { getEventUrl } from "#shared/lib/utils/url.ts";

import {
  formatCategoryLabelForLocale,
  formatEventKindForLocale,
  formatEventTimeRangeForLocale,
  formatPriceForLocale,
  getExternalActionLabelForLocale,
  t,
  type AppLocale,
} from "../../i18n.ts";
import {
  ShareOrCopyUrl,
  TrackAnalytics,
} from "../../services/BrowserEffects.ts";
import { EventArtwork } from "../EventArtwork.ts";
import {
  IconCalendar,
  IconCheck,
  IconExternalLink,
  IconInfo,
  IconMapPin,
  IconShare2,
} from "../Icons.ts";
import { SaveEventButton } from "../SaveEventButton.ts";

export type RichEventCardItem = EventWithVenue & {
  readonly recommendation_reason?: string;
};

export const EventCardProps = Schema.Struct({
  event: Schema.Unknown,
  responseId: Schema.optional(Schema.String),
  conversationId: Schema.optional(Schema.String),
  position: Schema.optional(Schema.Finite),
  source: Schema.Literals(["chat", "saved_page"]),
  variant: Schema.Literals(["default", "hero"]),
  commentary: Schema.optional(Schema.String),
  tips: Schema.optional(Schema.Array(Schema.String)),
  locale: Schema.Literals(["es", "en"]),
  userId: Schema.NullOr(Schema.String),
});

export const EventCardEvents = UiSchema.TaggedEnum({
  SaveChanged: { eventId: Schema.String, saved: Schema.Boolean },
});

const EventCardMessage = UiSchema.TaggedEnum({
  ClickedDetails: {},
  ToggledSave: { saved: Schema.Boolean },
  ClickedExternal: { linkType: Schema.String },
  ClickedShare: {},
  CompletedShare: { copied: Schema.Boolean },
  ResetCopied: {},
});

const ResetCopiedTimer = Command.make(
  "ba-events/EventCardResetCopied",
  { args: {} },
  () => Effect.as(Effect.sleep("2 seconds"), EventCardMessage.ResetCopied())
);

export const EventCard = Html.component({
  name: "EventCard",
  props: EventCardProps,
  model: Schema.Struct({
    copied: Schema.Boolean,
  }),
  message: EventCardMessage,
  events: EventCardEvents,
}).make({
  init: () => ({ copied: false }),

  update: {
    ClickedDetails: ($) => {
      const event = $.props.event as RichEventCardItem;
      return $.run(
        TrackAnalytics.make({
          event: "chat:event_clicked",
          props: {
            ...($.props.responseId ? { response_id: $.props.responseId } : {}),
            event_id: event.id,
            position: $.props.position,
            source: $.props.source,
          },
        })
      );
    },

    ToggledSave: ($, { saved }) => {
      const event = $.props.event as RichEventCardItem;
      return $.emit(EventCardEvents.SaveChanged({ eventId: event.id, saved }));
    },

    ClickedExternal: ($, { linkType }) => {
      const event = $.props.event as RichEventCardItem;
      return $.run(
        TrackAnalytics.make({
          event: "event:link_clicked",
          props: {
            ...($.props.responseId ? { response_id: $.props.responseId } : {}),
            event_id: event.id,
            link_type: linkType,
          },
        })
      );
    },

    ClickedShare: ($) => {
      const event = $.props.event as RichEventCardItem;
      const locale: AppLocale = $.props.locale;
      const shareUrl = getEventUrl(event.id);
      const shareVenue = isPublicLocation(event) ? event.venue_name : null;
      const shareText = shareVenue
        ? t(locale, "event_share_text_venue", {
            name: event.name,
            venue: shareVenue,
          })
        : t(locale, "event_share_text_no_venue", { name: event.name });
      return $.run(
        ShareOrCopyUrl.make({
          title: event.name,
          text: shareText,
          url: shareUrl,
        }).pipe(
          Command.map((copied) => EventCardMessage.CompletedShare({ copied }))
        )
      );
    },

    CompletedShare: ($, { copied }) =>
      copied
        ? $.evolve({ copied: true }).run(ResetCopiedTimer.make({}))
        : $.model,

    ResetCopied: ($) => $.evolve({ copied: false }),
  },

  view: (h, model) => {
    const props = h.props;
    const event = props.event as RichEventCardItem;
    const locale: AppLocale = props.locale;
    const dateTimeStr = formatEventTimeRangeForLocale(
      event.starts_at,
      event.ends_at,
      event.is_all_day,
      event.time_tba,
      locale,
      event.doors_at
    );
    const priceDisplay = event.payWhatYouCan
      ? t(locale, "home_price_pay_what_you_can")
      : formatPriceForLocale(
          event.price,
          event.is_free,
          Boolean(event.priceAdvance),
          locale
        );
    const isFree = !event.payWhatYouCan && (event.is_free || event.price === 0);
    const summaryDescription = pickDescriptionSummary(event, locale);
    const recommendationReason =
      props.commentary?.trim() || event.recommendation_reason?.trim() || null;
    const hasDescription = Boolean(summaryDescription);
    const sourceLabel = getSourceLabel(event.source);
    const placeLabel = event.location_hidden
      ? t(locale, "event_location_hidden")
      : event.location_tba
        ? t(locale, "concierge_location_tba")
        : [event.venue_name, event.venue_neighborhood]
            .filter(Boolean)
            .join(" · ") || t(locale, "concierge_location_tba");
    const externalUrl = getExternalEventUrl(event);
    const externalActionKind = getExternalActionKind(event.source);
    const externalActionLabel = getExternalActionLabelForLocale(
      externalActionKind,
      sourceLabel,
      locale
    );
    const eventKindLabel = event.event_kind
      ? formatEventKindForLocale(event.event_kind, locale)
      : null;
    const contextSegments = [
      ...(sourceLabel ? [sourceLabel] : []),
      ...(eventKindLabel
        ? []
        : event.categories
            .slice(0, 2)
            .map((category) => formatCategoryLabelForLocale(category, locale))),
      ...(!hasDescription ? [t(locale, "event_limited_info")] : []),
    ];
    const detailsQuery =
      props.source === "chat"
        ? props.conversationId
          ? `?from=chat&c=${encodeURIComponent(props.conversationId)}`
          : "?from=chat"
        : "";
    const detailsHref = `/events/${encodeURIComponent(event.id)}${detailsQuery}`;
    const externalLinkType = getExternalLinkType(externalActionKind);

    const kindChip = (): View.Content<typeof EventCardMessage.Type> | false =>
      eventKindLabel
        ? h.span
            .attr("data-event-kind", event.event_kind ?? "")
            .class(
              "inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[#ccccd4]"
            )
            .children(eventKindLabel)
        : false;

    const thumbnail = (): View.Content<typeof EventCardMessage.Type> =>
      h.a
        .attrs({
          href: detailsHref,
          tabindex: "-1",
          "aria-hidden": "true",
        })
        .class("w-[76px] sm:w-[96px] shrink-0 block")
        .on("click", EventCardMessage.ClickedDetails())
        .children(
          event.image_url
            ? EventArtwork(h, {
                key: `card-art-${event.id}`,
                props: {
                  eventId: event.id,
                  imageUrl: event.image_url,
                  imageWidth: event.image_width ?? null,
                  imageHeight: event.image_height ?? null,
                  sizes: "96px",
                  aspectRatio: "4 / 5",
                  blurFill: true,
                  className: "w-full rounded-none! bg-[#1d1d23]!",
                },
              })
            : h.div
                .class(
                  "grid aspect-[4/5] w-full place-items-center bg-[#1d1d23] text-muted-foreground"
                )
                .children(IconCalendar(h, "size-6"))
        );

    const saveControl = (compact: boolean) =>
      SaveEventButton(h, {
        key: `save-${event.id}-${compact ? "sm" : "lbl"}`,
        props: {
          eventId: event.id,
          eventName: event.name,
          userId: props.userId,
          locale,
          ...(props.source === "saved_page" ? { initialSaved: true } : {}),
          ...(props.responseId ? { responseId: props.responseId } : {}),
          source: props.source,
          size: "sm",
          showLabel: !compact,
          className: compact
            ? "size-9 rounded-full border border-[#3b3b42] text-[#f6f6f7] hover:border-[#d0ff36] hover:text-[#d0ff36]"
            : "h-10 w-auto rounded-full border border-[#3b3b42] bg-transparent px-3.5 text-xs font-medium text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]",
        },
        onEmit: {
          SaveChanged: ({ saved }) => EventCardMessage.ToggledSave({ saved }),
        },
      });

    if (props.variant === "hero") {
      return h.article
        .attr("data-section", "event-card-hero")
        .class("mt-4 border-y border-[#3b3b42] py-6")
        .children(
          h.div
            .class(
              `grid gap-5 ${event.image_url ? "sm:grid-cols-[176px_minmax(0,1fr)] sm:items-start sm:gap-6" : "max-w-2xl"}`
            )
            .children(
              event.image_url &&
                h.a
                  .attrs({
                    href: detailsHref,
                    tabindex: "-1",
                    "aria-hidden": "true",
                  })
                  .class("block max-w-[220px] sm:max-w-none")
                  .on("click", EventCardMessage.ClickedDetails())
                  .children(
                    EventArtwork(h, {
                      key: `hero-art-${event.id}`,
                      props: {
                        eventId: event.id,
                        sizes: "(min-width: 640px) 176px, 220px",
                        imageUrl: event.image_url,
                        imageWidth: event.image_width ?? null,
                        imageHeight: event.image_height ?? null,
                        aspectRatio: "4 / 5",
                        blurFill: true,
                        loading: "eager",
                        className: "w-full rounded-none! bg-[#1d1d23]!",
                      },
                    })
                  ),
              h.div.class("min-w-0").children(
                h.div
                  .class(
                    "mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums sm:text-sm"
                  )
                  .children(
                    kindChip(),
                    h.p.class("text-[#d0ff36]").children(dateTimeStr)
                  ),
                h.h3
                  .class(
                    "font-display text-2xl leading-[1.1] font-semibold tracking-tight text-[#f6f6f7] sm:text-3xl"
                  )
                  .children(
                    h.a
                      .attr("href", detailsHref)
                      .class(
                        "underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      )
                      .on("click", EventCardMessage.ClickedDetails())
                      .children(event.name)
                  ),
                h.p
                  .class(
                    "mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#ccccd4]"
                  )
                  .children(
                    h.span.children(placeLabel),
                    h.span
                      .attr("aria-hidden", "true")
                      .class("text-[#6b6b75]")
                      .children("·"),
                    h.span
                      .class(
                        isFree
                          ? "font-semibold text-[#d0ff36]"
                          : "font-medium text-[#f6f6f7]"
                      )
                      .children(priceDisplay)
                  ),
                recommendationReason
                  ? h.p
                      .class(
                        "mt-3 max-w-[60ch] border-l-2 border-[#d0ff36]/60 pl-3 text-sm leading-relaxed text-[#eeeeef]"
                      )
                      .children(recommendationReason)
                  : summaryDescription &&
                      h.p
                        .class(
                          "mt-3 max-w-[60ch] text-sm leading-relaxed text-[#ccccd4]"
                        )
                        .children(summaryDescription),
                props.tips &&
                  props.tips.length > 0 &&
                  h.p
                    .class("mt-2.5 text-xs text-[#ccccd4]")
                    .children(props.tips[0]),
                h.div.class("mt-5 flex flex-wrap items-center gap-2").children(
                  externalUrl &&
                    h.a
                      .attrs({
                        href: externalUrl,
                        target: "_blank",
                        rel: "noopener noreferrer",
                      })
                      .class(
                        "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#171a0c] bg-[#d0ff36] px-4 text-xs font-semibold text-[#171a0c] hover:bg-[#bde62f]"
                      )
                      .on(
                        "click",
                        EventCardMessage.ClickedExternal({
                          linkType: externalLinkType,
                        })
                      )
                      .children(
                        h.span.children(externalActionLabel),
                        IconExternalLink(h, "size-3.5 shrink-0")
                      ),
                  saveControl(false),
                  Button(h, {
                    onPress: EventCardMessage.ClickedShare(),
                  })
                    .attr(
                      "aria-label",
                      model.copied
                        ? t(locale, "event_copied")
                        : t(locale, "event_share")
                    )
                    .class(
                      "inline-flex h-10 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-transparent px-3.5 text-xs font-medium text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
                    )
                    .children(
                      model.copied
                        ? IconCheck(h, "size-3.5 text-[#d0ff36]")
                        : IconShare2(h, "size-3.5"),
                      h.span.children(
                        model.copied
                          ? t(locale, "event_copied")
                          : t(locale, "event_share")
                      )
                    ),
                  h.a
                    .attr("href", detailsHref)
                    .class(
                      "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#d0ff36] underline-offset-4 transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    )
                    .on("click", EventCardMessage.ClickedDetails())
                    .children(
                      IconInfo(h, "size-3.5 shrink-0"),
                      h.span.children(t(locale, "concierge_event_details"))
                    )
                )
              )
            )
        );
    }

    return h.div
      .attr("data-section", "event-card")
      .class("border-b border-[#3b3b42]/70 py-4 last:border-b-0")
      .children(
        // Responsive comparison row (thumbnail in chat, full details + actions)
        h.div.class("flex items-start gap-3.5 sm:gap-4.5").children(
          props.source === "chat" && thumbnail(),
          h.article.class("min-w-0 flex-1").children(
            h.div
              .class("flex items-start justify-between gap-4")
              .children(
                h.div
                  .class("min-w-0")
                  .children(
                    h.div
                      .class(
                        "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums"
                      )
                      .children(
                        kindChip(),
                        h.span.class("text-[#d0ff36]").children(dateTimeStr),
                        h.span
                          .attr("aria-hidden", "true")
                          .class("hidden text-[#6b6b75] sm:inline")
                          .children("·"),
                        h.span
                          .class(
                            "hidden truncate font-normal text-[#ccccd4] sm:inline"
                          )
                          .children(placeLabel)
                      ),
                    h.h3
                      .class(
                        "mt-1 line-clamp-2 text-base leading-snug font-semibold tracking-[-0.01em] text-[#f6f6f7]"
                      )
                      .children(
                        h.a
                          .attr("href", detailsHref)
                          .class(
                            "underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          )
                          .on("click", EventCardMessage.ClickedDetails())
                          .children(event.name)
                      ),
                    h.p
                      .class(
                        "mt-1 flex items-center gap-1.5 text-xs text-[#ccccd4] sm:hidden"
                      )
                      .children(
                        IconMapPin(h, "size-3.5 shrink-0 text-[#8f8f9b]"),
                        h.span.class("truncate").children(placeLabel)
                      )
                  ),
                h.span
                  .class(
                    `shrink-0 pt-0.5 text-sm font-semibold ${isFree ? "text-[#d0ff36]" : "text-[#f6f6f7]"}`
                  )
                  .children(priceDisplay)
              ),
            recommendationReason
              ? h.p
                  .class(
                    "mt-2 border-l-2 border-[#d0ff36]/60 pl-3 text-sm leading-relaxed text-[#eeeeef]"
                  )
                  .children(recommendationReason)
              : summaryDescription &&
                  h.p
                    .class(
                      "mt-1.5 line-clamp-2 text-sm leading-relaxed text-[#ccccd4]"
                    )
                    .children(summaryDescription),
            contextSegments.length > 0 &&
              h.p
                .class("mt-1.5 text-xs text-[#8f8f9b]")
                .children(
                  contextSegments.flatMap((segment, index) => [
                    ...(index > 0
                      ? [
                          h.span
                            .key(`seg-sep-${index}`)
                            .attr("aria-hidden", "true")
                            .class("mx-1.5")
                            .children("·"),
                        ]
                      : []),
                    h.span.key(`seg-${segment}`).children(segment),
                  ])
                ),
            h.div.class("mt-3 flex flex-wrap items-center gap-2").children(
              saveControl(false),
              Button(h, {
                onPress: EventCardMessage.ClickedShare(),
              })
                .attr(
                  "aria-label",
                  model.copied
                    ? t(locale, "event_copied")
                    : t(locale, "event_share")
                )
                .class(
                  "inline-flex h-9 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-transparent px-3 text-xs font-medium text-[#d5d5db] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
                )
                .children(
                  model.copied
                    ? IconCheck(h, "size-3.5 text-[#d0ff36]")
                    : IconShare2(h, "size-3.5"),
                  h.span.children(
                    model.copied
                      ? t(locale, "event_copied")
                      : t(locale, "event_share")
                  )
                ),
              h.a
                .attr("href", detailsHref)
                .class(
                  "inline-flex h-9 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-transparent px-3 text-xs font-medium text-[#d5d5db] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
                )
                .on("click", EventCardMessage.ClickedDetails())
                .children(
                  IconInfo(h, "size-3.5"),
                  h.span.children(t(locale, "event_details_short"))
                ),
              externalUrl &&
                h.a
                  .attrs({
                    href: externalUrl,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  })
                  .class(
                    "ml-auto inline-flex h-9 items-center gap-1.5 rounded-full border border-[#d0ff36]/70 bg-transparent px-3.5 text-xs font-medium text-[#d0ff36] transition-colors hover:border-[#d0ff36] hover:bg-[#29320c]"
                  )
                  .on(
                    "click",
                    EventCardMessage.ClickedExternal({
                      linkType: externalLinkType,
                    })
                  )
                  .children(
                    h.span.children(externalActionLabel),
                    IconExternalLink(h, "size-3.5")
                  )
            )
          )
        )
      );
  },
});
