import { Command, Component, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { ReportIssueTypeSchema } from "../api/BaEventosApi.ts";
import { t, type AppLocale } from "../i18n.ts";
import {
  ReportEventIssueCommand,
  ReportEventIssueResult,
} from "../services/CatalogFeed.ts";
import { IconCheck, IconFlag } from "./Icons.ts";

export const ReportEventIssueProps = Schema.Struct({
  eventId: Schema.String,
  locale: Schema.Literals(["es", "en"]),
});

const ReportPhaseSchema = Schema.Literals([
  "collapsed",
  "open",
  "submitting",
  "submitted",
]);

const ReportEventIssueMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  SelectedType: { issueType: ReportIssueTypeSchema },
  EditedNote: { note: Schema.String },
  EditedWebsite: { website: Schema.String },
  RequestedSubmit: {},
  CompletedSubmit: { result: ReportEventIssueResult },
});

export const ReportEventIssueNoDeps = Html.component({
  name: "ReportEventIssue",
  props: ReportEventIssueProps,
  model: Schema.Struct({
    phase: ReportPhaseSchema,
    issueType: ReportIssueTypeSchema,
    note: Schema.String,
    website: Schema.String,
    hasError: Schema.Boolean,
  }),
  message: ReportEventIssueMessage,
}).make({
  init: () => ({
    phase: "collapsed",
    issueType: "canceled",
    note: "",
    website: "",
    hasError: false,
  }),

  update: {
    Opened: ($) =>
      $.model.phase === "submitted"
        ? $.model
        : $.evolve({ phase: "open", hasError: false }),

    Closed: ($) =>
      $.model.phase === "submitting" || $.model.phase === "submitted"
        ? $.model
        : $.evolve({ phase: "collapsed", hasError: false }),

    SelectedType: ($, { issueType }) =>
      $.model.phase === "submitting" ? $.model : $.evolve({ issueType }),

    EditedNote: ($, { note }) =>
      $.model.phase === "submitting" ? $.model : $.evolve({ note }),

    EditedWebsite: ($, { website }) =>
      $.model.phase === "submitting" ? $.model : $.evolve({ website }),

    RequestedSubmit: ($) => {
      if ($.model.phase !== "open") return $.model;
      const trimmedNote = $.model.note.trim();
      const website = $.model.website;
      return $.evolve({ phase: "submitting", hasError: false }).run(
        ReportEventIssueCommand.make({
          eventId: $.props.eventId,
          issueType: $.model.issueType,
          locale: $.props.locale,
          ...(trimmedNote ? { note: trimmedNote } : {}),
          ...(website ? { website } : {}),
        }).pipe(
          Command.map((result) =>
            ReportEventIssueMessage.CompletedSubmit({ result })
          )
        )
      );
    },

    CompletedSubmit: ($, { result }) => {
      if (result._tag === "ReportIssueSucceeded") {
        return $.evolve({
          phase: "submitted",
          note: "",
          website: "",
          hasError: false,
        });
      }
      return $.evolve({ phase: "open", hasError: true });
    },
  },

  view: (h, model) => {
    const locale: AppLocale = h.props.locale;
    const isSubmitting = model.phase === "submitting";
    const options = [
      { id: "canceled" as const, label: t(locale, "event_report_canceled") },
      {
        id: "wrong_time" as const,
        label: t(locale, "event_report_wrong_time"),
      },
      {
        id: "wrong_venue" as const,
        label: t(locale, "event_report_wrong_venue"),
      },
      { id: "sold_out" as const, label: t(locale, "event_report_sold_out") },
      { id: "other" as const, label: t(locale, "event_report_other") },
    ];

    return h.div
      .attr("data-section", "report-event-issue")
      .class("mt-6 border-t border-white/10 pt-5")
      .children(
        model.phase === "submitted"
          ? h.p
              .attr("role", "status")
              .class(
                "inline-flex min-h-11 items-center gap-2 text-xs text-primary"
              )
              .children(
                IconCheck(h, "h-3.5 w-3.5 shrink-0"),
                h.span.children(t(locale, "event_report_thanks"))
              )
          : model.phase === "collapsed"
            ? h.button
                .attr("type", "button")
                .class(
                  "inline-flex min-h-11 items-center gap-2 rounded-lg text-xs text-white/60 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                )
                .on("click", ReportEventIssueMessage.Opened())
                .children(
                  IconFlag(h, "h-3.5 w-3.5 shrink-0"),
                  h.span.children(t(locale, "event_report_trigger"))
                )
            : h.form
                .attr("aria-label", t(locale, "event_report_title"))
                .class("rounded-xl border border-border bg-background p-4")
                .on("submit", () => ReportEventIssueMessage.RequestedSubmit(), {
                  preventDefault: true,
                })
                .children(
                  h.p
                    .class("text-xs font-medium text-white")
                    .children(t(locale, "event_report_title")),
                  h.div
                    .attrs({
                      role: "radiogroup",
                      "aria-label": t(locale, "event_report_title"),
                    })
                    .class("mt-3 flex flex-wrap gap-2")
                    .children(
                      options.map((option) => {
                        const selected = model.issueType === option.id;
                        return h.button
                          .key(option.id)
                          .attrs({
                            type: "button",
                            role: "radio",
                            "aria-checked": selected ? "true" : "false",
                          })
                          .class(
                            `min-h-11 rounded-lg border px-3 text-xs transition-colors ${
                              selected
                                ? "border-primary bg-primary/12 text-primary"
                                : "border-border text-white/75 hover:border-white/40 hover:text-white"
                            }`
                          )
                          .on(
                            "click",
                            ReportEventIssueMessage.SelectedType({
                              issueType: option.id,
                            })
                          )
                          .children(option.label);
                      })
                    ),
                  h.div.class("mt-3 space-y-1.5").children(
                    h.div
                      .class("flex items-center justify-between gap-2 text-xs")
                      .children(
                        h.label
                          .attr("for", `event-report-note-${h.props.eventId}`)
                          .class("font-medium text-white/80")
                          .children(t(locale, "event_report_note_label")),
                        h.span
                          .class("font-mono text-white/50")
                          .children(`${model.note.length}/300`)
                      ),
                    h.textarea
                      .attrs({
                        id: `event-report-note-${h.props.eventId}`,
                        maxlength: "300",
                        rows: "2",
                        placeholder: t(locale, "event_report_note_placeholder"),
                      })
                      .prop("value", model.note)
                      .class(
                        "w-full resize-none rounded-lg border border-border bg-black/40 px-3 py-2 text-xs text-white placeholder:text-white/40 focus:border-primary focus:outline-none"
                      )
                      .on("input", (e: { readonly value: string }) =>
                        ReportEventIssueMessage.EditedNote({ note: e.value })
                      )
                  ),
                  h.input
                    .attrs({
                      type: "text",
                      name: "website",
                      tabindex: "-1",
                      autocomplete: "off",
                      "aria-hidden": "true",
                    })
                    .prop("value", model.website)
                    .class("sr-only")
                    .on("input", (e: { readonly value: string }) =>
                      ReportEventIssueMessage.EditedWebsite({
                        website: e.value,
                      })
                    ),
                  model.hasError &&
                    h.p
                      .attr("role", "alert")
                      .class("mt-2 text-xs text-destructive")
                      .children(t(locale, "event_report_error")),
                  h.div
                    .class("mt-3 flex flex-wrap items-center gap-2")
                    .children(
                      Button(h, {
                        props: { disabled: isSubmitting },
                        onPress: ReportEventIssueMessage.RequestedSubmit(),
                      })
                        .class(
                          "min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-60"
                        )
                        .children(
                          isSubmitting
                            ? t(locale, "event_report_sending")
                            : t(locale, "event_report_submit")
                        ),
                      h.button
                        .attr("type", "button")
                        .class(
                          "min-h-11 rounded-lg border border-border px-4 text-xs text-white/75 transition-colors hover:border-white/40 hover:text-white"
                        )
                        .on("click", ReportEventIssueMessage.Closed())
                        .children(t(locale, "event_report_cancel"))
                    )
                )
      );
  },
});

export const ReportEventIssue = ReportEventIssueNoDeps.pipe(
  Component.provide(ReportEventIssueCommand.layer)
);
