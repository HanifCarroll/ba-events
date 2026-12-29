import { Head } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";

import { t, type AppLocale } from "../i18n.ts";

export const AuthCallbackPageProps = Schema.Struct({
  error: Schema.optional(Schema.String),
  locale: Schema.Literals(["es", "en"]),
});

const MAGIC_LINK_ERROR_CODES = new Set([
  "invalid_token",
  "expired_token",
  "token_expired",
  "new_user_signup_disabled",
]);

const GOOGLE_CALLBACK_ERROR_CODES = new Set([
  "access_denied",
  "state_mismatch",
  "invalid_code",
  "no_code",
  "unable_to_get_user_info",
  "account_not_linked",
  "unable_to_link_account",
  "oauth_account_already_linked",
  "email_not_found",
  "internal_server_error",
  "unable_to_create_user",
  "unable_to_get_session",
  "signup_disabled",
]);

const mapCallbackError = (
  locale: AppLocale,
  rawError: string | undefined
): string => {
  const code = rawError?.trim().toLowerCase() ?? "";
  if (code.includes("email_not_verified")) {
    return t(locale, "auth_error_email_unverified");
  }
  if (code.includes("rate_limit") || code.includes("too_many")) {
    return t(locale, "auth_error_rate_limited");
  }
  if (
    MAGIC_LINK_ERROR_CODES.has(code) ||
    code.includes("token_expired") ||
    code.includes("expired_token") ||
    code.includes("invalid_token")
  ) {
    return t(locale, "auth_callback_default_error");
  }
  if (
    GOOGLE_CALLBACK_ERROR_CODES.has(code) ||
    code.includes("access_denied") ||
    code.includes("oauth") ||
    code.includes("google") ||
    code.includes("state_mismatch") ||
    code.includes("unable_to_create_user")
  ) {
    return t(locale, "auth_error_google");
  }
  return t(locale, "auth_callback_unknown_error");
};

export const AuthCallbackPage = Html.component({
  name: "AuthCallbackPage",
  props: AuthCallbackPageProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  head: ({ props }) => [
    Head.title(t(props.locale, "auth_callback_head_title")),
    HtmlHead.meta({ name: "robots", content: "noindex, nofollow" }),
  ],
  view: (h) => {
    const props = h.props;
    const locale: AppLocale = props.locale;
    const message = mapCallbackError(locale, props.error);

    return h.div
      .class("flex h-full items-center justify-center p-6")
      .children(
        h.div
          .class("text-center")
          .children(
            h.div
              .class(
                "mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10"
              )
              .children(h.span.class("text-xl text-destructive").children("!")),
            h.h1
              .class("font-display mb-2 text-lg font-medium")
              .children(t(locale, "auth_callback_heading")),
            h.p.class("mb-4 text-sm text-muted-foreground").children(message),
            h.a
              .attr("href", `/login?lang=${locale}`)
              .class(
                "text-sm font-medium text-primary transition-colors hover:text-primary/80"
              )
              .children(t(locale, "auth_callback_return"))
          )
      );
  },
});
