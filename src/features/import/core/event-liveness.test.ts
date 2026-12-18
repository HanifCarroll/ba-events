/** Unit and Miniflare D1 tests for imminent-event liveness checks. */
import type { D1Database } from "@cloudflare/workers-types";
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

import { CURRENT_EMBEDDING_VERSION } from "#shared/lib/ai/embeddings.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import {
  LIVENESS_NOT_FOUND_RECHECK_MS,
  LIVENESS_RECHECK_COOLDOWN_MS,
  checkImminentEventLiveness,
  extractJsonLdLiveness,
  extractNormalizedVisibleText,
  hashNormalizedText,
  probeLivenessTarget,
  resolveLivenessTarget,
} from "./event-liveness.ts";

let db: D1Database;
let dispose: () => Promise<void>;

const NOW_MS = Date.UTC(2030, 0, 10, 12, 0, 0);
const hoursFromNow = (hours: number) =>
  new Date(NOW_MS + hours * 3_600_000).toISOString();

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM event_liveness_checks"),
    db.prepare("DELETE FROM publisher_field_lock"),
    db.prepare("DELETE FROM publisher_catalog_fixes"),
    db.prepare("DELETE FROM event_intake_protection"),
    db.prepare("DELETE FROM intake_plans"),
    db.prepare("DELETE FROM intake_candidates"),
    db.prepare("DELETE FROM vector_sync"),
    db.prepare("DELETE FROM events"),
    db.prepare("DELETE FROM venues"),
  ]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function seedEvent(
  id: string,
  overrides: {
    source?: string;
    starts_at?: string;
    status?: string;
    scope?: string | null;
    link?: string | null;
    ticket_url?: string | null;
  } = {}
) {
  const row = {
    id,
    name: `Evento ${id}`,
    starts_at: overrides.starts_at ?? hoursFromNow(12),
    source: overrides.source ?? "instagram",
    status: overrides.status ?? "scheduled",
    scope: overrides.scope === undefined ? "in" : overrides.scope,
    link: overrides.link === undefined ? null : overrides.link,
    ticket_url:
      overrides.ticket_url === undefined ? null : overrides.ticket_url,
    search_document: `doc ${id}`,
    embedding_version: CURRENT_EMBEDDING_VERSION,
  };
  await db
    .prepare(
      `INSERT INTO events (
         id, name, starts_at, source, status, scope, link, ticket_url, search_document, embedding_version
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.id,
      row.name,
      row.starts_at,
      row.source,
      row.status,
      row.scope,
      row.link,
      row.ticket_url,
      row.search_document,
      row.embedding_version
    )
    .run();
}

function htmlWithJsonLd(jsonLd: unknown, extraHead = ""): Response {
  return new Response(
    `<!doctype html><html><head>${extraHead}<script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body><h1>Evento</h1></body></html>`,
    { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
  );
}

describe("resolveLivenessTarget", () => {
  it("prefers ticket_url over link, skips uncheckable social URLs, and rejects unsafe URLs", () => {
    expect(
      resolveLivenessTarget({
        source: "instagram",
        link: "https://www.instagram.com/p/ABC123/",
        ticket_url: "https://www.passline.com/eventos/show-demo",
      })
    ).toEqual({
      url: "https://www.passline.com/eventos/show-demo",
      kind: "ticket_or_event_page",
    });

    expect(
      resolveLivenessTarget({
        source: "instagram",
        link: "https://www.instagram.com/p/ABC123/",
        ticket_url: "https://wa.me/5491112345678",
      })
    ).toBeNull();

    expect(
      resolveLivenessTarget({
        source: "instagram",
        link: "https://www.instagram.com/p/ABC123/",
        ticket_url: "https://linktr.ee/venue-demo",
      })
    ).toBeNull();

    expect(
      resolveLivenessTarget({
        source: "luma",
        link: "https://lu.ma/ciclo-sintetico",
        ticket_url: null,
      })
    ).toEqual({
      url: "https://lu.ma/ciclo-sintetico",
      kind: "luma_api",
      lumaSlug: "ciclo-sintetico",
    });

    expect(
      resolveLivenessTarget({
        source: "meetup",
        link: "https://www.meetup.com/ba-tech/events/12345/",
        ticket_url: null,
      })
    ).toEqual({
      url: "https://www.meetup.com/ba-tech/events/12345/",
      kind: "meetup_page",
    });

    expect(
      resolveLivenessTarget({
        source: "ba-tourism",
        link: "http://127.0.0.1:8080/internal",
        ticket_url: "https://localhost/admin",
      })
    ).toBeNull();
  });
});

describe("extractJsonLdLiveness & probeLivenessTarget", () => {
  it("detects Luma API canceled, postponed, sold_out, 404, and 429", async () => {
    const target = {
      url: "https://lu.ma/demo-evt",
      kind: "luma_api" as const,
      lumaSlug: "demo-evt",
    };

    const canceled = await probeLivenessTarget(target, {
      fetchFn: async (input) => {
        expect(String(input)).toBe(
          "https://api2.luma.com/event/get?event_api_id=demo-evt"
        );
        return new Response(JSON.stringify({ event: { status: "canceled" } }), {
          status: 200,
        });
      },
    });
    expect(canceled).toEqual({
      outcome: "canceled",
      httpStatus: 200,
      signal: "luma_event_canceled",
    });

    const postponed = await probeLivenessTarget(target, {
      fetchFn: async () =>
        new Response(JSON.stringify({ event: { event_status: "postponed" } }), {
          status: 200,
        }),
    });
    expect(postponed).toEqual({
      outcome: "postponed",
      httpStatus: 200,
      signal: "luma_event_postponed",
    });

    const soldOut = await probeLivenessTarget(target, {
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            event: { api_id: "evt-1" },
            ticket_info: { is_sold_out: true },
          }),
          {
            status: 200,
          }
        ),
    });
    expect(soldOut).toEqual({
      outcome: "sold_out",
      httpStatus: 200,
      signal: "luma_sold_out",
    });

    const notFound = await probeLivenessTarget(target, {
      fetchFn: async () => new Response("{}", { status: 404 }),
    });
    expect(notFound).toEqual({
      outcome: "not_found",
      httpStatus: 404,
      signal: "luma_api_404",
    });

    const blocked = await probeLivenessTarget(target, {
      fetchFn: async () => new Response("{}", { status: 429 }),
    });
    expect(blocked).toEqual({
      outcome: "blocked",
      httpStatus: 429,
      signal: "http_429",
    });
  });

  it("detects Meetup __NEXT_DATA__ canceled and postponed statuses", async () => {
    const target = {
      url: "https://www.meetup.com/demo/events/1/",
      kind: "meetup_page" as const,
    };
    const nextHtml = (status: string) =>
      new Response(
        `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
          {
            props: { pageProps: { event: { status } } },
          }
        )}</script></head><body></body></html>`,
        { status: 200 }
      );

    expect(
      await probeLivenessTarget(target, {
        fetchFn: async () => nextHtml("CANCELLED"),
      })
    ).toEqual({
      outcome: "canceled",
      httpStatus: 200,
      signal: "meetup_status_canceled",
    });
    expect(
      await probeLivenessTarget(target, {
        fetchFn: async () => nextHtml("POSTPONED"),
      })
    ).toEqual({
      outcome: "postponed",
      httpStatus: 200,
      signal: "meetup_status_postponed",
    });
  });

  it("parses JSON-LD EventCancelled, EventPostponed, all-SoldOut offers, and guards multi-event calendars", () => {
    expect(
      extractJsonLdLiveness(
        `<script type="application/ld+json">${JSON.stringify({
          "@type": "MusicEvent",
          eventStatus: "https://schema.org/EventCancelled",
        })}</script>`
      )
    ).toEqual({ outcome: "canceled", signal: "jsonld_event_cancelled" });

    expect(
      extractJsonLdLiveness(
        `<script type="application/ld+json">${JSON.stringify({
          "@type": "Event",
          eventStatus: "https://schema.org/EventPostponed",
        })}</script>`
      )
    ).toEqual({ outcome: "postponed", signal: "jsonld_event_postponed" });

    expect(
      extractJsonLdLiveness(
        `<script type="application/ld+json">${JSON.stringify({
          "@type": "Event",
          offers: [
            { availability: "https://schema.org/SoldOut" },
            { availability: "https://schema.org/#SoldOut" },
            { availability: "SOLD_OUT" },
            { availability: "SoldOut" },
          ],
        })}</script>`
      )
    ).toEqual({ outcome: "sold_out", signal: "jsonld_sold_out" });

    // Partial sold-out (one tier InStock) remains ok.
    expect(
      extractJsonLdLiveness(
        `<script type="application/ld+json">${JSON.stringify({
          "@type": "Event",
          offers: [
            { availability: "https://schema.org/SoldOut" },
            { availability: "https://schema.org/InStock" },
          ],
        })}</script>`
      )
    ).toEqual({ outcome: "ok", signal: null });

    // Multi-event calendar page with one canceled event and one scheduled event stays ok.
    expect(
      extractJsonLdLiveness(
        `<script type="application/ld+json">${JSON.stringify([
          {
            "@type": "Event",
            eventStatus: "https://schema.org/EventCancelled",
          },
          {
            "@type": "Event",
            eventStatus: "https://schema.org/EventScheduled",
            offers: { availability: "SoldOut" },
          },
        ])}</script>`
      )
    ).toEqual({ outcome: "ok", signal: null });
  });

  it("classifies Cloudflare challenge HTML as blocked", async () => {
    const res = await probeLivenessTarget(
      {
        url: "https://tickets.example.com/show-1",
        kind: "ticket_or_event_page",
      },
      {
        fetchFn: async () =>
          new Response(
            "<html><head><title>Just a moment...</title></head><body>cf-browser-verification</body></html>",
            {
              status: 200,
            }
          ),
      }
    );
    expect(res).toEqual({
      outcome: "blocked",
      httpStatus: 200,
      signal: "bot_challenge",
    });
  });
});

describe("checkImminentEventLiveness on D1 + Vectorize", () => {
  it("cancels an unprotected event on explicit EventCancelled and updates Vectorize metadata", async () => {
    const { index, vectors } = fakeVectorize();
    await seedEvent("evt-meetup-cancel", {
      source: "meetup",
      link: "https://www.meetup.com/ba-demo/events/999/",
    });
    await index.upsert([
      {
        id: "evt-meetup-cancel",
        values: [0.2],
        metadata: {
          status: "scheduled",
          starts_at: Date.parse(hoursFromNow(12)),
        },
      },
    ]);

    const summary = await checkImminentEventLiveness(db, index, {
      nowMs: NOW_MS,
      fetchFn: async () =>
        htmlWithJsonLd({
          "@type": "Event",
          eventStatus: "https://schema.org/EventCancelled",
        }),
    });

    expect(summary).toMatchObject({
      selected: 1,
      checked: 1,
      canceled: 1,
      statusApplied: 1,
      statusKept: 0,
    });

    const row = await db
      .prepare("SELECT status FROM events WHERE id = ?")
      .bind("evt-meetup-cancel")
      .first<{ status: string }>();
    expect(row?.status).toBe("canceled");
    expect(vectors.get("evt-meetup-cancel")?.metadata?.status).toBe("canceled");
    const lc = await db
      .prepare(
        "SELECT outcome, status_applied FROM event_liveness_checks WHERE event_id = ?"
      )
      .bind("evt-meetup-cancel")
      .first<{ outcome: string; status_applied: number }>();
    expect(lc).toEqual({ outcome: "canceled", status_applied: 1 });
  });

  it("honors intake protection and publisher locks when explicit EventCancelled is observed", async () => {
    const { index } = fakeVectorize();
    await seedEvent("evt-intake-protected", {
      source: "instagram",
      link: "https://www.instagram.com/p/XYZ/",
      ticket_url: "https://www.passline.com/eventos/protected-show",
    });
    await db.batch([
      db.prepare(
        "INSERT INTO intake_candidates (id, revision, payload) VALUES ('c1', 1, '{}')"
      ),
      db.prepare(
        "INSERT INTO intake_plans (id, candidate_id, revision, action, event_id, payload, evidence, reasons) VALUES ('p1', 'c1', 1, 'create', 'evt-intake-protected', '{}', '[]', '[]')"
      ),
      db.prepare(
        "INSERT INTO event_intake_protection (event_id, fields, plan_id, authority, observed_at) VALUES ('evt-intake-protected', '[\"status\"]', 'p1', 2, '2030-01-01T00:00:00.000Z')"
      ),
    ]);

    await seedEvent("evt-publisher-locked", {
      source: "luma",
      link: "https://lu.ma/locked-show",
    });
    await db
      .prepare(
        "INSERT INTO publisher_field_lock (event_id, field, operation) VALUES ('evt-publisher-locked', 'status', 'op-1')"
      )
      .run();

    const summary = await checkImminentEventLiveness(db, index, {
      nowMs: NOW_MS,
      fetchFn: async (input) => {
        if (String(input).includes("api2.luma.com")) {
          return new Response(
            JSON.stringify({ event: { status: "canceled" } }),
            { status: 200 }
          );
        }
        return htmlWithJsonLd({
          "@type": "Event",
          eventStatus: "https://schema.org/EventCancelled",
        });
      },
    });

    expect(summary).toMatchObject({
      selected: 2,
      checked: 2,
      canceled: 2,
      statusApplied: 0,
      statusKept: 2,
    });

    for (const id of ["evt-intake-protected", "evt-publisher-locked"]) {
      const eventRow = await db
        .prepare("SELECT status FROM events WHERE id = ?")
        .bind(id)
        .first<{ status: string }>();
      expect(eventRow?.status).toBe("scheduled");
      const checkRow = await db
        .prepare(
          "SELECT outcome, status_applied FROM event_liveness_checks WHERE event_id = ?"
        )
        .bind(id)
        .first<{ outcome: string; status_applied: number }>();
      expect(checkRow).toEqual({ outcome: "canceled", status_applied: 0 });
    }
  });

  it("requires two consecutive 404 checks >= 2h apart on Luma/Meetup before canceling, and resets on 200", async () => {
    const { index, vectors } = fakeVectorize();
    await seedEvent("evt-luma-404", {
      source: "luma",
      link: "https://lu.ma/vanished-luma",
    });
    await index.upsert([
      {
        id: "evt-luma-404",
        values: [0.4],
        metadata: {
          status: "scheduled",
          starts_at: Date.parse(hoursFromNow(12)),
        },
      },
    ]);

    let lumaStatus = 404;
    const fetchFn = async () =>
      lumaStatus === 200
        ? new Response(JSON.stringify({ event: { api_id: "evt-1" } }), {
            status: 200,
          })
        : new Response("{}", { status: 404 });

    // 1st 404 -> keeps scheduled, consecutive_not_found = 1
    const first = await checkImminentEventLiveness(db, index, {
      nowMs: NOW_MS,
      fetchFn,
    });
    expect(first).toMatchObject({ selected: 1, notFound: 1, statusApplied: 0 });
    expect(
      (
        await db
          .prepare("SELECT status FROM events WHERE id = ?")
          .bind("evt-luma-404")
          .first<{ status: string }>()
      )?.status
    ).toBe("scheduled");

    // Within 2h cooldown -> skipped
    const withinCooldown = await checkImminentEventLiveness(db, index, {
      nowMs: NOW_MS + LIVENESS_NOT_FOUND_RECHECK_MS - 60_000,
      fetchFn,
    });
    expect(withinCooldown.selected).toBe(0);

    // After 2h cooldown, a 200 resets consecutive_not_found to 0
    lumaStatus = 200;
    const recovered = await checkImminentEventLiveness(db, index, {
      nowMs: NOW_MS + LIVENESS_NOT_FOUND_RECHECK_MS + 1_000,
      fetchFn,
    });
    expect(recovered).toMatchObject({ selected: 1, ok: 1, statusApplied: 0 });
    expect(
      (
        await db
          .prepare(
            "SELECT consecutive_not_found FROM event_liveness_checks WHERE event_id = ?"
          )
          .bind("evt-luma-404")
          .first<{ consecutive_not_found: number }>()
      )?.consecutive_not_found
    ).toBe(0);

    // Subsequent two 404s (>= 6h normal cooldown, then >= 2h not_found cooldown) -> cancels on 2nd 404
    lumaStatus = 404;
    const tStrike1 =
      NOW_MS +
      LIVENESS_NOT_FOUND_RECHECK_MS +
      LIVENESS_RECHECK_COOLDOWN_MS +
      2_000;
    const strike1 = await checkImminentEventLiveness(db, index, {
      nowMs: tStrike1,
      fetchFn,
    });
    expect(strike1).toMatchObject({
      selected: 1,
      notFound: 1,
      statusApplied: 0,
    });

    const strike2 = await checkImminentEventLiveness(db, index, {
      nowMs: tStrike1 + LIVENESS_NOT_FOUND_RECHECK_MS + 1_000,
      fetchFn,
    });
    expect(strike2).toMatchObject({
      selected: 1,
      canceled: 1,
      statusApplied: 1,
    });
    expect(
      (
        await db
          .prepare("SELECT status FROM events WHERE id = ?")
          .bind("evt-luma-404")
          .first<{ status: string }>()
      )?.status
    ).toBe("canceled");
    expect(vectors.get("evt-luma-404")?.metadata?.status).toBe("canceled");
  });

  it("never cancels on repeated 404s for ticket_or_event_page, sold_out, 403, 429, or 500", async () => {
    const { index } = fakeVectorize();
    await seedEvent("evt-passline-404", {
      ticket_url: "https://www.passline.com/eventos/cerrado",
    });
    await seedEvent("evt-sold-out", {
      ticket_url: "https://venti.com.ar/evento/agotado",
    });
    await seedEvent("evt-403", {
      ticket_url: "https://alternativateatral.com/obra1-demo",
    });
    await seedEvent("evt-500", {
      ticket_url: "https://alpogo.com/evento/caido",
    });

    const fetchFn = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("passline.com"))
        return new Response("Not found", { status: 404 });
      if (url.includes("venti.com.ar")) {
        return htmlWithJsonLd({
          "@type": "Event",
          offers: { availability: "https://schema.org/SoldOut" },
        });
      }
      if (url.includes("alternativateatral.com"))
        return new Response("Forbidden", { status: 403 });
      return new Response("Server error", { status: 500 });
    };

    await checkImminentEventLiveness(db, index, { nowMs: NOW_MS, fetchFn });
    const second = await checkImminentEventLiveness(db, index, {
      nowMs: NOW_MS + LIVENESS_NOT_FOUND_RECHECK_MS + 1_000,
      fetchFn,
    });
    expect(second.statusApplied).toBe(0);

    for (const id of [
      "evt-passline-404",
      "evt-sold-out",
      "evt-403",
      "evt-500",
    ]) {
      const row = await db
        .prepare("SELECT status FROM events WHERE id = ?")
        .bind(id)
        .first<{ status: string }>();
      expect(row?.status, id).toBe("scheduled");
    }
  });

  it("filters to the 48h in-scope scheduled window and skips uncheckable Instagram-only posts without starving limit", async () => {
    const { index } = fakeVectorize();
    await seedEvent("evt-ig-only", {
      starts_at: hoursFromNow(1),
      link: "https://www.instagram.com/p/ONLYIG/",
      ticket_url: null,
    });
    await seedEvent("evt-too-far", {
      starts_at: hoursFromNow(72),
      ticket_url: "https://www.passline.com/eventos/far",
    });
    await seedEvent("evt-out-scope", {
      starts_at: hoursFromNow(4),
      scope: "out",
      ticket_url: "https://www.passline.com/eventos/out",
    });
    await seedEvent("evt-past", {
      starts_at: hoursFromNow(-2),
      ticket_url: "https://www.passline.com/eventos/past",
    });
    await seedEvent("evt-valid", {
      starts_at: hoursFromNow(6),
      ticket_url: "https://www.passline.com/eventos/valid",
    });

    const checkedUrls: string[] = [];
    const summary = await checkImminentEventLiveness(db, index, {
      limit: 1,
      nowMs: NOW_MS,
      fetchFn: async (input) => {
        checkedUrls.push(String(input));
        return new Response("<html><body>ok</body></html>", { status: 200 });
      },
    });

    expect(summary).toMatchObject({ selected: 1, checked: 1, ok: 1 });
    expect(checkedUrls).toEqual(["https://www.passline.com/eventos/valid"]);
  });

  it("does nothing when DB_READ_ONLY=1", async () => {
    vi.stubEnv("DB_READ_ONLY", "1");
    const { index } = fakeVectorize();
    await seedEvent("evt-ro", {
      ticket_url: "https://www.passline.com/eventos/ro",
    });
    const summary = await checkImminentEventLiveness(db, index, {
      nowMs: NOW_MS,
      fetchFn: async () => {
        throw new Error("Must not fetch in read-only mode");
      },
    });
    expect(summary.selected).toBe(0);
  });

  it("hashes normalized HTML visible text, escalates blocked/js_shell/text_changed to Tier 1, and preserves baseline hash on transient errors", async () => {
    const { index } = fakeVectorize();
    const longBodyText =
      "Ciclo de Jazz en Vivo en Palermo con entradas anticipadas disponibles en puerta y por web. Apertura de puertas a las 21:00 horas en el salón principal con música instrumental, artistas invitados y barra abierta toda la noche.";
    expect(
      extractNormalizedVisibleText(
        `<html><head><script>console.log(1)</script><style>.x{}</style></head><body><h1>${longBodyText}</h1></body></html>`
      )
    ).toBe(longBodyText);
    const initialHash = await hashNormalizedText(longBodyText);
    expect(initialHash).toMatch(/^[0-9a-f]{64}$/);

    await seedEvent("evt-blocked", {
      starts_at: hoursFromNow(24),
      ticket_url: "https://tickets.example.test/blocked",
    });
    await seedEvent("evt-js-shell", {
      starts_at: hoursFromNow(24),
      ticket_url: "https://tickets.example.test/spa",
    });
    await seedEvent("evt-text-diff", {
      starts_at: hoursFromNow(24),
      ticket_url: "https://tickets.example.test/diff",
    });

    let mode: "initial" | "changed" | "blocked_later" = "initial";
    const fetchFn = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/blocked"))
        return new Response("Forbidden", { status: 403 });
      if (url.endsWith("/spa"))
        return new Response('<html><body><div id="root"></div></body></html>', {
          status: 200,
        });
      if (mode === "initial")
        return new Response(
          `<html><body><main>${longBodyText}</main></body></html>`,
          { status: 200 }
        );
      if (mode === "changed") {
        return new Response(
          `<html><body><main>${longBodyText} ATENCION FECHA REPROGRAMADA PARA EL PROXIMO MES.</main></body></html>`,
          { status: 200 }
        );
      }
      return new Response("Server error", { status: 500 });
    };

    await checkImminentEventLiveness(db, index, { nowMs: NOW_MS, fetchFn });
    const qBlocked = await db
      .prepare(
        "SELECT reason, needs_tier1 FROM event_freshness_queue WHERE event_id = ?"
      )
      .bind("evt-blocked")
      .first();
    const qShell = await db
      .prepare(
        "SELECT reason, needs_tier1 FROM event_freshness_queue WHERE event_id = ?"
      )
      .bind("evt-js-shell")
      .first();
    const qDiff0 = await db
      .prepare(
        "SELECT reason, needs_tier1 FROM event_freshness_queue WHERE event_id = ?"
      )
      .bind("evt-text-diff")
      .first();
    const checkDiff0 = await db
      .prepare(
        "SELECT content_hash, verification_tier FROM event_liveness_checks WHERE event_id = ?"
      )
      .bind("evt-text-diff")
      .first<{ content_hash: string | null; verification_tier: string }>();

    expect(qBlocked).toEqual({ reason: "blocked", needs_tier1: 1 });
    expect(qShell).toEqual({ reason: "js_shell", needs_tier1: 1 });
    expect(qDiff0).toBeNull();
    expect(checkDiff0).toEqual({
      content_hash: initialHash,
      verification_tier: "tier0",
    });

    // On subsequent Tier 0 run after cooldown, changed text enqueues Tier 1 with reason = 'text_changed'
    mode = "changed";
    const t2 = NOW_MS + LIVENESS_RECHECK_COOLDOWN_MS + 1_000;
    await checkImminentEventLiveness(db, index, { nowMs: t2, fetchFn });
    const qDiff1 = await db
      .prepare(
        "SELECT reason, needs_tier1 FROM event_freshness_queue WHERE event_id = ?"
      )
      .bind("evt-text-diff")
      .first();
    const changedHash = (
      await db
        .prepare(
          "SELECT content_hash FROM event_liveness_checks WHERE event_id = ?"
        )
        .bind("evt-text-diff")
        .first<{ content_hash: string }>()
    )?.content_hash;
    expect(qDiff1).toEqual({ reason: "text_changed", needs_tier1: 1 });
    expect(changedHash).not.toBe(initialHash);

    // Subsequent 500 error preserves existing non-null content_hash
    mode = "blocked_later";
    await checkImminentEventLiveness(db, index, {
      nowMs: t2 + LIVENESS_RECHECK_COOLDOWN_MS + 1_000,
      fetchFn,
    });
    const preservedHash = await db
      .prepare(
        "SELECT content_hash, outcome FROM event_liveness_checks WHERE event_id = ?"
      )
      .bind("evt-text-diff")
      .first<{ content_hash: string; outcome: string }>();
    expect(preservedHash).toEqual({
      content_hash: changedHash,
      outcome: "error",
    });
  });
});
