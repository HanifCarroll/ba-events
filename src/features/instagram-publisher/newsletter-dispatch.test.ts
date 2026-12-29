import { describe, expect, it, vi } from "vitest";

import type { NewsletterPublishResponse } from "#shared/contracts/newsletter.ts";

import {
  dispatchWeeklyNewsletters,
  type NewsletterDispatchConfig,
  type NewsletterDispatchDraft,
  type NewsletterDispatchHost,
} from "./newsletter-dispatch.ts";

const DEFAULT_CONFIG: NewsletterDispatchConfig = {
  enabled: true,
  endpoint: "https://baeventos.com/api/newsletter/publish",
  tokenFile: "/tmp/nl-token",
};

const BEFORE_DEADLINE = new Date("2027-01-01T16:00:00.000Z");
const EXPECTED_KEY = "draft/finde-2027-01-01/newsletter";
const EXPECTED_TITLE_PREFIX = "Instagram Este finde carousel for Jan 1–3";

function makeDraft(
  overrides: Partial<NewsletterDispatchDraft> = {}
): NewsletterDispatchDraft {
  return {
    id: "finde-2027-01-01",
    format: "finde",
    from: "2027-01-01",
    state: "published",
    events: [{ id: "e-1" }, { id: "e-2" }, { id: "e-3" }],
    ...overrides,
  };
}

function makeResponse(
  overrides: Partial<NewsletterPublishResponse> = {}
): NewsletterPublishResponse {
  return {
    ok: true,
    weekFriday: "2027-01-01",
    status: "completed",
    validEventIds: ["e-1", "e-2", "e-3"],
    droppedEventIds: [],
    reason: null,
    editions: [
      {
        locale: "es",
        status: "sent",
        recipientCount: 10,
        broadcastId: "b-es",
        subject: "Este finde",
        reason: null,
      },
      {
        locale: "en",
        status: "sent",
        recipientCount: 5,
        broadcastId: "b-en",
        subject: "Este finde",
        reason: null,
      },
    ],
    ...overrides,
  };
}

interface AlertCall {
  readonly key: string;
  readonly title: string;
  readonly text: string;
  readonly fingerprint: string | undefined;
}

interface ResolveCall {
  readonly key: string;
  readonly text: string | undefined;
}

interface HarnessOptions {
  drafts: ReadonlyArray<NewsletterDispatchDraft>;
  extraIds?: ReadonlyArray<string>;
  now?: Date;
  config?: NewsletterDispatchConfig | undefined;
  maxPublishFailures?: number;
  publishNewsletter?: NewsletterDispatchHost["publishNewsletter"] | null;
  alertResult?: boolean | (() => Promise<boolean>);
  resolveAlertResult?: boolean;
}

function createHarness(options: HarnessOptions) {
  // Store cloned drafts; save() is the ONLY way mutations persist across ticks.
  const store = new Map<string, NewsletterDispatchDraft>(
    options.drafts.map((d) => [d.id, structuredClone(d)])
  );
  const allIds = [
    ...options.drafts.map((d) => d.id),
    ...(options.extraIds ?? []),
  ];
  const saved: NewsletterDispatchDraft[] = [];
  const alerts: AlertCall[] = [];
  const resolved: ResolveCall[] = [];
  const logs: string[] = [];
  const publishCalls: Array<{
    readonly weekFriday: string;
    readonly eventIds: ReadonlyArray<string>;
    readonly endpoint: string;
    readonly tokenFile: string;
  }> = [];
  const draftIds = vi.fn(() => allIds);

  const defaultPublisher: NonNullable<
    NewsletterDispatchHost["publishNewsletter"]
  > = async (input) => {
    publishCalls.push(input);
    return makeResponse({ weekFriday: input.weekFriday });
  };

  const publisher =
    options.publishNewsletter === null
      ? undefined
      : options.publishNewsletter
        ? async (input: {
            readonly weekFriday: string;
            readonly eventIds: ReadonlyArray<string>;
            readonly endpoint: string;
            readonly tokenFile: string;
          }) => {
            publishCalls.push(input);
            return options.publishNewsletter!(input);
          }
        : defaultPublisher;

  const host: NewsletterDispatchHost = {
    config: "config" in options ? options.config : DEFAULT_CONFIG,
    maxPublishFailures: options.maxPublishFailures ?? 6,
    now: () => options.now ?? BEFORE_DEADLINE,
    draftIds,
    loadDraft: (id) => {
      const found = store.get(id);
      return found ? structuredClone(found) : null;
    },
    save: (draft) => {
      const snapshot = structuredClone(draft);
      store.set(draft.id, snapshot);
      saved.push(structuredClone(snapshot));
    },
    publishNewsletter: publisher,
    alert: async (key, title, text, fingerprint) => {
      alerts.push({ key, title, text, fingerprint });
      if (typeof options.alertResult === "function") {
        return options.alertResult();
      }
      return options.alertResult ?? true;
    },
    resolveAlert: async (key, text) => {
      resolved.push({ key, text });
      return options.resolveAlertResult ?? true;
    },
    log: (message) => {
      logs.push(message);
    },
  };

  return { host, store, saved, alerts, resolved, logs, publishCalls, draftIds };
}

