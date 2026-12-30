import { Command, Component, Head, UiSchema } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Layer, Schema } from "effect";

import {
  MAX_NEWSLETTER_PREFERRED_BARRIOS,
  MAX_NEWSLETTER_PREFERRED_KINDS,
  NewsletterBarrioSchema,
  NewsletterEventKindSchema,
  type NewsletterBarrio,
  type NewsletterEventKind,
} from "#shared/contracts/newsletter.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";
import { EVENT_KIND_LABELS, EVENT_KINDS } from "#shared/lib/event-kind.ts";

import { IconArrowLeft, IconCheck, IconMail } from "../components/Icons.ts";
import { TrackAnalytics } from "../services/BrowserEffects.ts";
import {
  ConfirmNewsletterCommand,
  ConfirmNewsletterResult,
  UpdateNewsletterPreferencesCommand,
  UpdateNewsletterPreferencesResult,
} from "../services/CatalogFeed.ts";

const FEATURED_BARRIOS: ReadonlyArray<NewsletterBarrio> = [
  "Palermo",
  "Villa Crespo",
  "San Telmo",
  "Chacarita",
  "Almagro",
  "San Nicolás",
  "Balvanera",
  "Recoleta",
  "Belgrano",
  "Caballito",
  "Colegiales",
  "La Boca",
];

export const NewsletterConfirmPageProps = Schema.Struct({
  token: Schema.optional(Schema.String),
  locale: Schema.Literals(["es", "en"]),
});

const ConfirmPhaseSchema = Schema.Literals([
  "ready",
  "loading",
  "confirmed",
  "invalid",
  "error",
]);

const PrefsPhaseSchema = Schema.Literals(["idle", "saving", "saved", "error"]);

const NewsletterConfirmMessage = UiSchema.TaggedEnum({
  RequestedConfirm: {},
  CompletedConfirm: { result: ConfirmNewsletterResult },
  ToggledBarrio: { barrio: NewsletterBarrioSchema },
  ToggledKind: { kind: NewsletterEventKindSchema },
  ToggledFree: {},
  RequestedSavePrefs: {},
  CompletedSavePrefs: { result: UpdateNewsletterPreferencesResult },
});

