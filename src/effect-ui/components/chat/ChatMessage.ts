import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { ResponseFeedbackContext } from "#features/chat/lib/response-feedback.ts";
import { BA_TIMEZONE } from "#shared/lib/constants.ts";
import type {
  ClarificationQuestion,
  DirectionsData,
  OperationReceipt,
  RefinementSuggestion,
  VenueDetailsData,
} from "#shared/lib/types.ts";

import type { AppLocale } from "../../i18n.ts";
import type { CatalogFeed } from "../../services/CatalogFeed.ts";
import { IconCheckCircle2, IconSparkles, IconXCircle } from "../Icons.ts";
import { renderMarkdownView } from "../MarkdownContent.ts";
import { DirectionsCard } from "./DirectionsCard.ts";
import type { RichEventCardItem } from "./EventCard.ts";
import { renderEventList } from "./EventList.ts";
import { RefinementSuggestions } from "./RefinementSuggestions.ts";
import { ResponseFeedback } from "./ResponseFeedback.ts";
import { VenueDetailsCard } from "./VenueDetailsCard.ts";

export interface UiChatMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly timestamp: Date;
  readonly isStreaming?: boolean | undefined;
  readonly responseFeedback?: ResponseFeedbackContext | null | undefined;
  readonly events?: ReadonlyArray<RichEventCardItem> | undefined;
  readonly suggestions?: ReadonlyArray<RefinementSuggestion> | undefined;
  readonly directions?: DirectionsData | null | undefined;
  readonly venue?: VenueDetailsData | null | undefined;
  readonly operations?: ReadonlyArray<OperationReceipt> | undefined;
  readonly recommendationNextStep?: string | undefined;
  readonly clarificationQuestions?:
    | ReadonlyArray<ClarificationQuestion>
    | undefined;
}

