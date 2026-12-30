import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { getSampleNewsletterItems } from "#features/newsletter/lib/email-template.ts";
import { normalizeNewsletterEmail } from "#shared/contracts/newsletter.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";

import { TrackAnalytics } from "../services/BrowserEffects.ts";
import {
  SubscribeNewsletterCommand,
  SubscribeNewsletterResult,
} from "../services/CatalogFeed.ts";
import { baButtonClasses } from "./BaButton.ts";
import { formInputClasses } from "./FormField.ts";
import { IconCheck, IconMail } from "./Icons.ts";
import { PageShell } from "./PageShell.ts";

export const NewsletterSignupBoxProps = Schema.Struct({
  locale: Schema.Literals(["es", "en"]),
  signupPath: Schema.String,
  signupBarrio: Schema.optional(Schema.NullOr(Schema.String)),
  variant: Schema.optional(Schema.Literals(["band", "inline"])),
});

const SignupPhaseSchema = Schema.Literals(["idle", "submitting", "submitted"]);

const SignupErrorSchema = Schema.NullOr(
  Schema.Literals(["invalid_email", "rate_limited", "generic"])
);

const NewsletterSignupMessage = UiSchema.TaggedEnum({
  EditedEmail: { value: Schema.String },
  EditedWebsite: { value: Schema.String },
  ToggledSample: {},
  SubmittedForm: {},
  CompletedSubmit: { result: SubscribeNewsletterResult },
});

