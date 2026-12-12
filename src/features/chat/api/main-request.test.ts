import { describe, expect, it } from "vitest";

import { parseMainChatRequest } from "./main-request.ts";

describe("main chat request decoder", () => {
  it("keeps legacy defaults for malformed optional fields", () => {
    expect(
      parseMainChatRequest({
        messages: {},
        locale: "fr",
        pinnedAction: "bogus",
        happeningSoonEventIds: "nope",
        retry: "yes",
      })
    ).toEqual({});
  });

  it("keeps owned control values and strips unknown fields", () => {
    expect(
      parseMainChatRequest({
        locale: "es",
        conversationId: null,
        turnId: "turn",
        pinnedAction: "similar_nearby",
        happeningSoonEventIds: ["a", 2],
        forged: "ignored",
        thinking: "disabled",
        providerOptions: { deepseek: { thinking: { type: "disabled" } } },
      })
    ).toEqual({
      locale: "es",
      conversationId: null,
      turnId: "turn",
      pinnedAction: "similar_nearby",
      happeningSoonEventIds: ["a", 2],
    });
  });
});
