import { Command, Component, Head, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";

import { IconCheck, IconMail, IconSparkles } from "../components/Icons.ts";
import { t, type AppLocale } from "../i18n.ts";
import {
  AuthCommandResult,
  type AuthErrorCode,
  SendMagicLinkCommand,
  SignInWithGoogleCommand,
} from "../services/AuthClient.ts";

const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

const loginErrorMessage = (locale: AppLocale, code: AuthErrorCode): string => {
  switch (code) {
    case "invalid_email":
      return t(locale, "login_email_invalid");
    case "rate_limited":
      return t(locale, "auth_error_rate_limited");
    case "google_failed":
      return t(locale, "auth_error_google");
    case "magic_link_failed":
    case "display_name_failed":
    case "delete_failed":
    case "sign_out_failed":
    case "saved_load_failed":
      return t(locale, "auth_error_magic_link_send");
  }
};

export const LoginPageProps = Schema.Struct({
  locale: Schema.Literals(["es", "en"]),
  redirectTo: Schema.optional(Schema.String),
});

const LoginPhaseSchema = Schema.Union([
  Schema.TaggedStruct("Editing", {
    email: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("SendingLink", {
    email: Schema.String,
  }),
  Schema.TaggedStruct("GoogleRedirect", {
    email: Schema.String,
  }),
  Schema.TaggedStruct("LinkSent", {
    email: Schema.String,
  }),
]);

export const LoginPageMessage = UiSchema.TaggedEnum({
  EditedEmail: { email: Schema.String },
  ClickedGoogle: {},
  SubmittedMagicLink: {},
  CompletedMagicLink: { result: AuthCommandResult },
  CompletedGoogle: { result: AuthCommandResult },
  ClickedReset: {},
});

export const LoginPageNoDeps = Html.component({
  name: "LoginPage",
  props: LoginPageProps,
  model: Schema.Struct({
    phase: LoginPhaseSchema,
  }),
  message: LoginPageMessage,
}).make({
  init: () => ({
    phase: { _tag: "Editing" as const, email: "", error: null },
  }),

  update: {
    EditedEmail: ($, { email }) => {
      if ($.model.phase._tag !== "Editing") return $.model;
      return $.evolve({
        phase: { _tag: "Editing" as const, email, error: null },
      });
    },

    ClickedGoogle: ($) => {
      if ($.model.phase._tag !== "Editing") return $.model;
      const email = $.model.phase.email;
      return $.evolve({
        phase: { _tag: "GoogleRedirect" as const, email },
      }).run(
        SignInWithGoogleCommand.make(
          $.props.redirectTo ? { redirectTo: $.props.redirectTo } : {}
        ).pipe(
          Command.map((result) => LoginPageMessage.CompletedGoogle({ result }))
        )
      );
    },

    CompletedGoogle: ($, { result }) => {
      if ($.model.phase._tag !== "GoogleRedirect") return $.model;
      if (result._tag === "AuthSucceeded") return $.model;
      return $.evolve({
        phase: {
          _tag: "Editing" as const,
          email: $.model.phase.email,
          error: loginErrorMessage($.props.locale, result.code),
        },
      });
    },

    SubmittedMagicLink: ($) => {
      if ($.model.phase._tag !== "Editing") return $.model;
      const email = $.model.phase.email.trim();
      if (!EMAIL_RE.test(email)) {
        return $.evolve({
          phase: {
            _tag: "Editing" as const,
            email: $.model.phase.email,
            error: t($.props.locale, "login_email_invalid"),
          },
        });
      }
      return $.evolve({
        phase: { _tag: "SendingLink" as const, email },
      }).run(
        SendMagicLinkCommand.make({
          email,
          locale: $.props.locale,
          ...($.props.redirectTo ? { redirectTo: $.props.redirectTo } : {}),
        }).pipe(
          Command.map((result) =>
            LoginPageMessage.CompletedMagicLink({ result })
          )
        )
      );
    },

    CompletedMagicLink: ($, { result }) => {
      if ($.model.phase._tag !== "SendingLink") return $.model;
      if (result._tag === "AuthSucceeded") {
        return $.evolve({
          phase: { _tag: "LinkSent" as const, email: $.model.phase.email },
        });
      }
      return $.evolve({
        phase: {
          _tag: "Editing" as const,
          email: $.model.phase.email,
          error: loginErrorMessage($.props.locale, result.code),
        },
      });
    },

    ClickedReset: ($) =>
      $.evolve({
        phase: { _tag: "Editing" as const, email: "", error: null },
      }),
  },

  head: ({ props }) => [
    Head.title(`${t(props.locale, "auth_sign_in")} | BA Eventos`),
    HtmlHead.meta({
      name: "robots",
      content: "noindex, nofollow",
    }),
  ],

  view: (h, model) => {
    const locale: AppLocale = h.props.locale;
    const isSubmitting = model.phase._tag === "SendingLink";
    const isGoogleSubmitting = model.phase._tag === "GoogleRedirect";
    const magicLinkSent = model.phase._tag === "LinkSent";
    const error = model.phase._tag === "Editing" ? model.phase.error : null;

    return h.div
      .class("flex h-full items-center justify-center overflow-auto p-6")
      .children(
        h.div.class("relative w-full max-w-md animate-fade-in-up").children(
          h.div
            .class("mb-8 text-center")
            .children(
              h.div
                .class("mb-4 inline-flex items-center gap-2")
                .children(
                  h.div.class("h-8 w-1 rounded-full bg-primary"),
                  h.h1
                    .class("font-display text-3xl font-semibold tracking-tight")
                    .children(t(locale, "login_welcome"))
                ),
              h.p
                .class("text-sm text-muted-foreground")
                .children(t(locale, "login_subtitle"))
            ),
          h.div
            .class(
              "rounded-xl border border-border/50 bg-card/40 p-6 shadow-xl shadow-black/20 backdrop-blur-sm"
            )
            .children(
              Button(h, {
                props: { disabled: isGoogleSubmitting || isSubmitting },
                onPress: LoginPageMessage.ClickedGoogle(),
              })
                .class(
                  "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border bg-background/50 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted/60 disabled:opacity-50"
                )
                .children(
                  isGoogleSubmitting
                    ? h.div.class(
                        "h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                      )
                    : [
                        h.span
                          .attr("aria-hidden", "true")
                          .class("font-semibold")
                          .children("G"),
                        t(locale, "login_google_submit"),
                      ]
                ),
              h.p
                .class("mt-2 text-center text-xs text-muted-foreground")
                .children(t(locale, "login_google_reassurance")),
              h.div
                .attr("aria-hidden", "true")
                .class(
                  "my-5 flex items-center gap-3 text-xs text-muted-foreground"
                )
                .children(
                  h.div.class("h-px flex-1 bg-border/50"),
                  h.span.children(t(locale, "login_or")),
                  h.div.class("h-px flex-1 bg-border/50")
                ),
              magicLinkSent
                ? h.div.class("py-4 text-center").children(
                    h.div
                      .class(
                        "mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10"
                      )
                      .children(IconCheck(h, "h-6 w-6 text-primary")),
                    h.h3
                      .class("font-display mb-2 text-lg font-medium")
                      .children(t(locale, "login_check_email")),
                    h.p
                      .class(
                        "ph-mask ph-no-capture text-sm text-muted-foreground"
                      )
                      .children(
                        t(locale, "login_magic_sent", {
                          email: model.phase.email,
                        })
                      ),
                    h.button
                      .attr("type", "button")
                      .class(
                        "mt-4 text-sm text-primary transition-colors hover:text-primary/80"
                      )
                      .on("click", LoginPageMessage.ClickedReset())
                      .children(t(locale, "login_send_another"))
                  )
                : h.form
                    .attr("novalidate", "")
                    .class("space-y-4")
                    .on("submit", () => LoginPageMessage.SubmittedMagicLink(), {
                      preventDefault: true,
                    })
                    .children(
                      h.div.class("space-y-2").children(
                        h.label
                          .attr("for", "magic-email")
                          .class("block text-sm text-muted-foreground")
                          .children(t(locale, "login_email")),
                        h.div.class("relative").children(
                          h.span
                            .attr("aria-hidden", "true")
                            .class(
                              "pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                            )
                            .children(IconMail(h, "h-4 w-4")),
                          h.input
                            .attrs({
                              id: "magic-email",
                              type: "email",
                              autocomplete: "email",
                              inputmode: "email",
                              placeholder: t(locale, "login_email_placeholder"),
                              required: "",
                              "aria-label": t(locale, "login_email"),
                            })
                            .prop("value", model.phase.email)
                            .class(
                              "flex h-11 w-full rounded-md border border-input bg-background/50 pr-3 pl-10 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                            )
                            .on("input", (e: { readonly value: string }) =>
                              LoginPageMessage.EditedEmail({ email: e.value })
                            )
                        )
                      ),
                      h.p
                        .class("text-xs text-muted-foreground")
                        .children(t(locale, "login_magic_description")),
                      error &&
                        h.div
                          .attr("role", "alert")
                          .class(
                            "rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive"
                          )
                          .children(error),
                      h.button
                        .attr("type", "submit")
                        .attr(
                          "disabled",
                          isSubmitting || isGoogleSubmitting ? "" : undefined
                        )
                        .class(
                          "inline-flex min-h-11 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
                        )
                        .children(
                          isSubmitting
                            ? h.div.class(
                                "h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                              )
                            : [
                                t(locale, "login_magic_submit"),
                                IconSparkles(h, "ml-2 h-4 w-4"),
                              ]
                        )
                    )
            ),
          h.div.class("mt-6 text-center").children(
            h.a
              .attr("href", locale === "en" ? "/?lang=en" : "/")
              .class(
                "text-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
              )
              .children(t(locale, "login_keep_browsing"))
          ),
          h.div
            .class("mt-6 flex items-center justify-center gap-2")
            .children(
              h.div.class(
                "h-px w-8 bg-gradient-to-r from-transparent via-border to-transparent"
              ),
              h.div.class("h-1.5 w-1.5 rounded-full bg-primary/30"),
              h.div.class(
                "h-px w-8 bg-gradient-to-r from-transparent via-border to-transparent"
              )
            )
        )
      );
  },
});

export const LoginPage = LoginPageNoDeps.pipe(
  Component.provide([SendMagicLinkCommand.layer, SignInWithGoogleCommand.layer])
);
