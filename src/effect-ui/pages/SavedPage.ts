import { Command, Component, Head, UiSchema } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import type { EventWithVenue } from "#shared/lib/types.ts";

import { SessionUserSchema } from "../api/BaEventosApi.ts";
import {
  EventCard,
  type RichEventCardItem,
} from "../components/chat/EventCard.ts";
import {
  IconArrowLeft,
  IconBookmark,
  IconCalendar,
  IconClock,
  IconSparkles,
} from "../components/Icons.ts";
import { t, type AppLocale } from "../i18n.ts";
import {
  RefreshSavedEventsCommand,
  SavedEventsQuery,
} from "../services/AuthClient.ts";

export const SavedPageProps = Schema.Struct({
  user: Schema.NullOr(SessionUserSchema),
  locale: Schema.Literals(["es", "en"]),
});

const SavedPageMessage = UiSchema.TaggedEnum({
  SelectedTab: { tab: Schema.Literals(["upcoming", "past"]) },
  RequestedRetry: {},
  ChangedSaveStatus: { eventId: Schema.String, saved: Schema.Boolean },
});

export const SavedPageNoDeps = Html.component({
  name: "SavedPage",
  props: SavedPageProps,
  model: Schema.Struct({
    filter: Schema.Literals(["upcoming", "past"]),
    removedIds: Schema.Array(Schema.String),
  }),
  message: SavedPageMessage,
  queries: {
    saved: {
      query: SavedEventsQuery,
      args: ({ props }) => (props.user ? { userId: props.user.id } : undefined),
    },
  },
}).make({
  init: () => ({ filter: "upcoming" as const, removedIds: [] }),

  update: {
    SelectedTab: ($, { tab }) => $.evolve({ filter: tab }),
    RequestedRetry: ($) =>
      $.evolve({ removedIds: [] }).run(
        RefreshSavedEventsCommand.make({}).pipe(Command.asNoop)
      ),
    ChangedSaveStatus: ($, { eventId, saved }) => {
      const removedIds = saved
        ? $.model.removedIds.filter((id) => id !== eventId)
        : $.model.removedIds.includes(eventId)
          ? $.model.removedIds
          : [...$.model.removedIds, eventId];
      return $.evolve({ removedIds }).run(
        RefreshSavedEventsCommand.make({}).pipe(Command.asNoop)
      );
    },
  },

  head: ({ props }) => [
    Head.title(`${t(props.locale, "saved_title")} | BA Eventos`),
    HtmlHead.meta({ name: "robots", content: "noindex, nofollow" }),
  ],

  view: (h, model) => {
    const props = h.props;
    const locale: AppLocale = props.locale;

    if (!props.user) {
      return h.div
        .class("flex h-full items-center justify-center p-6")
        .children(
          h.div
            .class("max-w-md space-y-4 text-center")
            .children(
              h.h1
                .class("font-display text-2xl font-semibold tracking-tight")
                .children(t(locale, "saved_title")),
              h.p
                .class("text-sm text-muted-foreground")
                .children(t(locale, "saved_empty_desc")),
              h.div
                .class("flex flex-col items-center gap-3 pt-1")
                .children(
                  h.a
                    .attr("href", `/login?redirect=%2Fsaved&lang=${locale}`)
                    .class(
                      "inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground"
                    )
                    .children(t(locale, "saved_sign_in_cta")),
                  h.a
                    .attr("href", `/?lang=${locale}`)
                    .class(
                      "text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    )
                    .children(t(locale, "saved_discover"))
                )
            )
        );
    }

    const result = h.queries.saved;
    const loading = result._tag === "Initial";
    const failed = result._tag === "Failure";
    const rawEvents: ReadonlyArray<RichEventCardItem> = AsyncResult.match(
      result,
      {
        onInitial: () => [],
        onFailure: () => [],
        onSuccess: (s) => s.value as ReadonlyArray<EventWithVenue>,
      }
    );
    const events =
      model.removedIds.length === 0
        ? rawEvents
        : rawEvents.filter((event) => !model.removedIds.includes(event.id));

    const nowMs = Date.now();
    const upcomingEvents = events.filter(
      (event) => new Date(event.starts_at).getTime() >= nowMs
    );
    const pastEvents = events.filter(
      (event) => new Date(event.starts_at).getTime() < nowMs
    );
    const visibleEvents =
      model.filter === "upcoming" ? upcomingEvents : pastEvents;

    return h.div.class("flex h-full flex-col overflow-hidden").children(
      h.div.class("relative border-b border-border/30 px-6 py-6").children(
        h.div.class("mx-auto max-w-4xl").children(
          h.a
            .attr("href", "/")
            .class(
              "mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
            )
            .children(IconArrowLeft(h, "h-4 w-4"), t(locale, "saved_back")),
          h.div.class("flex items-start justify-between").children(
            h.div.children(
              h.div
                .class("mb-2 flex items-center gap-3")
                .children(
                  h.div
                    .class(
                      "rounded-lg border border-primary/20 bg-primary/10 p-2"
                    )
                    .children(IconBookmark(h, "h-5 w-5 text-primary")),
                  h.h1
                    .class("font-display text-2xl font-semibold tracking-tight")
                    .children(t(locale, "saved_title"))
                ),
              h.p.class("text-sm text-muted-foreground").children(
                events.length === 0
                  ? t(locale, "saved_none")
                  : events.length === 1
                    ? t(locale, "saved_count", { count: events.length })
                    : t(locale, "saved_count_plural", {
                        count: events.length,
                      })
              )
            )
          ),
          events.length > 0 &&
            h.div
              .class(
                "mt-6 flex w-fit gap-1 rounded-lg border border-border/30 bg-card/30 p-1"
              )
              .children(
                h.button
                  .attrs({
                    type: "button",
                    "aria-pressed":
                      model.filter === "upcoming" ? "true" : "false",
                  })
                  .class(
                    `flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-all duration-200 ${
                      model.filter === "upcoming"
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`
                  )
                  .on(
                    "click",
                    SavedPageMessage.SelectedTab({ tab: "upcoming" })
                  )
                  .children(
                    IconCalendar(h, "h-4 w-4"),
                    t(locale, "saved_upcoming"),
                    upcomingEvents.length > 0 &&
                      h.span
                        .class(
                          "ml-1 rounded bg-primary/20 px-1.5 py-0.5 text-xs text-primary"
                        )
                        .children(String(upcomingEvents.length))
                  ),
                h.button
                  .attrs({
                    type: "button",
                    "aria-pressed": model.filter === "past" ? "true" : "false",
                  })
                  .class(
                    `flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-all duration-200 ${
                      model.filter === "past"
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`
                  )
                  .on("click", SavedPageMessage.SelectedTab({ tab: "past" }))
                  .children(
                    IconClock(h, "h-4 w-4"),
                    t(locale, "saved_past"),
                    pastEvents.length > 0 &&
                      h.span
                        .class(
                          "ml-1 rounded bg-muted-foreground/20 px-1.5 py-0.5 text-xs text-muted-foreground"
                        )
                        .children(String(pastEvents.length))
                  )
              )
        )
      ),
      h.div.class("relative flex-1 overflow-auto px-6 py-6").children(
        h.div.class("mx-auto max-w-4xl").children(
          loading
            ? h.div
                .attr("role", "status")
                .class("flex flex-col items-center justify-center py-20")
                .children(
                  h.div.class(
                    "mb-4 h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent"
                  ),
                  h.p
                    .class("text-sm text-muted-foreground")
                    .children(t(locale, "saved_loading"))
                )
            : failed
              ? h.div
                  .attr("role", "alert")
                  .class("py-16 text-center")
                  .children(
                    h.p.children(t(locale, "saved_load_error")),
                    h.button
                      .attr("type", "button")
                      .class(
                        "mt-4 inline-flex min-h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground"
                      )
                      .on("click", SavedPageMessage.RequestedRetry())
                      .children(t(locale, "chat_retry"))
                  )
              : events.length === 0
                ? h.div
                    .class("relative py-20 text-center")
                    .children(
                      h.div
                        .class(
                          "mb-6 inline-flex h-20 w-20 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10"
                        )
                        .children(IconBookmark(h, "h-10 w-10 text-primary/80")),
                      h.h2
                        .class("font-display mb-3 text-2xl font-semibold")
                        .children(t(locale, "saved_empty_title")),
                      h.p
                        .class(
                          "mx-auto mb-6 max-w-sm text-sm text-muted-foreground"
                        )
                        .children(t(locale, "saved_empty_desc")),
                      h.a
                        .attr("href", "/")
                        .class(
                          "inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                        )
                        .children(
                          IconSparkles(h, "h-4 w-4"),
                          t(locale, "saved_discover")
                        )
                    )
                : visibleEvents.length === 0
                  ? h.div
                      .class("py-16 text-center")
                      .children(
                        h.div
                          .class(
                            "mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-muted/30"
                          )
                          .children(
                            model.filter === "upcoming"
                              ? IconCalendar(h, "h-8 w-8 text-muted-foreground")
                              : IconClock(h, "h-8 w-8 text-muted-foreground")
                          ),
                        h.h3
                          .class("font-display mb-2 text-lg font-medium")
                          .children(
                            model.filter === "upcoming"
                              ? t(locale, "saved_no_upcoming")
                              : t(locale, "saved_no_past")
                          ),
                        h.p
                          .class(
                            "mx-auto max-w-sm text-sm text-muted-foreground"
                          )
                          .children(
                            model.filter === "upcoming"
                              ? t(locale, "saved_no_upcoming_desc")
                              : t(locale, "saved_no_past_desc")
                          ),
                        model.filter === "upcoming" &&
                          h.a
                            .attr("href", "/")
                            .class(
                              "mt-4 inline-flex min-h-10 items-center rounded-md border border-border px-4 text-sm font-medium text-foreground hover:bg-muted/50"
                            )
                            .children(t(locale, "saved_discover"))
                      )
                  : h.section.class("space-y-3 animate-fade-in-up").children(
                      visibleEvents.map((event, index) =>
                        EventCard(h, {
                          key: `saved-${event.id}`,
                          props: {
                            event,
                            position: index,
                            source: "saved_page",
                            variant: "default",
                            locale,
                            userId: props.user?.id ?? null,
                            inactive: model.filter === "past",
                          },
                          onEmit: {
                            SaveChanged: ({ eventId, saved }) =>
                              SavedPageMessage.ChangedSaveStatus({
                                eventId,
                                saved,
                              }),
                          },
                        })
                      )
                    )
        )
      )
    );
  },
});

export const SavedPage = SavedPageNoDeps.pipe(
  Component.provide([SavedEventsQuery.layer, RefreshSavedEventsCommand.layer])
);
