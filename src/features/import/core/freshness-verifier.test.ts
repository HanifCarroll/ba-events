/**
 * Miniflare D1 tests for Tier 1 claiming, diff gate, observe-only logging,
 * deterministic verification guardrails, and field-authority transitions.
 */

import type { D1Database } from "@cloudflare/workers-types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { enqueueFreshnessCheck } from "#shared/lib/db/freshness-queue.server.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import {
  TIER1_CLAIM_TTL_MS,
  claimPendingTier1Checks,
  verifyTier1Snapshot,
  type Tier1VerifierVerdict,
} from "./freshness-verifier.ts";

const NOW_MS = Date.parse("2026-12-12T15:00:00.000Z");
const FUTURE_START = "2026-12-13T23:00:00.000Z";
const PAST_START = "2026-12-11T20:00:00.000Z";

let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
  await db
    .prepare(
      "INSERT INTO venues (id, name, neighborhood, address) VALUES ('venue-tier1', 'Niceto Club', 'Palermo', 'Niceto Vega 5510')"
    )
    .run();
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM event_freshness_queue"),
    db.prepare("DELETE FROM event_liveness_checks"),
    db.prepare("DELETE FROM publisher_field_lock"),
    db.prepare("DELETE FROM event_intake_protection"),
    db.prepare("DELETE FROM intake_plans"),
    db.prepare("DELETE FROM intake_candidates"),
    db.prepare("DELETE FROM events"),
  ]);
});

async function seedEvent(
  id: string,
  overrides: {
    name?: string;
    ticket_url?: string | null;
    link?: string | null;
    starts_at?: string;
    status?: string;
    scope?: string;
  } = {}
) {
  await db
    .prepare(
      `INSERT INTO events (id, name, source, venue_id, link, ticket_url, starts_at, status, scope)
       VALUES (?, ?, 'instagram', 'venue-tier1', ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      overrides.name ?? "Festival Electrónico Buenos Aires",
      overrides.link ?? "https://www.instagram.com/p/DEMO/",
      overrides.ticket_url === undefined
        ? `https://www.passline.com/eventos/${id}`
        : overrides.ticket_url,
      overrides.starts_at ?? FUTURE_START,
      overrides.status ?? "scheduled",
      overrides.scope ?? "in"
    )
    .run();
}

describe("claimPendingTier1Checks", () => {
  it("orders urgent before high/normal, cleans past/uncheckable items, and reclaims stale claims", async () => {
    await seedEvent("evt-normal");
    await seedEvent("evt-urgent");
    await seedEvent("evt-past", { starts_at: PAST_START });
    await seedEvent("evt-uncheckable", {
      ticket_url: null,
      link: "https://www.instagram.com/p/ONLYIG/",
    });

    await enqueueFreshnessCheck(db, {
      eventId: "evt-normal",
      priority: "normal",
      reason: "js_shell",
      needsTier1: true,
      nowMs: NOW_MS - 10_000,
    });
    await enqueueFreshnessCheck(db, {
      eventId: "evt-urgent",
      priority: "urgent",
      reason: "user_report",
      needsTier1: true,
      nowMs: NOW_MS - 5_000,
    });
    await enqueueFreshnessCheck(db, {
      eventId: "evt-past",
      priority: "high",
      reason: "blocked",
      needsTier1: true,
      nowMs: NOW_MS,
    });
    await enqueueFreshnessCheck(db, {
      eventId: "evt-uncheckable",
      priority: "high",
      reason: "blocked",
      needsTier1: true,
      nowMs: NOW_MS,
    });

    const batch1 = await claimPendingTier1Checks(db, {
      limit: 10,
      nowMs: NOW_MS,
    });
    expect(batch1.map((item) => item.eventId)).toEqual([
      "evt-urgent",
      "evt-normal",
    ]);
    expect(batch1[0]).toMatchObject({
      priority: "urgent",
      reason: "user_report",
      venueName: "Niceto Club",
      checkKind: "ticket_or_event_page",
    });

    // Past and uncheckable rows were pruned; claimed rows are hidden until TTL expires.
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM event_freshness_queue WHERE event_id IN ('evt-past', 'evt-uncheckable')"
        )
        .first("n")
    ).toBe(0);
    expect(
      await claimPendingTier1Checks(db, { limit: 10, nowMs: NOW_MS + 60_000 })
    ).toEqual([]);

    // After 30m claim TTL, unclaimed rows become eligible again.
    const reclaimed = await claimPendingTier1Checks(db, {
      limit: 10,
      nowMs: NOW_MS + TIER1_CLAIM_TTL_MS + 1_000,
    });
    expect(reclaimed.map((item) => item.eventId)).toEqual([
      "evt-urgent",
      "evt-normal",
    ]);
  });
});

