import { Command, Component, UiSchema } from "@effect/ui";
import { Button, Dialog } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { t, type AppLocale } from "../i18n.ts";
import { TrackAnalytics } from "../services/BrowserEffects.ts";
import {
  SubmitFeedback,
  SubmitFeedbackResult,
} from "../services/CatalogFeed.ts";
import { IconCheckCircle, IconX } from "./Icons.ts";

export const FeedbackDialogProps = Schema.Struct({
  open: Schema.Boolean,
  locale: Schema.Literals(["es", "en"]),
});

export const FeedbackDialogEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
});

const FeedbackPhaseSchema = Schema.Union([
  Schema.TaggedStruct("Editing", {
    message: Schema.String,
    error: Schema.Boolean,
  }),
  Schema.TaggedStruct("Submitting", {
    message: Schema.String,
  }),
  Schema.TaggedStruct("Submitted", {
    message: Schema.String,
  }),
]);

const FeedbackDialogMessage = UiSchema.TaggedEnum({
  SyncedProps: { props: FeedbackDialogProps },
  EditedMessage: { message: Schema.String },
  RequestedSubmit: {},
  CompletedSubmit: { result: SubmitFeedbackResult },
  AutoClosed: {},
  RequestedDismiss: {},
});

const AutoCloseAfterSubmit = Command.make(
  "ba-events/FeedbackAutoClose",
  { args: {} },
  () => Effect.as(Effect.sleep("2 seconds"), FeedbackDialogMessage.AutoClosed())
);

