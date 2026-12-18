/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, Head, Router, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html, HtmlHead } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { barrioPaths } from "#features/discovery/lib/place-pages.ts";
import { HOME_ARTWORK_SIZES } from "#features/events/lib/artwork-delivery.ts";
import { pickDisplayDescription } from "#features/events/lib/description-presentation.ts";
import { buildEventSummary } from "#features/events/lib/event-summary.ts";
import { getDistinctVenueAddress } from "#features/events/lib/location-presentation.ts";
import {
  getExternalActionKind,
  getExternalEventUrl,
  getExternalLinkType,
  getSourceLabel,
} from "#features/events/lib/source-presentation.ts";
import { isPublicLocation } from "#shared/domain/public-location.ts";
import { EVENT_KIND_TOPIC_HREF, isEventKind } from "#shared/lib/event-kind.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";
import { normalizeInstagramHandle } from "#shared/lib/utils/instagram.ts";
import { getEventUrl, resolveSiteUrl } from "#shared/lib/utils/url.ts";

import { SessionUserSchema } from "../api/BaEventosApi.ts";
import { EventArtwork } from "../components/EventArtwork.ts";
import { EventBackgroundCard } from "../components/EventBackgroundCard.ts";
import {
  IconArrowLeft,
  IconArrowRight,
  IconArrowUpRight,
  IconCheck,
  IconExternalLink,
  IconMessageCircle,
  IconMic,
  IconShare2,
  IconUsersRound,
} from "../components/Icons.ts";
import { renderMarkdownView } from "../components/MarkdownContent.ts";
import { ReportEventIssue } from "../components/ReportEventIssue.ts";
import { SaveEventButton } from "../components/SaveEventButton.ts";
import {
  formatCategoryLabelForLocale,
  formatDoorsTimeForLocale,
  formatEventDateSpanForLocale,
  formatEventKindForLocale,
  formatEventTimeRangeForLocale,
  formatPaidPriceForLocale,
  formatPriceForLocale,
  formatShortDateForLocale,
  formatTimeForLocale,
  getExternalActionLabelForLocale,
  t,
  type AppLocale,
} from "../i18n.ts";
import { AppRoute } from "../routes.ts";
import {
  OpenExternalUrl,
  ShareOrCopyUrl,
  TrackAgendaCard,
  TrackAnalytics,
  TrackEventAgenda,
} from "../services/BrowserEffects.ts";
import { FullEventDetailQuery } from "../services/CatalogFeed.ts";
import type { PinnedChatEvent } from "../services/GuestChatStore.ts";

export const EventDetailPageProps = Schema.Struct({
  eventId: Schema.String,
  locale: Schema.Literals(["es", "en"]),
  user: Schema.NullOr(SessionUserSchema),
  fromChat: Schema.optional(Schema.Boolean),
  chatConversationId: Schema.optional(Schema.String),
});

export const EventDetailEvents = UiSchema.TaggedEnum({
  AskedEvent: { pinnedEvent: Schema.Unknown },
});

const EventDetailMessage = UiSchema.TaggedEnum({
  ClickedExternal: { url: Schema.String, linkType: Schema.String },
  ClickedAsk: { pinnedEvent: Schema.Unknown },
  ClickedShare: {
    title: Schema.String,
    text: Schema.String,
    url: Schema.String,
  },
  CompletedShare: { copied: Schema.Boolean },
  ResetCopied: {},
  ClickedMaps: { url: Schema.String },
  ClickedAgendaFollowUp: { kind: Schema.Literals(["barrio", "city"]) },
  ClickedRelatedCard: { targetEventId: Schema.String },
});

const ResetCopiedAfterDelay = Command.make(
  "ba-events/ResetShareCopied",
  { args: {} },
  () => Effect.as(Effect.sleep("2 seconds"), EventDetailMessage.ResetCopied())
);

const EventDetailDef = Html.component({
  name: "EventDetailPage",
  props: EventDetailPageProps,
  model: Schema.Struct({ copied: Schema.Boolean }),
  message: EventDetailMessage,
  events: EventDetailEvents,
  queries: {
    detail: {
      query: FullEventDetailQuery,
      args: ({ props }) => ({ id: props.eventId }),
    },
  },
});

