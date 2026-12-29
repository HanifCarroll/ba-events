import { Command, Component, UiSchema } from "@effect/ui";
import { Button, Tooltip } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { twMerge } from "tailwind-merge";

import { t, type AppLocale } from "../i18n.ts";
import { TrackAnalytics } from "../services/BrowserEffects.ts";
import {
  EventSavedQuery,
  ToggleSaved,
  ToggleSavedResult,
} from "../services/CatalogFeed.ts";
import { IconHeart } from "./Icons.ts";

export const SaveEventButtonProps = Schema.Struct({
  eventId: Schema.String,
  userId: Schema.NullOr(Schema.String),
  locale: Schema.Literals(["es", "en"]),
  responseId: Schema.optional(Schema.String),
  eventName: Schema.optional(Schema.String),
  initialSaved: Schema.optional(Schema.Boolean),
  size: Schema.optional(Schema.Literals(["sm", "md"])),
  className: Schema.optional(Schema.String),
  showLabel: Schema.optional(Schema.Boolean),
  source: Schema.optional(
    Schema.Literals(["chat", "saved_page", "event_detail"])
  ),
});

export const SaveEventButtonEvents = UiSchema.TaggedEnum({
  SaveChanged: { saved: Schema.Boolean },
});

const SaveEventButtonMessage = UiSchema.TaggedEnum({
  SyncedProps: { props: SaveEventButtonProps },
  RequestedToggle: {},
  CompletedToggle: { result: ToggleSavedResult },
  OpenedTooltip: {},
  ClosedTooltip: {},
});

const SaveEventButtonModel = Schema.Struct({
  overrideSaved: Schema.NullOr(Schema.Boolean),
  isUpdating: Schema.Boolean,
  tooltipOpen: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});

const SaveEventButtonDef = Html.component({
  name: "SaveEventButton",
  props: SaveEventButtonProps,
  model: SaveEventButtonModel,
  message: SaveEventButtonMessage,
  events: SaveEventButtonEvents,
  queries: {
    savedStatus: {
      query: EventSavedQuery,
      args: ({ props }) =>
        props.userId && props.initialSaved === undefined
          ? { eventId: props.eventId, userId: props.userId }
          : undefined,
    },
  },
});

