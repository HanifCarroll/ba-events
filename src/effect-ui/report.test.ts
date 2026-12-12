/**
 * Miniflare D1 integration tests for POST /api/events/:id/report via Effect HttpApi.
 */

import type { D1Database } from "@cloudflare/workers-types";
import { Layer } from "effect";
import { HttpRouter } from "effect/http";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { useD1Binding } from "#shared/lib/db/d1-binding.server.ts";
import { useCloudflareBindings } from "#shared/lib/db/search-bindings.server.ts";

import { freshD1 } from "../../tests/support/d1.ts";
import {
  BaEventosBackendLive,
  BaEventosSecurityMiddleware,
  BaEventosServerRoutes,
} from "./server/BaEventosServerLive.ts";

const NOW_MS = Date.parse("2026-12-12T15:00:00.000Z");
const FUTURE_START = "2026-12-13T23:00:00.000Z";

let db: D1Database;
let dispose: () => Promise<void>;
let alertCalls: string[] = [];
function makeReportWebApp() {
  const layer = Layer.mergeAll(
    BaEventosServerRoutes,
    BaEventosSecurityMiddleware
  ).pipe(Layer.provide(BaEventosBackendLive));
  return HttpRouter.toWebHandler(layer, { disableLogger: true });
}

let webApp: ReturnType<typeof makeReportWebApp>;

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
  const testEnv = {
    DB: db,
    EMAIL: {
      async send(msg: { subject: string; text: string }) {
        alertCalls.push(msg.text);
        return {};
      },
    },
  };
  (globalThis as { __baEventosTestEnv?: unknown }).__baEventosTestEnv = testEnv;
  useD1Binding({ DB: db });
  useCloudflareBindings({ DB: db });
  webApp = makeReportWebApp();
}, 60_000);

afterAll(async () => {
  delete (globalThis as { __baEventosTestEnv?: unknown }).__baEventosTestEnv;
  useD1Binding({});
  useCloudflareBindings({});
  await webApp?.dispose();
  await dispose?.();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  alertCalls = [];
  await db.batch([
    db.prepare("DELETE FROM event_issue_reports"),
    db.prepare("DELETE FROM event_freshness_queue"),
    db.prepare("DELETE FROM rate_limit_windows"),
    db.prepare("DELETE FROM events"),
  ]);
  await db
    .prepare(
      `INSERT INTO events (id, name, source, link, ticket_url, starts_at, status, scope)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "evt-passline",
      "Noche Electrónica",
      "instagram",
      "https://www.instagram.com/p/N/",
      "https://www.passline.com/eventos/noche",
      FUTURE_START,
      "scheduled",
      "in",
      "evt-ig-only",
      "Fiesta Sin Ticket",
      "instagram",
      "https://www.instagram.com/p/IG/",
      null,
      FUTURE_START,
      "scheduled",
      "in"
    )
    .run();
});

async function postReport(
  eventId: string,
  payload: unknown,
  options: { ip?: string; rawBody?: string; origin?: string } = {}
) {
  const ip = options.ip ?? "203.0.113.10";
  const request = new Request(
    `https://baeventos.com/api/events/${eventId}/report`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": ip,
        origin: options.origin ?? "https://baeventos.com",
      },
      body: options.rawBody ?? JSON.stringify(payload),
    }
  );
  return webApp.handler(request);
}

describe("POST /api/events/:id/report", () => {
  it("stores valid report, enqueues urgent Tier-1 check for external URL, and alerts once within 12h", async () => {
    vi.stubEnv("FEEDBACK_ALERT_TO", "ops@baeventos.com");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW_MS));

    const res = await postReport("evt-passline", {
      issueType: "canceled",
      note: "El bar publicó en historias que se suspendió por lluvia.",
      locale: "es",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, queuedCheck: true });

    const report = await db
      .prepare(
        "SELECT issue_type, note, locale, alerted_at FROM event_issue_reports WHERE event_id = ?"
      )
      .bind("evt-passline")
      .first();
    expect(report).toEqual({
      issue_type: "canceled",
      note: "El bar publicó en historias que se suspendió por lluvia.",
      locale: "es",
      alerted_at: new Date(NOW_MS).toISOString(),
    });

    const queued = await db
      .prepare(
        "SELECT priority, reason, needs_tier1 FROM event_freshness_queue WHERE event_id = ?"
      )
      .bind("evt-passline")
      .first();
    expect(queued).toEqual({
      priority: "urgent",
      reason: "user_report",
      needs_tier1: 1,
    });
    expect(alertCalls).toHaveLength(1);
    expect(alertCalls[0]).toContain("Noche Electrónica (canceled)");

    vi.setSystemTime(new Date(NOW_MS + 60 * 60 * 1000));
    const secondRes = await postReport(
      "evt-passline",
      { issueType: "wrong_time", locale: "en" },
      { ip: "203.0.113.11" }
    );
    expect(secondRes.status).toBe(200);
    expect(alertCalls).toHaveLength(1);
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM event_issue_reports WHERE event_id = ?"
        )
        .bind("evt-passline")
        .first("n")
    ).toBe(2);

    const dupRes = await postReport(
      "evt-passline",
      { issueType: "canceled" },
      { ip: "203.0.113.10" }
    );
    expect(dupRes.status).toBe(200);
    expect(await dupRes.json()).toEqual({ ok: true, duplicate: true });
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM event_issue_reports WHERE event_id = ?"
        )
        .bind("evt-passline")
        .first("n")
    ).toBe(2);
  });

  it("skips freshness queue when event has only an uncheckable Instagram URL, and handles honeypot silently", async () => {
    vi.stubEnv("FEEDBACK_ALERT_TO", "ops@baeventos.com");

    const hpRes = await postReport("evt-ig-only", {
      issueType: "canceled",
      website: "https://spam.invalid",
    });
    expect(hpRes.status).toBe(200);
    expect(await hpRes.json()).toEqual({ ok: true });
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM event_issue_reports")
        .first("n")
    ).toBe(0);
    expect(alertCalls).toHaveLength(0);

    const igRes = await postReport("evt-ig-only", {
      issueType: "sold_out",
      locale: "en",
    });
    expect(igRes.status).toBe(200);
    expect(await igRes.json()).toEqual({ ok: true, queuedCheck: false });
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM event_freshness_queue")
        .first("n")
    ).toBe(0);
    expect(alertCalls).toHaveLength(1);
  });

  it("rejects cross-origin CSRF, invalid payloads, unknown events, and excessive request rates", async () => {
    expect(
      (
        await postReport(
          "evt-passline",
          { issueType: "canceled" },
          { origin: "https://evil.invalid" }
        )
      ).status
    ).toBe(403);
    expect(
      (await postReport("evt-passline", { issueType: "bogus" })).status
    ).toBe(400);
    expect(
      (await postReport("evt-passline", {}, { rawBody: "{not json" })).status
    ).toBe(400);
    expect(
      (
        await postReport("evt-passline", {
          issueType: "other",
          note: "a".repeat(301),
        })
      ).status
    ).toBe(400);
    expect(
      (await postReport("missing-event-id", { issueType: "canceled" })).status
    ).toBe(404);

    for (let i = 0; i < 10; i++) {
      const ok = await postReport(
        "evt-ig-only",
        { issueType: "other", website: "bot" },
        { ip: "198.51.100.77" }
      );
      expect(ok.status).toBe(200);
    }
    const limited = await postReport(
      "evt-ig-only",
      { issueType: "other" },
      { ip: "198.51.100.77" }
    );
    expect(limited.status).toBe(429);
  });
});
