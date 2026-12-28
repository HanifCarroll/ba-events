import { describe, expect, it } from "vitest";

import {
  UI_MESSAGES_EN as english,
  UI_MESSAGES_ES as spanish,
} from "#shared/copy/index.ts";
import type { RequestEvent } from "#shared/lib/http/request-event.ts";

import { RateLimitUnavailableError } from "../../auth/api/rate-limit.server.ts";
import { POST } from "./execute.server.ts";

describe("web chat admission outage", () => {
  for (const locale of ["en", "es"]) {
    it(`returns a retryable ${locale} error before identity, persistence or model work`, async () => {
      let downstream = 0;
      const event = {
        request: new Request("https://baeventos.com/api/chat/execute", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            messages: [
              {
                id: "user",
                role: "user",
                parts: [{ type: "text", text: "Find events" }],
              },
            ],
            locale,
          }),
        }),
        getClientAddress: () => "203.0.113.1",
        get locals() {
          downstream++;
          throw new Error("Downstream work must not start");
        },
      } as unknown as RequestEvent;
      const result = await POST(event, {
        rateLimit: async () => {
          throw new RateLimitUnavailableError();
        },
      });
      const body = await result.text();
      expect(result.headers.get("Retry-After")).toBe("30");
      expect(body).toContain('"type":"error"');
      expect(body).toContain(
        locale === "en"
          ? english.chat_error_generic
          : spanish.chat_error_generic
      );
      expect(body).not.toContain("Rate limit service");
      expect(downstream).toBe(0);
    });
  }

  for (const locale of ["en", "es"] as const) {
    it(`formats exceeded chat rate-limit responses in ${locale}`, async () => {
      const reset = Date.parse("2026-08-16T19:00:00.000Z");
      const event = {
        request: new Request("https://baeventos.com/api/chat/execute", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            messages: [
              {
                id: "user",
                role: "user",
                parts: [{ type: "text", text: "Find events" }],
              },
            ],
            locale,
          }),
        }),
        getClientAddress: () => "203.0.113.1",
        get locals() {
          throw new Error("Downstream work must not start");
        },
      } as unknown as RequestEvent;

      const result = await POST(event, {
        rateLimit: async () => ({
          success: false,
          limit: 10,
          remaining: 0,
          reset,
        }),
      });
      const body = await result.text();
      expect(body).toContain('"type":"error"');
      if (locale === "en") {
        expect(body).toContain("You've hit the message limit for now");
        expect(body).toContain("4:00 PM");
      } else {
        expect(body).toContain("Llegaste al máximo de mensajes por ahora");
        expect(body).toContain("16:00");
      }
    });
  }
});
