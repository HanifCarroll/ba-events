import { Schema } from "effect";

import { UuidV1To5Schema } from "#shared/contracts/primitives.ts";

import type { ChatTurn } from "./turns.server.ts";

const chatTurnBootstrapSchema = Schema.Struct({
  conversationId: UuidV1To5Schema,
  turnId: UuidV1To5Schema,
  userClientMessageId: UuidV1To5Schema,
  assistantClientMessageId: UuidV1To5Schema,
  content: Schema.String,
  locale: Schema.Literals(["en", "es"]),
});

export type ChatTurnBootstrapInput = {
  conversationId: string;
  turnId: string;
  userClientMessageId: string;
  assistantClientMessageId: string;
  content: string;
  locale: "en" | "es";
};

export function parseChatTurnBootstrapInput(
  body: unknown
): ChatTurnBootstrapInput | null {
  const parsed = Schema.decodeUnknownResult(chatTurnBootstrapSchema)(body);
  return parsed._tag === "Success" ? parsed.success : null;
}

export function applyAuthoritativeTurn(
  input: {
    conversationId: string | null;
    userClientMessageId: string | null;
    assistantClientMessageId: string | null;
    originalQuery: string;
    locale: "en" | "es";
  },
  turn: ChatTurn
) {
  return {
    ...input,
    conversationId: turn.conversation_id,
    userClientMessageId: turn.user_client_message_id,
    assistantClientMessageId: turn.assistant_client_message_id,
    originalQuery: turn.content,
    locale: turn.locale,
  };
}

export function mayRunProvider(turn: ChatTurn, requestId: string): boolean {
  return turn.status === "running" && turn.claim_id === requestId;
}
