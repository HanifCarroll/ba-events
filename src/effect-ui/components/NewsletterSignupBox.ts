/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { getSampleNewsletterItems } from "#features/newsletter/lib/email-template.ts";
import { normalizeNewsletterEmail } from "#shared/contracts/newsletter.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";

import {
  SubscribeNewsletterCommand,
  SubscribeNewsletterResult,
} from "../services/CatalogFeed.ts";
import { IconCheck, IconMail } from "./Icons.ts";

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
    website: Schema.String,
    phase: SignupPhaseSchema,
    error: SignupErrorSchema,
    sampleOpen: Schema.Boolean,
  }),
  message: NewsletterSignupMessage,
}).make({
  init: () => ({
    email: "",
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
      return $.evolve({ phase: "submitting", error: null }).run(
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
        return $.evolve({
          phase: "submitted",
          email: "",
          website: "",
          error: null,
        });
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
      .class("rounded-2xl border border-[#3b3b42] bg-[#19191d] p-5 sm:p-6")
      .children(
        model.phase === "submitted"
          ? h.div
              .attrs({ role: "status", "data-newsletter-state": "submitted" })
              .class("flex items-start gap-3")
              .children(
                h.span
                  .class(
                    "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-[#29320c] text-[#d0ff36]"
                  )
                  .children(IconCheck(h, "size-4")),
                h.div
                  .class("space-y-1")
                  .children(
                    h.h2
                      .class("text-lg font-semibold text-[#f6f6f7]")
                      .children(copy.successTitle),
                    h.p
                      .class("text-sm text-[#d5d5db]")
                      .children(copy.successBody)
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
                          "inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#d0ff36] uppercase"
                        )
                        .children(
                          IconMail(h, "size-3.5 shrink-0"),
                          h.span.children("Newsletter")
                        ),
                      h.h2
                        .class("text-lg font-semibold text-[#f6f6f7]")
                        .children(copy.heading),
                      h.p
                        .class("text-sm text-[#d5d5db]")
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
                      "flex w-full flex-col gap-2.5 sm:flex-row sm:items-center lg:w-auto lg:min-w-[24rem]"
                    )
                    .on(
                      "submit",
                      () => NewsletterSignupMessage.SubmittedForm(),
                      { preventDefault: true }
                    )
                    .children(
                      h.label
                        .class("sr-only")
                        .attr("for", `newsletter-email-${h.props.signupPath}`)
                        .children(copy.emailLabel),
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
                          "min-h-11 w-full flex-1 rounded-full border border-[#3b3b42] bg-[#111114] px-4 text-sm text-[#f6f6f7] placeholder:text-[#8e8e98] focus:border-[#d0ff36] focus:outline-none"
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
                          "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#d0ff36] px-5 text-sm font-semibold text-[#171a0c] transition-colors hover:bg-[#bde62f] disabled:cursor-not-allowed disabled:opacity-60"
                        )
                        .children(
                          isSubmitting
                            ? copy.submittingButton
                            : copy.submitButton
                        )
                    )
                ),
              errorMessage &&
                h.p
                  .attr("role", "alert")
                  .class("text-sm text-[#fda4af]")
                  .children(errorMessage),
              h.div
                .class(
                  "flex flex-wrap items-center justify-between gap-2 text-xs text-[#a1a1aa]"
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
                      "cursor-pointer font-medium text-[#d0ff36] underline underline-offset-4 hover:text-[#e4ff7a]"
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
                  .class(
                    "rounded-xl border border-[#2d2d35] bg-[#121216] p-4 sm:p-5"
                  )
                  .children(
                    h.p
                      .class(
                        "text-[11px] font-semibold tracking-wider text-[#d0ff36] uppercase"
                      )
                      .children(copy.sampleEyebrow),
                    h.p
                      .class("mt-1 text-sm font-semibold text-[#f6f6f7]")
                      .children(copy.sampleSubject),
                    h.ul
                      .class("mt-3 space-y-2.5")
                      .children(
                        sampleItems.map((item) =>
                          h.li
                            .key(item.title)
                            .class(
                              "rounded-lg border border-[#26262e] bg-[#18181d] p-3"
                            )
                            .children(
                              h.p
                                .class("text-xs font-medium text-[#b4b4be]")
                                .children(item.meta),
                              h.p
                                .class(
                                  "mt-0.5 text-sm font-semibold text-[#f6f6f7]"
                                )
                                .children(item.title),
                              h.p
                                .class("mt-0.5 text-xs text-[#d5d5db]")
                                .children(item.note)
                            )
                        )
                      ),
                    h.p
                      .class("mt-3 text-xs text-[#a1a1aa]")
                      .children(copy.sampleFooterNote)
                  )
            )
      );

    if (isBand) {
      return h.section
        .attrs({
          "data-section": "newsletter-signup",
          "aria-label": copy.heading,
        })
        .class("mx-auto max-w-[90rem] px-4 pb-6 sm:px-8 lg:px-12")
        .children(card);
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
