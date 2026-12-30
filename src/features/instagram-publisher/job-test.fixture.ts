/** Drives `tick` and `regenerate` through the draft lifecycle with fake Slack, D1, R2, rendering, and Instagram. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect } from "vitest";

import { HANIF } from "./approval.ts";
import { FakeInstagram } from "./fake-instagram.ts";
import { FakeThreads } from "./fake-threads.ts";
import { baInstant } from "./format.ts";
import type { RunWindow } from "./formats.ts";
import { Job, type Draft, type Services } from "./job.ts";
import { OK, type Reviewer, type Verdict } from "./review.ts";
import { DEFAULT_REVIEW, SlackRejected, type Config } from "./runtime.ts";
import type { CatalogEvent } from "./select.ts";
import type { ComposeStory } from "./story-stickers.ts";

/** A music directory with three synthetic tracks (the files only need to exist; the fake render never reads them). */
export function musicDir(
  tracks = [
    { id: "a", bpm: 90, startSec: 1 },
    { id: "b", bpm: 120, startSec: 2 },
    { id: "c", bpm: 100, startSec: 0 },
  ]
) {
  const dir = mkdtempSync(join(tmpdir(), "ig-music-"));
  writeFileSync(
    join(dir, "tracks.json"),
    JSON.stringify({
      tracks: tracks.map((t) => ({
        title: `Track ${t.id}`,
        artist: "Synth",
        file: `${t.id}.flac`,
        durationSec: 60,
        credit: null,
        ...t,
      })),
    })
  );
  for (const t of tracks) writeFileSync(join(dir, `${t.id}.flac`), "synthetic");
  return dir;
}

export const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const modelResponse = (result: object) =>
  Response.json({
    status: "completed",
    model: "fake-vision",
    output: [
      {
        type: "message",
        content: [{ type: "output_text", text: JSON.stringify(result) }],
      },
    ],
  });
export const resolverResponse = (
  resolved: object[],
  selections: unknown[] = []
) =>
  modelResponse({
    resolved: resolved.map((item) => ({ fix: null, ...item })),
    selections,
  });
export const selection = (
  id: string,
  quotes: Array<{ url: string; quote: string }>,
  address?: { url: string; quote: string; street: string; number: string }
) => ({
  id,
  topic: address ? "barrio" : "other",
  quotes,
  addresses: address ? [{ ...address, role: "performance_venue" }] : [],
  conflictingAddresses: false,
});

/** Six qualifying weekend events (Friday 20 to Sunday 22, November 2026) at six venues. */
export const weekend = (): CatalogEvent[] =>
  Array.from({ length: 6 }, (_, i) => ({
    id: uuid(i + 1),
    name: `Evento ${i + 1}`,
    startsAt: new Date(
      baInstant(`2026-11-${20 + (i % 3)}`, 21).getTime() + i * 60_000
    ).toISOString(),
    endsAt: null,
    price: i === 0 ? 0 : null,
    isFree: i === 0,
    payWhatYouWant: false,
    status: "scheduled",
    timeTba: false,
    isAllDay: false,
    categories: ["music"],
    summary: "Una noche de música.",
    imageUrl: `https://imagenes.passline.com/eventos/${i + 1}.jpg`,
    venue: `Sala ${i + 1}`,
    barrio: ["Palermo", "Boedo", "Almagro", "Flores", "Saavedra", "Chacarita"][
      i
    ]!,
    venueHandle: `sala${i + 1}`,
    sourceAccount: null,
    intakeTimeUnknown: false,
  }));

