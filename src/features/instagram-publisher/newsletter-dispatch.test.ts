import { describe, expect, it, vi } from "vitest";

import type { NewsletterPublishResponse } from "#shared/contracts/newsletter.ts";

import {
  NEWSLETTER_ALERT_FAILURE_THRESHOLD,
  NEWSLETTER_STALLED_BACKFILL_TICKS,
  dispatchWeeklyNewsletters,
  type NewsletterDispatchDraft,
  type NewsletterDispatchHost,
} from "./newsletter-dispatch.ts";

function makeResponse(
  overrides: Partial<NewsletterPublishResponse> = {}
): NewsletterPublishResponse {
  return {
    ok: true,
    status: "completed",
    weekFriday: "2027-01-01",
    validEventIds: ["e-1", "e-2"],
    droppedEventIds: [],
    reason: null,
    editions: [
      {
        locale: "es",
        status: "sent",
        recipientCount: 120,
        broadcastId: "bc-es",
        subject: "Este finde en Buenos Aires",
        reason: null,
      },
      {
        locale: "en",
        status: "sent",
        recipientCount: 45,
        broadcastId: "bc-en",
        subject: "This weekend in Buenos Aires",
        reason: null,
      },
    ],
    ...overrides,
  };
}

function makeDraft(
  overrides: Partial<NewsletterDispatchDraft> = {}
): NewsletterDispatchDraft {
  return {
    id: "finde-2027-01-01",
    format: "finde",
    from: "2027-01-01",
    state: "published",
    events: [{ id: "e-1" }, { id: "e-2" }],
    ...overrides,
  };
}

function makeHost(
  drafts: NewsletterDispatchDraft[],
  overrides: Partial<NewsletterDispatchHost> = {}
) {
  const byId = new Map(drafts.map((d) => [d.id, d]));
  const saved: NewsletterDispatchDraft[] = [];
  const alerts: Array<{
    key: string;
    title: string;
    text: string;
    fingerprint?: string | undefined;
  }> = [];
  const resolved: Array<{ key: string; text?: string | undefined }> = [];
  const logs: string[] = [];

  const host: NewsletterDispatchHost = {
    config: {
      enabled: true,
      endpoint: "https://baeventos.com/api/newsletter/publish",
      tokenFile: "/tmp/synthetic-nl-token",
    },
    maxPublishFailures: 6,
    now: () => new Date("2027-01-01T16:00:00.000Z"),
    draftIds: () => [...byId.keys()],
    loadDraft: (id) => byId.get(id) ?? null,
    save: (draft) => {
      saved.push(structuredClone(draft));
      byId.set(draft.id, draft);
    },
    publishNewsletter: vi.fn(async () => makeResponse()),
    alert: vi.fn(async (key, title, text, fingerprint) => {
      alerts.push({ key, title, text, fingerprint });
      return true;
    }),
    resolveAlert: vi.fn(async (key, text) => {
      resolved.push({ key, text });
      return true;
    }),
    log: (msg) => logs.push(msg),
    ...overrides,
  };

  return { host, byId, saved, alerts, resolved, logs };
}

