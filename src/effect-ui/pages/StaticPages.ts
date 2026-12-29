import { Command, Head, UiSchema } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { buildMcpPageJsonLd } from "#features/discovery/lib/seo-schema.ts";
import { PUBLIC_MCP_URL } from "#shared/contracts/public-catalog.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import {
  IconArrowLeft,
  IconCheck,
  IconCopy,
  IconShieldCheck,
} from "../components/Icons.ts";
import { t, type AppLocale } from "../i18n.ts";
import { CopyToClipboard } from "../services/BrowserEffects.ts";

export const PrivacyPage = Html.component({
  name: "PrivacyPage",
  props: Schema.Struct({ locale: Schema.Literals(["es", "en"]) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  head: ({ props }) => {
    const text = getSurfaceCopy(props.locale).privacy;
    const title = `${text.title} | BA Eventos`;
    const canonical = resolveSiteUrl("/privacy");
    const ogImage = resolveSiteUrl("/og-image-2026.jpg");
    return [
      Head.title(title),
      HtmlHead.meta({ name: "description", content: text.intro }),
      HtmlHead.link({ rel: "canonical", href: canonical }),
      HtmlHead.meta({ property: "og:type", content: "website" }),
      HtmlHead.meta({ property: "og:site_name", content: "BA Eventos" }),
      HtmlHead.meta({ property: "og:title", content: title }),
      HtmlHead.meta({ property: "og:description", content: text.intro }),
      HtmlHead.meta({ property: "og:url", content: canonical }),
      HtmlHead.meta({
        property: "og:locale",
        content: props.locale === "es" ? "es_AR" : "en_US",
      }),
      HtmlHead.meta({ property: "og:image", content: ogImage }),
      HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
      HtmlHead.meta({ name: "twitter:title", content: title }),
      HtmlHead.meta({ name: "twitter:description", content: text.intro }),
      HtmlHead.meta({ name: "twitter:image", content: ogImage }),
    ];
  },
  view: (h, _model) => {
    const props = h.props;
    const text = getSurfaceCopy(props.locale).privacy;
    return h.div
      .class("h-full overflow-auto px-5 py-8 sm:px-8")
      .children(
        h.article
          .class("mx-auto max-w-3xl pb-12")
          .children(
            h.a
              .attr("href", "/")
              .class(
                "mb-8 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
              )
              .children(IconArrowLeft(h, "h-4 w-4"), "BA Eventos"),
            h.header
              .class("mb-10 border-b border-border/60 pb-8")
              .children(
                h.div
                  .class("mb-4 flex items-center gap-3")
                  .children(
                    h.div
                      .class(
                        "rounded-lg border border-primary/20 bg-primary/10 p-2"
                      )
                      .children(IconShieldCheck(h, "h-5 w-5 text-primary")),
                    h.h1
                      .class(
                        "font-display text-3xl font-semibold tracking-tight"
                      )
                      .children(text.title)
                  ),
                h.p
                  .class("max-w-2xl text-base leading-7 text-muted-foreground")
                  .children(text.intro),
                h.p
                  .class("mt-3 text-sm text-muted-foreground")
                  .children(text.updated)
              ),
            h.div
              .class("space-y-9")
              .children(
                text.sections.map((section) =>
                  h.section
                    .key(section.title)
                    .children(
                      h.h2
                        .class("font-display mb-3 text-xl font-medium")
                        .children(section.title),
                      h.div
                        .class(
                          "space-y-3 text-[0.95rem] leading-7 text-foreground/80"
                        )
                        .children(
                          section.body.map((p, idx) =>
                            h.p.key(`p-${idx}`).children(p)
                          )
                        )
                    )
                )
              )
          )
      );
  },
});

const McpMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  CompletedCopy: { ok: Schema.Boolean },
  ResetStatus: {},
});

const ResetCopyStatus = Command.make(
  "ba-events/McpResetCopy",
  { args: {} },
  () => Effect.as(Effect.sleep("2 seconds"), McpMessage.ResetStatus())
);

const MCP_ENDPOINT = PUBLIC_MCP_URL;

