import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  IntakeFreshnessPendingResponseSchema,
  IntakeFreshnessVerifyBodySchema,
  IntakeFreshnessVerifyResponseSchema,
  IntakeRunPatchBodySchema,
  IntakeTriageBodySchema,
  MAX_INTAKE_TRIAGE_LIMIT,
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

  it("accepts triage limits up to MAX_INTAKE_TRIAGE_LIMIT (100) and rejects 101", () => {
    expect(MAX_INTAKE_TRIAGE_LIMIT).toBe(100);
    expect(
      Schema.decodeResult(IntakeTriageBodySchema)({ limit: 100 })._tag
    ).toBe("Success");
    expect(
      Schema.decodeResult(IntakeTriageBodySchema)({ limit: 101 })._tag
    ).toBe("Failure");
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
        checkKind: "ticket_or_event_page",
        priorContentHash: null,
      },
    ]);
    expect(pending).toHaveLength(1);
    expect(
      Schema.decodeResult(IntakeFreshnessPendingResponseSchema)([
        { ...pending[0], checkKind: "ticket" as never },
      ])._tag
    ).toBe("Failure");
    expect(
      Schema.decodeResult(IntakeFreshnessVerifyResponseSchema)({
        outcome: "canceled",
        skippedByDiffGate: false,
      })._tag
    ).toBe("Success");
    expect(
      Schema.decodeResult(IntakeFreshnessVerifyResponseSchema)({
        outcome: "unknown_outcome" as never,
        skippedByDiffGate: false,
      })._tag
    ).toBe("Failure");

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
