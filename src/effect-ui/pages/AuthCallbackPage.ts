/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Head } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";

import { t, type AppLocale } from "../i18n.ts";

export const AuthCallbackPageProps = Schema.Struct({
  error: Schema.optional(Schema.String),
  locale: Schema.Literals(["es", "en"]),
});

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
    const message =
      props.error?.trim() || t(locale, "auth_callback_default_error");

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