export function renderChatMessage<M>(
  h: Html.H<M>,
  options: {
    readonly message: UiChatMessage;
    readonly locale: AppLocale;
    readonly userId: string | null;
    readonly conversationId?: string | null | undefined;
    readonly isLast: boolean;
    readonly suggestionsDisabled?: boolean | undefined;
    readonly onSuggestionSelect?: ((prompt: string) => M) | undefined;
    readonly onOpenMaps?: ((mapsUrl: string) => M) | undefined;
  }
): View.Content<M, CatalogFeed> | null {
  const {
    message,
    locale,
    userId,
    conversationId,
    isLast,
    suggestionsDisabled = false,
    onSuggestionSelect,
    onOpenMaps,
  } = options;

  const isUser = message.role === "user";
  const hasContent = message.content.trim().length > 0;
  const events = message.events ?? [];
  const suggestions = message.suggestions ?? [];
  const directions = message.directions ?? null;
  const venue = message.venue ?? null;
  const operations = message.operations ?? [];
  const recommendationNextStep = message.recommendationNextStep ?? null;
  const clarificationQuestions = (message.clarificationQuestions ?? []).filter(
    (q) => !message.content.includes(q.label)
  );

  if (
    !isUser &&
    !hasContent &&
    events.length === 0 &&
    !directions &&
    !venue &&
    operations.length === 0 &&
    clarificationQuestions.length === 0 &&
    message.isStreaming
  ) {
    return null;
  }

  const formattedTime = message.timestamp.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: BA_TIMEZONE,
  });

  return h.div
    .key(message.id)
    .attr("data-message-id", message.id)
    .class(
      `flex w-full animate-fade-in-up ${isLast ? "mb-3 sm:mb-8" : "mb-8"} ${
        isUser ? "justify-end" : "justify-start"
      }`
    )
    .children(
      !isUser &&
        h.div
          .class(
            "mt-1 mr-3 hidden h-7 w-7 shrink-0 items-center justify-center text-primary sm:flex"
          )
          .children(IconSparkles(h, "h-5 w-5")),
      h.div
        .class(
          `order-1 ${
            isUser ? "max-w-[88%] sm:max-w-[52%]" : "min-w-0 max-w-full flex-1"
          }`
        )
        .children(
          hasContent &&
            h.div
              .class(
                `text-[15px] leading-relaxed ${
                  isUser
                    ? "rounded-xl bg-muted px-4 py-3 text-foreground"
                    : "px-0 py-0 text-foreground"
                }`
              )
              .children(
                isUser
                  ? h.p
                      .class("text-sm leading-relaxed whitespace-pre-wrap")
                      .children(message.content)
                  : h.div
                      .class(
                        "prose prose-sm prose-warm max-w-[68ch] leading-relaxed [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_ol]:my-2 [&_p]:my-1.5 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:my-2"
                      )
                      .children(renderMarkdownView(h, message.content))
              ),
          !isUser &&
            events.length > 0 &&
            h.div.class(hasContent ? "mt-4" : "").children(
              renderEventList(h, {
                events,
                responseId: message.responseFeedback?.responseId,
                conversationId,
                locale,
                userId,
              })
            ),
          !isUser &&
            recommendationNextStep &&
            h.p
              .class(
                "mt-4 max-w-[68ch] text-[15px] leading-relaxed text-foreground"
              )
              .children(recommendationNextStep),
          !isUser &&
            directions &&
            h.div.class(hasContent || events.length > 0 ? "mt-4" : "").children(
              DirectionsCard(h, {
                directions,
                locale,
                onOpenMaps,
              })
            ),
          !isUser &&
            venue &&
            h.div
              .class(
                hasContent || events.length > 0 || directions ? "mt-4" : ""
              )
              .children(VenueDetailsCard(h, { venue, locale })),
          !isUser &&
            operations.length > 0 &&
            h.ul
              .class(
                hasContent || events.length > 0 || directions || venue
                  ? "mt-3 space-y-1"
                  : "space-y-1"
              )
              .children(
                operations.map((op) =>
                  h.li
                    .key(op.toolCallId)
                    .class(
                      "flex items-start gap-2 text-sm text-muted-foreground"
                    )
                    .children(
                      h.span
                        .class("mt-0.5 shrink-0")
                        .children(
                          op.outcome === "applied" ||
                            op.outcome === "already_applied"
                            ? IconCheckCircle2(h, "h-4 w-4 text-primary")
                            : IconXCircle(h, "h-4 w-4 text-destructive")
                        ),
                      h.span.children(op.message)
                    )
                )
              ),
          !isUser &&
            clarificationQuestions.length > 0 &&
            h.ul
              .class(
                hasContent ||
                  events.length > 0 ||
                  directions ||
                  venue ||
                  operations.length > 0
                  ? "mt-3 space-y-1"
                  : "space-y-1"
              )
              .children(
                clarificationQuestions.map((question) =>
                  h.li
                    .key(question.key)
                    .class("text-sm text-muted-foreground")
                    .children(question.label)
                )
              ),
          !isUser &&
            isLast &&
            suggestions.length > 0 &&
            !message.isStreaming &&
            onSuggestionSelect &&
            RefinementSuggestions(h, {
              suggestions,
              onSelect: onSuggestionSelect,
              disabled: suggestionsDisabled,
            }),
          (isUser || !message.isStreaming) &&
            h.div
              .class(
                `mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 ${
                  isUser ? "justify-end pr-1" : "justify-between pl-1"
                }`
              )
              .children(
                h.p
                  .class("text-[11px] text-[#8f8f9b] tabular-nums")
                  .children(formattedTime),
                !isUser &&
                  !message.isStreaming &&
                  message.responseFeedback &&
                  ResponseFeedback(h, {
                    key: `feedback-${message.responseFeedback.responseId}`,
                    props: {
                      responseId: message.responseFeedback.responseId,
                      responseKind: message.responseFeedback.responseKind,
                      eventsReturned: message.responseFeedback.eventsReturned,
                      locale,
                    },
                  })
              )
        )
    );
}
