import { Head } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";

import { t, type AppLocale } from "../i18n.ts";

export const AuthCallbackPageProps = Schema.Struct({
  error: Schema.optional(Schema.String),
  locale: Schema.Literals(["es", "en"]),
});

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
    code.includes("access_denied") ||
    code.includes("oauth") ||
    code.includes("google") ||
    code.includes("unable_to_create_user")
  ) {
    return t(locale, "auth_error_google");
  }
  return t(locale, "auth_callback_default_error");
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
              .attr("href", "/login")
              .class(
                "text-sm font-medium text-primary transition-colors hover:text-primary/80"
              )
              .children(t(locale, "auth_callback_return"))
          )
      );
  },
});