export class World {
  dir = mkdtempSync(join(tmpdir(), "ig-job-"));
  clock = baInstant("2026-11-18", 18, 5);
  ig = new FakeInstagram();
  threads = new FakeThreads();
  threadsTokenReads = 0;
  threadsConnections = 0;
  threadsWarning: string | null = null;
  catalog = weekend();
  statuses = new Map<string, string>();
  notInScope = new Set<string>();
  reactions: Array<{ name: string; users?: string[] }> = [];
  /** Reactions on the Reel's preview; `reactions` covers every other preview. */
  reelReactions: Array<{ name: string; users?: string[] }> = [];
  slackPosts: Array<{ text: string; threadTs?: string | undefined }> = [];
  /** Fail this many Slack replies whose text starts with the prefix. */
  slackFails = 0;
  slackFailPrefix = "";
  alerts: Array<{
    key: string;
    text: string;
    fingerprint?: string | undefined;
  }> = [];
  openAlerts = new Map<string, string | undefined>();
  resolved: string[] = [];
  logs: string[] = [];
  recovery: Array<{ key: string; text: string }> = [];
  r2: string[] = [];
  r2Files = new Map<string, string>();
  music = musicDir();
  config: Config = {
    auto: { hoy: false, finde: false, gratis: false, reel: false },
    slack: { channel: "C0CG3EGKKP1" },
    linkStickers: { hoy: false },
    threads: {
      enabled: false,
      auto: { hoy: false, finde: false, gratis: false },
    },
    r2: { bucket: "b", publicBaseUrl: "https://ig.example" },
    reel: { musicDir: this.music },
    review: DEFAULT_REVIEW,
  };
  slackCalls: Array<{
    method: string;
    channel?: string;
    text?: string;
    ts?: string;
    reply_broadcast?: true;
  }> = [];
  reviewPosts: Array<{ text: string; threadTs?: string }> = [];
  loseBroadcastResponse = false;
  reviewCalls = 0;
  investigator?: Services["investigator"];
  verdict: (id: string) => Verdict = () => OK;
  reviewer: Reviewer = async (input) => {
    this.reviewCalls++;
    return {
      model: "fake-vision",
      proseLanguage: "en",
      post: OK,
      events: input.events.map((event) => ({
        id: event.id,
        ...this.verdict(event.id),
      })),
    };
  };
  composeStory: ComposeStory = async () => {
    throw new Error("Unexpected call to the browser");
  };
  reelRenders: Array<{
    track: string;
    total: number;
    events: string[];
    flyers: number;
  }> = [];
  /** The page the last still-frame render got, and every directory the flyers were downloaded into. */
  html = "";
  artDirs: string[] = [];
  renderError: Error | null = null;
  tokenWarning: string | null = null;
  renderCount = 0;
  nextTs = 1;