describe("verifyTier1Snapshot", () => {
  const samplePageText =
    "Festival Electrónico Buenos Aires en Niceto Club. Atención: el show fue CANCELADO por motivos de fuerza mayor y se reintegran las entradas.";

  const canceledVerdict: Tier1VerifierVerdict = {
    pageMatchesEvent: true,
    status: "canceled",
    availability: "unknown",
    evidenceExcerpt: "el show fue CANCELADO por motivos de fuerza mayor",
    detectedDateChange: null,
    detectedVenueChange: null,
    confidence: "high",
  };

  it("defaults to observe-only without mutating events, then skips unchanged snapshots via diff gate", async () => {
    const { index } = fakeVectorize();
    await seedEvent("evt-obs");
    await enqueueFreshnessCheck(db, {
      eventId: "evt-obs",
      priority: "high",
      reason: "text_changed",
      needsTier1: true,
      nowMs: NOW_MS,
    });

    let llmCalls = 0;
    const first = await verifyTier1Snapshot(
      db,
      index,
      {
        eventId: "evt-obs",
        checkedUrl: "https://www.passline.com/eventos/evt-obs",
        httpStatus: 200,
        pageTitle: "Festival Electrónico Buenos Aires - Passline",
        visibleText: samplePageText,
        nowMs: NOW_MS,
      },
      {
        verifyFn: async () => {
          llmCalls++;
          return canceledVerdict;
        },
      }
    );

    expect(first).toMatchObject({
      outcome: "canceled",
      observedStatus: "canceled",
      statusApplied: false,
      observeOnly: true,
      llmCalled: true,
      skippedByDiffGate: false,
      signal: "tier1_observe_only",
    });
    expect(llmCalls).toBe(1);
    expect(
      (
        await db
          .prepare("SELECT status FROM events WHERE id = ?")
          .bind("evt-obs")
          .first<{ status: string }>()
      )?.status
    ).toBe("scheduled");
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM event_freshness_queue WHERE event_id = ?"
        )
        .bind("evt-obs")
        .first("n")
    ).toBe(0);

    const saved = await db
      .prepare(
        "SELECT verification_tier, observed_status, evidence_excerpt, observe_only, status_applied FROM event_liveness_checks WHERE event_id = ?"
      )
      .bind("evt-obs")
      .first();
    expect(saved).toEqual({
      verification_tier: "tier1",
      observed_status: "canceled",
      evidence_excerpt: "el show fue CANCELADO por motivos de fuerza mayor",
      observe_only: 1,
      status_applied: 0,
    });

    // Re-queue same page with same normalized text -> diff gate skips LLM
    await enqueueFreshnessCheck(db, {
      eventId: "evt-obs",
      priority: "normal",
      reason: "js_shell",
      needsTier1: true,
      nowMs: NOW_MS + 60_000,
    });
    const second = await verifyTier1Snapshot(
      db,
      index,
      {
        eventId: "evt-obs",
        checkedUrl: "https://www.passline.com/eventos/evt-obs",
        httpStatus: 200,
        pageTitle: "Festival Electrónico Buenos Aires - Passline",
        visibleText: `  ${samplePageText}  `,
        nowMs: NOW_MS + 60_000,
      },
      {
        verifyFn: async () => {
          llmCalls++;
          return canceledVerdict;
        },
      }
    );
    expect(second.skippedByDiffGate).toBe(true);
    expect(second.llmCalled).toBe(false);
    expect(llmCalls).toBe(1);
  });

  it("rejects non-verbatim excerpts or mismatched titles via deterministic guardrails even with autoApply", async () => {
    const { index } = fakeVectorize();
    await seedEvent("evt-guard");

    const nonVerbatim = await verifyTier1Snapshot(
      db,
      index,
      {
        eventId: "evt-guard",
        checkedUrl: "https://www.passline.com/eventos/evt-guard",
        httpStatus: 200,
        pageTitle: "Festival Electrónico Buenos Aires",
        visibleText:
          "Festival Electrónico Buenos Aires en Niceto Club. Entradas disponibles para el sábado por la noche en Palermo.",
        nowMs: NOW_MS,
      },
      {
        autoApply: true,
        verifyFn: async () => ({
          ...canceledVerdict,
          evidenceExcerpt: "Texto inventado que no existe en la página",
        }),
      }
    );
    expect(nonVerbatim).toMatchObject({
      guardrailRejected: true,
      observedStatus: "uncertain",
      outcome: "ok",
      statusApplied: false,
      signal: "tier1_guardrail_rejected",
    });

    const mismatchedTitle = await verifyTier1Snapshot(
      db,
      index,
      {
        eventId: "evt-guard",
        checkedUrl: "https://www.passline.com/eventos/evt-guard",
        httpStatus: 200,
        pageTitle: "Otro Concierto Totalmente Distinto",
        visibleText:
          "Este otro evento distinto fue cancelado por la organización hoy mismo y no corresponde al evento buscado.",
        nowMs: NOW_MS + 1_000,
        forceVerify: true,
      },
      {
        autoApply: true,
        verifyFn: async () => ({
          ...canceledVerdict,
          evidenceExcerpt: "Este otro evento distinto fue cancelado",
        }),
      }
    );
    expect(mismatchedTitle.guardrailRejected).toBe(true);
    expect(
      (
        await db
          .prepare("SELECT status FROM events WHERE id = ?")
          .bind("evt-guard")
          .first<{ status: string }>()
      )?.status
    ).toBe("scheduled");
  });

  it("autoApply overrides event_intake_protection while honoring publisher_field_lock, and keeps sold_out internal", async () => {
    const { index, vectors } = fakeVectorize();
    await seedEvent("evt-protected");
    await seedEvent("evt-locked");
    await seedEvent("evt-soldout");

    await index.upsert([
      {
        id: "evt-protected",
        values: [0.3],
        metadata: { status: "scheduled", starts_at: Date.parse(FUTURE_START) },
      },
    ]);

    // Intake-protected status should still be overridden by verified Tier 1 check when autoApply=true
    await db.batch([
      db.prepare(
        "INSERT INTO intake_candidates (id, revision, payload) VALUES ('cand-1', 1, '{}')"
      ),
      db.prepare(
        "INSERT INTO intake_plans (id, candidate_id, revision, action, event_id, payload, evidence, reasons) VALUES ('plan-1', 'cand-1', 1, 'create', 'evt-protected', '{}', '[]', '[]')"
      ),
      db.prepare(
        "INSERT INTO event_intake_protection (event_id, fields, plan_id, authority, observed_at) VALUES ('evt-protected', '[\"status\"]', 'plan-1', 2, '2026-12-12T10:00:00.000Z')"
      ),
    ]);

    // Publisher lock on status must NOT be overridden
    await db
      .prepare(
        "INSERT INTO publisher_field_lock (event_id, field, operation) VALUES ('evt-locked', 'status', 'op-1')"
      )
      .run();

    const appliedRes = await verifyTier1Snapshot(
      db,
      index,
      {
        eventId: "evt-protected",
        checkedUrl: "https://www.passline.com/eventos/evt-protected",
        httpStatus: 200,
        pageTitle: "Festival Electrónico Buenos Aires",
        visibleText: samplePageText,
        nowMs: NOW_MS,
      },
      { autoApply: true, verifyFn: async () => canceledVerdict }
    );
    expect(appliedRes).toMatchObject({
      outcome: "canceled",
      statusApplied: true,
      statusKept: false,
      observeOnly: false,
    });
    expect(
      (
        await db
          .prepare("SELECT status FROM events WHERE id = ?")
          .bind("evt-protected")
          .first<{ status: string }>()
      )?.status
    ).toBe("canceled");
    expect(vectors.get("evt-protected")?.metadata?.status).toBe("canceled");

    const lockedRes = await verifyTier1Snapshot(
      db,
      index,
      {
        eventId: "evt-locked",
        checkedUrl: "https://www.passline.com/eventos/evt-locked",
        httpStatus: 200,
        pageTitle: "Festival Electrónico Buenos Aires",
        visibleText: samplePageText,
        nowMs: NOW_MS,
      },
      { autoApply: true, verifyFn: async () => canceledVerdict }
    );
    expect(lockedRes).toMatchObject({
      outcome: "canceled",
      statusApplied: false,
      statusKept: true,
      signal: "tier1_publisher_locked",
    });
    expect(
      (
        await db
          .prepare("SELECT status FROM events WHERE id = ?")
          .bind("evt-locked")
          .first<{ status: string }>()
      )?.status
    ).toBe("scheduled");

    const soldOutRes = await verifyTier1Snapshot(
      db,
      index,
      {
        eventId: "evt-soldout",
        checkedUrl: "https://www.passline.com/eventos/evt-soldout",
        httpStatus: 200,
        pageTitle: "Festival Electrónico Buenos Aires",
        visibleText:
          "Festival Electrónico Buenos Aires en Niceto Club. Todas las entradas están agotadas para esta función.",
        nowMs: NOW_MS,
      },
      {
        autoApply: true,
        verifyFn: async () => ({
          pageMatchesEvent: true,
          status: "scheduled",
          availability: "sold_out",
          evidenceExcerpt: "Todas las entradas están agotadas",
          detectedDateChange: null,
          detectedVenueChange: null,
          confidence: "high",
        }),
      }
    );
    expect(soldOutRes).toMatchObject({
      outcome: "sold_out",
      availability: "sold_out",
      observedStatus: "scheduled",
      statusApplied: false,
    });
    expect(
      (
        await db
          .prepare("SELECT status FROM events WHERE id = ?")
          .bind("evt-soldout")
          .first<{ status: string }>()
      )?.status
    ).toBe("scheduled");
  });
});