describe("dispatchWeeklyNewsletters", () => {
  it("exits before listing drafts when unconfigured, disabled, or missing a publisher", async () => {
    const unconfigured = createHarness({
      drafts: [makeDraft()],
      config: undefined,
    });
    await dispatchWeeklyNewsletters(unconfigured.host);
    expect(unconfigured.draftIds).not.toHaveBeenCalled();
    expect(unconfigured.publishCalls).toHaveLength(0);
    expect(unconfigured.saved).toHaveLength(0);
    expect(unconfigured.alerts).toHaveLength(0);
    expect(unconfigured.resolved).toHaveLength(0);
    expect(unconfigured.logs).toHaveLength(0);

    const disabled = createHarness({
      drafts: [makeDraft()],
      config: { ...DEFAULT_CONFIG, enabled: false },
    });
    await dispatchWeeklyNewsletters(disabled.host);
    expect(disabled.draftIds).not.toHaveBeenCalled();
    expect(disabled.publishCalls).toHaveLength(0);
    expect(disabled.saved).toHaveLength(0);
    expect(disabled.alerts).toHaveLength(0);
    expect(disabled.resolved).toHaveLength(0);
    expect(disabled.logs).toHaveLength(0);

    const noPublisher = createHarness({
      drafts: [makeDraft()],
      publishNewsletter: null,
    });
    await dispatchWeeklyNewsletters(noPublisher.host);
    expect(noPublisher.draftIds).not.toHaveBeenCalled();
    expect(noPublisher.saved).toHaveLength(0);
    expect(noPublisher.alerts).toHaveLength(0);
    expect(noPublisher.resolved).toHaveLength(0);
    expect(noPublisher.logs).toHaveLength(0);
  });

  it("skips missing, non-finde, unpublished, settled, held, and failure-capped drafts before deadline", async () => {
    const h = createHarness({
      now: BEFORE_DEADLINE,
      extraIds: ["finde-missing"],
      drafts: [
        makeDraft({ id: "hoy-2027-01-01", format: "hoy", from: "2027-01-01" }),
        makeDraft({
          id: "finde-preview",
          state: "previewing",
          from: "2027-01-01",
        }),
        makeDraft({
          id: "finde-sent",
          from: "2027-01-01",
          newsletter: {
            status: "sent",
            at: "2027-01-01T15:00:00.000Z",
            failures: 0,
          },
        }),
        makeDraft({
          id: "finde-skipped",
          from: "2027-01-01",
          newsletter: {
            status: "skipped",
            at: "2027-01-01T15:00:00.000Z",
            failures: 0,
          },
        }),
        makeDraft({
          id: "finde-held",
          from: "2027-01-01",
          newsletter: {
            status: "held",
            at: "2027-01-01T15:00:00.000Z",
            failures: 0,
            alertPending: false,
          },
        }),
        makeDraft({
          id: "finde-capped",
          from: "2027-01-01",
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 6,
          },
        }),
      ],
    });

    await dispatchWeeklyNewsletters(h.host);
    expect(h.publishCalls).toHaveLength(0);
    expect(h.saved).toHaveLength(0);
    expect(h.alerts).toHaveLength(0);
    expect(h.resolved).toHaveLength(0);
    expect(h.logs).toHaveLength(0);
  });

  it("enforces the Friday 18:00 BA (21:00 UTC) cutoff boundary", async () => {
    const atDeadline = createHarness({
      now: new Date("2027-01-01T21:00:00.000Z"),
      drafts: [makeDraft()],
    });
    await dispatchWeeklyNewsletters(atDeadline.host);
    expect(atDeadline.publishCalls).toHaveLength(0);
    expect(atDeadline.saved).toHaveLength(0);
    expect(atDeadline.alerts).toHaveLength(0);

    const beforeDeadline = createHarness({
      now: new Date("2027-01-01T20:59:59.999Z"),
      drafts: [makeDraft()],
    });
    await dispatchWeeklyNewsletters(beforeDeadline.host);
    expect(beforeDeadline.publishCalls).toHaveLength(1);
    expect(beforeDeadline.saved).toHaveLength(1);
    expect(beforeDeadline.saved[0]?.newsletter?.status).toBe("sent");
  });

  it("persists held editions, retries undelivered hold alerts, and isolates rejected hold alerts", async () => {
    const delivered = createHarness({
      drafts: [makeDraft()],
      publishNewsletter: async () =>
        makeResponse({
          status: "held",
          reason: "Only 2 live events",
          editions: [],
        }),
      alertResult: true,
    });
    await dispatchWeeklyNewsletters(delivered.host);
    expect(delivered.alerts).toEqual([
      {
        key: EXPECTED_KEY,
        title: `${EXPECTED_TITLE_PREFIX} newsletter held`,
        text: "Weekly newsletter for 2027-01-01 was held before sending.\n\nOnly 2 live events\n\ndraft=finde-2027-01-01",
        fingerprint: "held:2027-01-01:Only 2 live events",
      },
    ]);
    expect(delivered.saved).toHaveLength(1);
    expect(delivered.saved[0]?.newsletter).toEqual({
      status: "held",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 0,
      reason: "Only 2 live events",
      alertPending: false,
    });

    let deliverNow = false;
    const retry = createHarness({
      drafts: [makeDraft()],
      publishNewsletter: async () =>
        makeResponse({
          status: "held",
          reason: null,
          editions: [],
        }),
      alertResult: async () => deliverNow,
    });
    await dispatchWeeklyNewsletters(retry.host);
    expect(retry.publishCalls).toHaveLength(1);
    expect(retry.alerts).toEqual([
      {
        key: EXPECTED_KEY,
        title: `${EXPECTED_TITLE_PREFIX} newsletter held`,
        text: "Weekly newsletter for 2027-01-01 was held before sending.\n\nToo few live events remained.\n\ndraft=finde-2027-01-01",
        fingerprint: "held:2027-01-01:",
      },
    ]);
    expect(retry.saved).toHaveLength(1);
    expect(retry.saved[0]?.newsletter).toEqual({
      status: "held",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 0,
      reason: null,
      alertPending: true,
    });

    // Retry while alert still returns false: no publish, no extra save.
    await dispatchWeeklyNewsletters(retry.host);
    expect(retry.publishCalls).toHaveLength(1);
    expect(retry.alerts).toHaveLength(2);
    expect(retry.saved).toHaveLength(1);

    // Next tick delivers the hold alert without republishing and clears alertPending.
    deliverNow = true;
    await dispatchWeeklyNewsletters(retry.host);
    expect(retry.publishCalls).toHaveLength(1);
    expect(retry.alerts).toHaveLength(3);
    expect(retry.alerts[2]).toEqual({
      key: EXPECTED_KEY,
      title: `${EXPECTED_TITLE_PREFIX} newsletter held`,
      text: "Weekly newsletter for 2027-01-01 was held before sending.\n\nToo few live events remained.\n\ndraft=finde-2027-01-01",
      fingerprint: "held:2027-01-01:",
    });
    expect(retry.saved).toHaveLength(2);
    expect(retry.saved[1]?.newsletter?.alertPending).toBe(false);

    // A rejected hold alert falls into the catch block and records failure 1.
    const rejectedHoldAlert = createHarness({
      drafts: [makeDraft()],
      publishNewsletter: async () =>
        makeResponse({ status: "held", reason: "Low events", editions: [] }),
      alertResult: async () => {
        throw new Error("Slack offline");
      },
    });
    await dispatchWeeklyNewsletters(rejectedHoldAlert.host);
    expect(rejectedHoldAlert.saved).toHaveLength(1);
    expect(rejectedHoldAlert.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 1,
      reason: "Slack offline",
    });
    expect(rejectedHoldAlert.logs).toEqual([
      "finde-2027-01-01: newsletter publish failed: Slack offline",
    ]);
  });

  it("tracks syncing backfill ticks and only counts failures or alerts after literal tick 20", async () => {
    // Tick 1 with null reason uses default copy and does not increment failures.
    const firstTick = createHarness({
      drafts: [makeDraft()],
      publishNewsletter: async () =>
        makeResponse({ status: "syncing", reason: null, editions: [] }),
    });
    await dispatchWeeklyNewsletters(firstTick.host);
    expect(firstTick.saved).toHaveLength(1);
    expect(firstTick.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 0,
      backfillTicks: 1,
      reason: "Syncing subscriber backlog to Resend.",
    });
    expect(firstTick.alerts).toHaveLength(0);

    // Tick 20 (boundary): even with failures=3, must NOT increment failures or alert.
    const tick20 = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 3,
            backfillTicks: 19,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({
          status: "syncing",
          reason: "Backfilling",
          editions: [],
        }),
    });
    await dispatchWeeklyNewsletters(tick20.host);
    expect(tick20.saved).toHaveLength(1);
    expect(tick20.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 3,
      backfillTicks: 20,
      reason: "Backfilling",
    });
    expect(tick20.alerts).toHaveLength(0);

    // Tick 21 with failures=1 increments to 2 but stays silent below failure threshold 3.
    const tick21LowFailures = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 1,
            backfillTicks: 20,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({
          status: "syncing",
          reason: "Still syncing",
          editions: [],
        }),
    });
    await dispatchWeeklyNewsletters(tick21LowFailures.host);
    expect(tick21LowFailures.saved).toHaveLength(1);
    expect(tick21LowFailures.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 2,
      backfillTicks: 21,
      reason: "Still syncing",
    });
    expect(tick21LowFailures.alerts).toHaveLength(0);

    // Tick 21 with failures=2 increments to 3 and emits exact stalled alert; false alert return keeps saved state.
    const tick21Alert = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 2,
            backfillTicks: 20,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({
          status: "syncing",
          reason: "Queue stuck",
          editions: [],
        }),
      alertResult: false,
    });
    await dispatchWeeklyNewsletters(tick21Alert.host);
    expect(tick21Alert.saved).toHaveLength(1);
    expect(tick21Alert.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 3,
      backfillTicks: 21,
      reason: "Queue stuck",
    });
    expect(tick21Alert.alerts).toEqual([
      {
        key: EXPECTED_KEY,
        title: `${EXPECTED_TITLE_PREFIX} newsletter sync stalled`,
        text: "Weekly newsletter for 2027-01-01 is still backfilling contacts after 21 ticks.\n\nQueue stuck\n\ndraft=finde-2027-01-01",
        fingerprint: "syncing:2027-01-01",
      },
    ]);
  });

  it("detects error status, !ok responses, sending/failed editions, alerts at failure 3, and stops after failure 6", async () => {
    // 1) status === "error" alone (ok: true, empty editions)
    const statusError = createHarness({
      drafts: [makeDraft()],
      publishNewsletter: async () =>
        makeResponse({
          ok: true,
          status: "error",
          reason: "Worker error",
          editions: [],
        }),
    });
    await dispatchWeeklyNewsletters(statusError.host);
    expect(statusError.saved).toHaveLength(1);
    expect(statusError.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 1,
      reason: "Worker error",
      editions: [],
    });
    expect(statusError.alerts).toHaveLength(0);

    // 2) !res.ok alone (status: "sent", all editions sent, null reason -> default copy)
    const notOk = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 1,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({ ok: false, status: "completed", reason: null }),
    });
    await dispatchWeeklyNewsletters(notOk.host);
    expect(notOk.saved).toHaveLength(1);
    expect(notOk.saved[0]?.newsletter?.failures).toBe(2);
    expect(notOk.saved[0]?.newsletter?.reason).toBe(
      "Newsletter broadcast failed"
    );
    expect(notOk.alerts).toHaveLength(0);

    // 3) edition.status === "sending" alone at failure 2 -> 3 triggers exact alert
    const sendingAlert = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 2,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({
          ok: true,
          status: "completed",
          reason: null,
          editions: [
            {
              locale: "es",
              status: "sent",
              recipientCount: 10,
              broadcastId: "b-es",
              subject: "Este finde",
              reason: null,
            },
            {
              locale: "en",
              status: "sending",
              recipientCount: 5,
              broadcastId: "b-en",
              subject: "Este finde",
              reason: null,
            },
          ],
        }),
      alertResult: false,
    });
    await dispatchWeeklyNewsletters(sendingAlert.host);
    expect(sendingAlert.saved).toHaveLength(1);
    expect(sendingAlert.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 3,
      reason: "en: sending",
      editions: [
        {
          locale: "es",
          status: "sent",
          recipientCount: 10,
          broadcastId: "b-es",
        },
        {
          locale: "en",
          status: "sending",
          recipientCount: 5,
          broadcastId: "b-en",
        },
      ],
    });
    expect(sendingAlert.alerts).toEqual([
      {
        key: EXPECTED_KEY,
        title: `${EXPECTED_TITLE_PREFIX} newsletter failed`,
        text: "Weekly newsletter for 2027-01-01 failed (3/6).\n\nen: sending\n\ndraft=finde-2027-01-01",
        fingerprint: "failed:2027-01-01:en: sending",
      },
    ]);

    // 4) edition.status === "failed" transitions 5 -> 6 and stops retrying on the next tick
    const terminalFail = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 5,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({
          ok: true,
          status: "completed",
          reason: null,
          editions: [
            {
              locale: "es",
              status: "failed",
              recipientCount: 0,
              broadcastId: null,
              subject: "Este finde",
              reason: "Resend 503",
            },
            {
              locale: "en",
              status: "sent",
              recipientCount: 5,
              broadcastId: "b-en",
              subject: "Este finde",
              reason: null,
            },
          ],
        }),
    });
    await dispatchWeeklyNewsletters(terminalFail.host);
    expect(terminalFail.publishCalls).toHaveLength(1);
    expect(terminalFail.saved).toHaveLength(1);
    expect(terminalFail.saved[0]?.newsletter?.failures).toBe(6);
    expect(terminalFail.saved[0]?.newsletter?.reason).toBe("es: Resend 503");
    expect(terminalFail.alerts).toEqual([
      {
        key: EXPECTED_KEY,
        title: `${EXPECTED_TITLE_PREFIX} newsletter failed`,
        text: "Weekly newsletter for 2027-01-01 failed (6/6).\n\nes: Resend 503\n\ndraft=finde-2027-01-01",
        fingerprint: "failed:2027-01-01:es: Resend 503",
      },
    ]);

    // Subsequent tick must skip because failures reached 6.
    await dispatchWeeklyNewsletters(terminalFail.host);
    expect(terminalFail.publishCalls).toHaveLength(1);
    expect(terminalFail.saved).toHaveLength(1);
    expect(terminalFail.alerts).toHaveLength(1);
  });

  it("settles sent and skipped editions with exact payloads, preserving prior failures and handling false resolveAlert", async () => {
    // Mixed sent + skipped settles as "sent" (not "skipped"), keeps prevFailures=2, and passes exact input.
    const mixed = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 2,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({
          editions: [
            {
              locale: "es",
              status: "sent",
              recipientCount: 10,
              broadcastId: "b-es",
              subject: "Este finde",
              reason: null,
            },
            {
              locale: "en",
              status: "skipped",
              recipientCount: 0,
              broadcastId: null,
              subject: "Este finde",
              reason: "no subscribers",
            },
          ],
        }),
      resolveAlertResult: false,
    });
    await dispatchWeeklyNewsletters(mixed.host);
    expect(mixed.publishCalls).toEqual([
      {
        weekFriday: "2027-01-01",
        eventIds: ["e-1", "e-2", "e-3"],
        endpoint: DEFAULT_CONFIG.endpoint,
        tokenFile: DEFAULT_CONFIG.tokenFile,
      },
    ]);
    expect(mixed.saved).toHaveLength(1);
    expect(mixed.saved[0]?.newsletter).toEqual({
      status: "sent",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 2,
      reason: null,
      editions: [
        {
          locale: "es",
          status: "sent",
          recipientCount: 10,
          broadcastId: "b-es",
        },
        {
          locale: "en",
          status: "skipped",
          recipientCount: 0,
          broadcastId: null,
        },
      ],
    });
    expect(mixed.resolved).toEqual([
      {
        key: EXPECTED_KEY,
        text: "✅ Weekly newsletter for 2027-01-01 settled (sent).",
      },
    ]);

    // All editions skipped -> settles as "skipped".
    const allSkipped = createHarness({
      drafts: [makeDraft()],
      publishNewsletter: async () =>
        makeResponse({
          editions: [
            {
              locale: "es",
              status: "skipped",
              recipientCount: 0,
              broadcastId: null,
              subject: "Este finde",
              reason: "empty",
            },
            {
              locale: "en",
              status: "skipped",
              recipientCount: 0,
              broadcastId: null,
              subject: "Este finde",
              reason: "empty",
            },
          ],
        }),
    });
    await dispatchWeeklyNewsletters(allSkipped.host);
    expect(allSkipped.saved).toHaveLength(1);
    expect(allSkipped.saved[0]?.newsletter?.status).toBe("skipped");
    expect(allSkipped.resolved).toEqual([
      {
        key: EXPECTED_KEY,
        text: "✅ Weekly newsletter for 2027-01-01 settled (skipped).",
      },
    ]);
  });

  it("logs and alerts thrown publish errors at threshold 3 while isolating failures across drafts", async () => {
    const first = makeDraft({
      id: "finde-2027-01-01",
      from: "2027-01-01",
      newsletter: {
        status: "failed",
        at: "2027-01-01T15:00:00.000Z",
        failures: 2,
      },
    });
    const second = makeDraft({
      id: "finde-2027-01-08",
      from: "2027-01-08",
    });

    const h = createHarness({
      drafts: [first, second],
      alertResult: false,
      publishNewsletter: async (input) => {
        if (input.weekFriday === "2027-01-01") {
          throw new Error("Network reset");
        }
        return makeResponse({ weekFriday: input.weekFriday });
      },
    });
    await dispatchWeeklyNewsletters(h.host);

    expect(h.saved).toHaveLength(2);
    expect(h.saved[0]?.id).toBe("finde-2027-01-01");
    expect(h.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 3,
      reason: "Network reset",
    });
    expect(h.logs).toEqual([
      "finde-2027-01-01: newsletter publish failed: Network reset",
    ]);
    expect(h.alerts).toEqual([
      {
        key: EXPECTED_KEY,
        title: `${EXPECTED_TITLE_PREFIX} newsletter failed`,
        text: "Weekly newsletter for 2027-01-01 failed (3/6).\n\nNetwork reset\n\ndraft=finde-2027-01-01",
        fingerprint: "error:2027-01-01:Network reset",
      },
    ]);

    // Second draft in the same tick still dispatches and settles cleanly.
    expect(h.saved[1]?.id).toBe("finde-2027-01-08");
    expect(h.saved[1]?.newsletter?.status).toBe("sent");
    expect(h.resolved).toEqual([
      {
        key: "draft/finde-2027-01-08/newsletter",
        text: "✅ Weekly newsletter for 2027-01-08 settled (sent).",
      },
    ]);
  });

  it("preserves non-null held reasons on post-cutoff retries and keeps below-threshold throws silent", async () => {
    // Non-null held reason fails initial alert delivery, preserves prior failures=2,
    // and retries cleanly after the Friday 18:00 BA cutoff with exact body and fingerprint.
    let deliverHeld = false;
    let clock = BEFORE_DEADLINE;
    const heldWithReason = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 2,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({
          status: "held",
          reason: "Only 2 live events",
          editions: [],
        }),
      alertResult: async () => deliverHeld,
    });
    heldWithReason.host.now = () => clock;

    await dispatchWeeklyNewsletters(heldWithReason.host);
    expect(heldWithReason.saved).toHaveLength(1);
    expect(heldWithReason.saved[0]?.newsletter).toEqual({
      status: "held",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 2,
      reason: "Only 2 live events",
      alertPending: true,
    });

    deliverHeld = true;
    clock = new Date("2027-01-01T22:00:00.000Z"); // after Friday 18:00 BA cutoff
    await dispatchWeeklyNewsletters(heldWithReason.host);
    expect(heldWithReason.publishCalls).toHaveLength(1);
    expect(heldWithReason.alerts).toHaveLength(2);
    expect(heldWithReason.alerts[1]).toEqual({
      key: EXPECTED_KEY,
      title: `${EXPECTED_TITLE_PREFIX} newsletter held`,
      text: "Weekly newsletter for 2027-01-01 was held before sending.\n\nOnly 2 live events\n\ndraft=finde-2027-01-01",
      fingerprint: "held:2027-01-01:Only 2 live events",
    });
    expect(heldWithReason.saved).toHaveLength(2);
    expect(heldWithReason.saved[1]?.newsletter?.alertPending).toBe(false);
    expect(heldWithReason.saved[1]?.newsletter?.failures).toBe(2);

    // Thrown publish error at failures 1 -> 2 persists without alerting.
    const silentThrow = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 1,
          },
        }),
      ],
      publishNewsletter: async () => {
        throw new Error("socket hang up");
      },
    });
    await dispatchWeeklyNewsletters(silentThrow.host);
    expect(silentThrow.saved).toHaveLength(1);
    expect(silentThrow.saved[0]?.newsletter).toEqual({
      status: "failed",
      at: BEFORE_DEADLINE.toISOString(),
      failures: 2,
      reason: "socket hang up",
    });
    expect(silentThrow.logs).toEqual([
      "finde-2027-01-01: newsletter publish failed: socket hang up",
    ]);
    expect(silentThrow.alerts).toHaveLength(0);

    // Stalled backfill alert with null reason formats empty detail cleanly,
    // and completed response with empty editions settles as "sent".
    const stalledNullReason = createHarness({
      drafts: [
        makeDraft({
          newsletter: {
            status: "failed",
            at: "2027-01-01T15:00:00.000Z",
            failures: 2,
            backfillTicks: 20,
          },
        }),
      ],
      publishNewsletter: async () =>
        makeResponse({ status: "syncing", reason: null, editions: [] }),
    });
    await dispatchWeeklyNewsletters(stalledNullReason.host);
    expect(stalledNullReason.alerts).toEqual([
      {
        key: EXPECTED_KEY,
        title: `${EXPECTED_TITLE_PREFIX} newsletter sync stalled`,
        text: "Weekly newsletter for 2027-01-01 is still backfilling contacts after 21 ticks.\n\n\n\ndraft=finde-2027-01-01",
        fingerprint: "syncing:2027-01-01",
      },
    ]);

    const emptyCompleted = createHarness({
      drafts: [makeDraft()],
      publishNewsletter: async () =>
        makeResponse({ status: "completed", editions: [] }),
    });
    await dispatchWeeklyNewsletters(emptyCompleted.host);
    expect(emptyCompleted.saved[0]?.newsletter?.status).toBe("sent");
    expect(emptyCompleted.saved[0]?.newsletter?.editions).toEqual([]);
  });
});