export const McpPage = Html.component({
  name: "McpPage",
  props: Schema.Struct({ locale: Schema.Literals(["es", "en"]) }),
  model: Schema.Struct({
    copyStatus: Schema.Literals(["idle", "copied", "failed"]),
  }),
  message: McpMessage,
}).make({
  init: () => ({ copyStatus: "idle" }),
  update: {
    ClickedCopy: ($) =>
      $.run(
        CopyToClipboard.make({ text: MCP_ENDPOINT }).pipe(
          Command.map((ok) => McpMessage.CompletedCopy({ ok }))
        )
      ),
    CompletedCopy: ($, { ok }) =>
      $.evolve({ copyStatus: ok ? "copied" : "failed" }).run(
        ResetCopyStatus.make({})
      ),
    ResetStatus: ($) => $.evolve({ copyStatus: "idle" }),
  },
  head: ({ props }) => {
    const heading = t(props.locale, "mcp_title");
    const title = `${heading} | BA Eventos`;
    const description = t(props.locale, "mcp_intro");
    const canonical = resolveSiteUrl("/mcp");
    const origin = new URL(canonical).origin;
    const ogImage = resolveSiteUrl("/og-image-2026.jpg");
    return [
      Head.title(title),
      HtmlHead.meta({ name: "description", content: description }),
      HtmlHead.link({ rel: "canonical", href: canonical }),
      HtmlHead.meta({ property: "og:type", content: "website" }),
      HtmlHead.meta({ property: "og:site_name", content: "BA Eventos" }),
      HtmlHead.meta({ property: "og:title", content: title }),
      HtmlHead.meta({ property: "og:description", content: description }),
      HtmlHead.meta({ property: "og:url", content: canonical }),
      HtmlHead.meta({
        property: "og:locale",
        content: props.locale === "es" ? "es_AR" : "en_US",
      }),
      HtmlHead.meta({ property: "og:image", content: ogImage }),
      HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
      HtmlHead.meta({ name: "twitter:title", content: title }),
      HtmlHead.meta({ name: "twitter:description", content: description }),
      HtmlHead.meta({ name: "twitter:image", content: ogImage }),
      HtmlHead.jsonLd(
        buildMcpPageJsonLd(origin, props.locale, heading, description),
        { key: `mcp-jsonld-${props.locale}` }
      ),
    ];
  },
  view: (h, model) => {
    const props = h.props;
    const locale: AppLocale = props.locale;
    return h.div.class("h-full overflow-auto px-5 py-8 sm:px-8").children(
      h.article.class("mx-auto max-w-3xl pb-16").children(
        h.a
          .attr("href", "/")
          .class(
            "inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          )
          .children(IconArrowLeft(h, "size-4"), t(locale, "mcp_back")),
        h.header
          .class("mt-12 max-w-2xl")
          .children(
            h.p
              .class(
                "text-sm font-semibold uppercase tracking-[0.16em] text-primary"
              )
              .children(t(locale, "mcp_beta_label")),
            h.h1
              .class(
                "font-display mt-4 text-4xl leading-tight tracking-tight sm:text-6xl"
              )
              .children(t(locale, "mcp_title")),
            h.p
              .class("mt-6 text-lg leading-8 text-muted-foreground")
              .children(t(locale, "mcp_intro"))
          ),
        h.div.class("mt-12 space-y-12").children(
          h.section.attr("aria-labelledby", "endpoint-heading").children(
            h.h2
              .attr("id", "endpoint-heading")
              .class("font-display text-2xl")
              .children(t(locale, "mcp_endpoint_label")),
            h.div
              .class(
                "mt-4 flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
              )
              .children(
                h.code
                  .class("min-w-0 break-all text-sm leading-6 text-foreground")
                  .children(MCP_ENDPOINT),
                h.button
                  .attr("type", "button")
                  .class(
                    "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                  )
                  .on("click", McpMessage.ClickedCopy())
                  .children(
                    model.copyStatus === "copied"
                      ? IconCheck(h, "size-4")
                      : IconCopy(h, "size-4"),
                    model.copyStatus === "copied"
                      ? t(locale, "mcp_endpoint_copied")
                      : t(locale, "mcp_copy_endpoint")
                  )
              ),
            h.p
              .attr("aria-live", "polite")
              .class("mt-2 min-h-6 text-sm text-muted-foreground")
              .children(
                model.copyStatus === "failed"
                  ? t(locale, "mcp_endpoint_copy_failed")
                  : ""
              )
          ),
          h.section.attr("aria-labelledby", "claude-heading").children(
            h.h2
              .attr("id", "claude-heading")
              .class("font-display text-2xl")
              .children(t(locale, "mcp_claude_title")),
            h.ol
              .class(
                "mt-4 list-decimal space-y-3 pl-6 leading-7 text-muted-foreground"
              )
              .children(
                h.li.children(t(locale, "mcp_claude_step_open")),
                h.li.children(t(locale, "mcp_claude_step_add")),
                h.li.class("[overflow-wrap:anywhere]").children(
                  t(locale, "mcp_claude_step_url", {
                    endpoint: MCP_ENDPOINT,
                  })
                ),
                h.li.children(t(locale, "mcp_claude_step_auth")),
                h.li.children(t(locale, "mcp_claude_step_enable"))
              ),
            h.p
              .class("mt-4 text-sm leading-6 text-muted-foreground")
              .children(t(locale, "mcp_claude_workspace_note"))
          ),
          h.section.attr("aria-labelledby", "connect-heading").children(
            h.h2
              .attr("id", "connect-heading")
              .class("font-display text-2xl")
              .children(t(locale, "mcp_connect_title")),
            h.ol
              .class(
                "mt-4 list-decimal space-y-3 pl-6 leading-7 text-muted-foreground"
              )
              .children(
                h.li.children(t(locale, "mcp_chatgpt_step_open")),
                h.li.class("[overflow-wrap:anywhere]").children(
                  t(locale, "mcp_chatgpt_step_add", {
                    endpoint: MCP_ENDPOINT,
                  })
                ),
                h.li.children(t(locale, "mcp_chatgpt_step_auth")),
                h.li.children(t(locale, "mcp_chatgpt_step_install")),
                h.li.children(t(locale, "mcp_chatgpt_step_enable"))
              ),
            h.p
              .class("mt-4 text-sm leading-6 text-muted-foreground")
              .children(t(locale, "mcp_chatgpt_workspace_note"))
          ),
          h.section
            .attr("aria-labelledby", "tools-heading")
            .children(
              h.h2
                .attr("id", "tools-heading")
                .class("font-display text-2xl")
                .children(t(locale, "mcp_tools_title")),
              h.ul
                .class("mt-4 space-y-4 leading-7 text-muted-foreground")
                .children(
                  h.li.children(
                    h.code
                      .class("font-semibold text-foreground")
                      .children("search_events"),
                    " — ",
                    t(locale, "mcp_search_events")
                  ),
                  h.li.children(
                    h.code
                      .class("font-semibold text-foreground")
                      .children("get_event"),
                    " — ",
                    t(locale, "mcp_get_event")
                  )
                )
            )
        ),
        h.footer
          .class(
            "mt-14 flex flex-wrap gap-x-6 gap-y-3 border-t border-border/70 pt-6 text-sm"
          )
          .children(
            h.a
              .attr("href", "/")
              .class(
                "inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
              )
              .children(t(locale, "mcp_back")),
            h.a
              .attr("href", "/privacy")
              .class(
                "inline-flex min-h-11 items-center text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              )
              .children(t(locale, "mcp_privacy"))
          )
      )
    );
  },
});

export const NotFoundPage = Html.component({
  name: "NotFoundPage",
  props: Schema.Struct({
    path: Schema.String,
    locale: Schema.Literals(["es", "en"]),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  head: ({ props }) => [Head.title(t(props.locale, "not_found_head_title"))],
  view: (h) => {
    const props = h.props;
    const locale = props.locale;
    const exits =
      locale === "en"
        ? [
            {
              href: "/en/things-to-do-today",
              label: t(locale, "landing_today"),
            },
            {
              href: "/en/things-to-do-this-weekend",
              label: t(locale, "home_filter_weekend"),
            },
            {
              href: "/en/neighborhoods",
              label: t(locale, "home_filter_neighborhoods"),
            },
            { href: "/chat", label: t(locale, "nav_ask_chat") },
          ]
        : [
            { href: "/agenda/hoy", label: t(locale, "landing_today") },
            {
              href: "/agenda/fin-de-semana",
              label: t(locale, "home_filter_weekend"),
            },
            {
              href: "/agenda/barrios",
              label: t(locale, "home_filter_neighborhoods"),
            },
            { href: "/chat", label: t(locale, "nav_ask_chat") },
          ];
    return h.section
      .class(
        "h-full overflow-y-auto bg-background px-4 py-12 text-foreground-soft sm:px-8 lg:px-12"
      )
      .children(
        h.div.class("mx-auto max-w-[90rem] space-y-4").children(
          h.h1
            .class("font-display text-3xl font-bold sm:text-4xl")
            .children(t(locale, "not_found_heading")),
          h.p
            .class("max-w-xl text-sm text-foreground-secondary")
            .children(t(locale, "not_found_body")),
          h.nav
            .attr("aria-label", t(locale, "landing_nav_label"))
            .class("flex flex-wrap gap-3 pt-2")
            .children(
              exits.map((exit) =>
                h.a
                  .key(exit.href)
                  .attr("href", exit.href)
                  .class(
                    "inline-flex min-h-11 items-center rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-primary hover:text-primary"
                  )
                  .children(exit.label)
              )
            )
        )
      );
  },
});
