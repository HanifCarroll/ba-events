import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { AppLocale } from "../../i18n.ts";
import type { CatalogFeed } from "../../services/CatalogFeed.ts";
import { EventCard, type RichEventCardItem } from "./EventCard.ts";

export function renderEventList<M>(
  h: Html.H<M>,
  options: {
    readonly events: ReadonlyArray<RichEventCardItem>;
    readonly responseId?: string | undefined;
    readonly conversationId?: string | null | undefined;
    readonly commentary?: string | undefined;
    readonly tips?: ReadonlyArray<string> | undefined;
    readonly locale: AppLocale;
    readonly userId: string | null;
  }
): View.Content<M, CatalogFeed> {
  const {
    events,
    responseId,
    conversationId,
    commentary,
    tips,
    locale,
    userId,
  } = options;

  if (events.length === 1 && events[0]) {
    const first = events[0];
    const heroCommentary = commentary ?? first.recommendation_reason;
    return h.div.class("animate-fade-in-up").children(
      EventCard(h, {
        key: `event-hero-${first.id}`,
        props: {
          event: first,
          position: 0,
          source: "chat",
          variant: "hero",
          locale,
          userId,
          ...(responseId ? { responseId } : {}),
          ...(conversationId ? { conversationId } : {}),
          ...(heroCommentary ? { commentary: heroCommentary } : {}),
          ...(tips ? { tips: [...tips] } : {}),
        },
      })
    );
  }

  return h.div.class("stagger-children space-y-4 sm:space-y-0").children(
    events.map((event, index) =>
      h.div.key(event.id).children(
        EventCard(h, {
          key: `event-item-${event.id}`,
          props: {
            event,
            position: index,
            source: "chat",
            variant: "default",
            locale,
            userId,
            ...(responseId ? { responseId } : {}),
            ...(conversationId ? { conversationId } : {}),
          },
        })
      )
    )
  );
}