export const SaveEventButtonNoDeps = SaveEventButtonDef.make({
  init: () => ({
    overrideSaved: null,
    isUpdating: false,
    tooltipOpen: false,
    error: null,
  }),

  update: {
    SyncedProps: ($) => $.evolve({ overrideSaved: null, error: null }),

    RequestedToggle: ($) => {
      const userId = $.props.userId;
      if (!userId || $.model.isUpdating) return $.model;
      const querySaved =
        $.queries.savedStatus._tag === "Success"
          ? $.queries.savedStatus.value
          : ($.props.initialSaved ?? false);
      const current = $.model.overrideSaved ?? querySaved;
      const next = !current;

      return $.evolve({
        overrideSaved: next,
        isUpdating: true,
        error: null,
      }).run(
        ToggleSaved.make({
          eventId: $.props.eventId,
          userId,
          saved: next,
        }).pipe(
          Command.map((result) =>
            SaveEventButtonMessage.CompletedToggle({ result })
          )
        )
      );
    },

    CompletedToggle: ($, { result }) => {
      if (result._tag === "SavedToggled") {
        const source = $.props.source ?? "chat";
        return $.evolve({
          overrideSaved: result.saved,
          isUpdating: false,
          error: null,
        })
          .emit(SaveEventButtonEvents.SaveChanged({ saved: result.saved }))
          .run(
            TrackAnalytics.make({
              event: result.saved ? "event:saved" : "event:unsaved",
              props: {
                event_id: $.props.eventId,
                source,
                ...($.props.responseId
                  ? { response_id: $.props.responseId }
                  : {}),
              },
            }),
            Command.make("ba-events/InvalidateEventSaved", { args: {} }, () =>
              Effect.as(EventSavedQuery.invalidate(), Component.noop)
            ).make({})
          );
      }
      return $.evolve({
        overrideSaved: null,
        isUpdating: false,
        error: "save_failed",
      });
    },

    OpenedTooltip: ($) => $.evolve({ tooltipOpen: true }),
    ClosedTooltip: ($) => $.evolve({ tooltipOpen: false }),
  },

  view: (h, model) => {
    const props = h.props;
    const queries = h.queries;
    const locale: AppLocale = props.locale;
    const size = props.size ?? "md";
    const showLabel = props.showLabel ?? false;
    const className = props.className ?? "";

    const iconSize = size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4";
    const buttonSize = showLabel
      ? size === "sm"
        ? "h-7 px-2 text-xs"
        : "h-9 w-full px-3"
      : size === "sm"
        ? "h-7 w-7"
        : "h-9 w-9";

    const querySaved = AsyncResult.match(queries.savedStatus, {
      onInitial: () => props.initialSaved ?? false,
      onFailure: () => props.initialSaved ?? false,
      onSuccess: (s) => s.value,
    });
    const isSaved = model.overrideSaved ?? querySaved;

    if (!props.userId) {
      const signInLabel = t(locale, "event_sign_in_to_save");
      const redirectPath = `/events/${encodeURIComponent(props.eventId)}`;
      const loginHref = `/login?redirect=${encodeURIComponent(redirectPath)}&lang=${locale}`;
      const signInLink = h.a
        .attr("href", loginHref)
        .attr("aria-label", signInLabel)
        .class(
          twMerge(
            "text-muted-foreground hover:bg-primary/10 hover:text-primary inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors",
            buttonSize,
            className
          )
        )
        .children(
          IconHeart(h, iconSize, false),
          showLabel && h.span.children(t(locale, "event_save"))
        );

      if (showLabel) return signInLink;

      return Tooltip(h, {
        props: { open: model.tooltipOpen, side: "top" },
        onEmit: {
          RequestedOpen: () => SaveEventButtonMessage.OpenedTooltip(),
          RequestedClose: () => SaveEventButtonMessage.ClosedTooltip(),
        },
        view: (tooltip) =>
          h.span.class("inline-flex").children(
            tooltip
              .trigger(
                h.a
                  .attr("href", loginHref)
                  .attr("aria-label", signInLabel)
                  .class(
                    twMerge(
                      "text-muted-foreground hover:bg-primary/10 hover:text-primary inline-flex items-center justify-center rounded-md transition-colors",
                      buttonSize,
                      className
                    )
                  )
              )
              .children(IconHeart(h, iconSize, false)),
            tooltip
              .positioner(h.div.class("z-50"))
              .children(
                tooltip
                  .popup(
                    h.div.class(
                      "rounded-md border border-border bg-popover px-2.5 py-1 text-xs text-foreground shadow-md"
                    )
                  )
                  .children(signInLabel)
              )
          ),
      });
    }

    const ariaLabel = isSaved
      ? showLabel
        ? `${t(locale, "event_saved")}: ${t(locale, "event_remove_from_saved")}`
        : t(locale, "event_remove_from_saved")
      : t(locale, "event_save");

    const toggleClasses = twMerge(
      "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-all duration-200",
      buttonSize,
      isSaved
        ? "text-primary hover:bg-primary/10 hover:text-primary/80"
        : "text-muted-foreground hover:bg-primary/10 hover:text-primary",
      model.isUpdating && "opacity-50",
      className
    );

    if (showLabel) {
      return h.div.class("flex flex-col gap-1").children(
        Button(h, {
          props: { disabled: model.isUpdating },
          onPress: SaveEventButtonMessage.RequestedToggle(),
        })
          .attr("aria-label", ariaLabel)
          .attr("aria-pressed", isSaved ? "true" : "false")
          .class(toggleClasses)
          .children(
            IconHeart(
              h,
              `${iconSize} transition-all duration-200 ${isSaved ? "scale-110" : ""}`,
              isSaved
            ),
            h.span.children(
              isSaved ? t(locale, "event_saved") : t(locale, "event_save")
            )
          ),
        model.error &&
          h.p
            .attr("role", "alert")
            .class("text-xs text-destructive")
            .children(t(locale, "event_save_error"))
      );
    }

    return h.span.class("inline-flex flex-col items-end gap-1").children(
      Tooltip(h, {
        props: { open: model.tooltipOpen, side: "top" },
        onEmit: {
          RequestedOpen: () => SaveEventButtonMessage.OpenedTooltip(),
          RequestedClose: () => SaveEventButtonMessage.ClosedTooltip(),
        },
        view: (tooltip) =>
          h.span.class("inline-flex").children(
            tooltip
              .trigger(
                h.button
                  .attr("type", "button")
                  .attr("aria-label", ariaLabel)
                  .attr("aria-pressed", isSaved ? "true" : "false")
                  .attr("disabled", model.isUpdating ? "" : undefined)
                  .class(toggleClasses)
                  .on("click", SaveEventButtonMessage.RequestedToggle())
              )
              .children(
                IconHeart(
                  h,
                  `${iconSize} transition-all duration-200 ${isSaved ? "scale-110" : ""}`,
                  isSaved
                )
              ),
            tooltip
              .positioner(h.div.class("z-50"))
              .children(
                tooltip
                  .popup(
                    h.div.class(
                      "rounded-md border border-border bg-popover px-2.5 py-1 text-xs text-foreground shadow-md"
                    )
                  )
                  .children(
                    isSaved
                      ? t(locale, "event_remove_from_saved")
                      : t(locale, "event_save")
                  )
              )
          ),
      }),
      model.error &&
        h.span
          .attr("role", "alert")
          .class("text-xs text-destructive")
          .children(t(locale, "event_save_error"))
    );
  },
});

export const SaveEventButton = SaveEventButtonNoDeps.pipe(
  Component.provide([EventSavedQuery.layer, ToggleSaved.layer])
);
