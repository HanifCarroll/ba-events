/**
 * The runbook's guest smoke test (`scripts/chat-smoke.ts`) must speak the current `/api/chat` protocol: the body the
 * route parses and the delivery capability headers it checks before forwarding (docs/ops/d1-cutover.md, step 6).
 */
import { afterAll, describe, expect, it } from "vitest";

import { createBaEventosWebHandler } from "#effect-ui/server/BaEventosServerLive.ts";
import { parseDeliveryIdentity } from "#features/chat/lib/delivery-protocol.ts";

import { guestChatRequest } from "../../../../scripts/chat-smoke.ts";
import { parseMainChatRequest } from "./main-request.ts";

describe("chat-smoke guest request", () => {
  const webApp = createBaEventosWebHandler({ env: {} });
  afterAll(() => webApp.dispose());

  it("has the ids and capability the chat route requires", () => {
    const { headers, body } = guestChatRequest("jazz this weekend", "es");
    const parsed = parseMainChatRequest(JSON.parse(JSON.stringify(body)));
    expect(parsed).toMatchObject({
      locale: "es",
      turnId: body.turnId,
      conversationId: body.conversationId,
    });
    expect(parsed?.messages?.[0]?.parts).toEqual([
      { type: "text", text: "jazz this weekend" },
    ]);
    expect(
      parseDeliveryIdentity(body.turnId, new Headers(headers))
    ).not.toBeNull();
  });

  it("reaches the delivery binding instead of failing validation with 400", async () => {
    const { headers, body } = guestChatRequest("jazz", "en");
    // Without a CHAT_DELIVERY binding the route answers 503 only after the request validated.
    const validResponse = await webApp.handler(
      new Request("https://example.com/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      })
    );
    expect(validResponse.status).toBe(503);
    const invalidResponse = await webApp.handler(
      new Request("https://example.com/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    );
    expect(invalidResponse.status).toBe(400);
  });
});
