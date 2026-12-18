import { Schema } from "effect";

import { isUuidV1To5 } from "#shared/lib/effect/schema.ts";

import type { ChatTurn } from "./turns.server.ts";

const uuidV1ToV5 = Schema.String.pipe(
  Schema.refine((value): value is string => isUuidV1To5(value), {
    message: "Expected an RFC variant UUID with version 1-5",
  })
);

const chatTurnBootstrapSchema = Schema.Struct({
  conversationId: uuidV1ToV5,
  turnId: uuidV1ToV5,
  userClientMessageId: uuidV1ToV5,
  assistantClientMessageId: uuidV1ToV5,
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
