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
import { LAYOUT_VERSION } from "./html.ts";
import { Job, type Draft, type Services } from "./job.ts";
import { copyHash } from "./review.ts";
import * as runtime from "./runtime.ts";
import type { CatalogEvent } from "./select.ts";

const tempDirs: string[] = [];

function makeStateDir() {
  const dir = mkdtempSync(join(tmpdir(), "ig-interrupt-"));
  mkdirSync(join(dir, "drafts"), { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function makeFrameFile(
  stateDir: string,
  draftId: string,
  revision = 1,
  count = 1
) {
  const frameDir = join(stateDir, "drafts", draftId, `rev-${revision}`);
  mkdirSync(frameDir, { recursive: true });
  const frames: string[] = [];
  for (let i = 1; i <= count; i += 1) {
    const framePath = join(frameDir, `slide-${i}.jpg`);
    writeFileSync(framePath, `synthetic-jpeg-${draftId}-rev-${revision}-${i}`);
    frames.push(framePath);
  }
  return {
    frames,
    framesHash: runtime.fileHash(frames),
  };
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

function reviewCopyHashFor(draft: Draft): string {
  return copyHash({
    format: draft.format,
    from: draft.from,
    to: draft.to,
    caption: draft.caption,
    threads: null,
    events: draft.events,
    frames: draft.frames,
    reelHoldMids: draft.review?.reelHoldMids,
  });
}

function saveDraft(stateDir: string, draft: Draft) {
  writeFileSync(
    join(stateDir, "drafts", `${draft.id}.json`),
    JSON.stringify(draft, null, 2)
  );
}

function makeCatalogEvents(): CatalogEvent[] {
  return [
    {
      id: "00000000-0000-4000-8000-000000000010",
      name: "Concierto 10",
      startsAt: "2027-01-01T23:00:00.000Z",
      endsAt: null,
      price: null,
      isFree: true,
      payWhatYouWant: false,
      status: "scheduled",
      timeTba: false,
      isAllDay: false,
      categories: ["music"],
      summary: "Música en vivo en Palermo.",
      imageUrl: null,
      venue: "Sala 10",
      barrio: "Palermo",
      venueHandle: null,
      sourceAccount: "cuenta10",
      intakeTimeUnknown: false,
    },
    {
      id: "00000000-0000-4000-8000-000000000011",
      name: "Obra 11",
      startsAt: "2027-01-02T23:00:00.000Z",
      endsAt: null,
      price: null,
      isFree: true,
      payWhatYouWant: false,
      status: "scheduled",
      timeTba: false,
      isAllDay: false,
      categories: ["theater"],
      summary: "Teatro independiente en Almagro.",
      imageUrl: null,
      venue: "Sala 11",
      barrio: "Almagro",
      venueHandle: null,
      sourceAccount: "cuenta11",
      intakeTimeUnknown: false,
    },
    {
      id: "00000000-0000-4000-8000-000000000012",
      name: "Cine 12",
      startsAt: "2027-01-03T22:00:00.000Z",
      endsAt: null,
      price: null,
      isFree: true,
      payWhatYouWant: false,
      status: "scheduled",
      timeTba: false,
      isAllDay: false,
      categories: ["film"],
      summary: "Proyección independiente en San Telmo.",
      imageUrl: null,
      venue: "Sala 12",
      barrio: "San Telmo",
      venueHandle: null,
      sourceAccount: "cuenta12",
      intakeTimeUnknown: false,
    },
    {
      id: "00000000-0000-4000-8000-000000000013",
      name: "Muestra 13",
      startsAt: "2027-01-02T20:00:00.000Z",
      endsAt: null,
      price: null,
      isFree: true,
      payWhatYouWant: false,
      status: "scheduled",
      timeTba: false,
      isAllDay: false,
      categories: ["exhibition"],
      summary: "Exhibición en Villa Crespo.",
      imageUrl: null,
      venue: "Sala 13",
      barrio: "Villa Crespo",
      venueHandle: null,
      sourceAccount: "cuenta13",
      intakeTimeUnknown: false,
    },
  ];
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

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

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

  it("rejects illegal transitions out of terminal, settled, and rebuilding states without mutating draft", () => {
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

    const held = makeDraft({ state: "held" });
    expect(canTransitionDraftState("held", "skipped")).toBe(false);
    expect(() => transitionDraftState(held, "skipped")).toThrow(
      InvalidDraftTransitionError
    );
    expect(held.state).toBe("held");
    expect(transitionDraftState(held, "rebuilding")).toBe("rebuilding");

    const skipped = makeDraft({ state: "skipped" });
    expect(() => transitionDraftState(skipped, "previewed")).toThrow(
      InvalidDraftTransitionError
    );
    expect(skipped.state).toBe("skipped");
    expect(transitionDraftState(skipped, "rebuilding")).toBe("rebuilding");
    expect(skipped.state).toBe("rebuilding");

    expect(() => transitionDraftState(skipped, "published")).toThrow(
      InvalidDraftTransitionError
    );
    expect(skipped.state).toBe("rebuilding");
  });

  it("recovers a pending Slack preview after interruption without re-uploading frames", async () => {
    const stateDir = makeStateDir();
    const { frames, framesHash } = makeFrameFile(
      stateDir,
      "finde-2027-01-01",
      1
    );
    const base = makeDraft({
      state: "previewing",
      frames,
      framesHash,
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
    });
    const draft = makeDraft({
      ...base,
      review: {
        result: {
          copyHash: reviewCopyHashFor(base),
          startedAt: "2026-12-30T20:59:00.000Z",
          completedAt: "2026-12-30T21:00:00.000Z",
          revision: 1,
          framesHash,
          model: "gpt-6.2-sol",
          post: { verdict: "ok", field: null, reason: null, question: null },
          events: base.events.map((event) => ({
            id: event.id,
            verdict: "ok" as const,
            field: null,
            reason: null,
            question: null,
          })),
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

  it("reconciles an attempted Business Suite Story share via Graph lookup without re-running composeStory", async () => {
    const stateDir = makeStateDir();
    const { frames, framesHash } = makeFrameFile(
      stateDir,
      "hoy-2027-01-01",
      1,
      5
    );
    const hoyEvents = makeDraft().events.map((event) => ({
      ...event,
      date: "2027-01-01",
      startsAt: "2027-01-01T23:00:00.000Z",
    }));
    const draft = makeDraft({
      id: "hoy-2027-01-01",
      format: "hoy",
      from: "2027-01-01",
      to: "2027-01-01",
      layout: LAYOUT_VERSION,
      state: "publishing",
      events: hoyEvents,
      frames,
      framesHash,
      slack: { fileIds: ["F1"], ts: "1700000000.1", channel: "C0CG3EGKKP1" },
      approvedSeenAt: "2027-01-01T19:00:00.000Z",
      storyShare: {
        at: "2027-01-01T20:00:00.000Z",
        frameCount: 5,
        beforeIds: ["old-story"],
        skippedMentions: [],
      },
    });
    saveDraft(stateDir, draft);

    const composeStory = vi.fn(async () => []);
    let graphConfirmed = false;
    const graphGet = vi.fn(async () => ({
      data: graphConfirmed
        ? Array.from({ length: 5 }, (_, idx) => ({
            id: `new-story-${idx + 1}`,
            timestamp: "2027-01-01T20:01:00.000Z",
          }))
        : [],
    }));
    const instagram = vi.fn(() => ({
      get: graphGet,
      post: vi.fn(),
    }));
    const liveEventMap = new Map(
      hoyEvents.map((event) => [
        event.id,
        {
          status: "scheduled",
          startsAt: event.startsAt,
          endsAt: null,
          inScope: true,
        },
      ])
    );
    const makeJob = (at: string) =>
      new Job(
        makeStubServices(stateDir, new Date(at), {
          config: () => ({
            auto: { hoy: false, finde: false, gratis: false, reel: false },
            linkStickers: { hoy: true },
            threads: {
              enabled: false,
              auto: { hoy: false, finde: false, gratis: false },
            },
            slack: { channel: "C0CG3EGKKP1" },
            r2: {
              bucket: "synthetic-bucket",
              publicBaseUrl: "https://cdn.example.com",
            },
            reel: { musicDir: stateDir },
            review: { model: "gpt-6.2-sol", keyFile: join(stateDir, "key") },
            newsletter: {
              enabled: false,
              endpoint: "https://baeventos.com/api/newsletter/publish",
              tokenFile: join(stateDir, "nl-token"),
            },
          }),
          readEvents: async () => liveEventMap,
          slackReactions: async () => [
            { name: "white_check_mark", users: ["U0CEZASPGG2"] },
          ],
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

    // First tick: Story not yet returned by Graph API -> stays publishing, never re-composes.
    await makeJob("2027-01-01T20:03:00.000Z").tick();
    expect(graphGet).toHaveBeenCalledTimes(1);
    expect(composeStory).not.toHaveBeenCalled();
    expect(jobLoad(stateDir, draft.id).state).toBe("publishing");

    // Second tick: Graph API confirms all 5 live Stories -> settles to published, never re-composes.
    graphConfirmed = true;
    await makeJob("2027-01-01T20:05:00.000Z").tick();
    expect(graphGet).toHaveBeenCalledTimes(2);
    expect(composeStory).not.toHaveBeenCalled();
    expect(jobLoad(stateDir, draft.id).state).toBe("published");
  });

  it("refuses to rebuild a draft once publishing or storyShare has been recorded", async () => {
    const stateDir = makeStateDir();
    const withStoryShare = makeDraft({
      id: "finde-2027-01-01",
      state: "previewed",
      storyShare: {
        at: "2027-01-01T20:00:00.000Z",
        frameCount: 1,
        beforeIds: [],
        skippedMentions: [],
      },
    });
    const inPublishing = makeDraft({
      id: "finde-2027-01-08",
      from: "2027-01-08",
      to: "2027-01-10",
      state: "publishing",
    });
    saveDraft(stateDir, withStoryShare);
    saveDraft(stateDir, inPublishing);

    const job = new Job(
      makeStubServices(stateDir, new Date("2026-12-30T21:10:00.000Z"))
    );
    await expect(job.regenerate(withStoryShare.id, [])).rejects.toThrow(
      "started publishing"
    );
    expect(job.loadDraft(withStoryShare.id)!.state).toBe("previewed");

    await expect(job.regenerate(inPublishing.id, [])).rejects.toThrow(
      "started publishing"
    );
    expect(job.loadDraft(inPublishing.id)!.state).toBe("publishing");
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

  it("preserves prior review history during automatic rebuilds and stops once MAX_REVIEW_REBUILDS is reached", async () => {
    const buildReviewedDraft = (stateDir: string, count: number) => {
      const { frames, framesHash } = makeFrameFile(
        stateDir,
        "finde-2027-01-01",
        1
      );
      const base = makeDraft({
        state: "previewed",
        frames,
        framesHash,
        reviewRebuilds: { day: "2026-12-30", count },
        slack: {
          fileIds: ["F1"],
          ts: "1700000000.1",
          channel: "C0CG3EGKKP1",
          revision: 1,
        },
        reviewHistory: [
          {
            copyHash: "copy-0",
            startedAt: "2026-12-30T18:59:00.000Z",
            completedAt: "2026-12-30T19:00:00.000Z",
            revision: 0,
            framesHash: "old",
            model: "gpt-6.2-sol",
            post: { verdict: "ok", field: null, reason: null, question: null },
            events: [],
          },
        ],
      });
      const currentReview = {
        copyHash: reviewCopyHashFor(base),
        startedAt: "2026-12-30T19:59:00.000Z",
        completedAt: "2026-12-30T20:00:00.000Z",
        revision: 1,
        framesHash,
        model: "gpt-6.2-sol",
        post: {
          verdict: "ok" as const,
          field: null,
          reason: null,
          question: null,
        },
        events: [
          {
            id: base.events[0]!.id,
            verdict: "wrong" as const,
            field: "venue",
            reason: "Venue mismatch",
            question: null,
          },
          {
            id: base.events[1]!.id,
            verdict: "ok" as const,
            field: null,
            reason: null,
            question: null,
          },
          {
            id: base.events[2]!.id,
            verdict: "ok" as const,
            field: null,
            reason: null,
            question: null,
          },
        ],
      };
      const draft: Draft = {
        ...base,
        review: { result: currentReview },
      };
      saveDraft(stateDir, draft);
      return draft;
    };

    // Case A: Below cap (count = 1) -> automatic rebuild runs, transitions rebuilding -> previewing,
    // preserves prior reviewHistory and appends revision 1's review, and increments count to 2.
    const stateDirBelowCap = makeStateDir();
    const belowCap = buildReviewedDraft(stateDirBelowCap, 1);
    const renderBelowCap = vi.fn(async (_cards, outDir: string) => {
      mkdirSync(outDir, { recursive: true });
      const out = join(outDir, "slide-1.jpg");
      writeFileSync(out, "synthetic-rebuilt-frame");
      return [out];
    });
    const jobBelowCap = new Job(
      makeStubServices(stateDirBelowCap, new Date("2026-12-30T21:10:00.000Z"), {
        readCatalog: async () => makeCatalogEvents(),
        render: renderBelowCap as unknown as Services["render"],
        slackUploadFiles: async () => [{ id: "F2", title: "slide-1.jpg" }],
        slackShareTs: async () => "1700000000.2",
        review: async (input) => ({
          model: "gpt-6.2-sol",
          post: { verdict: "ok", field: null, reason: null, question: null },
          events: input.events.map((event) => ({
            id: event.id,
            verdict: "ok" as const,
            field: null,
            reason: null,
            question: null,
          })),
        }),
      })
    );
    await jobBelowCap.tick();

    const rebuilt = jobBelowCap.loadDraft(belowCap.id)!;
    expect(renderBelowCap).toHaveBeenCalledTimes(1);
    expect(rebuilt.revision).toBe(2);
    expect(rebuilt.state).toBe("previewed");
    expect(rebuilt.reviewRebuilds).toEqual({ day: "2026-12-30", count: 2 });
    expect(rebuilt.reviewHistory).toHaveLength(2);
    expect(rebuilt.reviewHistory?.[0]?.revision).toBe(0);
    expect(rebuilt.reviewHistory?.[1]?.revision).toBe(1);

    // Case B: At cap (count = 2) -> automatic rebuild is blocked; revision and reviewHistory stay unchanged.
    const stateDirAtCap = makeStateDir();
    const atCap = buildReviewedDraft(stateDirAtCap, 2);
    const renderAtCap = vi.fn(async () => {
      throw new Error("should not rebuild once cap is reached");
    });
    const jobAtCap = new Job(
      makeStubServices(stateDirAtCap, new Date("2026-12-30T21:10:00.000Z"), {
        readCatalog: async () => makeCatalogEvents(),
        render: renderAtCap as unknown as Services["render"],
      })
    );
    await jobAtCap.tick();

    const unchanged = jobAtCap.loadDraft(atCap.id)!;
    expect(renderAtCap).not.toHaveBeenCalled();
    expect(unchanged.revision).toBe(1);
    expect(unchanged.state).toBe("previewed");
    expect(unchanged.reviewHistory).toHaveLength(1);
    expect(unchanged.reviewRebuilds).toEqual({ day: "2026-12-30", count: 2 });

    // Case C: Regenerating when too few catalog events remain validates rebuilding -> skipped.
    const stateDirSkip = makeStateDir();
    const skipBase = buildReviewedDraft(stateDirSkip, 1);
    const jobSkip = new Job(
      makeStubServices(stateDirSkip, new Date("2026-12-30T21:10:00.000Z"), {
        readCatalog: async () => [],
      })
    );
    await expect(jobSkip.regenerate(skipBase.id, [])).rejects.toThrow(
      "the draft is skipped"
    );
    expect(jobSkip.loadDraft(skipBase.id)!.state).toBe("skipped");
  });
});

function jobLoad(stateDir: string, draftId: string): Draft {
  const job = new Job(
    makeStubServices(stateDir, new Date("2027-01-01T20:05:00.000Z"))
  );
  return job.loadDraft(draftId)!;
}
