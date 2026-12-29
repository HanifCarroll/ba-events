import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { Job, type Draft, type Services } from "./job.ts";

const tempDirs: string[] = [];

function makeStateDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ba-nl-tick-"));
  mkdirSync(join(dir, "drafts"), { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function makePublishedFindeDraft(from: string): Draft {
  return {
    id: `finde-${from}`,
    format: "finde",
    from,
    to: from,
    revision: 1,
    state: "published",
    exclude: [],
    events: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        date: from,
        startsAt: `${from}T23:00:00.000Z`,
        title: "Show 1",
        time: "20:00",
        kind: "music",
        description: "Set de jazz en vivo.",
        venue: "Sala 1",
        barrio: "Palermo",
        price: "Gratis",
        handle: null,
        artworkRef: null,
        via: false,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        date: from,
        startsAt: `${from}T23:30:00.000Z`,
        title: "Show 2",
        time: "20:30",
        kind: "theater",
        description: "Obra independiente.",
        venue: "Sala 2",
        barrio: "Villa Crespo",
        price: "$10.000",
        handle: null,
        artworkRef: null,
        via: false,
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        date: from,
        startsAt: `${from}T22:00:00.000Z`,
        title: "Show 3",
        time: "19:00",
        kind: "film",
        description: "Proyección independiente.",
        venue: "Sala 3",
        barrio: "San Telmo",
        price: "A la gorra",
        handle: null,
        artworkRef: null,
        via: false,
      },
    ],
    caption: "Este finde",
    frames: [],
    framesHash: "abc",
    slack: { fileIds: [], ts: null },
    approvedSeenAt: null,
    r2Uploaded: null,
    publish: null,
    publishFailures: 0,
    notify: null,
    skipReason: null,
    note: null,
    updatedAt: "2026-12-31T15:05:00.000Z",
  };
}

function makeStubServices(
  stateDir: string,
  now: Date,
  overrides: Partial<Services> = {}
): Services {
  return {
    stateDir,
    repo: stateDir,
    now: () => now,
    config: () => ({
      auto: { hoy: false, finde: true, gratis: false, reel: false },
      linkStickers: { hoy: false },
      threads: {
        enabled: false,
        auto: { hoy: false, finde: false, gratis: false },
      },
      slack: { channel: "C0CG3EGKKP1" },
      r2: null,
      reel: { musicDir: stateDir },
      review: { model: "gpt-6.2-sol", keyFile: join(stateDir, "key") },
      newsletter: {
        enabled: true,
        endpoint: "https://baeventos.com/api/newsletter/publish",
        tokenFile: join(stateDir, "nl-token"),
      },
    }),
    readCatalog: async () => [],
    readEvents: async () => new Map(),
    artwork: async () => ({}),
    render: async () => [],
    renderReel: async () => [],
    review: async () => ({
      model: "gpt-6.2-sol",
      post: { verdict: "ok", field: null, reason: null, question: null },
      events: [],
    }),
    reviewResources: async () => new Map(),
    slackUploadFiles: async () => [],
    slackShareFiles: async () => undefined,
    slackShareTs: async () => null,
    slackPost: async () => undefined,
    slackReviewReceipt: async () => null,
    slackPermalink: async () => "",
    slackReactions: async () => [],
    r2Put: async () => undefined,
    loadToken: async () => ({ state: "missing" }),
    instagram: () => {
      throw new Error("unused");
    },
    loadThreadsToken: async () => ({
      state: "missing",
      accessToken: null,
      warning: null,
    }),
    threads: async () => {
      throw new Error("unused");
    },
    composeStory: async () => [],
    alert: async () => true,
    openAlertFingerprint: () => undefined,
    resolveAlert: async () => true,
    sleep: async () => undefined,
    log: () => undefined,
    ...overrides,
  };
}