export const FeedbackDialogNoDeps = Html.component({
  name: "FeedbackDialog",
  props: FeedbackDialogProps,
  model: Schema.Struct({
    phase: FeedbackPhaseSchema,
  }),
  message: FeedbackDialogMessage,
  events: FeedbackDialogEvents,
}).make({
  init: () => ({
    phase: { _tag: "Editing", message: "", error: false },
  }),

  update: {
    SyncedProps: ($, { props }) =>
      props.open
        ? $.model
        : { phase: { _tag: "Editing", message: "", error: false } },

    EditedMessage: ($, { message }) => {
      if ($.model.phase._tag === "Submitting") return $.model;
      return { phase: { _tag: "Editing", message, error: false } };
    },

    RequestedSubmit: ($) => {
      if ($.model.phase._tag !== "Editing") return $.model;
      const trimmed = $.model.phase.message.trim();
      if (!trimmed) return $.model;
      return $.set({
        phase: { _tag: "Submitting", message: $.model.phase.message },
      }).run(
        SubmitFeedback.make({ message: $.model.phase.message }).pipe(
          Command.map((result) =>
            FeedbackDialogMessage.CompletedSubmit({ result })
          )
        )
      );
    },

    CompletedSubmit: ($, { result }) => {
      if (result._tag === "FeedbackSucceeded") {
        return $.set({
          phase: { _tag: "Submitted", message: $.model.phase.message },
        }).run(
          TrackAnalytics.make({ event: "feedback:submitted" }),
          AutoCloseAfterSubmit.make({})
        );
      }
      return $.set({
        phase: {
          _tag: "Editing",
          message: $.model.phase.message,
          error: true,
        },
      });
    },

    AutoClosed: ($) =>
      $.set({ phase: { _tag: "Editing", message: "", error: false } }).emit(
        FeedbackDialogEvents.RequestedClose()
      ),

    RequestedDismiss: ($) =>
      $.set({ phase: { _tag: "Editing", message: "", error: false } }).emit(
        FeedbackDialogEvents.RequestedClose()
      ),
  },

  view: (h, model) => {
    const props = h.props;
    const locale: AppLocale = props.locale;
    const isSubmitting = model.phase._tag === "Submitting";
    const isSubmitted = model.phase._tag === "Submitted";
    const hasError = model.phase._tag === "Editing" ? model.phase.error : false;

    return Dialog(h, {
      props: { open: props.open, modal: true },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => FeedbackDialogMessage.RequestedDismiss(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        dialog.portal(h.div)?.children(
          dialog.backdrop(
            h.div.class(
              "fixed inset-0 z-50 bg-black/70 backdrop-blur-xs transition-opacity"
            )
          ),
          dialog
            .viewport(
              h.div.class(
                "fixed inset-0 z-50 flex items-center justify-center p-4"
              )
            )
            .children(
              dialog
                .popup(
                  h.div.class(
                    "relative w-full max-w-md rounded-xl border border-border/50 bg-card p-6 shadow-xl"
                  )
                )
                .children(
                  dialog
                    .close(
                      h.button
                        .attr("type", "button")
                        .attr("aria-label", t(locale, "dialog_close"))
                        .class(
                          "absolute top-4 right-4 inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                        )
                    )
                    .children(IconX(h, "size-4")),
                  isSubmitted
                    ? h.div
                        .class("py-8 text-center")
                        .children(
                          h.div
                            .class(
                              "mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10"
                            )
                            .children(
                              IconCheckCircle(h, "h-6 w-6 text-primary")
                            ),
                          dialog
                            .title(
                              h.h2.class(
                                "font-display mb-2 text-lg font-semibold text-foreground"
                              )
                            )
                            .children(t(locale, "feedback_thanks")),
                          dialog
                            .description(
                              h.p.class("text-sm text-muted-foreground")
                            )
                            .children(t(locale, "feedback_thanks_description"))
                        )
                    : h.div.class("space-y-4").children(
                        h.div
                          .class("space-y-1.5 pr-6")
                          .children(
                            dialog
                              .title(
                                h.h2.class(
                                  "font-display text-lg font-semibold text-foreground"
                                )
                              )
                              .children(t(locale, "feedback_prompt")),
                            dialog
                              .description(
                                h.p.class("text-sm text-muted-foreground")
                              )
                              .children(
                                t(locale, "feedback_description"),
                                " ",
                                t(locale, "feedback_reply_note_prefix"),
                                h.a
                                  .attr("href", "mailto:hola@baeventos.com")
                                  .class(
                                    "text-primary underline underline-offset-4 hover:text-primary/80"
                                  )
                                  .children("hola@baeventos.com"),
                                "."
                              )
                          ),
                        h.div.class("space-y-1.5").children(
                          h.label
                            .attr("for", "feedback-message")
                            .class(
                              "block text-xs font-medium text-muted-foreground"
                            )
                            .children(t(locale, "feedback_label")),
                          h.textarea
                            .attrs({
                              id: "feedback-message",
                              placeholder: t(locale, "feedback_placeholder"),
                              rows: "5",
                            })
                            .attr("disabled", isSubmitting ? "" : undefined)
                            .prop("value", model.phase.message)
                            .class(
                              "min-h-[120px] w-full rounded-md border border-input bg-background/50 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
                            )
                            .on("input", (e: { readonly value: string }) =>
                              FeedbackDialogMessage.EditedMessage({
                                message: e.value,
                              })
                            )
                        ),
                        hasError &&
                          h.p
                            .attr("role", "alert")
                            .class("text-sm text-destructive")
                            .children(t(locale, "feedback_error")),
                        h.div.class("flex justify-end gap-2").children(
                          Button(h, {
                            onPress: FeedbackDialogMessage.RequestedDismiss(),
                          })
                            .class(
                              "inline-flex min-h-10 items-center rounded-md px-4 text-sm font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                            )
                            .children(t(locale, "feedback_cancel")),
                          Button(h, {
                            props: {
                              disabled:
                                !model.phase.message.trim() || isSubmitting,
                            },
                            onPress: FeedbackDialogMessage.RequestedSubmit(),
                          })
                            .class(
                              "inline-flex min-h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                            )
                            .children(
                              isSubmitting
                                ? t(locale, "feedback_sending")
                                : t(locale, "feedback_send")
                            )
                        )
                      )
                )
            )
        ) ?? h.span.class("hidden"),
    });
  },
});

export const FeedbackDialog = FeedbackDialogNoDeps.pipe(
  Component.provide(SubmitFeedback.layer)
);
