import { getConversationEffect } from "#features/chat/api/conversations.server.ts";
import { getConversationTurnsEffect } from "#features/chat/api/turns.server.ts";
import { getEventDetailDataEffect } from "#features/events/api/detail.server.ts";
import { runRequestEventEffect } from "#shared/lib/effect/worker-runtime.ts";

import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const { conversationId } = event.params;
  const eventId = event.untrack(() => event.url.searchParams.get("event"));

  const conversationPromise = event.locals.user
    ? runRequestEventEffect(
        event,
        getConversationEffect(event, { id: conversationId })
      )
    : Promise.resolve(null);
  const turnsPromise = event.locals.user
    ? runRequestEventEffect(
        event,
        getConversationTurnsEffect(event, conversationId)
      )
    : Promise.resolve([]);
  const selectedEventPromise = eventId
    ? runRequestEventEffect(event, getEventDetailDataEffect(eventId))
    : Promise.resolve(undefined);
  const [conversation, turns, selectedEvent] = await Promise.all([
    conversationPromise,
    turnsPromise,
    selectedEventPromise,
  ]);

  return { conversation, turns, selectedEvent };
};