describe("instagram-publisher newsletter dispatch", () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("publishes newsletter once for a published Este finde draft and does not duplicate on subsequent ticks", async () => {
    const stateDir = makeStateDir();
    const draft = makePublishedFindeDraft("2027-01-01");
    writeFileSync(
      join(stateDir, "drafts", `${draft.id}.json`),
      JSON.stringify(draft, null, 2)
    );

    const publishNewsletter = vi.fn(async () => ({
      ok: true,
      status: "completed" as const,
      weekFriday: "2027-01-01",
      validEventIds: draft.events.map((e) => e.id),
      droppedEventIds: [],
      reason: null,
      editions: [
        {
          locale: "es" as const,
          status: "sent" as const,
          recipientCount: 12,
          broadcastId: "bc_1",
          subject: "Este finde en Buenos Aires",
          reason: null,
        },
        {
          locale: "en" as const,
          status: "skipped" as const,
          recipientCount: 0,
          broadcastId: null,
          subject: "This weekend in Buenos Aires",
          reason: "No confirmed subscribers in locale.",
        },
      ],
    }));

    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-31T15:10:00.000Z"), {
        publishNewsletter,
      })
    );
    await job.tick();
    await job.tick();

    expect(publishNewsletter).toHaveBeenCalledTimes(1);
    expect(publishNewsletter).toHaveBeenCalledWith({
      weekFriday: "2027-01-01",
      eventIds: draft.events.map((e) => e.id),
      endpoint: "https://baeventos.com/api/newsletter/publish",
      tokenFile: join(stateDir, "nl-token"),
    });
  });

  it("alerts once when newsletter is held due to too few valid events", async () => {
    const stateDir = makeStateDir();
    const draft = makePublishedFindeDraft("2027-01-01");
    writeFileSync(
      join(stateDir, "drafts", `${draft.id}.json`),
      JSON.stringify(draft, null, 2)
    );

    const alert = vi.fn<Services["alert"]>(async () => true);
    const publishNewsletter = vi.fn(async () => ({
      ok: false,
      status: "held" as const,
      weekFriday: "2027-01-01",
      validEventIds: [draft.events[0]!.id],
      droppedEventIds: draft.events.slice(1).map((e) => e.id),
      reason: "Only 1 valid upcoming events remained (minimum 3).",
      editions: [],
    }));

    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-31T15:10:00.000Z"), {
        publishNewsletter,
        alert,
      })
    );
    await job.tick();
    await job.tick();

    expect(publishNewsletter).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]?.[0]).toContain("/newsletter");
  });

  it("retries alert delivery on next tick when a held newsletter alert fails", async () => {
    const stateDir = makeStateDir();
    const draft = makePublishedFindeDraft("2027-01-01");
    writeFileSync(
      join(stateDir, "drafts", `${draft.id}.json`),
      JSON.stringify(draft, null, 2)
    );

    let alertAttempts = 0;
    const alert = vi.fn<Services["alert"]>(async () => {
      alertAttempts += 1;
      return alertAttempts >= 2;
    });
    const publishNewsletter = vi.fn(async () => ({
      ok: false,
      status: "held" as const,
      weekFriday: "2027-01-01",
      validEventIds: [draft.events[0]!.id],
      droppedEventIds: draft.events.slice(1).map((e) => e.id),
      reason: "Only 1 valid upcoming events remained (minimum 3).",
      editions: [],
    }));

    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-31T15:10:00.000Z"), {
        publishNewsletter,
        alert,
      })
    );
    await job.tick();
    await job.tick();
    await job.tick();

    expect(publishNewsletter).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(2);
  });

  it("retries publishing when an edition is stuck in sending or returns error", async () => {
    const stateDir = makeStateDir();
    const draft = makePublishedFindeDraft("2027-01-01");
    writeFileSync(
      join(stateDir, "drafts", `${draft.id}.json`),
      JSON.stringify(draft, null, 2)
    );

    let attempt = 0;
    const publishNewsletter = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        return {
          ok: false,
          status: "error" as const,
          weekFriday: "2027-01-01",
          validEventIds: [],
          droppedEventIds: [],
          reason: "D1 temporarily unavailable",
          editions: [],
        };
      }
      if (attempt === 2) {
        return {
          ok: false,
          status: "completed" as const,
          weekFriday: "2027-01-01",
          validEventIds: draft.events.map((e) => e.id),
          droppedEventIds: [],
          reason: null,
          editions: [
            {
              locale: "es" as const,
              status: "sending" as const,
              recipientCount: 5,
              broadcastId: "bc_1",
              subject: "Este finde en Buenos Aires",
              reason: "Broadcast still sending",
            },
          ],
        };
      }
      return {
        ok: true,
        status: "completed" as const,
        weekFriday: "2027-01-01",
        validEventIds: draft.events.map((e) => e.id),
        droppedEventIds: [],
        reason: null,
        editions: [
          {
            locale: "es" as const,
            status: "sent" as const,
            recipientCount: 5,
            broadcastId: "bc_1",
            subject: "Este finde en Buenos Aires",
            reason: null,
          },
        ],
      };
    });

    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-31T15:10:00.000Z"), {
        publishNewsletter,
      })
    );
    await job.tick();
    await job.tick();
    await job.tick();
    await job.tick();

    expect(publishNewsletter).toHaveBeenCalledTimes(3);
  });

  it("continues draining syncing backfill ticks without exhausting failure retries", async () => {
    const stateDir = makeStateDir();
    const draft = makePublishedFindeDraft("2027-01-01");
    writeFileSync(
      join(stateDir, "drafts", `${draft.id}.json`),
      JSON.stringify(draft, null, 2)
    );

    let call = 0;
    const alert = vi.fn<Services["alert"]>(async () => true);
    const publishNewsletter = vi.fn(async () => {
      call += 1;
      if (call <= 7) {
        return {
          ok: false,
          status: "syncing" as const,
          weekFriday: "2027-01-01",
          validEventIds: draft.events.map((e) => e.id),
          droppedEventIds: [],
          reason: `Synced 20 subscriber(s); ${(8 - call) * 20} still pending.`,
          editions: [],
        };
      }
      return {
        ok: true,
        status: "completed" as const,
        weekFriday: "2027-01-01",
        validEventIds: draft.events.map((e) => e.id),
        droppedEventIds: [],
        reason: null,
        editions: [
          {
            locale: "es" as const,
            status: "sent" as const,
            recipientCount: 160,
            broadcastId: "bc_done",
            subject: "Este finde en Buenos Aires",
            reason: null,
          },
        ],
      };
    });

    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-31T15:10:00.000Z"), {
        publishNewsletter,
        alert,
      })
    );
    for (let i = 0; i < 9; i += 1) {
      await job.tick();
    }

    expect(publishNewsletter).toHaveBeenCalledTimes(8);
    expect(alert).toHaveBeenCalledTimes(0);
  });

  it("preserves Services this binding when publishNewsletter is defined as a method", async () => {
    const stateDir = makeStateDir();
    const draft = makePublishedFindeDraft("2027-01-01");
    writeFileSync(
      join(stateDir, "drafts", `${draft.id}.json`),
      JSON.stringify(draft)
    );

    const services = makeStubServices(
      stateDir,
      new Date("2026-12-31T15:10:00.000Z")
    );
    services.publishNewsletter = async function (this: Services, input) {
      expect(this.config().newsletter?.endpoint).toBe(input.endpoint);
      return {
        ok: true,
        weekFriday: input.weekFriday,
        status: "completed",
        validEventIds: input.eventIds,
        droppedEventIds: [],
        reason: null,
        editions: [
          {
            locale: "es",
            status: "sent",
            recipientCount: 12,
            broadcastId: "b-es",
            subject: "Este finde en BA",
            reason: null,
          },
          {
            locale: "en",
            status: "sent",
            recipientCount: 8,
            broadcastId: "b-en",
            subject: "This weekend in BA",
            reason: null,
          },
        ],
      };
    };

    const job = new Job(services);
    await job.tick();

    const persisted = JSON.parse(
      (await import("node:fs")).readFileSync(
        join(stateDir, "drafts", `${draft.id}.json`),
        "utf8"
      )
    ) as Draft;
    expect(persisted.newsletter?.status).toBe("sent");
    expect(persisted.newsletter?.failures).toBe(0);
  });
});