export const NewsletterConfirmPageNoDeps = Html.component({
  name: "NewsletterConfirmPage",
  props: NewsletterConfirmPageProps,
  model: Schema.Struct({
    phase: ConfirmPhaseSchema,
    confirmedLocale: Schema.NullOr(Schema.Literals(["es", "en"])),
    prefsToken: Schema.NullOr(Schema.String),
    barrios: Schema.Array(NewsletterBarrioSchema),
    kinds: Schema.Array(NewsletterEventKindSchema),
    preferFree: Schema.Boolean,
    prefsPhase: PrefsPhaseSchema,
  }),
  message: NewsletterConfirmMessage,
}).make({
  init: ({ props }) => {
    const token = props.token?.trim() ?? "";
    return {
      phase: token.length >= 16 ? "ready" : "invalid",
      confirmedLocale: null,
      prefsToken: null,
      barrios: [],
      kinds: [],
      preferFree: false,
      prefsPhase: "idle",
    };
  },

  update: {
    RequestedConfirm: ($) => {
      const token = $.props.token?.trim() ?? "";
      if (token.length < 16 || $.model.phase === "loading") {
        return $.model;
      }
      return $.evolve({ phase: "loading" }).run(
        ConfirmNewsletterCommand.make({ token }).pipe(
          Command.map((result) =>
            NewsletterConfirmMessage.CompletedConfirm({ result })
          )
        )
      );
    },

    CompletedConfirm: ($, { result }) => {
      if (result._tag === "NewsletterConfirmed") {
        return $.evolve({
          phase: "confirmed",
          confirmedLocale: result.locale,
          prefsToken: result.prefsToken,
          barrios: [...result.preferences.barrios],
          kinds: [...result.preferences.kinds],
          preferFree: result.preferences.preferFree,
          prefsPhase: "idle",
        }).run(TrackAnalytics.make({ event: "newsletter:confirmed" }));
      }
      if (result.message === "temporary_error") {
        return $.evolve({ phase: "error" });
      }
      return $.evolve({ phase: "invalid" });
    },

    ToggledBarrio: ($, { barrio }) => {
      if ($.model.prefsPhase === "saving") return $.model;
      const exists = $.model.barrios.includes(barrio);
      if (exists) {
        return $.evolve({
          barrios: $.model.barrios.filter((b) => b !== barrio),
          prefsPhase: "idle",
        });
      }
      if ($.model.barrios.length >= MAX_NEWSLETTER_PREFERRED_BARRIOS) {
        return $.model;
      }
      return $.evolve({
        barrios: [...$.model.barrios, barrio],
        prefsPhase: "idle",
      });
    },

    ToggledKind: ($, { kind }) => {
      if ($.model.prefsPhase === "saving") return $.model;
      const exists = $.model.kinds.includes(kind);
      if (exists) {
        return $.evolve({
          kinds: $.model.kinds.filter((k) => k !== kind),
          prefsPhase: "idle",
        });
      }
      if ($.model.kinds.length >= MAX_NEWSLETTER_PREFERRED_KINDS) {
        return $.model;
      }
      return $.evolve({
        kinds: [...$.model.kinds, kind],
        prefsPhase: "idle",
      });
    },

    ToggledFree: ($) =>
      $.model.prefsPhase === "saving"
        ? $.model
        : $.evolve({
            preferFree: (prev) => !prev,
            prefsPhase: "idle",
          }),

    RequestedSavePrefs: ($) => {
      if (!$.model.prefsToken || $.model.prefsPhase === "saving") {
        return $.model;
      }
      return $.evolve({ prefsPhase: "saving" }).run(
        UpdateNewsletterPreferencesCommand.make({
          prefsToken: $.model.prefsToken,
          barrios: $.model.barrios,
          kinds: $.model.kinds,
          preferFree: $.model.preferFree,
        }).pipe(
          Command.map((result) =>
            NewsletterConfirmMessage.CompletedSavePrefs({ result })
          )
        )
      );
    },

    CompletedSavePrefs: ($, { result }) => {
      if (result._tag === "NewsletterPreferencesSaved") {
        return $.evolve({
          barrios: [...result.preferences.barrios],
          kinds: [...result.preferences.kinds],
          preferFree: result.preferences.preferFree,
          prefsPhase: "saved",
        });
      }
      return $.evolve({ prefsPhase: "error" });
    },
  },

  head: ({ props, model }) => {
    const locale = model.confirmedLocale ?? props.locale;
    const copy = getSurfaceCopy(locale).newsletter.confirm;
    return [
      Head.title(copy.pageTitle),
      HtmlHead.meta({ name: "robots", content: "noindex, nofollow" }),
    ];
  },

  view: (h, model) => {
    const locale = model.confirmedLocale ?? h.props.locale;
    const copy = getSurfaceCopy(locale).newsletter.confirm;
    const agendaHref =
      locale === "es"
        ? "/agenda/fin-de-semana"
        : "/en/things-to-do-this-weekend";

    return h.div.class("h-full overflow-auto px-5 py-10 sm:px-8").children(
      h.div.class("mx-auto max-w-2xl space-y-6 pb-12").children(
        h.a
          .attr("href", agendaHref)
          .class(
            "inline-flex items-center gap-2 text-sm text-ink-subtle transition-colors hover:text-foreground"
          )
          .children(IconArrowLeft(h, "h-4 w-4"), copy.backToAgenda),
        model.phase === "ready" &&
          h.section
            .attrs({ "data-newsletter-confirm": "ready" })
            .class("rounded-2xl border border-border bg-card p-6 sm:p-8")
            .children(
              h.div
                .class("flex items-center gap-3")
                .children(
                  IconMail(h, "size-5 text-primary"),
                  h.h1
                    .class(
                      "font-display text-2xl font-semibold text-foreground"
                    )
                    .children(copy.readyTitle)
                ),
              h.p
                .class("mt-3 text-sm leading-6 text-foreground-secondary")
                .children(copy.readyBody),
              h.button
                .attr("type", "button")
                .attr("data-newsletter-confirm-button", "true")
                .class(
                  "mt-6 inline-flex min-h-11 cursor-pointer items-center rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                )
                .on("click", () => NewsletterConfirmMessage.RequestedConfirm())
                .children(copy.confirmButton)
            ),
        model.phase === "loading" &&
          h.section
            .attrs({ "data-newsletter-confirm": "loading" })
            .class("rounded-2xl border border-border bg-card p-6 sm:p-8")
            .children(
              h.div
                .class("flex items-center gap-3")
                .children(
                  IconMail(h, "size-5 text-primary"),
                  h.h1
                    .class(
                      "font-display text-2xl font-semibold text-foreground"
                    )
                    .children(copy.loadingTitle)
                ),
              h.p
                .class("mt-3 text-sm leading-6 text-foreground-secondary")
                .children(copy.loadingBody)
            ),
        model.phase === "error" &&
          h.section
            .attrs({ "data-newsletter-confirm": "error" })
            .class("rounded-2xl border border-border bg-card p-6 sm:p-8")
            .children(
              h.h1
                .class("font-display text-2xl font-semibold text-foreground")
                .children(copy.errorTitle),
              h.p
                .class("mt-3 text-sm leading-6 text-foreground-secondary")
                .children(copy.errorBody),
              h.button
                .attr("type", "button")
                .class(
                  "mt-6 inline-flex min-h-11 cursor-pointer items-center rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                )
                .on("click", () => NewsletterConfirmMessage.RequestedConfirm())
                .children(copy.retryButton)
            ),
        model.phase === "invalid" &&
          h.section
            .attrs({ "data-newsletter-confirm": "invalid" })
            .class("rounded-2xl border border-border bg-card p-6 sm:p-8")
            .children(
              h.h1
                .class("font-display text-2xl font-semibold text-foreground")
                .children(copy.invalidTitle),
              h.p
                .class("mt-3 text-sm leading-6 text-foreground-secondary")
                .children(copy.invalidBody),
              h.a
                .attr("href", agendaHref)
                .class(
                  "mt-6 inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                )
                .children(copy.backToAgenda)
            ),
        model.phase === "confirmed" &&
          h.div
            .attrs({ "data-newsletter-confirm": "confirmed" })
            .class("space-y-6")
            .children(
              h.section
                .class("rounded-2xl border border-border bg-card p-6 sm:p-8")
                .children(
                  h.div
                    .class("flex items-start gap-3")
                    .children(
                      h.span
                        .class(
                          "mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary"
                        )
                        .children(IconCheck(h, "size-5")),
                      h.div
                        .class("space-y-2")
                        .children(
                          h.h1
                            .class(
                              "font-display text-2xl font-semibold text-foreground"
                            )
                            .children(copy.confirmedTitle),
                          h.p
                            .class(
                              "text-sm leading-6 text-foreground-secondary"
                            )
                            .children(copy.confirmedBody)
                        )
                    )
                ),
              model.prefsToken &&
                h.section
                  .attrs({ "data-newsletter-prefs": "true" })
                  .class(
                    "rounded-2xl border border-border-subtle bg-surface-subtle p-6 sm:p-8"
                  )
                  .children(
                    h.h2
                      .class("text-lg font-semibold text-foreground")
                      .children(copy.prefsHeading),
                    h.p
                      .class("mt-1.5 text-sm leading-6 text-ink-subtle")
                      .children(copy.prefsBody),
                    h.div.class("mt-6 space-y-5").children(
                      h.div.children(
                        h.div
                          .class(
                            "mb-2.5 flex items-center justify-between gap-2 text-xs font-semibold tracking-wide text-foreground-secondary uppercase"
                          )
                          .children(
                            h.span.children(copy.barriosLabel),
                            h.span
                              .class("font-mono text-ink-subtle")
                              .children(
                                `${model.barrios.length}/${MAX_NEWSLETTER_PREFERRED_BARRIOS}`
                              )
                          ),
                        h.div.class("flex flex-wrap gap-2").children(
                          FEATURED_BARRIOS.map((barrio) => {
                            const selected = model.barrios.includes(barrio);
                            const atCap =
                              !selected &&
                              model.barrios.length >=
                                MAX_NEWSLETTER_PREFERRED_BARRIOS;
                            return h.button
                              .key(barrio)
                              .attrs({
                                type: "button",
                                "aria-pressed": selected ? "true" : "false",
                              })
                              .attr("disabled", atCap ? "" : undefined)
                              .class(
                                selected
                                  ? "min-h-9 cursor-pointer rounded-full border border-primary bg-primary-tint px-3.5 text-xs font-semibold text-primary"
                                  : atCap
                                    ? "min-h-9 cursor-not-allowed rounded-full border border-border bg-surface-recessed px-3.5 text-xs font-medium text-foreground-secondary opacity-50"
                                    : "min-h-9 cursor-pointer rounded-full border border-border bg-surface-recessed px-3.5 text-xs font-medium text-foreground-secondary hover:border-input"
                              )
                              .on("click", () =>
                                NewsletterConfirmMessage.ToggledBarrio({
                                  barrio,
                                })
                              )
                              .children(barrio);
                          })
                        )
                      ),
                      h.div.children(
                        h.div
                          .class(
                            "mb-2.5 flex items-center justify-between gap-2 text-xs font-semibold tracking-wide text-foreground-secondary uppercase"
                          )
                          .children(
                            h.span.children(copy.kindsLabel),
                            h.span
                              .class("font-mono text-ink-subtle")
                              .children(
                                `${model.kinds.length}/${MAX_NEWSLETTER_PREFERRED_KINDS}`
                              )
                          ),
                        h.div.class("flex flex-wrap gap-2").children(
                          EVENT_KINDS.map((kind) => {
                            const selected = model.kinds.includes(kind);
                            const atCap =
                              !selected &&
                              model.kinds.length >=
                                MAX_NEWSLETTER_PREFERRED_KINDS;
                            const label = EVENT_KIND_LABELS[kind][locale];
                            return h.button
                              .key(kind)
                              .attrs({
                                type: "button",
                                "aria-pressed": selected ? "true" : "false",
                              })
                              .attr("disabled", atCap ? "" : undefined)
                              .class(
                                selected
                                  ? "min-h-9 cursor-pointer rounded-full border border-primary bg-primary-tint px-3.5 text-xs font-semibold text-primary"
                                  : atCap
                                    ? "min-h-9 cursor-not-allowed rounded-full border border-border bg-surface-recessed px-3.5 text-xs font-medium text-foreground-secondary opacity-50"
                                    : "min-h-9 cursor-pointer rounded-full border border-border bg-surface-recessed px-3.5 text-xs font-medium text-foreground-secondary hover:border-input"
                              )
                              .on("click", () =>
                                NewsletterConfirmMessage.ToggledKind({
                                  kind: kind as NewsletterEventKind,
                                })
                              )
                              .children(label);
                          })
                        )
                      ),
                      h.label
                        .class(
                          "inline-flex cursor-pointer items-center gap-2.5 text-sm text-foreground-soft"
                        )
                        .children(
                          h.input
                            .attrs({ type: "checkbox" })
                            .prop("checked", model.preferFree)
                            .class("size-4 accent-primary")
                            .on("change", () =>
                              NewsletterConfirmMessage.ToggledFree()
                            ),
                          h.span.children(copy.freeLabel)
                        ),
                      h.div
                        .class("flex flex-wrap items-center gap-3 pt-1")
                        .children(
                          h.button
                            .attr("type", "button")
                            .attr(
                              "disabled",
                              model.prefsPhase === "saving" ? "" : undefined
                            )
                            .class(
                              "inline-flex min-h-11 cursor-pointer items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
                            )
                            .on("click", () =>
                              NewsletterConfirmMessage.RequestedSavePrefs()
                            )
                            .children(
                              model.prefsPhase === "saving"
                                ? copy.savingPrefsButton
                                : copy.savePrefsButton
                            ),
                          model.prefsPhase === "saved" &&
                            h.span
                              .attr("role", "status")
                              .class("text-sm font-medium text-primary")
                              .children(copy.savedPrefsNotice),
                          model.prefsPhase === "error" &&
                            h.span
                              .attr("role", "alert")
                              .class("text-sm text-destructive-soft")
                              .children(copy.prefsError)
                        )
                    )
                  ),
              h.div
                .class("pt-1")
                .children(
                  h.a
                    .attr("href", agendaHref)
                    .class(
                      "inline-flex min-h-11 items-center rounded-full border border-border bg-card px-5 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary"
                    )
                    .children(copy.backToAgenda)
                )
            )
      )
    );
  },
});

export const NewsletterConfirmPage = NewsletterConfirmPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ConfirmNewsletterCommand.layer,
      UpdateNewsletterPreferencesCommand.layer
    )
  )
);