  services(): Services {
    return {
      stateDir: this.dir,
      repo: this.dir,
      now: () => new Date(this.clock),
      config: () => this.config,
      readCatalog: async (_window: RunWindow) => this.catalog,
      readEvents: async (ids) =>
        new Map(
          ids.map((id) => {
            const event = this.catalog.find(
              (candidate) => candidate.id === id
            )!;
            return [
              id,
              {
                status: this.statuses.get(id) ?? "scheduled",
                startsAt: event.startsAt,
                endsAt: event.endsAt,
                inScope: !this.notInScope.has(id),
              },
            ];
          })
        ),
      artwork: async (events, dir) => {
        const { mkdirSync } = await import("node:fs");
        mkdirSync(dir, { recursive: true });
        this.artDirs.push(dir);
        return Object.fromEntries(
          events
            .filter((event) => event.artworkRef)
            .map((event) => {
              const file = join(dir, `${event.id}.jpg`);
              writeFileSync(file, "flyer");
              return [
                event.id,
                { file, backdrop: file, width: 800, height: 1000 },
              ];
            })
        );
      },
      render: async (html, outDir, _height) => {
        this.html = html;
        this.renderCount++;
        if (this.renderError) throw this.renderError;
        const { mkdirSync } = await import("node:fs");
        mkdirSync(outDir, { recursive: true });
        return Array.from({ length: 8 }, (_, i) => {
          const path = join(outDir, `frame-${i + 1}.jpg`);
          writeFileSync(path, `render ${this.renderCount} frame ${i + 1}`);
          return path;
        });
      },
      renderReel: async (_window, events, timing, track, outDir, artwork) => {
        this.renderCount++;
        this.reelRenders.push({
          track: track.id,
          total: timing.total,
          events: events.map((event) => event.id),
          flyers: Object.keys(artwork).length,
        });
        const { mkdirSync } = await import("node:fs");
        mkdirSync(outDir, { recursive: true });
        return ["reel.mp4", "cover.jpg"].map((name) => {
          const path = join(outDir, name);
          writeFileSync(path, `render ${this.renderCount} ${name}`);
          return path;
        });
      },
      slackUploadFiles: async (frames, id) =>
        frames.map((_, i) => {
          this.slackCalls.push(
            { method: "files.getUploadURLExternal" },
            { method: "POST upload URL" }
          );
          return { id: `F${id}-${this.renderCount}-${i}`, title: `${id}-${i}` };
        }),
      slackShareFiles: async (_files, text, channel) => {
        this.slackCalls.push({
          method: "files.completeUploadExternal",
          channel,
          text,
        });
        this.slackPosts.push({ text });
      },
      slackShareTs: async (_file, channel) => {
        this.slackCalls.push({ method: "files.info", channel });
        return `${this.nextTs++}.0`;
      },
      review: (...args) => this.reviewer(...args),
      reviewResources: async (ids) =>
        new Map(
          ids.map((id) => [
            id,
            { address: null, observations: [], officialPages: [] },
          ])
        ),
      resolveQuestions: async () => ({
        model: "fake-source-check",
        resolved: [],
      }),
      fetchUsig: async () => {
        throw new Error("Unexpected USIG fetch");
      },
      investigator: this.investigator,
      slackPost: async (
        text: string,
        threadTs: string | null,
        channel: string,
        broadcast?: boolean
      ) => {
        this.slackCalls.push({
          method: "chat.postMessage",
          channel,
          text,
          ...(threadTs ? { ts: threadTs } : {}),
          ...(broadcast ? { reply_broadcast: true } : {}),
        });
        if (broadcast && this.loseBroadcastResponse)
          throw new Error("Lost Slack response after posting");
        if (this.slackFails > 0 && text.startsWith(this.slackFailPrefix)) {
          this.slackFails--;
          throw new SlackRejected("Slack chat.postMessage failed: ratelimited");
        }
        if (
          threadTs &&
          (text.includes("✅ approves") || text.startsWith("Changed:"))
        ) {
          this.reviewPosts.push({ text, threadTs });
          return { ts: "review" };
        }
        this.slackPosts.push({ text, threadTs: threadTs ?? undefined });
        return { ts: `${this.nextTs++}.0` };
      },
      slackReviewReceipt: async () => {
        throw new Error("Unexpected Slack receipt lookup");
      },
      slackPermalink: async (ts: string, channel: string) => {
        this.slackCalls.push({ method: "chat.getPermalink", ts, channel });
        return `https://test-workspace.slack.com/archives/${channel}/p${ts.replace(".", "")}`;
      },
      slackReactions: async (ts, channel) => {
        this.slackCalls.push({ method: "reactions.get", channel, ts });
        return ts === this.reel()?.slack.ts
          ? this.reelReactions
          : this.reactions;
      },
      r2Put: async (_bucket, key, file) => {
        this.r2.push(key);
        this.r2Files.set(key, file);
      },
      loadToken: async () => ({
        state: "ok",
        token: {
          access_token: "T",
          ig_user_id: "17841",
          expires_at: "2027-01-01T00:00:00.000Z",
        },
        warning: this.tokenWarning,
      }),
      instagram: () => this.ig,
      loadThreadsToken: async () => {
        this.threadsTokenReads++;
        return {
          accessToken: "fake-threads-token",
          warning: this.threadsWarning,
        };
      },
      threads: async () => {
        this.threadsConnections++;
        return this.threads;
      },
      composeStory: (...args) => this.composeStory(...args),
      alert: async (key, _title, text, fingerprint) => {
        const headline = text.split("\n").slice(0, 2).join("\n");
        expect(headline).not.toMatch(
          /journalctl|\/home\/|bun scripts|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
        );
        if (
          !this.openAlerts.has(key) ||
          this.openAlerts.get(key) !== (fingerprint ?? text)
        )
          this.alerts.push({ key, text, fingerprint });
        this.openAlerts.set(key, fingerprint ?? text);
        return true;
      },
      openAlertFingerprint: (key) => this.openAlerts.get(key),
      resolveAlert: async (key, text) => {
        this.resolved.push(key);
        if (this.openAlerts.delete(key) && text)
          this.recovery.push({ key, text });
      },
      sleep: async () => {},
      log: (message) => {
        this.logs.push(message);
      },
    };
  }

  job() {
    return new Job(this.services());
  }
  at(date: string, hour: number, minute = 0) {
    this.clock = baInstant(date, hour, minute);
    this.ig.clock = this.threads.clock = this.clock.getTime();
  }
  approve() {
    this.reactions = [{ name: "white_check_mark", users: [HANIF] }];
  }
  reject() {
    this.reactions = [{ name: "x", users: [HANIF] }];
  }
  draft(): Draft {
    return JSON.parse(
      readFileSync(join(this.dir, "drafts", "finde-2026-11-20.json"), "utf8")
    );
  }
  reel(id = "reel-2026-11-20"): Draft | null {
    try {
      return JSON.parse(
        readFileSync(join(this.dir, "drafts", `${id}.json`), "utf8")
      );
    } catch {
      return null;
    }
  }
  replies() {
    return this.slackPosts
      .filter((post) => post.threadTs)
      .map((post) => post.text);
  }
  broadcasts() {
    return this.slackCalls.filter((call) => call.reply_broadcast);
  }
}

export async function previewed() {
  const w = new World();
  await w.job().tick(); // Wednesday 18:05: the Este finde draft is previewed
  expect(w.draft().state).toBe("previewed");
  return w;
}

export async function threadsPreviewed() {
  const w = new World();
  w.config.threads.enabled = true;
  await w.job().tick();
  expect(w.draft().threads?.state).toBe("waiting");
  return w;
}
