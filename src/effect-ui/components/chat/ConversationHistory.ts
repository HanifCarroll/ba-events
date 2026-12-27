/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import type { ConversationSummary } from "../../api/BaEventosRpc.ts";
import { t, type AppLocale } from "../../i18n.ts";
import {
  ConversationListQuery,
  RefreshConversationListCommand,
} from "../../services/ChatRuntime.ts";
import { IconMessageCircle } from "../Icons.ts";

export const ConversationHistoryProps = Schema.Struct({
  userId: Schema.NullOr(Schema.String),
  activeConversationId: Schema.NullOr(Schema.String),
  locale: Schema.Literals(["es", "en"]),
  collapsed: Schema.optional(Schema.Boolean),
});

const HistoryMessage = UiSchema.TaggedEnum({
  Retry: {},
});

export const ConversationHistoryNoDeps = Html.component({
  name: "ConversationHistory",
  props: ConversationHistoryProps,
  model: Schema.Null,
  message: HistoryMessage,
  queries: {
    list: {
      query: ConversationListQuery,
      args: ({ props }) =>
        props.userId ? { userId: props.userId, limit: 12 } : undefined,
    },
  },
}).make({
  init: () => null,
  update: {
    Retry: ($) =>
      $.run(RefreshConversationListCommand.make({}).pipe(Command.asNoop)),
  },
  view: (h) => {
    const props = h.props;
    if (!props.userId) {
      return h.span.class("hidden").attr("aria-hidden", "true");
    }
    const locale: AppLocale = props.locale;
    const collapsed = Boolean(props.collapsed);
    const result = h.queries.list;
    const conversations = AsyncResult.match(result, {
      onInitial: () => [] as ReadonlyArray<ConversationSummary>,
      onFailure: () => [] as ReadonlyArray<ConversationSummary>,
      onSuccess: (s) => s.value as ReadonlyArray<ConversationSummary>,
    });

    if (conversations.length === 0 && result._tag === "Success") {
      return h.span.class("hidden").attr("aria-hidden", "true");
    }

    const isLoading = result._tag === "Initial";
    const isFailed = result._tag === "Failure";

    return h.section
      .attr("aria-busy", isLoading ? "true" : "false")
      .class("flex flex-col gap-1.5 border-t border-border pt-5")
      .children(
        !collapsed &&
          h.p
            .class(
              "text-[11px] font-semibold tracking-wider text-ink-faint uppercase"
            )
            .children(t(locale, "chat_history")),
        isFailed
          ? h.button
              .attrs({
                type: "button",
                title: t(locale, "chat_history_error"),
              })
              .class(
                "inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-primary"
              )
              .on("click", HistoryMessage.Retry())
              .children(
                !collapsed ? `${t(locale, "chat_history_error")} — ` : "",
                t(locale, "chat_retry")
              )
          : isLoading &&
              conversations.length === 0 &&
              !collapsed &&
              h.p
                .attr("role", "status")
                .class("py-2 text-xs text-ink-faint")
                .children(t(locale, "chat_history_loading")),
        h.div.class("grid grid-cols-1 gap-1.5 sm:grid-cols-2").children(
          conversations.slice(0, 6).map((conversation) => {
            const active = conversation.id === props.activeConversationId;
            return h.a
              .key(conversation.id)
              .attrs({
                href: `/chat/${encodeURIComponent(conversation.id)}`,
                ...(conversation.title ? { title: conversation.title } : {}),
              })
              .class(
                `group flex min-h-11 items-center gap-2.5 rounded-xl border px-3.5 py-2 text-sm transition-colors ${
                  active
                    ? "border-primary/60 bg-primary-tint text-primary"
                    : "border-border-subtle bg-card text-foreground-secondary hover:border-primary/60 hover:text-white"
                }`
              )
              .children(
                IconMessageCircle(
                  h,
                  "size-4 shrink-0 text-ink-faint group-hover:text-primary"
                ),
                !collapsed &&
                  h.span
                    .class("truncate font-medium")
                    .children(conversation.title || t(locale, "chat_untitled"))
              );
          })
        )
      );
  },
});

export const ConversationHistory = ConversationHistoryNoDeps.pipe(
  Component.provide([
    ConversationListQuery.layer,
    RefreshConversationListCommand.layer,
  ])
);