export const NewsletterSignupBoxNoDeps = Html.component({
  name: "NewsletterSignupBox",
  props: NewsletterSignupBoxProps,
  model: Schema.Struct({
    email: Schema.String,
    submittedEmail: Schema.String,
    website: Schema.String,
    phase: SignupPhaseSchema,
    error: SignupErrorSchema,
    sampleOpen: Schema.Boolean,
  }),
  message: NewsletterSignupMessage,
}).make({
  init: () => ({
    email: "",
    submittedEmail: "",
    website: "",
    phase: "idle",
    error: null,
    sampleOpen: false,
  }),

  update: {
    EditedEmail: ($, { value }) =>
      $.model.phase === "submitting"
        ? $.model
        : $.evolve({ email: value, error: null }),

    EditedWebsite: ($, { value }) =>
      $.model.phase === "submitting" ? $.model : $.evolve({ website: value }),

    ToggledSample: ($) => $.evolve({ sampleOpen: (open) => !open }),

    SubmittedForm: ($) => {
      if ($.model.phase !== "idle") return $.model;
      const normalized = normalizeNewsletterEmail($.model.email);
      if (!normalized) {
        return $.evolve({ error: "invalid_email" });
      }
      const signupBarrio = $.props.signupBarrio ?? null;
      return $.evolve({
        phase: "submitting",
        submittedEmail: normalized,
        error: null,
      }).run(
        SubscribeNewsletterCommand.make({
          email: normalized,
          locale: $.props.locale,
          signupPath: $.props.signupPath,
          signupBarrio,
          ...($.model.website ? { website: $.model.website } : {}),
        }).pipe(
          Command.map((result) =>
            NewsletterSignupMessage.CompletedSubmit({ result })
          )
        )
      );
    },

    CompletedSubmit: ($, { result }) => {
      if (result._tag === "NewsletterSubscribed") {
        const isHoneypot = $.model.website.trim().length > 0;
        const next = $.evolve({
          phase: "submitted",
          email: "",
          website: "",
          error: null,
        });
        return isHoneypot
          ? next
          : next.run(
              TrackAnalytics.make({
                event: "newsletter:signup_submitted",
                props: {
                  signup_path: $.props.signupPath,
                  ...($.props.signupBarrio
                    ? { signup_barrio: $.props.signupBarrio }
                    : {}),
                },
              })
            );
      }
      const error =
        result.message === "rate_limited"
          ? "rate_limited"
          : result.message === "invalid_email"
            ? "invalid_email"
            : "generic";
      return $.evolve({ phase: "idle", error });
    },
  },

  view: (h, model) => {
    const locale = h.props.locale;
    const copy = getSurfaceCopy(locale).newsletter.signup;
    const isBand = (h.props.variant ?? "band") === "band";
    const isSubmitting = model.phase === "submitting";
    const sampleItems = getSampleNewsletterItems(locale);

    const errorMessage =
      model.error === "invalid_email"
        ? copy.invalidEmail
        : model.error === "rate_limited"
          ? copy.rateLimited
          : model.error === "generic"
            ? copy.genericError
            : null;

    const card = h.div
      .class(
        "rounded-2xl border border-border-subtle bg-surface-subtle p-5 sm:p-6"
      )
      .children(
        model.phase === "submitted"
          ? h.div
              .attrs({ role: "status", "data-newsletter-state": "submitted" })
              .class("flex items-start gap-3")
              .children(
                h.span
                  .class(
                    "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary"
                  )
                  .children(IconCheck(h, "size-4")),
                h.div
                  .class("space-y-1")
                  .children(
                    h.h2
                      .class("text-lg font-semibold text-foreground")
                      .children(copy.successTitle),
                    h.p
                      .class(
                        "ph-mask ph-no-capture text-sm text-foreground-secondary"
                      )
                      .children(copy.successBody(model.submittedEmail))
                  )
              )
          : h.div.class("space-y-4").children(
              h.div
                .class(
                  "flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
                )
                .children(
                  h.div
                    .class("max-w-xl space-y-1")
                    .children(
                      h.div
                        .class(
                          "inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-primary uppercase"
                        )
                        .children(
                          IconMail(h, "size-3.5 shrink-0"),
                          h.span.children("Newsletter")
                        ),
                      h.h2
                        .class("text-lg font-semibold text-foreground")
                        .children(copy.heading),
                      h.p
                        .class("text-sm text-foreground-secondary")
                        .children(copy.subtitle)
                    ),
                  h.form
                    .attrs({
                      method: "post",
                      action: "/api/newsletter/subscribe",
                      novalidate: "",
                      "data-newsletter-form": "true",
                    })
                    .class(
                      "flex w-full flex-col gap-1.5 lg:w-auto lg:min-w-[24rem]"
                    )
                    .on(
                      "submit",
                      () => NewsletterSignupMessage.SubmittedForm(),
                      { preventDefault: true }
                    )
                    .children(
                      h.label
                        .class("text-xs font-medium text-foreground-secondary")
                        .attr("for", `newsletter-email-${h.props.signupPath}`)
                        .children(copy.emailLabel),
                      h.div
                        .class(
                          "flex flex-col gap-2.5 sm:flex-row sm:items-center"
                        )
                        .children(
                          h.input
                            .attrs({
                              id: `newsletter-email-${h.props.signupPath}`,
                              type: "email",
                              autocomplete: "email",
                              inputmode: "email",
                              required: "",
                              placeholder: copy.emailPlaceholder,
                            })
                            .attr("disabled", isSubmitting ? "" : undefined)
                            .prop("value", model.email)
                            .class(
                              formInputClasses({
                                class: "min-h-11 flex-1 rounded-full px-4 py-0",
                              })
                            )
                            .on("input", (event: { readonly value: string }) =>
                              NewsletterSignupMessage.EditedEmail({
                                value: event.value,
                              })
                            ),
                          h.input
                            .attrs({
                              type: "text",
                              tabindex: "-1",
                              autocomplete: "off",
                              "aria-hidden": "true",
                            })
                            .prop("value", model.website)
                            .class("hidden")
                            .on("input", (event: { readonly value: string }) =>
                              NewsletterSignupMessage.EditedWebsite({
                                value: event.value,
                              })
                            ),
                          h.button
                            .attr("type", "submit")
                            .attr("disabled", isSubmitting ? "" : undefined)
                            .class(
                              baButtonClasses({
                                variant: "primary",
                                size: "pill",
                                class:
                                  "cursor-pointer px-5 disabled:opacity-60",
                              })
                            )
                            .children(
                              isSubmitting
                                ? copy.submittingButton
                                : copy.submitButton
                            )
                        )
                    )
                ),
              errorMessage &&
                h.p
                  .attr("role", "alert")
                  .class("text-sm text-destructive-soft")
                  .children(errorMessage),
              h.div
                .class(
                  "flex flex-wrap items-center justify-between gap-2 text-xs text-ink-subtle"
                )
                .children(
                  h.span.children(copy.reassurance),
                  h.button
                    .attrs({
                      type: "button",
                      "aria-expanded": model.sampleOpen ? "true" : "false",
                      "data-newsletter-sample-toggle": "true",
                    })
                    .class(
                      "cursor-pointer font-medium text-primary underline underline-offset-4 hover:text-primary-bright"
                    )
                    .on("click", () => NewsletterSignupMessage.ToggledSample())
                    .children(
                      model.sampleOpen
                        ? copy.sampleToggleClose
                        : copy.sampleToggleOpen
                    )
                ),
              model.sampleOpen &&
                h.div
                  .attrs({ "data-newsletter-sample": "true" })
                  .class("border-t border-border-subtle pt-5")
                  .children(
                    h.p
                      .class(
                        "text-[11px] font-semibold tracking-wider text-primary uppercase"
                      )
                      .children(copy.sampleEyebrow),
                    h.p
                      .class("mt-1 text-sm font-semibold text-foreground")
                      .children(copy.sampleSubject),
                    h.ul
                      .class("mt-4 divide-y divide-border-subtle")
                      .children(
                        sampleItems.map((item) =>
                          h.li
                            .key(item.title)
                            .class("py-3 first:pt-0 last:pb-0")
                            .children(
                              h.p
                                .class("text-xs font-medium text-ink-subtle")
                                .children(item.meta),
                              h.p
                                .class(
                                  "mt-0.5 text-sm font-semibold text-foreground"
                                )
                                .children(item.title),
                              h.p
                                .class(
                                  "mt-0.5 text-xs text-foreground-secondary"
                                )
                                .children(item.note)
                            )
                        )
                      ),
                    h.p
                      .class(
                        "mt-4 border-t border-border-subtle pt-3 text-xs text-ink-subtle"
                      )
                      .children(copy.sampleFooterNote)
                  )
            )
      );

    if (isBand) {
      return PageShell(h, {
        width: "wide",
        tag: "section",
        attrs: {
          "data-section": "newsletter-signup",
          "aria-label": copy.heading,
        },
        class: "pb-6",
        children: card,
      });
    }

    return h.section
      .attrs({
        "data-section": "newsletter-signup",
        "aria-label": copy.heading,
      })
      .class("mt-10")
      .children(card);
  },
});

export const NewsletterSignupBox = NewsletterSignupBoxNoDeps.pipe(
  Component.provide(SubscribeNewsletterCommand.layer)
);