describe("dispatchWeeklyNewsletters", () => {
  it("skips work when disabled, missing publisher, non-finde, unpublished, settled, capped, or past deadline", async () => {
    const publishNewsletter = vi.fn();

    const disabled = makeHost([makeDraft()], {
      config: { enabled: false, endpoint: "x", tokenFile: "y" },
      publishNewsletter,
    });
    await dispatchWeeklyNewsletters(disabled.host);
    expect(publishNewsletter).not.toHaveBeenCalled();

    const noPublisher = makeHost([makeDraft()], {
      publishNewsletter: undefined,
    });
    await dispatchWeeklyNewsletters(noPublisher.host);

    const eligibleAtDeadline = makeHost(
      [
        makeDraft({ id: "hoy-2027-01-01", format: "hoy" }),
        makeDraft({ id: "finde-2027-01-08", state: "previewed" }),
        makeDraft({
          id: "finde-2027-01-15",
          newsletter: {
            status: "sent",
            at: "2027-01-01T00:00:00Z",
            failures: 0,
          },
        }),
        makeDraft({
          id: "finde-2027-01-22",
          newsletter: {
            status: "skipped",
            at: "2027-01-01T00:00:00Z",
            failures: 0,
          },
        }),
        makeDraft({
          id: "finde-2027-01-29",
          newsletter: {
            status: "held",
            at: "2027-01-01T00:00:00Z",
            failures: 0,
            alertPending: false,
          },
        }),
        makeDraft({
          id: "finde-2027-02-05",
          newsletter: {
            status: "failed",
            at: "2027-01-01T00:00:00Z",
            failures: 6,
          },
        }),
        makeDraft({ id: "finde-2027-01-01" }),
      ],
      {
        // finde-2027-01-01 deadline is 2027-01-01T21:00:00.000Z
        now: () => new Date("2027-01-01T21:00:00.000Z"),
        publishNewsletter,
      }
    );
    await dispatchWeeklyNewsletters(eligibleAtDeadline.host);
    expect(publishNewsletter).not.toHaveBeenCalled();
  });

  it("retries undelivered held alerts without re-publishing and clears alertPending only on delivery", async () => {
    const draft = makeDraft({
      newsletter: {
        status: "held",
        at: "2027-01-01T15:00:00.000Z",
        failures: 0,
        reason: "Only 1 event remained",
        alertPending: true,
      },
    });
    const publishNewsletter = vi.fn();

    // Delivery fails -> alertPending remains true and draft is not re-saved.
    const failedAlert = makeHost([draft], {
      publishNewsletter,
      alert: vi.fn(async () => false),
    });
    await dispatchWeeklyNewsletters(failedAlert.host);
    expect(publishNewsletter).not.toHaveBeenCalled();
    expect(failedAlert.byId.get(draft.id)!.newsletter?.alertPending).toBe(true);
    expect(failedAlert.saved).toHaveLength(0);

    // Delivery succeeds -> alertPending flips to false and is persisted.
    const okAlert = makeHost([draft], { publishNewsletter });
    await dispatchWeeklyNewsletters(okAlert.host);
    expect(publishNewsletter).not.toHaveBeenCalled();
    expect(okAlert.byId.get(draft.id)!.newsletter?.alertPending).toBe(false);
    expect(okAlert.saved).toHaveLength(1);
    expect(okAlert.alerts[0]?.fingerprint).toBe(
      "held:2027-01-01:Only 1 event remained"
    );
  });

  it("records held responses with alertPending tied to alert delivery", async () => {
    const draft = makeDraft();
    const res = makeResponse({
      ok: false,
      status: "held",
      reason: "Too few events",
      editions: [],
    });
    const ctx = makeHost([draft], {
      publishNewsletter: vi.fn(async () => res),
      alert: vi.fn(async () => false),
    });
    await dispatchWeeklyNewsletters(ctx.host);

    const updated = ctx.byId.get(draft.id)!.newsletter!;
    expect(updated.status).toBe("held");
    expect(updated.alertPending).toBe(true);
    expect(updated.reason).toBe("Too few events");
  });

  it("tracks syncing backfill ticks without counting failures until stalled, then alerts at threshold", async () => {
    const syncResponse = makeResponse({
      ok: false,
      status: "syncing",
      reason: "Backfilling Resend contacts",
      editions: [],
    });

    // Tick 20: not stalled yet -> failures stays 0, no alert.
    const notStalled = makeHost(
      [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 0,
            backfillTicks: NEWSLETTER_STALLED_BACKFILL_TICKS - 1,
          },
        }),
      ],
      { publishNewsletter: vi.fn(async () => syncResponse) }
    );
    await dispatchWeeklyNewsletters(notStalled.host);
    expect(notStalled.byId.get("finde-2027-01-01")!.newsletter).toMatchObject({
      status: "failed",
      failures: 0,
      backfillTicks: NEWSLETTER_STALLED_BACKFILL_TICKS,
    });
    expect(notStalled.alerts).toHaveLength(0);

    // Tick 21 with 2 prior failures -> increments failures to 3 and raises stalled alert.
    const stalled = makeHost(
      [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: NEWSLETTER_ALERT_FAILURE_THRESHOLD - 1,
            backfillTicks: NEWSLETTER_STALLED_BACKFILL_TICKS,
          },
        }),
      ],
      { publishNewsletter: vi.fn(async () => syncResponse) }
    );
    await dispatchWeeklyNewsletters(stalled.host);
    expect(stalled.byId.get("finde-2027-01-01")!.newsletter).toMatchObject({
      status: "failed",
      failures: NEWSLETTER_ALERT_FAILURE_THRESHOLD,
      backfillTicks: NEWSLETTER_STALLED_BACKFILL_TICKS + 1,
    });
    expect(stalled.alerts).toHaveLength(1);
    expect(stalled.alerts[0]?.title).toContain("newsletter sync stalled");
    expect(stalled.alerts[0]?.fingerprint).toBe("syncing:2027-01-01");
  });

  it("handles unsettled editions, thrown errors, and alert escalation at failure threshold", async () => {
    const partialFail = makeResponse({
      ok: true,
      status: "completed",
      editions: [
        {
          locale: "es",
          status: "sent",
          recipientCount: 100,
          broadcastId: "bc-es",
          subject: "ES",
          reason: null,
        },
        {
          locale: "en",
          status: "sending",
          recipientCount: 20,
          broadcastId: "bc-en",
          subject: "EN",
          reason: null,
        },
      ],
    });

    // 2nd failure: persisted but below alert threshold.
    const belowThreshold = makeHost(
      [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 1,
          },
        }),
      ],
      { publishNewsletter: vi.fn(async () => partialFail) }
    );
    await dispatchWeeklyNewsletters(belowThreshold.host);
    expect(
      belowThreshold.byId.get("finde-2027-01-01")!.newsletter
    ).toMatchObject({
      status: "failed",
      failures: 2,
      reason: "en: sending",
    });
    expect(belowThreshold.alerts).toHaveLength(0);

    // 3rd failure from thrown error: logs, increments failures to 3, and alerts.
    const thrown = makeHost(
      [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 2,
          },
        }),
      ],
      {
        publishNewsletter: vi.fn(async () => {
          throw new Error("Network reset");
        }),
      }
    );
    await dispatchWeeklyNewsletters(thrown.host);
    expect(thrown.byId.get("finde-2027-01-01")!.newsletter).toMatchObject({
      status: "failed",
      failures: 3,
      reason: "Network reset",
    });
    expect(thrown.logs[0]).toContain("Network reset");
    expect(thrown.alerts).toHaveLength(1);
    expect(thrown.alerts[0]?.text).toContain("(3/6)");
    expect(thrown.alerts[0]?.fingerprint).toBe(
      "error:2027-01-01:Network reset"
    );
  });

  it("classifies sent vs all-skipped editions and resolves any open alert", async () => {
    const sentCtx = makeHost([makeDraft()]);
    await dispatchWeeklyNewsletters(sentCtx.host);
    expect(sentCtx.byId.get("finde-2027-01-01")!.newsletter).toMatchObject({
      status: "sent",
      reason: null,
      editions: [
        {
          locale: "es",
          status: "sent",
          recipientCount: 120,
          broadcastId: "bc-es",
        },
        {
          locale: "en",
          status: "sent",
          recipientCount: 45,
          broadcastId: "bc-en",
        },
      ],
    });
    expect(sentCtx.resolved).toHaveLength(1);
    expect(sentCtx.resolved[0]?.text).toContain("settled (sent)");

    const skippedCtx = makeHost([makeDraft()], {
      publishNewsletter: vi.fn(async () =>
        makeResponse({
          editions: [
            {
              locale: "es",
              status: "skipped",
              recipientCount: 0,
              broadcastId: null,
              subject: "ES",
              reason: "No subscribers",
            },
            {
              locale: "en",
              status: "skipped",
              recipientCount: 0,
              broadcastId: null,
              subject: "EN",
              reason: "No subscribers",
            },
          ],
        })
      ),
    });
    await dispatchWeeklyNewsletters(skippedCtx.host);
    expect(skippedCtx.byId.get("finde-2027-01-01")!.newsletter?.status).toBe(
      "skipped"
    );
    expect(skippedCtx.resolved[0]?.text).toContain("settled (skipped)");
  });
});
