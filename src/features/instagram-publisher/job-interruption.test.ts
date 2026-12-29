import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ALLOWED_DRAFT_TRANSITIONS,
  DraftPhase,
  InvalidDraftTransitionError,
  SETTLED_DRAFT_STATES,
  canTransitionDraftState,
  fromDraftPhase,
  isSettledDraftState,
  toDraftPhase,
  transitionDraftState,
  type DraftState,
} from "./draft-state.ts";
import { Job, type Draft, type Services } from "./job.ts";

const tempDirs: string[] = [];

function makeStateDir() {
  const dir = mkdtempSync(join(tmpdir(), "ig-interrupt-"));
  mkdirSync(join(dir, "drafts"), { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function makeDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: "finde-2027-01-01",
    format: "finde",
    from: "2027-01-01",
    to: "2027-01-03",
    revision: 1,
    state: "previewing",
    exclude: [],
    events: [
      {
        id: "00000000-0000-4000-8000-000000000001",
        date: "2027-01-01",
        startsAt: "2027-01-01T23:00:00.000Z",
        title: "Show 1",
        time: "20:00",
        kind: "music",
        description: "Show en vivo.",
        venue: "Sala 1",
        barrio: "Palermo",
        price: "Gratis",
        handle: null,
        artworkRef: null,
        via: false,
      },
      {
        id: "00000000-0000-4000-8000-000000000002",
        date: "2027-01-02",
        startsAt: "2027-01-02T23:00:00.000Z",
        title: "Show 2",
        time: "20:00",
        kind: "theater",
        description: "Obra independiente.",
        venue: "Sala 2",
        barrio: "Almagro",
        price: "Gratis",
        handle: null,
        artworkRef: null,
        via: false,
      },
      {
        id: "00000000-0000-4000-8000-000000000003",
        date: "2027-01-03",
        startsAt: "2027-01-03T22:00:00.000Z",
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
    updatedAt: "2026-12-30T21:00:00.000Z",
    ...overrides,
  };
}

function saveDraft(stateDir: string, draft: Draft) {
  writeFileSync(
    join(stateDir, "drafts", `${draft.id}.json`),
    JSON.stringify(draft, null, 2)
  );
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
      auto: { hoy: false, finde: false, gratis: false, reel: false },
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
        enabled: false,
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

describe("draft-state tagged enum machine", () => {
  it("round-trips all 8 DraftState values losslessly and classifies settled states", () => {
    const allStates: readonly DraftState[] = [
      "previewing",
      "previewed",
      "publishing",
      "published",
      "skipped",
      "failed",
      "held",
      "rebuilding",
    ];
    for (const state of allStates) {
      const phase = toDraftPhase(state);
      expect(fromDraftPhase(phase)).toBe(state);
      expect(isSettledDraftState(state)).toBe(
        SETTLED_DRAFT_STATES.includes(state)
      );
      expect(ALLOWED_DRAFT_TRANSITIONS[state]).toContain(state);
    }
    expect(DraftPhase.Published()._tag).toBe("Published");
  });

  it("rejects illegal transitions out of terminal and rebuilding states without mutating draft", () => {
    const published = makeDraft({ state: "published" });
    for (const target of [
      "previewing",
      "previewed",
      "publishing",
      "skipped",
      "failed",
      "held",
      "rebuilding",
    ] as const) {
      expect(canTransitionDraftState("published", target)).toBe(false);
      expect(() => transitionDraftState(published, target)).toThrow(
        InvalidDraftTransitionError
      );
      expect(published.state).toBe("published");
    }

    const skipped = makeDraft({ state: "skipped" });
    expect(() => transitionDraftState(skipped, "previewed")).toThrow(
      InvalidDraftTransitionError
    );
    expect(skipped.state).toBe("skipped");
    expect(transitionDraftState(skipped, "rebuilding")).toBe("rebuilding");
    expect(skipped.state).toBe("rebuilding");

    const rebuilding = makeDraft({ state: "rebuilding" });
    expect(() => transitionDraftState(rebuilding, "published")).toThrow(
      InvalidDraftTransitionError
    );
    expect(rebuilding.state).toBe("rebuilding");
  });
});

describe("publisher interruption and restart recovery", () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("recovers a pending Slack preview after crash without re-uploading or duplicating posts", async () => {
    const stateDir = makeStateDir();
    const frameFile = join(stateDir, "slide-1.jpg");
    writeFileSync(frameFile, "synthetic-frame");
    const draft = makeDraft({
      state: "previewing",
      frames: [frameFile],
      slack: {
        fileIds: ["F123"],
        ts: null,
        channel: "C0CG3EGKKP1",
        pending: {
          fileIds: ["F123"],
          channel: "C0CG3EGKKP1",
          revision: 1,
          includesThreads: false,
          includesInstagram: true,
        },
      },
      review: {
        result: {
          copyHash: "copy-1",
          startedAt: "2026-12-30T20:59:00.000Z",
          completedAt: "2026-12-30T21:00:00.000Z",
          revision: 1,
          framesHash: "abc",
          model: "gpt-6.2-sol",
          post: { verdict: "ok", field: null, reason: null, question: null },
          events: [],
        },
      },
    });
    saveDraft(stateDir, draft);

    const slackUploadFiles = vi.fn(async () => [
      { id: "F999", title: "slide-1.jpg" },
    ]);
    const slackShareFiles = vi.fn(async () => undefined);
    const slackShareTs = vi.fn(async () => "1700000000.000100");
    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-30T21:10:00.000Z"), {
        slackUploadFiles,
        slackShareFiles,
        slackShareTs,
      })
    );
    await job.tick();

    const recovered = job.loadDraft(draft.id)!;
    expect(recovered.state).toBe("previewed");
    expect(recovered.slack.ts).toBe("1700000000.000100");
    expect(recovered.slack.pending).toBeUndefined();
    expect(slackUploadFiles).not.toHaveBeenCalled();
    expect(slackShareFiles).not.toHaveBeenCalled();
    expect(slackShareTs).toHaveBeenCalledWith("F123", "C0CG3EGKKP1");
  });

  it("marks an interrupted rebuilding draft failed and alerts operators on next tick", async () => {
    const stateDir = makeStateDir();
    const draft = makeDraft({ state: "rebuilding", revision: 2 });
    saveDraft(stateDir, draft);

    const alert = vi.fn(async () => true);
    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-30T21:10:00.000Z"), {
        alert,
      })
    );
    await job.tick();

    const after = job.loadDraft(draft.id)!;
    expect(after.state).toBe("failed");
    expect(after.note).toContain("regenerate did not finish");
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it("reconciles an attempted Business Suite Story share without re-running composeStory", async () => {
    const stateDir = makeStateDir();
    const draft = makeDraft({
      id: "hoy-2027-01-01",
      format: "hoy",
      state: "publishing",
      slack: { fileIds: ["F1"], ts: "1700000000.1", channel: "C0CG3EGKKP1" },
      approvedSeenAt: "2027-01-01T19:00:00.000Z",
      storyShare: {
        at: "2027-01-01T20:00:00.000Z",
        frameCount: 1,
        beforeIds: ["old-story"],
        skippedMentions: [],
      },
    });
    saveDraft(stateDir, draft);

    const composeStory = vi.fn(async () => []);
    const instagram = vi.fn(() => ({
      get: async () => ({
        data: [
          {
            id: "new-story-1",
            timestamp: "2027-01-01T20:01:00.000Z",
          },
        ],
      }),
      post: vi.fn(),
    }));
    const job = new Job(
      makeStubServices(stateDir, new Date("2027-01-01T20:05:00.000Z"), {
        composeStory,
        loadToken: async () => ({
          state: "ok",
          warning: null,
          token: {
            access_token: "synthetic-token",
            ig_user_id: "ig-user",
            expires_at: "2027-02-01T00:00:00.000Z",
          },
        }),
        instagram: instagram as unknown as Services["instagram"],
      })
    );
    await job.tick();

    const settled = job.loadDraft(draft.id)!;
    expect(settled.state).toBe("published");
    expect(composeStory).not.toHaveBeenCalled();
  });

  it("refuses to rebuild a draft once publishing or storyShare has been recorded", async () => {
    const stateDir = makeStateDir();
    const draft = makeDraft({
      state: "previewed",
      storyShare: {
        at: "2027-01-01T20:00:00.000Z",
        frameCount: 1,
        beforeIds: [],
        skippedMentions: [],
      },
    });
    saveDraft(stateDir, draft);

    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-30T21:10:00.000Z"))
    );
    await expect(job.regenerate(draft.id, [])).rejects.toThrow(
      "started publishing"
    );
    expect(job.loadDraft(draft.id)!.state).toBe("previewed");
  });

  it("stops retrying weekly newsletter dispatch once MAX_PUBLISH_FAILURES is reached", async () => {
    const stateDir = makeStateDir();
    const draft = makeDraft({
      state: "published",
      newsletter: {
        status: "failed",
        at: "2027-01-01T15:00:00.000Z",
        failures: 6,
        reason: "Upstream timeout",
      },
    });
    saveDraft(stateDir, draft);

    const publishNewsletter = vi.fn(async () => {
      throw new Error("should not be called");
    });
    const job = new Job(
      makeStubServices(stateDir, new Date("2027-01-01T16:00:00.000Z"), {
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
        publishNewsletter,
      })
    );
    await job.tick();

    expect(publishNewsletter).not.toHaveBeenCalled();
    expect(job.loadDraft(draft.id)!.state).toBe("published");
  });

  it("preserves prior review history and caps automatic rebuilds across restarts", async () => {
    const stateDir = makeStateDir();
    const draft = makeDraft({
      state: "previewed",
      reviewRebuilds: { day: "2026-12-30", count: 2 },
      slack: { fileIds: ["F1"], ts: "1700000000.1", channel: "C0CG3EGKKP1" },
      reviewHistory: [
        {
          copyHash: "copy-0",
          startedAt: "2026-12-30T18:59:00.000Z",
          completedAt: "2026-12-30T19:00:00.000Z",
          revision: 0,
          framesHash: "old",
          model: "gpt-6.2-sol",
          post: {
            verdict: "wrong",
            field: "caption",
            reason: "Earlier mismatch",
            question: null,
          },
          events: [],
        },
      ],
      review: {
        result: {
          copyHash: "copy-1",
          startedAt: "2026-12-30T19:59:00.000Z",
          completedAt: "2026-12-30T20:00:00.000Z",
          revision: 1,
          framesHash: "abc",
          model: "gpt-6.2-sol",
          post: {
            verdict: "wrong",
            field: "caption",
            reason: "Second mismatch",
            question: null,
          },
          events: [],
        },
      },
    });
    saveDraft(stateDir, draft);

    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-30T21:10:00.000Z"), {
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
            enabled: false,
            endpoint: "https://baeventos.com/api/newsletter/publish",
            tokenFile: join(stateDir, "nl-token"),
          },
        }),
      })
    );
    await job.tick();

    const after = job.loadDraft(draft.id)!;
    expect(after.revision).toBe(1);
    expect(after.reviewHistory).toHaveLength(1);
    expect(after.reviewRebuilds).toEqual({ day: "2026-12-30", count: 2 });
  });
});
