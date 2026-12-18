import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  IntakeFreshnessPendingResponseSchema,
  IntakeFreshnessVerifyBodySchema,
  IntakeRunPatchBodySchema,
} from "./intake.ts";

describe("shared intake contracts", () => {
  it("validates run patch variants and rejects invalid USD caps", () => {
    const ok = Schema.decodeResult(IntakeRunPatchBodySchema)({
      id: "11111111-1111-4111-8111-111111111111",
      patch: {
        state: "succeeded",
        charged_usd: 1.25,
        completed_at: "2026-12-18T12:00:00.000Z",
      },
    });
    expect(ok._tag).toBe("Success");

    const overflow = Schema.decodeResult(IntakeRunPatchBodySchema)({
      id: "11111111-1111-4111-8111-111111111111",
      patch: {
        state: "failed",
        charged_usd: 150,
      },
    });
    expect(overflow._tag).toBe("Failure");
  });

  it("decodes freshness pending items and verify payloads", () => {
    const pending = Schema.decodeSync(IntakeFreshnessPendingResponseSchema)([
      {
        eventId: "22222222-2222-4222-8222-222222222222",
        name: "Concierto en vivo",
        startsAt: "2026-12-20T23:00:00.000Z",
        venueName: "Niceto Club",
        priority: "urgent",
        reason: "user_report",
        checkUrl: "https://example.com/tickets",
        checkKind: "ticket",
        priorContentHash: null,
      },
    ]);
    expect(pending).toHaveLength(1);

    const verify = Schema.decodeResult(IntakeFreshnessVerifyBodySchema)({
      event_id: "22222222-2222-4222-8222-222222222222",
      checked_url: "https://example.com/tickets",
      final_url: "https://example.com/tickets",
      http_status: 200,
      page_title: "Entradas",
      visible_text: "Entradas disponibles",
    });
    expect(verify._tag).toBe("Success");
  });
});