export const EventDetailPageNoDeps = EventDetailDef.make({
  init: () => ({ copied: false }),

  update: {
    ClickedExternal: ($, { url, linkType }) =>
      $.run(
        TrackAnalytics.make({
          event: "event:link_clicked",
          props: { event_id: $.props.eventId, link_type: linkType },
        }),
        OpenExternalUrl.make({ url })
      ),

    ClickedAsk: ($, { pinnedEvent }) => {
      const pin = pinnedEvent as PinnedChatEvent;
      return $.emit(EventDetailEvents.AskedEvent({ pinnedEvent: pin })).run(
        TrackAgendaCard.make({
          eventId: pin.id,
          surface: "event_detail",
          linkType: "ask",
        }),
        Router.push(
          AppRoute,
          AppRoute.Chat({
            search: $.props.locale === "en" ? { lang: "en" } : {},
          })
        ).pipe(Command.asNoop)
      );
    },

    ClickedShare: ($, { title, text, url }) =>
      $.run(
        ShareOrCopyUrl.make({ title, text, url }).pipe(
          Command.map((copied) => EventDetailMessage.CompletedShare({ copied }))
        )
      ),

    CompletedShare: ($, { copied }) =>
      copied
        ? $.evolve({ copied: true }).run(ResetCopiedAfterDelay.make({}))
        : $.model,

    ResetCopied: ($) => $.evolve({ copied: false }),

    ClickedMaps: ($, { url }) => $.run(OpenExternalUrl.make({ url })),

    ClickedAgendaFollowUp: ($, { kind }) =>
      $.run(
        TrackEventAgenda.make({
          eventId: $.props.eventId,
          surface: "event_detail",
          linkKind: kind,
        })
      ),

    ClickedRelatedCard: ($, { targetEventId }) =>
      $.run(
        TrackAgendaCard.make({
          eventId: targetEventId,
          surface: "event_detail",
          linkType: "event_detail",
        })
      ),
  },

  head: ({ props, queries }) => {
    if (queries.detail._tag !== "Success") {
      return [Head.title("BA Eventos")];
    }
    const data = queries.detail.value;
    const event = data.event as unknown as EventWithVenue;
    const locale: AppLocale = props.locale;
    const ogLocale = locale === "es" ? "es_AR" : "en_US";
    const ogAlternateLocale = locale === "es" ? "en_US" : "es_AR";
    const eventImageAlt =
      locale === "es" ? `Imagen de ${event.name}` : `Image for ${event.name}`;
    const localizedDescription = buildEventSummary(event, locale);
    const localizedJsonLd = {
      ...data.meta.jsonLd,
      description: localizedDescription,
    };

    return [
      Head.title(data.meta.title),
      HtmlHead.meta({ name: "description", content: localizedDescription }),
      HtmlHead.link({ rel: "canonical", href: data.meta.eventUrl }),
      ...(data.agendaFollowUp.ended
        ? [HtmlHead.meta({ name: "robots", content: "noindex, follow" })]
        : []),
      HtmlHead.meta({ property: "og:type", content: "event" }),
      HtmlHead.meta({ property: "og:site_name", content: "BA Eventos" }),
      HtmlHead.meta({ property: "og:title", content: event.name }),
      HtmlHead.meta({
        property: "og:description",
        content: localizedDescription,
      }),
      HtmlHead.meta({ property: "og:image", content: data.meta.imageUrl }),
      HtmlHead.meta({ property: "og:image:alt", content: eventImageAlt }),
      HtmlHead.meta({ property: "og:url", content: data.meta.eventUrl }),
      HtmlHead.meta({ property: "og:locale", content: ogLocale }),
      HtmlHead.meta({
        property: "og:locale:alternate",
        content: ogAlternateLocale,
      }),
      HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
      HtmlHead.meta({ name: "twitter:title", content: event.name }),
      HtmlHead.meta({
        name: "twitter:description",
        content: localizedDescription,
      }),
      HtmlHead.meta({ name: "twitter:image", content: data.meta.imageUrl }),
      HtmlHead.meta({ name: "twitter:image:alt", content: eventImageAlt }),
      HtmlHead.jsonLd(localizedJsonLd, {
        key: `event-jsonld-${event.id}-${locale}`,
      }),
    ];
  },

  view: (h, model) => {
    const props = h.props;
    const queries = h.queries;
    return AsyncResult.match(queries.detail, {
      onInitial: () =>
        h.div
          .attr("role", "status")
          .class("mx-auto max-w-[90rem] px-4 py-12 text-sm text-[#ccccd4]")
          .children(
            props.locale === "en" ? "Loading event..." : "Cargando evento..."
          ),

      onFailure: () =>
        h.section
          .class(
            "h-full overflow-y-auto bg-[#101012] px-4 py-12 text-[#eeeeef] sm:px-8 lg:px-12"
          )
          .children(
            h.div
              .class("mx-auto max-w-[90rem] space-y-4")
              .children(
                h.p.class("text-sm text-[#ccccd4]").children("404"),
                h.h1
                  .class("font-display text-3xl font-bold sm:text-4xl")
                  .children(
                    props.locale === "en"
                      ? "Event not found."
                      : "No encontramos ese evento."
                  ),
                h.a
                  .attr("href", "/")
                  .class(
                    "inline-flex min-h-11 items-center text-[#d0ff36] underline underline-offset-4"
                  )
                  .children(t(props.locale, "nav_home"))
              )
          ),

      onSuccess: ({ value: data }) => {
        const locale: AppLocale = props.locale;
        const event = data.event as unknown as EventWithVenue;
        const followUp = data.agendaFollowUp;
        const relatedAgenda = data.relatedAgenda;
        const background = data.background;

        const dateStr = formatEventDateSpanForLocale(
          event.starts_at,
          event.ends_at,
          locale
        );
        const performerNames = event.performers
          ?.map(({ name }) => name)
          .join(", ");
        const externalEventUrl = getExternalEventUrl(event);
        const publicLoc = isPublicLocation(event);
        const address = event.venue_address || event.venue_name;
        const mapUrl =
          publicLoc && address
            ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${address}, Buenos Aires, Argentina`)}`
            : null;
        const shareUrl = getEventUrl(event.id);
        const displayDescription = pickDisplayDescription(event, locale);
        const hasDescription = Boolean(displayDescription?.trim());
        const sourceLabel = getSourceLabel(event.source);
        const externalActionKind = getExternalActionKind(event.source);
        const sourceCtaLabel = getExternalActionLabelForLocale(
          externalActionKind,
          sourceLabel,
          locale
        );
        const distinctVenueAddress = getDistinctVenueAddress(
          event.venue_name,
          event.venue_address
        );
        const venueInstagramHandle = publicLoc
          ? normalizeInstagramHandle(event.venue_instagram_handle)
          : null;
        const venueInstagramUrl = venueInstagramHandle
          ? `https://www.instagram.com/${venueInstagramHandle}/`
          : null;
        const priceDisplay = event.is_free
          ? t(locale, "event_free")
          : event.price !== null
            ? formatPaidPriceForLocale(
                event.price,
                Boolean(event.priceAdvance),
                locale
              )
            : event.payWhatYouCan
              ? t(locale, "home_price_pay_what_you_can")
              : t(locale, "event_price_tba");
        const hasKnownPrice = Boolean(
          event.is_free || event.price !== null || event.payWhatYouCan
        );
        const hasVenueInfo = Boolean(
          event.location_hidden ||
          event.location_tba ||
          event.venue_name ||
          event.venue_neighborhood
        );
        const hasFacts = Boolean(
          hasVenueInfo ||
          hasKnownPrice ||
          event.organizer_name ||
          performerNames
        );
        const eventKind =
          event.event_kind && isEventKind(event.event_kind)
            ? event.event_kind
            : null;
        const eventKindLabel = eventKind
          ? formatEventKindForLocale(eventKind, locale)
          : null;
        const eventKindTopicHref = eventKind
          ? EVENT_KIND_TOPIC_HREF[eventKind]
          : undefined;

        const descriptionBody = h.div
          .attrs({ "data-section": "event-description" })
          .class(
            "prose prose-warm max-w-[64ch] text-base leading-[1.68] text-[#d5d5db] [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_ol]:my-4 [&_p]:my-4 [&_strong]:font-semibold [&_strong]:text-[#f6f6f7] [&_ul]:my-4"
          )
          .children(renderMarkdownView(h, displayDescription));

        const agendaLinkNode = h.div
          .class(
            followUp.ended
              ? "flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-[#3b3b42] bg-[#19191d] px-4 py-2"
              : ""
          )
          .children(
            followUp.ended &&
              h.p
                .class("text-sm text-[#ccccd4]")
                .children(t(locale, "event_ended")),
            h.a
              .attrs({ href: followUp.href, hreflang: "es" })
              .class(
                "inline-flex min-h-11 items-center text-sm font-medium text-[#d0ff36] underline underline-offset-4 hover:text-[#bde62f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              )
              .on(
                "click",
                EventDetailMessage.ClickedAgendaFollowUp({
                  kind: followUp.kind,
                })
              )
              .children(
                followUp.kind === "barrio" && event.venue_neighborhood
                  ? t(locale, "event_barrio_agenda", {
                      barrio: event.venue_neighborhood,
                    })
                  : t(locale, "event_weekly_agenda")
              )
          );

        const renderRelated = () => {
          if (!relatedAgenda || relatedAgenda.cards.length === 0) return null;
          const heading =
            relatedAgenda.scope === "barrio" && relatedAgenda.barrio
              ? locale === "es"
                ? `Próximos eventos en ${relatedAgenda.barrio}`
                : `Upcoming in ${relatedAgenda.barrio}`
              : relatedAgenda.scope === "nearby" && relatedAgenda.barrio
                ? locale === "es"
                  ? `Cerca de ${relatedAgenda.barrio} esta semana`
                  : `Near ${relatedAgenda.barrio} this week`
                : locale === "es"
                  ? "Esta semana en Buenos Aires"
                  : "This week in Buenos Aires";
          const relatedIsBarrio = Boolean(
            (relatedAgenda.scope === "barrio" ||
              relatedAgenda.scope === "nearby") &&
            relatedAgenda.barrio &&
            relatedAgenda.href.startsWith("/agenda/barrio/")
          );
          const relatedHref = relatedIsBarrio
            ? relatedAgenda.href
            : "/agenda/esta-semana";
          const relatedLabel =
            relatedIsBarrio && relatedAgenda.barrio
              ? t(locale, "event_view_all_barrio", {
                  barrio: relatedAgenda.barrio,
                })
              : t(locale, "event_weekly_agenda");

          return h.section
            .attrs({
              "data-section": "related-events",
              "aria-labelledby": "related-events-heading",
            })
            .class("mt-16")
            .children(
              h.div
                .class(
                  "mb-6 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2"
                )
                .children(
                  h.h2
                    .attr("id", "related-events-heading")
                    .class(
                      "font-display text-2xl font-semibold tracking-tight text-[#f6f6f7] sm:text-3xl"
                    )
                    .children(heading),
                  !followUp.ended &&
                    h.a
                      .attrs({ href: relatedHref, hreflang: "es" })
                      .class(
                        "inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[#d0ff36] underline-offset-4 transition-colors hover:text-[#bde62f] hover:underline"
                      )
                      .on(
                        "click",
                        EventDetailMessage.ClickedAgendaFollowUp({
                          kind: relatedIsBarrio ? "barrio" : "city",
                        })
                      )
                      .children(
                        h.span.children(relatedLabel),
                        IconArrowRight(h, "size-4 shrink-0")
                      )
                ),
              h.div
                .class(
                  "grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4"
                )
                .children(
                  relatedAgenda.cards.map((item) => {
                    const itemBarrio =
                      isPublicLocation(item) &&
                      item.venue_neighborhood &&
                      barrioPaths.get(item.venue_neighborhood)
                        ? item.venue_neighborhood
                        : null;
                    const itemVenue = item.location_hidden
                      ? t(locale, "event_location_hidden")
                      : item.location_tba
                        ? t(locale, "concierge_location_tba")
                        : [item.venue_name, itemBarrio]
                            .filter(Boolean)
                            .join(" · ") || t(locale, "concierge_location_tba");
                    const itemPrice = item.payWhatYouCan
                      ? t(locale, "home_price_pay_what_you_can")
                      : formatPriceForLocale(
                          item.price,
                          item.is_free,
                          Boolean(item.priceAdvance),
                          locale
                        );
                    const itemKind =
                      item.event_kind && isEventKind(item.event_kind)
                        ? item.event_kind
                        : null;

                    return h.article
                      .key(item.id)
                      .class("group flex min-w-0 flex-col pb-2")
                      .children(
                        h.a
                          .attr(
                            "href",
                            `/events/${encodeURIComponent(item.id)}`
                          )
                          .class(
                            "flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring"
                          )
                          .on(
                            "click",
                            EventDetailMessage.ClickedRelatedCard({
                              targetEventId: item.id,
                            })
                          )
                          .children(
                            item.image_url &&
                              EventArtwork(h, {
                                key: `rel-art-${item.id}`,
                                props: {
                                  imageUrl: item.image_url,
                                  eventId: item.id,
                                  alt: "",
                                  sizes: HOME_ARTWORK_SIZES,
                                  aspectRatio: "4 / 5",
                                  blurFill: true,
                                  className:
                                    "w-full rounded-none! bg-[#1d1d23]!",
                                },
                              }),
                            h.div
                              .class("space-y-1.5 pt-3")
                              .children(
                                h.div
                                  .class(
                                    "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums"
                                  )
                                  .children(
                                    itemKind &&
                                      h.span
                                        .attr("data-event-kind", itemKind)
                                        .class(
                                          "inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[#ccccd4]"
                                        )
                                        .children(
                                          formatEventKindForLocale(
                                            itemKind,
                                            locale
                                          )
                                        ),
                                    h.p
                                      .class("text-[#d0ff36]")
                                      .children(
                                        formatShortDateForLocale(
                                          item.starts_at,
                                          locale
                                        ),
                                        !item.time_tba &&
                                          !item.is_all_day &&
                                          ` · ${formatTimeForLocale(item.starts_at, locale)}`
                                      )
                                  ),
                                h.h3
                                  .class(
                                    "line-clamp-2 text-base leading-tight font-semibold text-[#f6f6f7] group-hover:underline"
                                  )
                                  .children(item.name),
                                h.p
                                  .class("truncate text-xs text-[#ccccd4]")
                                  .children(
                                    itemVenue,
                                    itemPrice ? ` · ${itemPrice}` : ""
                                  )
                              )
                          )
                      );
                  })
                )
            );
        };

        return h.div
          .class("h-full overflow-y-auto bg-[#101012] text-[#f6f6f7]")
          .children(
            h.div
              .class(
                "mx-auto w-full max-w-[90rem] px-4 pt-4 pb-12 sm:px-8 sm:pt-6 lg:px-8 xl:px-12 lg:pt-8"
              )
              .children(
                h.div
                  .class("mb-5 flex flex-wrap items-center gap-x-3 gap-y-2")
                  .children(
                    h.a
                      .attr(
                        "href",
                        props.fromChat
                          ? props.chatConversationId
                            ? `/chat/${encodeURIComponent(props.chatConversationId)}`
                            : "/chat"
                          : "/"
                      )
                      .class(
                        "inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[#ccccd4] transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      )
                      .children(
                        IconArrowLeft(h, "size-4 shrink-0"),
                        h.span.children(
                          props.fromChat
                            ? t(locale, "event_back_to_chat")
                            : t(locale, "nav_home")
                        )
                      ),
                    eventKindLabel
                      ? eventKindTopicHref
                        ? h.a
                            .attrs({
                              href: eventKindTopicHref,
                              hreflang: "es",
                              "data-event-kind": eventKind ?? "",
                            })
                            .class(
                              "inline-flex min-h-8 shrink-0 items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-2.5 text-xs font-medium whitespace-nowrap text-[#ccccd4] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36]"
                            )
                            .children(eventKindLabel)
                        : h.span
                            .attr("data-event-kind", eventKind ?? "")
                            .class(
                              "inline-flex min-h-7 shrink-0 items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-2.5 text-xs font-medium whitespace-nowrap text-[#ccccd4]"
                            )
                            .children(eventKindLabel)
                      : event.categories.map((cat) =>
                          h.span
                            .key(cat)
                            .class(
                              "inline-flex min-h-7 shrink-0 items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-2.5 text-xs font-medium whitespace-nowrap text-[#ccccd4]"
                            )
                            .children(formatCategoryLabelForLocale(cat, locale))
                        ),
                    sourceLabel &&
                      h.span
                        .class("text-xs text-[#8f8f9b]")
                        .children(
                          t(locale, "event_via_source", { source: sourceLabel })
                        ),
                    !hasDescription &&
                      h.span
                        .class(
                          "inline-flex items-center rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-xs font-medium text-amber-300"
                        )
                        .children(t(locale, "event_limited_info"))
                  ),
                h.div
                  .class(
                    event.image_url
                      ? "grid gap-8 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:items-start lg:gap-12 xl:grid-cols-[minmax(0,29rem)_minmax(0,1fr)] xl:gap-14"
                      : "max-w-3xl"
                  )
                  .children(
                    event.image_url &&
                      h.div.class("lg:sticky lg:top-8").children(
                        EventArtwork(h, {
                          key: `detail-art-${event.id}`,
                          props: {
                            eventId: event.id,
                            sizes:
                              "(min-width: 1280px) 464px, (min-width: 1024px) 400px, calc(100vw - 32px)",
                            imageUrl: resolveSiteUrl(event.image_url),
                            imageWidth: event.image_width ?? null,
                            imageHeight: event.image_height ?? null,
                            aspectRatio: "4 / 5",
                            blurFill: true,
                            alt: event.name,
                            loading: "eager",
                            fetchpriority: "high",
                            className: "w-full rounded-none! bg-[#1d1d23]!",
                          },
                        })
                      ),
                    h.section
                      .attr("aria-labelledby", "event-title")
                      .class("min-w-0")
                      .children(
                        h.p
                          .class(
                            "text-sm font-medium tabular-nums text-[#d0ff36] sm:text-base"
                          )
                          .children(
                            event.time_tba
                              ? [
                                  h.text(`${dateStr} · `),
                                  event.doors_at
                                    ? h.time
                                        .attr("datetime", event.doors_at)
                                        .children(
                                          formatDoorsTimeForLocale(
                                            event.doors_at,
                                            event.starts_at,
                                            locale
                                          )
                                        )
                                    : h.text(t(locale, "concierge_time_tba")),
                                ]
                              : [
                                  h.text(
                                    formatEventTimeRangeForLocale(
                                      event.starts_at,
                                      event.ends_at,
                                      event.is_all_day,
                                      event.time_tba,
                                      locale
                                    )
                                  ),
                                  event.doors_at &&
                                    h.span
                                      .class("text-[#ccccd4]")
                                      .children(
                                        " · ",
                                        h.time
                                          .attr("datetime", event.doors_at)
                                          .children(
                                            formatDoorsTimeForLocale(
                                              event.doors_at,
                                              event.starts_at,
                                              locale
                                            )
                                          )
                                      ),
                                ]
                          ),
                        h.h1
                          .attr("id", "event-title")
                          .class(
                            "mt-2 font-display text-3xl leading-[1.06] font-semibold tracking-tight text-balance text-[#f6f6f7] sm:text-4xl lg:text-5xl"
                          )
                          .children(event.name),
                        hasFacts &&
                          h.dl
                            .class(
                              "mt-6 grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2"
                            )
                            .children(
                              hasVenueInfo &&
                                h.div.class("min-w-0").children(
                                  h.dt
                                    .class(
                                      "text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase"
                                    )
                                    .children(t(locale, "event_venue_label")),
                                  h.dd
                                    .class("mt-1 min-w-0 text-sm sm:text-base")
                                    .children(
                                      event.location_hidden
                                        ? h.span
                                            .class("text-[#d5d5db]")
                                            .children(
                                              t(locale, "event_location_hidden")
                                            )
                                        : event.location_tba
                                          ? h.span
                                              .class("text-[#d5d5db]")
                                              .children(
                                                t(
                                                  locale,
                                                  "concierge_location_tba"
                                                )
                                              )
                                          : [
                                              h.span
                                                .class(
                                                  "block font-medium text-[#f6f6f7]"
                                                )
                                                .children(
                                                  event.venue_name ||
                                                    event.venue_neighborhood ||
                                                    ""
                                                ),
                                              (distinctVenueAddress ||
                                                mapUrl ||
                                                venueInstagramUrl) &&
                                                h.span
                                                  .class(
                                                    "mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-[#ccccd4]"
                                                  )
                                                  .children(
                                                    distinctVenueAddress &&
                                                      h.span.children(
                                                        distinctVenueAddress
                                                      ),
                                                    distinctVenueAddress &&
                                                      mapUrl &&
                                                      h.span
                                                        .attr(
                                                          "aria-hidden",
                                                          "true"
                                                        )
                                                        .class("text-[#6b6b75]")
                                                        .children("·"),
                                                    mapUrl &&
                                                      h.button
                                                        .attrs({
                                                          type: "button",
                                                          "aria-label": t(
                                                            locale,
                                                            "event_open_maps"
                                                          ),
                                                        })
                                                        .class(
                                                          "inline-flex min-h-11 -my-2.5 items-center gap-0.5 font-medium text-[#d0ff36] underline-offset-4 hover:underline"
                                                        )
                                                        .on(
                                                          "click",
                                                          EventDetailMessage.ClickedMaps(
                                                            { url: mapUrl }
                                                          )
                                                        )
                                                        .children(
                                                          h.span.children(
                                                            t(
                                                              locale,
                                                              "event_maps"
                                                            )
                                                          ),
                                                          IconArrowUpRight(
                                                            h,
                                                            "size-3.5 shrink-0"
                                                          )
                                                        ),
                                                    venueInstagramUrl &&
                                                      venueInstagramHandle && [
                                                        (distinctVenueAddress ||
                                                          mapUrl) &&
                                                          h.span
                                                            .attr(
                                                              "aria-hidden",
                                                              "true"
                                                            )
                                                            .class(
                                                              "text-[#6b6b75]"
                                                            )
                                                            .children("·"),
                                                        h.a
                                                          .attrs({
                                                            href: venueInstagramUrl,
                                                            target: "_blank",
                                                            rel: "noopener noreferrer",
                                                            "aria-label":
                                                              locale === "es"
                                                                ? `Instagram de ${event.venue_name || "el lugar"}: @${venueInstagramHandle}`
                                                                : `${event.venue_name || "Venue"} on Instagram: @${venueInstagramHandle}`,
                                                          })
                                                          .class(
                                                            "inline-flex min-h-11 -my-2.5 items-center gap-0.5 font-medium text-[#d0ff36] underline-offset-4 hover:underline"
                                                          )
                                                          .children(
                                                            h.span.children(
                                                              `@${venueInstagramHandle}`
                                                            ),
                                                            IconArrowUpRight(
                                                              h,
                                                              "size-3.5 shrink-0"
                                                            )
                                                          ),
                                                      ]
                                                  ),
                                            ]
                                    )
                                ),
                              hasKnownPrice &&
                                h.div
                                  .class("min-w-0")
                                  .children(
                                    h.dt
                                      .class(
                                        "text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase"
                                      )
                                      .children(t(locale, "event_price_label")),
                                    h.dd
                                      .class(
                                        "mt-1 text-base font-semibold text-[#f6f6f7] sm:text-lg"
                                      )
                                      .children(priceDisplay)
                                  ),
                              event.organizer_name &&
                                h.div
                                  .class(
                                    "flex items-start gap-2.5 text-sm text-[#ccccd4] sm:col-span-2"
                                  )
                                  .children(
                                    IconUsersRound(
                                      h,
                                      "mt-0.5 size-4 shrink-0 text-[#8f8f9b]"
                                    ),
                                    h.dd.children(
                                      t(locale, "event_organized_by", {
                                        name: event.organizer_name,
                                      })
                                    )
                                  ),
                              performerNames &&
                                h.div
                                  .class(
                                    "flex items-start gap-2.5 text-sm text-[#ccccd4] sm:col-span-2"
                                  )
                                  .children(
                                    IconMic(
                                      h,
                                      "mt-0.5 size-4 shrink-0 text-[#8f8f9b]"
                                    ),
                                    h.dd.children(
                                      t(locale, "event_with_performers", {
                                        names: performerNames,
                                      })
                                    )
                                  )
                            ),
                        followUp.ended &&
                          h.div.class("mt-6").children(agendaLinkNode),
                        h.div
                          .class("mt-6 flex flex-wrap items-center gap-2.5")
                          .children(
                            Button(h, {
                              props: { disabled: !externalEventUrl },
                              onPress: externalEventUrl
                                ? EventDetailMessage.ClickedExternal({
                                    url: externalEventUrl,
                                    linkType:
                                      getExternalLinkType(externalActionKind),
                                  })
                                : undefined,
                            })
                              .class(
                                "inline-flex min-h-11 items-center gap-2 rounded-full border border-[#171a0c] bg-[#d0ff36] px-6 text-sm font-semibold text-[#171a0c] hover:bg-[#bde62f] disabled:opacity-50"
                              )
                              .children(
                                h.span.children(sourceCtaLabel),
                                IconExternalLink(h, "size-4 shrink-0")
                              ),
                            h.button
                              .attrs({
                                type: "button",
                                "aria-label": t(locale, "home_ask_event", {
                                  name: event.name,
                                }),
                              })
                              .class(
                                "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[#d0ff36]/60 bg-[#29320c] px-5 text-sm font-semibold text-[#d0ff36] transition-colors hover:border-[#d0ff36] hover:bg-[#354110]"
                              )
                              .on(
                                "click",
                                EventDetailMessage.ClickedAsk({
                                  pinnedEvent: {
                                    id: event.id,
                                    name: event.name,
                                    starts_at: event.starts_at,
                                    ends_at: event.ends_at ?? null,
                                    time_tba: Boolean(event.time_tba),
                                    is_all_day: Boolean(event.is_all_day),
                                    doors_at: event.doors_at ?? null,
                                    venue_name:
                                      event.location_hidden ||
                                      event.location_tba
                                        ? null
                                        : (event.venue_name ?? null),
                                    venue_neighborhood:
                                      event.location_hidden ||
                                      event.location_tba
                                        ? null
                                        : (event.venue_neighborhood ?? null),
                                    price: event.price ?? null,
                                    is_free: Boolean(event.is_free),
                                    priceAdvance: Boolean(event.priceAdvance),
                                    payWhatYouCan: Boolean(event.payWhatYouCan),
                                    image_url: event.image_url
                                      ? resolveSiteUrl(event.image_url)
                                      : null,
                                    image_width: event.image_width ?? null,
                                    image_height: event.image_height ?? null,
                                  } satisfies PinnedChatEvent,
                                })
                              )
                              .children(
                                IconMessageCircle(h, "size-4 shrink-0"),
                                h.span.children(t(locale, "home_ask"))
                              ),
                            SaveEventButton(h, {
                              key: `save-${event.id}`,
                              props: {
                                eventId: event.id,
                                userId: props.user?.id ?? null,
                                locale,
                                eventName: event.name,
                                source: "event_detail",
                                showLabel: true,
                                className:
                                  "h-11 w-auto rounded-full border border-[#3b3b42] bg-transparent px-5 text-sm font-medium text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]",
                              },
                            }),
                            Button(h, {
                              onPress: EventDetailMessage.ClickedShare({
                                title: event.name,
                                text: data.meta.description,
                                url: shareUrl,
                              }),
                            })
                              .attr(
                                "aria-label",
                                model.copied
                                  ? t(locale, "event_copied")
                                  : t(locale, "event_share")
                              )
                              .class(
                                "inline-flex h-11 items-center gap-2 rounded-full border border-[#3b3b42] bg-transparent px-5 text-sm font-medium text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
                              )
                              .children(
                                model.copied
                                  ? IconCheck(
                                      h,
                                      "size-4 shrink-0 text-[#d0ff36]"
                                    )
                                  : IconShare2(h, "size-4 shrink-0"),
                                h.span.children(
                                  model.copied
                                    ? t(locale, "event_copied")
                                    : t(locale, "event_share")
                                )
                              )
                          ),
                        hasDescription &&
                          !followUp.ended &&
                          h.div.class("mt-7").children(descriptionBody),
                        background &&
                          !followUp.ended &&
                          h.div
                            .class(hasDescription ? "mt-9" : "mt-7")
                            .children(
                              EventBackgroundCard(h, {
                                background: background as never,
                                eventName: event.name,
                                locale,
                              })
                            ),
                        !followUp.ended &&
                          ReportEventIssue(h, {
                            key: `report-${event.id}-${locale}`,
                            props: { eventId: event.id, locale },
                          })
                      )
                  ),
                followUp.ended && renderRelated(),
                (hasDescription || background) &&
                  followUp.ended &&
                  h.div.class("mt-12 max-w-4xl space-y-9").children(
                    hasDescription && descriptionBody,
                    background &&
                      EventBackgroundCard(h, {
                        background: background as never,
                        eventName: event.name,
                        locale,
                      })
                  ),
                !followUp.ended && renderRelated()
              )
          );
      },
    });
  },
});

export const EventDetailPage = EventDetailPageNoDeps.pipe(
  Component.provide(FullEventDetailQuery.layer)
);
