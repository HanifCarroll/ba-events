/** Drives `tick` and `regenerate` through the draft lifecycle with fake Slack, D1, R2, rendering, and Instagram. */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { describeFailure, TickFailures } from "./alerts.ts";
import { HANIF } from "./approval.ts";
import { baInstant } from "./format.ts";
import { LAYOUT_VERSION } from "./html.ts";
import {
  musicDir,
  previewed,
  threadsPreviewed,
  uuid,
  World,
} from "./job-test.fixture.ts";
import { Job, type Draft, type Services } from "./job.ts";
import { withLock } from "./runtime.ts";
import { StoryComposerError, type StickerFrame } from "./story-stickers.ts";

describe("tick: preview alerts", () => {
  it("reconciles a new preview in the same tick without recording a failure", async () => {
    const w = new World();
    const job = w.job();
    const channels: string[] = [];
    job.s.slackShareTs = async (_file, channel) => {
      channels.push(channel);
      w.config.slack.channel = "C_TEST_MOVED";
      return channels.length === 1 ? null : "42.0";
    };
    await job.tick();
    expect(channels).toEqual(["C0CG3EGKKP1", "C0CG3EGKKP1"]);
    expect(w.draft()).toMatchObject({
      state: "previewed",
      slack: { ts: "42.0", channel: "C0CG3EGKKP1" },
    });
    expect(w.slackPosts).toHaveLength(1);
    expect(w.alerts).toEqual([]);
    expect(w.logs).toContain(
      "finde-2026-11-20: Slack preview lookup failed: the upload has no message yet"
    );
    expect(() => readFileSync(join(w.dir, "tick-failures.json"))).toThrow(
      /ENOENT/
    );
  });

  it("logs a too-few skip without Slack and drops a queued legacy top-level skip", async () => {
    const w = new World();
    w.catalog = [];
    await w.job().tick();
    const saved = w.draft();
    expect(saved).toMatchObject({
      state: "skipped",
      notify: null,
      skipReason: "Skipped: only 0 events qualified",
    });
    saved.notify = {
      threadTs: null,
      text: "Skipped: only 0 events qualified",
      failures: 3,
    };
    const deliveryAlert = `draft/${saved.id}/slack`;
    w.openAlerts.set(deliveryAlert, "ratelimited");
    writeFileSync(w.job().draftFile(saved.id), JSON.stringify(saved));
    w.at("2026-11-18", 18, 10);
    await w.job().tick();
    expect(w.draft().notify).toBeNull();
    expect(w.slackCalls).toEqual([]);
    expect(w.openAlerts.has(deliveryAlert)).toBe(false);
    expect(w.recovery).not.toContainEqual(
      expect.objectContaining({ key: deliveryAlert })
    );
  });

  it.each(["{broken", "null"])(
    "quarantines a broken streak file (%s) without blocking a publish",
    async (contents) => {
      const w = await previewed();
      const file = join(w.dir, "tick-failures.json");
      writeFileSync(file, contents);
      w.approve();
      w.at("2026-11-19", 12);
      await w.job().tick();
      expect(w.draft().state).toBe("published");
      expect(readFileSync(`${file}.bad-${w.clock.getTime()}`, "utf8")).toBe(
        contents
      );
      expect(w.logs.some((log) => log.includes("tick-failures.json"))).toBe(
        true
      );
    }
  );
  it("logs one failed render without alerting, then clears the streak", async () => {
    const w = new World();
    w.renderError = new Error("Rendering failed (timed out):");
    await w.job().tick();
    expect(w.alerts).toEqual([]);
    w.renderError = null;
    w.at("2026-11-18", 18, 10);
    await w.job().tick();
    expect(w.draft().state).toBe("previewed");
    expect(w.alerts).toEqual([]);
    expect(w.recovery).toEqual([]);
    expect(w.logs).toContain("finde-2026-11-20: Rendering failed (timed out):");
    expect(
      JSON.parse(readFileSync(join(w.dir, "tick-failures.json"), "utf8"))
    ).toEqual({});
  });

  it("alerts on the third failed render and names the recovered preview", async () => {
    const w = new World();
    w.renderError = Object.assign(new Error("Rendering failed (timed out):"), {
      availableMemoryMb: 450,
    });
    for (const minute of [0, 10, 20]) {
      w.at("2026-11-18", 18, minute);
      await w.job().tick();
      expect(w.alerts).toHaveLength(minute === 20 ? 1 : 0);
    }
    expect(w.alerts[0]).toMatchObject({
      key: "tick",
      text: [
        "🚨 *The Este finde carousel preview for Nov 20–22 hasn't reached Slack* (3 tries since 18:00). {triage}",
        "Building its images took longer than the 3-minute limit. The VPS was short on memory then (450 MB free). The publisher tries again at 18:30. The post is due Thu 12:00.",
        "`Rendering failed (timed out):` · 3rd failed try in a row · finde-2026-11-20",
      ].join("\n"),
    });
    w.at("2026-11-18", 18, 30);
    w.renderError = Object.assign(
      new Error("Rendering failed (timed out): another diagnostic"),
      { availableMemoryMb: 438 }
    );
    await w.job().tick();
    expect(w.alerts).toHaveLength(1);
    expect(JSON.parse(w.alerts[0]!.fingerprint!)).toEqual([
      [
        "finde-2026-11-20",
        "Building its images took longer than the 3-minute limit. The VPS was short on memory then.",
      ],
    ]);
    w.renderError = null;
    w.at("2026-11-18", 18, 40);
    const job = w.job();
    const resolve = job.s.resolveAlert;
    job.s.resolveAlert = async (key, text) =>
      key === "tick" ? false : resolve(key, text);
    await job.tick();
    expect(w.recovery).toEqual([]);
    w.at("2026-11-18", 18, 50);
    await w.job().tick();
    expect(w.recovery).toContainEqual({
      key: "tick",
      text: "✅ *Instagram publisher recovered* at 18:50: the Este finde carousel preview for Nov 20–22 is in Slack.",
    });
  });

  it("closes a legacy tick alert even without a recorded streak", async () => {
    const w = new World();
    w.openAlerts.set("tick", "old alert");
    await w.job().tick();
    expect(w.recovery).toContainEqual({
      key: "tick",
      text: "✅ *Instagram publisher recovered* at 18:05: the latest tick finished without errors.",
    });
  });

  it("alerts on the first failed render when the preview is an hour late", async () => {
    const w = new World();
    w.renderError = new Error("Rendering failed: test");
    w.at("2026-11-18", 19);
    await w.job().tick();
    expect(w.alerts).toHaveLength(1);
    expect(w.alerts[0]!.text).toContain("1st failed try in a row");
  });

  it("groups late previews, keeps the oldest first, and updates when the cause changes", async () => {
    const w = new World();
    w.renderError = new Error("Rendering failed: render test");
    w.at("2026-11-18", 19);
    await w.job().tick();
    w.at("2026-11-20", 12);
    await w.job().tick();
    const grouped = w.alerts[1]!;
    expect(grouped.text).toContain(
      "Este finde carousel preview for Nov 20–22 hasn't reached Slack"
    );
    expect(grouped.text.split("\n")[2]).toBe(
      "Also failing: the Hoy story for Nov 20 (1 tries)."
    );
    expect(JSON.parse(grouped.fingerprint!)).toEqual([
      ["finde-2026-11-20", "Building its images failed."],
      ["hoy-2026-11-20", "Building its images failed."],
    ]);
    w.renderError = new Error("Rendering failed (timed out): test");
    w.at("2026-11-20", 12, 10);
    await w.job().tick();
    expect(w.alerts).toHaveLength(3);
    expect(w.alerts[2]!.text).toContain(
      "Building its images took longer than the 3-minute limit. The publisher tries again"
    );
  });

  it("closes a tick alert with the actual skipped outcome, not a recovery", async () => {
    const w = await previewed();
    const job = w.job();
    job.s.slackReactions = async () => {
      throw new Error("Slack reactions.get failed: ratelimited");
    };
    for (const minute of [10, 20, 30]) {
      w.at("2026-11-18", 18, minute);
      await job.tick();
    }
    expect(w.alerts[0]?.key).toBe("tick");
    w.reject();
    w.at("2026-11-18", 18, 40);
    await w.job().tick();
    expect(w.recovery[0]).toMatchObject({
      key: "tick",
      text: expect.stringMatching(
        /^⚠️ .*the Este finde carousel for Nov 20–22 was skipped\.$/
      ),
    });
  });

  it("reports a missed cutoff without claiming a render that never created a draft recovered", async () => {
    const w = new World();
    w.renderError = new Error("Rendering failed (timed out):");
    w.at("2026-11-18", 19);
    await w.job().tick();
    w.at("2026-11-20", 18);
    await w.job().tick();
    expect(
      w.alerts.find((alert) => alert.key === "draft/finde-2026-11-20")?.text
    ).toContain("preview never reached Slack");
    expect(w.recovery).toContainEqual({
      key: "tick",
      text: "⚠️ *Instagram publisher stopped retrying* at 18:00: the Este finde carousel for Nov 20–22 didn't get a preview before cutoff.",
    });
  });
});

it("formats a token expiry warning in Buenos Aires time and resolves when it clears", async () => {
  const w = new World();
  w.tokenWarning =
    "The Instagram token expires in 1 days (2026-11-19T21:00:00.000Z).";
  await w.job().tick();
  expect(w.alerts[0]).toMatchObject({
    key: "token",
    text: "⚠️ *The Instagram token needs attention*. {triage}\nThe Instagram token expires in 1 days (Thu 18:00).",
  });
  w.tokenWarning = null;
  w.at("2026-11-18", 18, 10);
  await w.job().tick();
  expect(w.recovery).toContainEqual({
    key: "token",
    text: "✅ *The Instagram token is working again* at 18:10.",
  });
});

describe("delegated draft decisions", () => {
  const reason = "Slack thread 1234.5678";
  const approved = "Aprobado por Hermes a pedido de Hanif.";
  const skipped = "Descartado por Hermes a pedido de Hanif.";

  it("records the preview scope and publishes at the slot without a Slack ✅", async () => {
    const w = await previewed();
    const draft = w.draft();
    await w.job().delegateDecision("approve", draft.id, 1, reason);
    expect(w.draft().approvedSeenAt).toBe(w.clock.toISOString());
    expect(w.draft().delegatedApprovals).toEqual([
      {
        actor: "hermes",
        at: w.clock.toISOString(),
        reason,
        preview: {
          revision: 1,
          ts: draft.slack.ts,
          channel: w.config.slack.channel,
          instagram: true,
          threads: false,
        },
      },
    ]);
    expect(w.slackCalls.at(-1)).toMatchObject({
      method: "chat.postMessage",
      channel: w.config.slack.channel,
      ts: draft.slack.ts,
      text: approved,
    });
    await w.job().tick();
    expect(w.r2).toHaveLength(0);
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.draft().state).toBe("published");
  });

  it("refuses a stale revision and an approval at or after cutoff", async () => {
    const w = await previewed();
    const { id } = w.draft();
    await expect(
      w.job().delegateDecision("approve", id, 2, reason)
    ).rejects.toThrow("current revision is r1");
    w.at("2026-11-20", 18);
    await expect(
      w.job().delegateDecision("approve", id, 1, reason)
    ).rejects.toThrow("approval cutoff");
    expect(w.draft().delegatedApprovals).toBeUndefined();
    expect(w.replies()).not.toContain(approved);
  });

  it.each(["approve", "reject"] as const)(
    "refuses a new approval if Hanif already voted %s",
    async (reaction) => {
      const w = await previewed();
      const { id } = w.draft();
      w[reaction]();
      await expect(
        w.job().delegateDecision("approve", id, 1, reason)
      ).rejects.toThrow(
        reaction === "approve" ? "needs approval" : "already vetoed"
      );
      expect(w.draft().delegatedApprovals).toBeUndefined();
      expect(w.replies()).toEqual([]);
    }
  );

  it("refuses to approve a silent auto draft", async () => {
    const w = new World();
    w.config.auto.finde = true;
    await w.job().tick();
    const { id, slack } = w.draft();
    expect(slack.ts).toBeNull();
    await expect(
      w.job().delegateDecision("approve", id, 1, reason)
    ).rejects.toThrow("no confirmed current preview");
  });

  it("keeps the original audit and makes only one reply attempt even if Slack fails", async () => {
    const w = await previewed();
    const { id } = w.draft();
    w.slackFailPrefix = approved;
    w.slackFails = 1;
    await expect(
      w.job().delegateDecision("approve", id, 1, reason)
    ).resolves.toBe(true);
    const saved = w.draft();
    w.clock = new Date(w.clock.getTime() + 60_000);
    await expect(
      w.job().delegateDecision("approve", id, 1, "different reason")
    ).resolves.toBe(false);
    expect(w.draft()).toEqual(saved);
    expect(w.slackCalls.filter((call) => call.text === approved)).toHaveLength(
      1
    );
    expect(w.logs).toContain(
      `${id}: could not send the delegated approve Slack reply`
    );
  });

  it.each(["Slack", "delegated"])(
    "refuses a new approval on an already approved preview after a %s veto",
    async (veto) => {
      const w = await previewed();
      const job = w.job();
      const { id, revision } = w.draft();
      await job.delegateDecision("approve", id, revision, reason);
      if (veto === "Slack") w.reject();
      else
        await job.delegateDecision(
          "skip",
          id,
          revision,
          "Slack message 1234.5679"
        );
      // The next tick has not settled the veto yet.
      const draft = w.draft();
      expect(draft.state).toBe("previewed");
      const replies = w.replies();
      await expect(
        job.delegateDecision("approve", id, revision, "Slack message 1234.5680")
      ).rejects.toThrow("Hanif already vetoed the draft");
      await expect(
        job.delegateDecision("approve", id, revision, reason)
      ).resolves.toBe(false);
      expect(w.draft()).toEqual(draft);
      expect(w.replies()).toEqual(replies);
    }
  );

  it("clears a delegated approval on rebuild and honors a veto on an earlier preview", async () => {
    const w = await previewed();
    const { id, slack } = w.draft();
    const services = w.services();
    let veto = false;
    services.slackReactions = async (ts) =>
      veto && ts === slack.ts ? [{ name: "x", users: [HANIF] }] : [];
    const job = new Job(services);
    await job.delegateDecision("approve", id, 1, reason);
    await job.regenerate(id, [uuid(2)]);
    expect(w.draft().delegatedApprovals).toBeUndefined();
    w.at("2026-11-19", 18);
    await job.tick();
    expect(w.draft().state).toBe("previewed");
    expect(w.r2).toHaveLength(0);
    await job.delegateDecision("approve", id, 2, reason);
    veto = true;
    await job.tick();
    expect(w.draft().state).toBe("skipped");
    expect(w.replies()).toContain("Skipped: you reacted ❌");
    expect(w.r2).toHaveLength(0);
  });

  it("an Instagram-only approval does not approve a later Threads preview, and a second approval does not replace the first", async () => {
    const w = new World();
    w.config.threads.enabled = true;
    const review = w.reviewer;
    w.reviewer = async (input) => {
      w.config.threads.enabled = false; // Save Threads text, but don't show it on the first preview.
      return review(input);
    };
    await w.job().tick();
    const draft = w.draft();
    expect(draft.slack.previews?.[0]).toMatchObject({
      instagram: true,
      threads: false,
    });
    await w.job().delegateDecision("approve", draft.id, 1, reason);
    w.config.threads.enabled = true;
    w.at("2026-11-19", 12);
    const job = new Job({
      ...w.services(),
      loadToken: async () => ({ state: "missing" }),
    });
    await job.tick();
    const threadsPreview = w.draft().slack.previews?.at(-1);
    expect(threadsPreview).toMatchObject({ instagram: false, threads: true });
    expect(w.threadsConnections).toBe(0);
    await expect(
      job.delegateDecision("approve", draft.id, 1, reason)
    ).resolves.toBe(false);
    await expect(
      job.delegateDecision("approve", draft.id, 1, reason, threadsPreview!.ts)
    ).rejects.toThrow("already approved a different preview");
    await expect(
      job.delegateDecision("approve", draft.id, 1, "Slack message 1234.5690")
    ).rejects.toThrow("multiple previews");
    await job.tick();
    expect(w.threadsConnections).toBe(0);
    await job.delegateDecision(
      "approve",
      draft.id,
      1,
      "Slack message 1234.5690",
      threadsPreview!.ts
    );
    expect(w.draft().approvedSeenAt).toBe("2026-11-18T21:05:00.000Z");
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "published",
      threads: { state: "published" },
    });
  });

  it("skips both destinations permanently even if Threads is temporarily disabled", async () => {
    const w = new World();
    w.config.threads.enabled = true;
    await w.job().tick();
    const { id, slack } = w.draft();
    await w.job().delegateDecision("approve", id, 1, reason);
    w.config.threads.enabled = false;
    await w.job().delegateDecision("skip", id, 1, reason);
    expect(
      JSON.parse(readFileSync(join(w.dir, "vetoes", `${id}.json`), "utf8"))
    ).toEqual({
      actor: "hermes",
      at: w.clock.toISOString(),
      reason,
      preview: {
        revision: 1,
        ts: slack.ts,
        channel: w.config.slack.channel,
        instagram: true,
        threads: true,
      },
    });
    await expect(w.job().delegateDecision("skip", id, 1, reason)).resolves.toBe(
      false
    );
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "skipped",
      threads: { state: "skipped" },
    });
    await expect(
      w.job().delegateDecision("approve", id, 1, reason)
    ).rejects.toThrow("skipped");
    await expect(w.job().regenerate(id, [])).rejects.toThrow("veto");
    w.config.threads.enabled = true;
    w.at("2026-11-19", 18);
    await w.job().tick();
    expect(w.replies()).toEqual([approved, skipped]);
    expect(w.r2).toHaveLength(0);
    expect(w.threadsConnections).toBe(0);
  });

  it("accepts a veto on the retained preview of a silent rebuild", async () => {
    const w = await previewed();
    const { id, slack } = w.draft();
    w.config.auto.finde = true;
    const rebuilt = await w.job().regenerate(id, [uuid(2)]);
    expect(rebuilt).toMatchObject({
      revision: 2,
      slack: { ts: slack.ts, revision: 1 },
    });
    await w.job().delegateDecision("skip", id, 2, reason);
    expect(w.slackPosts).toContainEqual({ text: skipped, threadTs: slack.ts });
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.draft().state).toBe("skipped");
    expect(w.ig.published).toHaveLength(0);
  });

  it("preserves a published Instagram outcome and stops Threads with a saved unsent container", async () => {
    const w = await threadsPreviewed();
    const { id } = w.draft();
    await w.job().delegateDecision("approve", id, 1, reason);
    w.at("2026-11-19", 12);
    w.threads.containerStatus = "IN_PROGRESS";
    await w.job().tick();
    const before = w.draft();
    expect(before).toMatchObject({
      state: "published",
      threads: { state: "publishing", containerId: "c1" },
    });
    await w.job().delegateDecision("skip", id, 1, reason);
    w.threads.containerStatus = "FINISHED";
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "published",
      publish: { permalink: before.publish!.permalink },
      threads: { state: "skipped" },
    });
    expect(w.threads.posts).toHaveLength(0);
  });

  it("records a CLI veto while a tick holds the lock and stops the next Instagram write", async () => {
    const w = await previewed();
    const { id } = w.draft();
    await w.job().delegateDecision("approve", id, 1, reason);
    w.at("2026-11-19", 12);
    const get = w.ig.get.bind(w.ig);
    let output: string | undefined;
    w.ig.get = async (path, params) => {
      if (params?.fields === "status_code" && !output) {
        const slack = join(w.dir, "slack.py");
        writeFileSync(slack, `print('{"ok":true}')\n`);
        const cli = fileURLToPath(
          new URL("../../../scripts/instagram-publisher.ts", import.meta.url)
        );
        output = execFileSync(
          process.execPath,
          [
            "--experimental-transform-types",
            cli,
            "skip",
            id,
            "--revision",
            "1",
            "--reason",
            reason,
          ],
          {
            encoding: "utf8",
            timeout: 5_000,
            env: {
              BA_INSTAGRAM_STATE_DIR: w.dir,
              BA_INSTAGRAM_SLACK_API: slack,
              PATH: process.env.PATH,
            },
          }
        );
      }
      return get(path, params);
    };
    await withLock(() => w.job().tick(), w.dir);
    expect(output).toContain("Already-dispatched writes cannot be stopped");
    expect(w.draft().state).toBe("skipped");
    expect(w.ig.published).toHaveLength(0);
  });

  it.each(["unclear send", "permalink read"])(
    "reconciles a dispatched Instagram write after a veto during %s",
    async (failure) => {
      const w = await previewed();
      const { id } = w.draft();
      await w.job().delegateDecision("approve", id, 1, reason);
      w.at("2026-11-19", 12);
      const get = w.ig.get.bind(w.ig);
      if (failure === "unclear send") w.ig.publishFault = "after";
      else
        w.ig.get = async (path, params) => {
          if (params?.fields === "permalink") throw new Error("fetch failed");
          return get(path, params);
        };
      await w.job().tick();
      w.ig.get = get;
      expect(w.draft().state).toBe("publishing");
      expect(w.ig.published).toHaveLength(1);
      await expect(
        w.job().delegateDecision("approve", id, 1, reason)
      ).rejects.toThrow("publishing");
      await w.job().delegateDecision("skip", id, 1, reason);
      const writes = w.ig.calls.filter((call) => call.startsWith("POST"));
      w.at("2026-11-19", 12, 10);
      await w.job().tick();
      expect(w.draft().state).toBe("published");
      expect(w.ig.calls.filter((call) => call.startsWith("POST"))).toEqual(
        writes
      );
    }
  );
});

describe.each(["Slack", "Hermes"] as const)(
  "publisher decision matrix: %s",
  (channel) => {
    const reason = "Synthetic instruction 1";

    async function checkWorld(split = false) {
      const w = new World();
      w.config.threads.enabled = true;
      const review = w.reviewer;
      if (split)
        w.reviewer = async (input) => {
          w.config.threads.enabled = false; // Build both texts but show only Instagram initially.
          return review(input);
        };
      const job = w.job();
      const votes = new Map<string, World["reactions"]>();
      const unreadable = new Set<string>();
      job.s.slackReactions = async (ts) => {
        if (unreadable.has(ts)) throw new Error("Slack read failed");
        return votes.get(ts) ?? [];
      };
      await job.tick();
      w.reviewer = review; // Do not disable Threads when a later tick builds another format.
      const saved = w.draft();
      const first = saved.slack.ts!;
      const approve = async (ts?: string, instruction = reason) => {
        if (channel === "Hermes")
          return job.delegateDecision(
            "approve",
            saved.id,
            w.draft().revision,
            instruction,
            ts
          );
        votes.set(ts ?? first, [{ name: "white_check_mark", users: [HANIF] }]);
      };
      const veto = async () => {
        if (channel === "Slack")
          votes.set(first, [{ name: "x", users: [HANIF] }]);
        else
          await job.delegateDecision(
            "skip",
            saved.id,
            w.draft().revision,
            "Synthetic veto"
          );
      };
      const writes = () => ({
        instagram: w.ig.calls.filter((call) => call.startsWith("POST")),
        threads: w.threads.calls.filter(
          (call) => call === "create" || call.startsWith("publish ")
        ),
      });
      return { w, job, saved, first, approve, veto, writes, unreadable };
    }

    async function approvedSplitWorld() {
      const world = await checkWorld(true);
      const { w, job, saved, first, approve, writes } = world;
      expect(saved.slack.previews).toEqual([
        expect.objectContaining({
          revision: 1,
          ts: first,
          instagram: true,
          threads: false,
        }),
      ]);
      await approve();
      const receipt = w.draft().delegatedApprovals;
      if (channel === "Hermes")
        expect(receipt).toEqual([
          {
            actor: "hermes",
            at: w.clock.toISOString(),
            reason,
            preview: saved.slack.previews?.[0],
          },
        ]);
      w.config.threads.enabled = true;
      w.at("2026-11-19", 12);
      const load = job.s.loadToken;
      job.s.loadToken = async () => ({ state: "missing" }); // Show both previews while Hermes can still record approval.
      await job.tick();
      job.s.loadToken = load;
      const split = w.draft();
      const second = split.slack.previews?.at(-1);
      expect(split).toMatchObject({
        revision: 1,
        state: "previewed",
        threads: { state: "waiting" },
      });
      expect(second).toMatchObject({
        revision: 1,
        instagram: false,
        threads: true,
      });
      expect(second!.ts).not.toBe(first);
      expect(writes()).toEqual({ instagram: [], threads: [] });
      return { ...world, second: second!, receipt };
    }

    async function publishedSplitWorld() {
      const world = await approvedSplitWorld();
      const { w, job, writes } = world;
      w.at("2026-11-19", 12, 10);
      await job.tick();
      const before = w.draft();
      const sent = writes();
      const uploads = [...w.r2];
      expect(before).toMatchObject({
        revision: 1,
        state: "published",
        publish: { permalink: expect.any(String) },
        threads: { revision: 1, state: "waiting", attemptedAt: null },
      });
      expect(w.ig.published).toHaveLength(1);
      expect(sent.threads).toEqual([]);
      function preservesInstagram() {
        const draft = w.draft();
        expect(draft).toMatchObject({
          revision: before.revision,
          state: before.state,
          approvedSeenAt: before.approvedSeenAt,
        });
        expect(draft.publish).toEqual(before.publish);
        expect(writes().instagram).toEqual(sent.instagram);
        expect(w.r2).toEqual(uploads);
      }
      return { ...world, before, sent, preservesInstagram };
    }

    const threadsReason = "Synthetic instruction for Threads";
    const acknowledgment = "Aprobado por Hermes a pedido de Hanif.";

    it.each([
      {
        name: "replaying Instagram approval after a split still publishes only Instagram",
        run: async () => {
          const { w, job, approve, writes, receipt } =
            await approvedSplitWorld();
          const repliesBefore = w.slackPosts.length;
          const replayed = await approve(); // Replay the same instruction without a preview timestamp.
          if (channel === "Hermes") {
            expect(replayed).toBe(false);
            expect(w.draft().delegatedApprovals).toEqual(receipt);
            expect(w.slackPosts).toHaveLength(repliesBefore);
          }
          w.at("2026-11-19", 12, 10);
          await job.tick();
          expect(w.draft()).toMatchObject({
            revision: 1,
            state: "published",
            threads: { state: "waiting" },
          });
          expect(w.ig.published).toHaveLength(1);
          expect(writes().threads).toEqual([]);
        },
      },
      {
        name: "explicit approval of the Threads preview releases the second destination",
        run: async () => {
          const { w, job, saved, approve, writes, second } =
            await approvedSplitWorld();
          await approve(second.ts, "Synthetic instruction 2");
          if (channel === "Hermes")
            expect(
              w.draft().delegatedApprovals?.map((entry) => entry.preview)
            ).toEqual([saved.slack.previews?.[0], second]);
          w.at("2026-11-19", 12, 10);
          await job.tick();
          expect(w.draft()).toMatchObject({
            revision: 1,
            state: "published",
            threads: { state: "published" },
          });
          expect(w.ig.published).toHaveLength(1);
          expect(writes().threads).toEqual(["create", "publish c1"]);
        },
      },
      ...([false, true] as const).map((unclear) => ({
        name: `approval after Instagram publishes ${unclear ? "recovers an unclear Threads send" : "releases Threads on its next eligible tick"}`,
        run: async () => {
          const {
            w,
            job,
            approve,
            writes,
            second,
            before,
            sent,
            receipt,
            preservesInstagram,
          } = await publishedSplitWorld();
          const approvedAt = w.clock.toISOString();
          await approve(second.ts, threadsReason);
          expect(w.draft().delegatedApprovals).toEqual(
            channel === "Hermes"
              ? [
                  ...receipt!,
                  {
                    actor: "hermes",
                    at: approvedAt,
                    reason: threadsReason,
                    preview: second,
                  },
                ]
              : before.delegatedApprovals
          );
          if (channel === "Hermes")
            expect(w.slackPosts.at(-1)).toEqual({
              text: acknowledgment,
              threadTs: second.ts,
            });
          expect(writes()).toEqual(sent);
          preservesInstagram();
          if (unclear) w.threads.publishFault = "after";
          w.at("2026-11-19", 12, 20);
          await job.tick();
          expect(writes().threads).toEqual(["create", "publish c1"]);
          if (unclear)
            expect(w.draft().threads).toMatchObject({
              state: "publishing",
              mediaId: null,
              attemptedAt: w.clock.toISOString(),
            });
          expect(w.threads.posts).toHaveLength(1);
          const [post] = w.threads.posts;
          const published = {
            revision: 1,
            state: "published",
            mediaId: post!.id,
            permalink: post!.permalink,
          };
          if (!unclear) expect(w.draft().threads).toMatchObject(published);
          w.at("2026-11-19", 12, 30);
          await job.tick();
          expect(w.draft().threads).toMatchObject(published);
          expect(writes().threads).toEqual(["create", "publish c1"]);
          preservesInstagram();
        },
      })),
      ...(channel === "Hermes"
        ? [
            {
              name: "approval after Instagram publishes is idempotent",
              run: async () => {
                const {
                  w,
                  job,
                  approve,
                  writes,
                  second,
                  sent,
                  preservesInstagram,
                } = await publishedSplitWorld();
                await expect(approve(second.ts, threadsReason)).resolves.toBe(
                  true
                );
                const approved = w.draft();
                expect(approved.delegatedApprovals?.at(-1)?.preview).toEqual(
                  second
                );
                const replies = [...w.slackPosts];
                w.at("2026-11-19", 12, 11);
                await expect(approve(second.ts, threadsReason)).resolves.toBe(
                  false
                );
                expect(w.draft()).toEqual(approved);
                expect(w.slackPosts).toEqual(replies);
                expect(writes()).toEqual(sent);
                w.at("2026-11-19", 12, 20);
                await job.tick();
                expect(w.draft().threads).toMatchObject({
                  revision: 1,
                  state: "published",
                });
                expect(writes().threads).toEqual(["create", "publish c1"]);
                preservesInstagram();
              },
            },
            ...(
              [
                "after Threads cutoff",
                "at cutoff during reaction read",
                "without --preview-ts",
                "naming the Instagram preview",
                "reusing the Instagram instruction",
                "after a Slack ❌",
                "after a Hermes veto",
              ] as const
            ).map((scenario) => ({
              name: `refuses ${scenario} after Instagram publishes`,
              run: async () => {
                const {
                  w,
                  job,
                  saved,
                  first,
                  second,
                  approve,
                  veto,
                  writes,
                  sent,
                  preservesInstagram,
                } = await publishedSplitWorld();
                let ts: string | undefined = second.ts;
                let instruction = threadsReason;
                let error = "Hanif already vetoed the draft";
                switch (scenario) {
                  case "after Threads cutoff":
                    w.at("2026-11-20", 12, 1); // Threads is closed; the Instagram approval window would still be open.
                    error = "Threads approval window is closed";
                    break;
                  case "at cutoff during reaction read": {
                    w.at("2026-11-20", 11, 59);
                    const read = job.s.slackReactions;
                    job.s.slackReactions = async (...args) => {
                      w.at("2026-11-20", 12);
                      return read(...args);
                    };
                    error = "Threads approval window is closed";
                    break;
                  }
                  case "without --preview-ts":
                    ts = undefined;
                    error =
                      "use --preview-ts to identify the Threads-only preview";
                    break;
                  case "naming the Instagram preview":
                    ts = first;
                    error = "no confirmed Threads-only preview for r1";
                    break;
                  case "reusing the Instagram instruction":
                    instruction = reason;
                    error =
                      "that instruction already approved a different preview";
                    break;
                  case "after a Slack ❌":
                    // A vote on the other preview still vetoes Threads.
                    job.s.slackReactions = async (ts) =>
                      ts === first ? [{ name: "x", users: [HANIF] }] : [];
                    break;
                  case "after a Hermes veto":
                    await veto();
                    expect(
                      JSON.parse(
                        readFileSync(
                          join(w.dir, "vetoes", `${saved.id}.json`),
                          "utf8"
                        )
                      )
                    ).toMatchObject({
                      actor: "hermes",
                      preview: {
                        ...second,
                        revision: 1,
                        instagram: false,
                        threads: true,
                      },
                    });
                    break;
                }
                const before = w.draft();
                const replies = [...w.slackPosts];
                await expect(approve(ts, instruction)).rejects.toThrow(error);
                expect(w.draft()).toEqual(before);
                expect(w.slackPosts).toEqual(replies);
                expect(writes()).toEqual(sent);
                await job.tick();
                expect(writes()).toEqual(sent);
                preservesInstagram();
                const shouldWait =
                  scenario === "without --preview-ts" ||
                  scenario === "naming the Instagram preview" ||
                  scenario === "reusing the Instagram instruction";
                expect(w.draft().threads).toMatchObject({
                  revision: 1,
                  state: shouldWait ? "waiting" : "skipped",
                  mediaId: null,
                });
                if (shouldWait) {
                  await expect(approve(second.ts, threadsReason)).resolves.toBe(
                    true
                  );
                  await job.tick();
                  expect(w.draft().threads).toMatchObject({
                    revision: 1,
                    state: "published",
                  });
                  expect(writes().threads).toEqual(["create", "publish c1"]);
                  preservesInstagram();
                }
              },
            })),
          ]
        : []),
      {
        name: "an unreadable reaction pauses both destinations despite approval",
        run: async () => {
          const { w, job, first, approve, writes, unreadable } =
            await checkWorld();
          await approve();
          unreadable.add(first);
          w.at("2026-11-19", 12);
          await job.tick();
          expect(w.draft()).toMatchObject({
            revision: 1,
            slack: { ts: first },
            threads: { state: "waiting", failures: 0 },
          });
          expect(writes()).toEqual({ instagram: [], threads: [] });
          unreadable.delete(first);
          w.at("2026-11-19", 12, 10);
          await job.tick();
          expect(w.draft()).toMatchObject({
            revision: 1,
            state: "published",
            threads: { state: "published" },
          });
          expect(w.ig.published).toHaveLength(1);
          expect(writes().threads).toEqual(["create", "publish c1"]);
        },
      },
      {
        name: "a veto targets both destinations from a retained preview after a silent rebuild",
        run: async () => {
          const { w, job, saved, first, approve, veto, writes } =
            await checkWorld();
          await approve();
          w.config.auto.finde = w.config.threads.auto.finde = true;
          await job.regenerate(saved.id, [uuid(2)]);
          const retained = {
            ts: first,
            channel: w.config.slack.channel,
            revision: 1,
            instagram: true,
            threads: true,
          };
          expect(w.draft()).toMatchObject({
            revision: 2,
            slack: { ts: first, revision: 1, previews: [retained] },
          });
          expect(w.draft().delegatedApprovals).toBeUndefined();
          const vetoAt = w.clock.toISOString();
          await veto();
          w.at("2026-11-19", 12);
          await job.tick();
          expect(w.draft()).toMatchObject({
            revision: 2,
            state: "skipped",
            threads: { state: "skipped" },
          });
          if (channel === "Hermes")
            expect(
              JSON.parse(
                readFileSync(join(w.dir, "vetoes", `${saved.id}.json`), "utf8")
              )
            ).toEqual({
              actor: "hermes",
              at: vetoAt,
              reason: "Synthetic veto",
              preview: retained,
            });
          expect(writes()).toEqual({ instagram: [], threads: [] });
        },
      },
      {
        name: "a veto during Threads polling stops its send without undoing Instagram",
        run: async () => {
          const { w, job, approve, veto, writes } = await checkWorld();
          await approve();
          const status = w.threads.status.bind(w.threads);
          let before: Draft | undefined;
          w.threads.status = async (id) => {
            const result = await status(id);
            before = w.draft();
            await veto();
            return result;
          };
          w.at("2026-11-19", 12);
          await withLock(() => job.tick(), w.dir);
          expect(before).toMatchObject({
            revision: 1,
            state: "published",
            threads: {
              state: "publishing",
              containerId: "c1",
              attemptedAt: null,
            },
          });
          expect(w.draft()).toMatchObject({
            revision: 1,
            state: "published",
            publish: { permalink: before!.publish!.permalink },
            threads: { state: "skipped" },
          });
          expect(writes().threads).toEqual(["create"]);
          expect(w.ig.published).toHaveLength(1);
          expect(w.threads.posts).toEqual([]);
        },
      },
      {
        name: "both providers can reconcile sent writes after a veto without publishing again",
        run: async () => {
          const { w, job, approve, veto, writes } = await checkWorld();
          await approve();
          w.ig.publishFault = w.threads.publishFault = "after";
          w.at("2026-11-19", 12);
          await job.tick();
          expect(w.draft()).toMatchObject({
            revision: 1,
            state: "publishing",
            publish: { units: [{ mediaId: null }] },
            threads: { state: "publishing", mediaId: null },
          });
          expect(w.ig.published).toHaveLength(1);
          expect(w.threads.posts).toHaveLength(1);
          const { id: instagramId } = w.ig.published[0]!;
          const [threadsPost] = w.threads.posts;
          const sent = writes();
          await veto();
          w.at("2026-11-19", 12, 10);
          await job.tick();
          expect(w.draft()).toMatchObject({
            revision: 1,
            state: "published",
            publish: {
              units: [{ mediaId: instagramId }],
              permalink: `https://www.instagram.com/p/${instagramId}/`,
            },
            threads: {
              state: "published",
              mediaId: threadsPost!.id,
              permalink: threadsPost!.permalink,
            },
          });
          expect(writes()).toEqual(sent);
        },
      },
    ])("$name", ({ run }) => run());
  }
);

describe("tick: approval and publishing", () => {
  it("publishes an approved carousel at its slot and replies with the permalink", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-19", 11, 50);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(0);
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(1);
    expect(w.draft().state).toBe("published");
    expect(w.replies()).toEqual([
      `Posted: https://www.instagram.com/p/${w.ig.media[0]!.id}/`,
    ]);
  });

  it("alerts on the third publishing failure and updates the alert when the sixth gives up", async () => {
    const w = await previewed();
    w.approve();
    w.ig.quotaUsage = 50;
    for (const minute of [0, 10, 20, 30, 40, 50]) {
      w.at("2026-11-19", 12, minute);
      await w.job().tick();
      expect(w.alerts).toHaveLength(minute < 20 ? 0 : minute < 50 ? 1 : 2);
    }
    expect(w.alerts[0]!.text).toBe(
      [
        "🚨 *The Este finde carousel for Nov 20–22 hasn't published yet* (3 tries since 12:00). {triage}",
        "Instagram returned an error. It tries again at 12:30. The last chance is Fri 18:00.",
        "`publishing limit reached (50/50 in 24 hours)` · 3rd failed try in a row · finde-2026-11-20",
      ].join("\n")
    );
    expect(w.alerts[1]!.text).toContain(
      "didn't publish*: the publisher gave up after 6 tries at 12:50. {triage}"
    );
    expect(w.alerts[1]!.text).toContain(
      "Nothing went out on Instagram, and the publisher won't try again."
    );
    expect(w.draft().state).toBe("failed");
  });

  it("alerts on the third failed tick across reactions and uploads, without spending the publish budget on reaction reads", async () => {
    const w = await previewed();
    w.approve();
    for (const minute of [0, 10, 20, 30]) {
      w.at("2026-11-19", 12, minute);
      const job = w.job();
      if (minute === 0 || minute === 30)
        job.s.slackReactions = async () => {
          throw new Error("Slack reactions.get failed: ratelimited");
        };
      else
        job.s.r2Put = async () => {
          throw new Error("R2 upload failed: HTTP 503");
        };
      await job.tick();
      expect(w.alerts).toHaveLength(minute < 20 ? 0 : minute === 20 ? 1 : 2);
    }
    expect(w.draft().publishFailures).toBe(2);
    expect(w.alerts.map((alert) => alert.key)).toEqual([
      "draft/finde-2026-11-20",
      "draft/finde-2026-11-20",
    ]);
    expect(w.alerts[0]!.text).toContain("3rd failed try in a row");
    expect(w.alerts[1]!.text).toContain("4th failed try in a row");
  });

  it("updates the publish alert when an unchanged network cause leaves the post outcome unclear", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-20", 17, 10);
    const job = w.job();
    job.s.r2Put = async () => {
      throw new Error("fetch failed");
    };
    await job.tick();
    expect(w.alerts[0]!.text).toContain("hasn't published yet");
    w.ig.publishFault = "before";
    w.at("2026-11-20", 17, 20);
    await w.job().tick();
    expect(w.alerts).toHaveLength(2);
    expect(w.alerts[1]!.text).toContain("hasn't confirmed whether");
  });

  it("alerts on the first failure less than an hour before the deadline and resolves on publish", async () => {
    const w = await previewed();
    w.approve();
    w.ig.quotaUsage = 50;
    w.at("2026-11-20", 17, 10);
    await w.job().tick();
    expect(w.alerts[0]!.text).toContain("1st failed try in a row");
    w.ig.quotaUsage = 0;
    w.at("2026-11-20", 17, 20);
    await w.job().tick();
    expect(w.recovery).toContainEqual({
      key: "draft/finde-2026-11-20",
      text: `✅ *The Este finde carousel for Nov 20–22 is on Instagram* at 17:20: ${w.draft().publish!.permalink}`,
    });
    expect(
      JSON.parse(readFileSync(join(w.dir, "tick-failures.json"), "utf8"))
    ).toEqual({});
  });

  it("stops a retry when Hanif reacts ❌ after a failed attempt", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-19", 12);
    w.ig.quotaUsage = 50; // the first attempt fails before media_publish
    await w.job().tick();
    expect(w.draft().state).toBe("publishing");
    w.ig.quotaUsage = 0;
    w.reject();
    w.at("2026-11-19", 12, 10);
    const writesBefore = w.ig.calls.filter((call) =>
      call.startsWith("POST")
    ).length;
    await w.job().tick();
    expect(w.ig.calls.filter((call) => call.startsWith("POST")).length).toBe(
      writesBefore
    );
    expect(w.ig.published).toHaveLength(0);
    expect(w.draft().state).toBe("skipped");
    expect(w.replies()).toEqual(["Skipped: you reacted ❌"]);
  });

  it("waits, without writing, while the ✅ has been removed", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-19", 12);
    w.ig.quotaUsage = 50;
    await w.job().tick();
    w.ig.quotaUsage = 0;
    w.reactions = [];
    w.at("2026-11-19", 12, 10);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(0);
    expect(w.draft().state).toBe("publishing");
    w.approve();
    w.at("2026-11-19", 12, 20);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(1);
  });

  it("never starts new media after the deadline, but reconciles an unclear publish", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-20", 17, 50);
    w.ig.publishFault = "after";
    await w.job().tick();
    expect(w.draft().publish!.units[0]!.pendingSince).not.toBeNull();
    expect(w.alerts[0]!.text).toContain(
      "hasn't confirmed whether the Este finde carousel for Nov 20–22 went out"
    );
    w.at("2026-11-20", 18, 30); // past Friday 18:00
    await w.job().tick();
    expect(w.ig.published).toHaveLength(1);
    expect(w.draft().state).toBe("published");
  });

  it("updates and closes a shared tick alert truthfully when a live post exhausts its link retries", async () => {
    const w = await previewed();
    w.approve();
    const job = w.job();
    job.s.slackReactions = async () => {
      throw new Error("fetch failed");
    };
    for (const minute of [0, 10, 20]) {
      w.at("2026-11-19", 12, minute);
      await job.tick();
    }
    expect(w.alerts.map((alert) => alert.key)).toEqual(["tick"]);

    const get = w.ig.get.bind(w.ig);
    w.ig.get = async (path, params) => {
      if (params?.fields === "permalink") throw new Error("fetch failed");
      return get(path, params);
    };
    w.at("2026-11-19", 12, 30);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(1);
    const retry = w.alerts[1];
    expect(retry?.key).toBe("tick");
    expect(retry?.text).toContain("is on Instagram");
    expect(retry?.text).toContain("It tries again at 12:40 to find the link.");

    for (const [hour, minute] of [
      [12, 40],
      [12, 50],
      [13, 0],
      [13, 10],
      [13, 20],
    ]) {
      w.at("2026-11-19", hour, minute);
      await w.job().tick();
    }
    expect(w.draft().state).toBe("failed");
    expect(w.ig.published).toHaveLength(1);
    const terminal = w.alerts.at(-1);
    expect(terminal?.key).toBe("draft/finde-2026-11-20");
    expect(terminal?.text).toContain("is on Instagram");
    expect(w.recovery.find((reply) => reply.key === "tick")?.text).toBe(
      "⚠️ *Instagram publisher stopped retrying* at 13:20: the Este finde carousel for Nov 20–22 is on Instagram, but the publisher couldn't get its link."
    );
  });

  it("does not say a post failed to publish when only the link lookup failed", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-20", 17, 10);
    const get = w.ig.get.bind(w.ig);
    w.ig.get = async (path, params) => {
      if (params?.fields === "permalink") throw new Error("fetch failed");
      return get(path, params);
    };
    await w.job().tick();
    expect(w.ig.published).toHaveLength(1);
    expect(w.alerts[0]!.text).toContain(
      "is on Instagram, but the publisher hasn't found its link"
    );
  });

  it("reports a story that stops after one frame without posting the rest", async () => {
    const w = new World();
    const job = w.job();
    w.at("2026-11-20", 11);
    const draft = await job.createDraft("hoy", "2026-11-20", [], 1);
    w.at("2026-11-20", 17);
    job.s.slackReactions = async () => [
      {
        name: w.ig.published.length ? "x" : "white_check_mark",
        users: [HANIF],
      },
    ];
    await job.advance(draft.id, new TickFailures(job.s));
    expect(w.ig.published).toHaveLength(1);
    expect(w.alerts[0]).toMatchObject({
      key: "draft/hoy-2026-11-20",
      text: [
        "🚨 *The Hoy story for Nov 20 stopped part-way*: 1 of 8 frames went out. {triage}",
        "Hanif reacted ❌. Nothing more will be posted for it.",
        `hoy-2026-11-20 · state ${job.draftFile(draft.id)}`,
      ].join("\n"),
    });
  });

  it("skips an approved draft that could not go out before the deadline", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-20", 17, 50);
    w.ig.quotaUsage = 50;
    await w.job().tick();
    expect(w.alerts[0]!.text).toContain(
      "There is no retry before the 18:00 deadline."
    );
    w.ig.quotaUsage = 0;
    w.at("2026-11-20", 18);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(0);
    // The Reel, drafted Thursday with no ✅, is skipped at the same moment in its own thread.
    expect(
      w.slackPosts
        .filter((post) => post.threadTs === w.draft().slack.ts)
        .map((post) => post.text)
    ).toEqual(["Skipped: not published by 18:00"]);
    expect(w.recovery[0]!.text).toContain(
      "wasn't posted*: its deadline passed at 18:00."
    );
  });

  it("closes a retry alert when approval is withdrawn before cutoff", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-20", 17, 10);
    const job = w.job();
    job.s.r2Put = async () => {
      throw new Error("R2 upload failed: HTTP 503");
    };
    await job.tick();
    expect(w.draft().state).toBe("previewed");
    expect(w.alerts).toHaveLength(1);
    w.reactions = [];
    w.at("2026-11-20", 18);
    await w.job().tick();
    expect(w.draft().state).toBe("skipped");
    expect(w.recovery[0]!.text).toContain("it didn't have a ✅ by 18:00.");
  });

  it("a ✅ seen before the cutoff does not publish a day later", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-19", 9);
    await w.job().tick(); // ✅ recorded, waits for the slot
    w.config = { ...w.config, r2: null }; // publishing can't happen yet
    w.at("2026-11-19", 12);
    await w.job().tick();
    w.config = {
      ...w.config,
      r2: { bucket: "b", publicBaseUrl: "https://ig.example" },
    };
    w.at("2026-11-21", 12);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(0);
    expect(w.draft().state).not.toBe("published");
  });
});

describe("Hoy link stickers", () => {
  const date = "2026-11-20";
  async function hoy(enabled = true) {
    const w = new World();
    w.config.linkStickers.hoy = enabled;
    w.at(date, 11);
    const job = w.job();
    const render = job.s.render;
    job.s.render = async (...args) => (await render(...args)).slice(0, 4);
    const draft = await job.createDraft("hoy", date, [], 1);
    w.at(date, 17);
    w.approve();
    const load = () => w.job().loadDraft(draft.id)!;
    const advance = async () => {
      const fresh = w.job(); // Re-read state like a new tick, not the in-memory draft.
      await fresh.advance(load().id, new TickFailures(fresh.s));
    };
    return { w, load, advance };
  }

  it("keeps Hoy on the Graph API when the flag is off", async () => {
    const { w, load, advance } = await hoy(false);
    await advance();
    expect(w.ig.published).toHaveLength(4);
    expect(load().state).toBe("published");
    expect(load().storyShare).toBeUndefined();
  });

  it("keeps the sticker-enabled publisher preview-only with no R2 configuration", async () => {
    const { w, load, advance } = await hoy();
    w.config.r2 = null;
    let opened = false;
    w.composeStory = async () => {
      opened = true;
      return [];
    };
    await advance();
    expect(opened).toBe(false);
    expect(load().state).toBe("previewed");
    expect(w.ig.calls).toEqual([]);
  });

  it("falls back before Share, says why, and reports that the Story went out without links", async () => {
    const { w, load, advance } = await hoy();
    const evidence = join(w.dir, "drafts", load().id, "composer-failure-test");
    w.composeStory = async (_frames, action) => {
      expect("evidenceDir" in action && action.evidenceDir).toBe(
        join(w.dir, "drafts", load().id)
      );
      throw new StoryComposerError(
        "open the Business Suite story composer",
        true,
        evidence
      );
    };
    // Leave one unclear Graph write and confirm it resumes via Graph next tick, never through the browser.
    w.ig.publishFault = "after";
    await advance();
    expect(w.ig.published).toHaveLength(1);
    expect(w.alerts).toEqual([]);
    w.composeStory = async () => {
      throw new Error("Must not return to the composer");
    };
    await advance();
    expect(w.ig.published).toHaveLength(4);
    expect(load().state).toBe("published");
    expect(load().storyShare).toBeUndefined();
    expect(w.alerts[0]?.text).toContain(
      "went out on Instagram without tappable links"
    );
    expect(w.alerts[0]?.text).toContain(
      "Hermes needs to sign Facebook in again in the Pro agent browser."
    );
    expect(load().stickerFallback?.evidenceDir).toBe(evidence);
    expect(w.alerts[0]?.text).toContain(evidence);
  });

  it.each(["removed approval", "rejection", "deadline", "cancelled event"])(
    "re-checks %s after composing and does not fall back",
    async (changed) => {
      const { w, load, advance } = await hoy();
      w.composeStory = async (_frames, action) => {
        if (!("beforeShare" in action))
          throw new Error("Expected Share callback");
        if (changed === "removed approval") w.reactions = [];
        if (changed === "rejection") w.reject();
        if (changed === "deadline") w.at(date, 19);
        if (changed === "cancelled event")
          w.statuses.set(load().events[0]!.id, "canceled");
        await action.beforeShare(new AbortController().signal, []);
        throw new Error("Must not allow Share");
      };
      await advance();
      const draft = load();
      expect(draft.storyShare).toBeUndefined();
      expect(draft.stickerFallback).toBeUndefined();
      expect(draft.state).toBe(
        changed === "removed approval"
          ? "previewed"
          : changed === "cancelled event"
            ? "held"
            : "skipped"
      );
      expect(w.ig.calls.some((call) => call.startsWith("POST"))).toBe(false);
      expect(w.r2).toEqual([]);
    }
  );

  it("persists the attempt before Share, then only reads Graph after an unclear result even if the setting turns off and approval changes", async () => {
    const { w, load, advance } = await hoy();
    w.ig.postStoryByHand(); // Existing Story in the same second; must not count it.
    let clicks = 0;
    w.composeStory = async (_frames, action) => {
      if (!("beforeShare" in action))
        throw new Error("Expected Share callback");
      await action.beforeShare(new AbortController().signal, ["sala1"]);
      expect(load().storyShare).toEqual({
        at: w.clock.toISOString(),
        frameCount: 4,
        beforeIds: ["m1"],
        skippedMentions: ["sala1"],
      });
      clicks++;
      for (let i = 0; i < 3; i++) w.ig.postStoryByHand();
      throw new StoryComposerError("read the Share result");
    };
    await advance();
    expect(load().state).toBe("publishing");
    w.config.linkStickers.hoy = false;
    w.config.r2 = null;
    w.reject();
    w.ig.postStoryByHand(); // The last browser frame now appears on Graph.
    w.at(date, 19);
    await advance();
    expect(load().state).toBe("published");
    const note =
      "Skipped Instagram mentions (no exact username match): @sala1.";
    expect(load().note).toBe(note);
    expect(w.replies()).toContain(
      `Posted: https://www.instagram.com/baeventos.app/\n${note}`
    );
    expect(clicks).toBe(1);
    expect(w.r2).toEqual([]);
    expect(new Set(w.ig.calls)).toEqual(new Set(["GET 17841/stories"]));
  });

  it("holds an unconfirmed Share at the deadline, including when Graph is unavailable", async () => {
    const { w, load, advance } = await hoy();
    const evidence = join(w.dir, "drafts", load().id, "composer-failure-test");
    w.composeStory = async (_frames, action) => {
      if (!("beforeShare" in action))
        throw new Error("Expected Share callback");
      await action.beforeShare(new AbortController().signal, []);
      w.ig.postStoryByHand();
      throw new StoryComposerError("read the Share result", false, evidence);
    };
    await advance();
    expect(load().storyShare?.evidenceDir).toBe(evidence);
    w.ig.get = async () => {
      throw new Error("Graph unavailable");
    };
    w.at(date, 19);
    await advance();
    expect(load().state).toBe("held");
    expect(w.alerts[0]?.text).toContain(
      "Hermes needs to check @baeventos.app Stories."
    );
    expect(w.alerts[0]?.text).toContain(evidence);
    await expect(w.job().regenerate(load().id, [])).rejects.toThrow(
      "can't be rebuilt"
    );
    expect(w.r2).toEqual([]);
    expect(w.ig.published).toEqual([]);
  });

  it("falls back without recording a Share if the composer expires during the final checks", async () => {
    const { w, load, advance } = await hoy();
    w.composeStory = async (_frames, action) => {
      if (!("beforeShare" in action))
        throw new Error("Expected Share callback");
      await action.beforeShare(AbortSignal.abort(), []);
      throw new Error("Must not allow Share");
    };
    await advance();
    expect(load().storyShare).toBeUndefined();
    expect(w.ig.published).toHaveLength(4);
  });

  it("saves the layout version on a new draft and places its stickers and tags by it", async () => {
    const { w, load, advance } = await hoy();
    expect(load().layout).toBe(LAYOUT_VERSION);
    let centers: number[] = [];
    w.composeStory = async (frames) => {
      centers = frames.map((frame) => frame.centerY);
      throw new StoryComposerError("place the link sticker");
    };
    await advance();
    expect(centers).toEqual([1440, 1577, 1577, 1390]);
  });

  it("keeps the old sticker, mention, and tag positions for a Hoy draft rendered before layout versions", async () => {
    const { w, load, advance } = await hoy();
    const { layout: _layout, ...unversioned } = load();
    writeFileSync(
      w.job().draftFile(unversioned.id),
      JSON.stringify(unversioned)
    );
    const hash = load().framesHash;
    let seen: StickerFrame[] = [];
    w.composeStory = async (frames) => {
      seen = frames;
      return [];
    };
    expect(
      await w.job().previewStickers(unversioned.id, "/test/previews")
    ).toEqual([]);
    expect(seen.map((frame) => frame.centerY)).toEqual([
      1440, 1440, 1440, 1390,
    ]);
    expect(seen[1]!.mentionAt).toEqual({ left: 66, centerY: 1618 });
    expect(seen.every((frame) => frame.band === undefined)).toBe(true);
    // The live Business Suite route uses the same positions, on the frames that were approved: nothing is re-rendered.
    const renders = w.renderCount;
    seen = [];
    w.composeStory = async (frames) => {
      seen = frames;
      throw new StoryComposerError("open the Business Suite story composer");
    };
    await advance();
    expect(seen.map((frame) => frame.centerY)).toEqual([
      1440, 1440, 1440, 1390,
    ]);
    expect(w.renderCount).toBe(renders);
    expect(load().framesHash).toBe(hash);
    expect(load().layout).toBeUndefined();
    expect(load().state).toBe("published");
  });

  it("tags an unversioned carousel at its old footer position, and a new one at the new position", async () => {
    const tags = async (versioned: boolean) => {
      const w = await previewed();
      if (!versioned) {
        const { layout: _layout, ...old } = w.draft();
        writeFileSync(w.job().draftFile(old.id), JSON.stringify(old));
      }
      w.approve();
      w.at("2026-11-19", 12);
      await w.job().tick();
      expect(w.draft().state).toBe("published");
      const tagged = [...w.ig.containers.values()].flatMap((container) =>
        container.params.user_tags
          ? [JSON.parse(container.params.user_tags)[0]]
          : []
      );
      return tagged[0] as { username: string; x: number; y: number };
    };
    expect(await tags(false)).toEqual({
      username: "sala1",
      x: 0.116,
      y: 0.933,
    }); // 28 px text at left 80, 90 px above the bottom
    const now = await tags(true);
    expect(now.username).toBe("sala1");
    expect(now.y).toBe(0.96);
  });

  it("uses a preview-only action for the dry run and leaves state untouched", async () => {
    const { w, load } = await hoy(false);
    const draft = load();
    let previews = 0;
    w.composeStory = async (frames, action) => {
      expect(action).toEqual({ previewDir: "/test/previews" });
      previews += frames.length;
      return ["sala1"];
    };
    expect(await w.job().previewStickers(draft.id, "/test/previews")).toEqual([
      "sala1",
    ]);
    expect(previews).toBe(4);
    expect(load()).toEqual(draft);
    expect(w.ig.calls).toEqual([]);
  });
});

describe("tick: cancelled events", () => {
  it("holds the draft and asks for a regenerate when an event was cancelled", async () => {
    const w = await previewed();
    w.approve();
    w.statuses.set(uuid(3), "canceled");
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.ig.calls.filter((call) => call.startsWith("POST"))).toEqual([]);
    expect(w.draft().state).toBe("held");
    expect(w.replies()).toEqual([
      "Held: Evento 3 was cancelled. Ask Hermes to regenerate it.",
    ]);
    expect(
      w.alerts.some(
        (alert) =>
          alert.key === "draft/finde-2026-11-20" &&
          alert.text.includes(`--exclude ${uuid(3)}`)
      )
    ).toBe(true);
  });
});

describe("tick: events checked at the real publishing time", () => {
  it("does not publish an approved draft after a selected event loses its in-scope judgment", async () => {
    const w = await previewed();
    w.approve();
    w.notInScope.add(uuid(3));
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.ig.calls.filter((call) => call.startsWith("POST"))).toEqual([]);
    expect(w.draft().state).toBe("held");
    expect(w.replies()).toEqual([
      "Held: Evento 3 is no longer marked in scope. Ask Hermes to regenerate it.",
    ]);
  });

  it("holds a late approval when an event has already ended", async () => {
    const w = new World();
    // Event 1 runs Friday 10:00 to 11:00: after Thursday's slot, so it is selected, but over before a Friday-noon ✅.
    w.catalog[0] = {
      ...w.catalog[0]!,
      startsAt: baInstant("2026-11-20", 10).toISOString(),
      endsAt: baInstant("2026-11-20", 11).toISOString(),
    };
    await w.job().tick();
    expect(w.draft().events.map((event) => event.id)).toContain(uuid(1));
    w.at("2026-11-20", 12);
    w.approve();
    await w.job().tick();
    expect(w.ig.calls.filter((call) => call.startsWith("POST"))).toEqual([]);
    expect(w.r2).toEqual([]);
    expect(w.draft().state).toBe("held");
    expect(w.replies()).toEqual([
      "Held: Evento 1 has already happened. Ask Hermes to regenerate it.",
    ]);
    expect(
      w.alerts.find((alert) => alert.key === "draft/finde-2026-11-20")!.text
    ).toContain(`--exclude ${uuid(1)}`);
  });

  it("holds a retry when an event was cancelled between two attempts", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-19", 12);
    w.ig.quotaUsage = 50; // the first attempt creates containers, then stops before media_publish
    await w.job().tick();
    expect(w.draft().state).toBe("publishing");
    w.ig.quotaUsage = 0;
    w.statuses.set(uuid(4), "canceled");
    w.at("2026-11-19", 12, 10);
    const before = w.ig.calls.filter((call) => call.startsWith("POST")).length;
    await w.job().tick();
    expect(w.ig.calls.filter((call) => call.startsWith("POST")).length).toBe(
      before
    );
    expect(w.ig.published).toHaveLength(0);
    expect(w.draft().state).toBe("held");
    expect(w.replies()).toEqual([
      "Held: Evento 4 was cancelled. Ask Hermes to regenerate it.",
    ]);
    const alert = w.alerts.find(
      (a) => a.key === "draft/finde-2026-11-20" && a.text.includes("is on hold")
    )!;
    expect(alert.text).toContain("scripts/instagram-publisher.ts status");
    expect(alert.text).not.toContain("regenerate finde");
  });

  it("still settles an unclear publish after an event was cancelled", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-19", 12);
    w.ig.publishFault = "after";
    await w.job().tick();
    w.statuses.set(uuid(4), "canceled");
    w.at("2026-11-19", 12, 10);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(1);
    expect(w.draft().state).toBe("published");
  });
});

describe("tick: Slack replies", () => {
  it("keeps the outcome and retries the Slack reply, alerting that the post went out", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-19", 12);
    w.slackFails = 3;
    w.slackFailPrefix = "Posted:";
    for (const minute of [0, 10, 20]) {
      w.at("2026-11-19", 12, minute);
      await w.job().tick();
      expect(w.draft().state).toBe("published");
      expect(w.draft().notify?.text).toMatch(/^Posted: /);
      expect(w.alerts).toHaveLength(minute === 20 ? 1 : 0);
    }
    const key = "draft/finde-2026-11-20/slack";
    expect(w.alerts[0]).toMatchObject({
      key,
      text: [
        "⚠️ *The Este finde carousel for Nov 20–22 is on Instagram, but its Slack reply didn't go through*. No action needed.",
        `The publisher retries the reply at 12:30. The post: ${w.draft().publish!.permalink}`,
        "`Slack chat.postMessage failed: ratelimited` · 3rd failed try in a row · finde-2026-11-20",
      ].join("\n"),
    });
    w.at("2026-11-19", 12, 30);
    await w.job().tick();
    expect(w.draft().notify).toBeNull();
    expect(w.recovery).toContainEqual({
      key,
      text: "✅ *The Slack reply for the Este finde carousel for Nov 20–22 went through* at 12:30.",
    });
    expect(
      w.replies().filter((text) => text.startsWith("Posted:"))
    ).toHaveLength(1);
    expect(w.ig.published).toHaveLength(1);
  });
});

describe("regenerate", () => {
  it("does not save a delivery result over a newer persisted revision", async () => {
    const w = await previewed();
    const draft = w.draft();
    draft.notify = {
      text: "Rebuilt: revision 1",
      threadTs: draft.slack.ts,
      rebuilt: true,
    };
    const job = w.job();
    writeFileSync(job.draftFile(draft.id), JSON.stringify(draft));
    job.s.slackPost = async () => {
      writeFileSync(
        job.draftFile(draft.id),
        JSON.stringify({ ...draft, revision: 2, notify: null })
      );
    };
    await job.tick();
    expect(w.draft()).toMatchObject({ revision: 2, notify: null });
  });

  it("clears approval, previews a new revision, and needs a new ✅", async () => {
    const w = await previewed();
    w.approve();
    w.at("2026-11-19", 9);
    await w.job().tick();
    expect(w.draft().approvedSeenAt).not.toBeNull();
    const draft = await w.job().regenerate("finde-2026-11-20", [uuid(2)]);
    expect(draft.revision).toBe(2);
    expect(draft.approvedSeenAt).toBeNull();
    expect(draft.events.map((event) => event.id)).not.toContain(uuid(2));
    expect(draft.frames.every((path) => path.includes("/rev-2/"))).toBe(true);
    expect(w.slackPosts.filter((post) => !post.threadTs)).toHaveLength(2);
  });

  it("a crashed regenerate leaves a draft that cannot publish", async () => {
    const w = await previewed();
    w.approve();
    const job = w.job();
    // The render fails after approval is cleared.
    (job.s as { render: Services["render"] }).render = async () => {
      throw new Error("render crashed");
    };
    await expect(job.regenerate("finde-2026-11-20", [uuid(2)])).rejects.toThrow(
      "render crashed"
    );
    expect(w.draft()).toMatchObject({
      state: "rebuilding",
      approvedSeenAt: null,
      revision: 2,
    });
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.ig.calls).toEqual([]);
    expect(w.draft().state).toBe("failed");
    const alert = w.alerts.find((a) => a.key === "draft/finde-2026-11-20")!;
    expect(alert.text).toContain(
      "Rebuilding the Este finde carousel for Nov 20–22 didn't finish"
    );
    expect(alert.text).toContain(
      `regenerate finde-2026-11-20 --exclude ${uuid(2)}`
    );
    // A later tick that succeeds doesn't clear the draft's alert.
    w.at("2026-11-19", 12, 10);
    await w.job().tick();
    expect(w.resolved).not.toContain("draft/finde-2026-11-20");
  });

  it("leaves an interrupted rebuild unretried and drops the rebuild command after cutoff", async () => {
    const w = await previewed();
    const job = w.job();
    job.s.render = async () => {
      throw new Error("render crashed");
    };
    await expect(job.regenerate("finde-2026-11-20", [])).rejects.toThrow(
      "render crashed"
    );
    expect(w.draft().state).toBe("rebuilding");
    w.at("2026-11-20", 18);
    await w.job().tick();
    expect(w.draft().state).toBe("failed");
    expect(w.renderCount).toBe(1);
    expect(w.alerts.find((a) => a.key === "draft/finde-2026-11-20")!.text).toBe(
      [
        "🚨 *Rebuilding the Este finde carousel for Nov 20–22 didn't finish*. No action needed.",
        "It's past its 18:00 cutoff, so this one is lost. Nothing was posted.",
        "finde-2026-11-20",
      ].join("\n")
    );
  });

  it("reconciles a rebuilt preview when Slack took the upload but the lookup failed", async () => {
    const w = await previewed();
    const job = w.job();
    job.s.slackShareTs = async () => null;
    await expect(job.regenerate("finde-2026-11-20", [])).rejects.toThrow(
      "Slack preview lookup failed"
    );
    expect(w.draft().state).toBe("previewing");
    expect(w.slackPosts).toHaveLength(2);
    w.at("2026-11-18", 18, 10);
    await w.job().tick();
    expect(w.draft().state).toBe("previewed");
    expect(w.slackPosts).toHaveLength(2);
    expect(w.alerts).toEqual([]);
  });

  it("keeps an unconfirmed Slack handoff until it can read the veto", async () => {
    const w = new World();
    w.config.auto.finde = true;
    const review = w.reviewer;
    w.reviewer = async () => {
      throw new Error("Review unavailable");
    };
    const job = w.job();
    job.s.slackShareTs = async () => null;
    await job.tick();
    expect(w.slackPosts.filter((post) => !post.threadTs)).toHaveLength(1);
    w.reviewer = review;
    w.at("2026-11-19", 12);
    await job.tick();
    expect(w.ig.published).toEqual([]);
    expect(w.draft().slack.pending).toBeDefined();
    w.reject();
    job.s.slackShareTs = async () => "1.0";
    w.at("2026-11-19", 12, 10);
    await job.tick();
    expect(w.draft()).toMatchObject({ state: "skipped", slack: { ts: "1.0" } });
    expect(w.ig.published).toEqual([]);
    expect(w.slackPosts.filter((post) => !post.threadTs)).toHaveLength(1);
  });

  it("recovers a lost handoff before rebuilding and keeps its veto", async () => {
    const w = new World();
    w.config.auto.finde = true;
    const review = w.reviewer;
    w.reviewer = async () => {
      throw new Error("Review unavailable");
    };
    const job = w.job();
    job.s.slackShareTs = async () => {
      throw new Error("Slack response lost");
    };
    await job.tick();
    expect(w.draft().slack.ts).toBeNull();
    expect(w.slackPosts).toHaveLength(1);
    job.s.slackShareTs = async () => "1.0";
    w.reviewer = review;
    const rebuilt = await job.regenerate(w.draft().id, []);
    expect(rebuilt).toMatchObject({
      revision: 2,
      slack: { revision: 1, ts: "1.0", channel: "C0CG3EGKKP1" },
    });
    expect(w.slackPosts.filter((post) => !post.threadTs)).toHaveLength(1);
    w.reject();
    w.at("2026-11-19", 12);
    await job.tick();
    expect(w.ig.published).toEqual([]);
    expect(w.draft().state).toBe("skipped");
  });

  it("alerts when the preview never reached Slack before the cutoff", async () => {
    const w = new World();
    const job = w.job();
    (job.s as { slackShareTs: Services["slackShareTs"] }).slackShareTs =
      async () => null;
    await job.tick(); // uploaded, but Slack never reports the message
    expect(w.draft().state).toBe("previewing");
    const streaks = JSON.parse(
      readFileSync(join(w.dir, "tick-failures.json"), "utf8")
    );
    expect(streaks[w.draft().id].count).toBe(1);
    w.at("2026-11-20", 18);
    await w.job().tick();
    expect(w.draft().state).toBe("failed");
    const alert = w.alerts.find((a) => a.key === "draft/finde-2026-11-20")!;
    expect(alert.text).toContain(
      "its preview never reached Slack before the 18:00 cutoff"
    );
    expect(alert.text.split("\n")[2]).toBe(
      "`Slack preview lookup failed: the upload has no message yet` · finde-2026-11-20"
    );
    w.at("2026-11-20", 18, 10);
    await w.job().tick();
    expect(w.resolved).not.toContain("draft/finde-2026-11-20");
  });

  it("refuses to upload frames that don't match the saved revision", async () => {
    const w = await previewed();
    w.approve();
    writeFileSync(w.draft().frames[0]!, "swapped");
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.r2).toEqual([]);
    expect(w.ig.published).toHaveLength(0);
  });
});

describe("artwork", () => {
  it("renders each event's flyer, and the no-flyer card for an event without one", async () => {
    const w = new World();
    w.catalog[5]!.imageUrl = null;
    await w.job().tick();
    expect(w.draft().events).toHaveLength(6);
    expect(w.html.match(/data-flyer/g)).toHaveLength(5);
    expect(w.html.match(/class="tile" data-fallback/g)).toHaveLength(1); // the page's script names the attribute too
    expect(w.html).not.toContain("hero-rooftop");
    expect(w.html).not.toMatch(/https?:\/\//); // nothing is fetched at render time
    const { existsSync } = await import("node:fs");
    expect(existsSync(w.artDirs[0]!)).toBe(false);
  });

  it("removes the downloaded flyers when the render fails", async () => {
    const w = new World();
    w.renderError = new Error("render crashed");
    await w.job().tick();
    const { existsSync } = await import("node:fs");
    expect(w.artDirs).toHaveLength(1);
    expect(existsSync(w.artDirs[0]!)).toBe(false);
  });
});

describe("Este finde Reel", () => {
  /** Thursday 18:05: the Reel draft is previewed (the finde draft was made Wednesday). */
  async function reelPreviewed(w = new World()) {
    await w.job().tick();
    w.at("2026-11-19", 18, 5);
    await w.job().tick();
    expect(w.reel()!.state).toBe("previewed");
    return w;
  }
  const approveReel = (w: World) => {
    w.reelReactions = [{ name: "white_check_mark", users: [HANIF] }];
  };

  it("drafts Thursday 18:00 with the first never-published track and previews the video with the track named", async () => {
    const w = await reelPreviewed();
    const reel = w.reel()!;
    expect(reel.track).toMatchObject({
      id: "a",
      title: "Track a",
      artist: "Synth",
    });
    expect(w.reelRenders).toHaveLength(1);
    expect(reel.frames.map((path) => path.split("/").pop())).toEqual([
      "reel.mp4",
      "cover.jpg",
    ]);
    const preview = w.slackPosts.find((post) =>
      post.text.startsWith("📸 *Este finde Reel")
    )!;
    expect(preview.text).toContain("react ✅ by Fri 18:00 to publish it");
    expect(preview.text.endsWith('\n\nMusic: "Track a" by Synth.')).toBe(true);
    expect(reel.caption).toBe(w.draft().caption);
  });

  it("passes the downloaded flyers to the render and removes them afterwards", async () => {
    const w = await reelPreviewed();
    expect(w.reelRenders[0]!.flyers).toBe(6);
    const { existsSync } = await import("node:fs");
    expect(w.artDirs).toHaveLength(2);
    for (const dir of w.artDirs) expect(existsSync(dir)).toBe(false);
  });

  it("shows the carousel picks minus the finde exclusions", async () => {
    const w = new World();
    await w.job().tick();
    w.at("2026-11-18", 19);
    await w.job().regenerate("finde-2026-11-20", [uuid(2)]);
    w.at("2026-11-19", 18, 5);
    await w.job().tick();
    expect(w.reel()!.events.map((event) => event.id)).not.toContain(uuid(2));
    expect(w.reel()!.events).toHaveLength(5);
  });

  it("skips with fewer than 4 events and never renders", async () => {
    const w = new World();
    w.catalog = w.catalog.slice(0, 3);
    w.at("2026-11-19", 18, 5);
    await w.job().tick();
    expect(w.reel()!.state).toBe("skipped");
    expect(w.reelRenders).toHaveLength(0);
    expect(w.reel()?.skipReason).toBe("Skipped: only 3 events qualified");
    expect(w.slackCalls).toEqual([]);
  });

  it("publishes at Friday 12:00 as a REELS container with the video and cover, after polling a slow container across ticks", async () => {
    const w = await reelPreviewed();
    approveReel(w);
    w.ig.reelStatus = "IN_PROGRESS";
    w.at("2026-11-20", 12);
    await w.job().tick();
    expect(w.reel()!.state).toBe("publishing");
    expect(w.reel()!.publishFailures).toBe(0);
    expect(w.r2.filter((key) => key.startsWith("instagram/reel-"))).toEqual([
      `instagram/reel-2026-11-20/${w.reel()!.framesHash}/reel.mp4`,
      `instagram/reel-2026-11-20/${w.reel()!.framesHash}/cover.jpg`,
    ]);
    const container = [...w.ig.containers.values()].find(
      (c) => c.params.media_type === "REELS"
    )!;
    expect(container.params).toEqual({
      media_type: "REELS",
      video_url: `https://ig.example/instagram/reel-2026-11-20/${w.reel()!.framesHash}/reel.mp4`,
      cover_url: `https://ig.example/instagram/reel-2026-11-20/${w.reel()!.framesHash}/cover.jpg`,
      caption: w.reel()!.caption,
      share_to_feed: "true",
    });
    w.ig.finishReels();
    w.at("2026-11-20", 12, 10);
    await w.job().tick();
    expect(w.reel()!.state).toBe("published");
    expect(
      w.ig.calls.filter((call) => call === "POST 17841/media")
    ).toHaveLength(1);
    expect(
      w.ig.published.filter(
        (media) =>
          w.ig.containers.get(media.container!)!.params.media_type === "REELS"
      )
    ).toHaveLength(1);
  });

  it("publishes a late ✅ at once before Friday 18:00", async () => {
    const w = await reelPreviewed();
    w.at("2026-11-20", 15);
    await w.job().tick();
    expect(w.reel()!.state).toBe("previewed");
    approveReel(w);
    w.at("2026-11-20", 15, 10);
    await w.job().tick();
    expect(w.reel()!.state).toBe("published");
  });

  it("settles an unclear media_publish from the container instead of posting again", async () => {
    const w = await reelPreviewed();
    approveReel(w);
    w.ig.publishFault = "after";
    w.at("2026-11-20", 12);
    await w.job().tick();
    expect(w.reel()!.publish!.units[0]!.pendingSince).not.toBeNull();
    w.at("2026-11-20", 12, 10);
    await w.job().tick();
    expect(w.reel()!.state).toBe("published");
    expect(
      w.ig.calls.filter((call) => call === "POST 17841/media_publish")
    ).toHaveLength(1);
  });

  it("rotates to the track whose last published Reel is oldest, never-published first", async () => {
    const w = new World();
    const published = (from: string, track: string) =>
      writeFileSync(
        join(w.dir, "drafts", `reel-${from}.json`),
        JSON.stringify({
          id: `reel-${from}`,
          format: "reel",
          from,
          state: "published",
          track: { id: track },
        })
      );
    await w.job().tick();
    published("2026-11-06", "b");
    published("2026-11-13", "a");
    expect(w.job().chooseTrack()).toBe("c");
    published("2026-10-30", "c");
    expect(w.job().chooseTrack()).toBe("c");
    published("2026-10-23", "c");
    published("2026-11-06", "c");
    expect(w.job().chooseTrack()).toBe("b");
  });

  it("regenerate keeps the track unless --track names another", async () => {
    const w = await reelPreviewed();
    w.at("2026-11-19", 19);
    await w.job().regenerate("reel-2026-11-20", [uuid(3)]);
    expect(w.reel()!.track!.id).toBe("a");
    expect(w.reel()!.events.map((event) => event.id)).not.toContain(uuid(3));
    await w.job().regenerate("reel-2026-11-20", [], "b");
    expect(w.reel()!.track!.id).toBe("b");
    expect(w.reel()!.exclude).toEqual([uuid(3)]);
    expect(w.reelRenders.at(-1)!.track).toBe("b");
  });

  it("logs each unusable track failure and alerts without rendering a silent Reel", async () => {
    const w = new World();
    w.music = musicDir([{ id: "x", bpm: null, startSec: null } as never]);
    w.config.reel.musicDir = w.music;
    w.at("2026-11-19", 18, 5);
    await w.job().tick();
    expect(w.reel()).toBeNull();
    expect(w.reelRenders).toHaveLength(0);
    expect(w.logs).toContainEqual(
      expect.stringContaining(
        "reel-2026-11-20: Reel track x has no bpm and startSec yet"
      )
    );
    const { rmSync } = await import("node:fs");
    w.config.reel.musicDir = w.music = musicDir();
    rmSync(join(w.music, "a.flac"));
    w.at("2026-11-19", 18, 10);
    await w.job().tick();
    expect(w.logs.some((log) => log.includes("a.flac is missing"))).toBe(true);
    expect(w.alerts).toEqual([]);
    w.config.reel.musicDir = "/nonexistent/reel-music";
    w.at("2026-11-19", 18, 20);
    await w.job().tick();
    expect(w.reelRenders).toHaveLength(0);
    expect(w.alerts[0]!.text).toContain("tracks.json is missing");
    expect(w.alerts[0]!.text).toContain("3rd failed try in a row");
  });

  it.each([
    "Rendering the Reel failed (exit 1): test",
    "Remuxing the Reel failed: test",
    "Extracting the Reel cover failed: test",
    "The rendered Reel isn't the expected 1080 × 1920 H.264/AAC at 30 fps",
  ])("uses the plain video cause for %s", (message) => {
    expect(describeFailure(new Error(message)).cause).toBe(
      "Building its video failed."
    );
  });

  it("uses the video time limit and measured memory in a Reel render timeout alert", async () => {
    const w = new World();
    const job = w.job();
    job.s.renderReel = async () => {
      throw Object.assign(new Error("Rendering the Reel failed (timed out):"), {
        availableMemoryMb: 450,
      });
    };
    for (const minute of [0, 10, 20]) {
      w.at("2026-11-19", 18, minute);
      await job.tick();
      expect(w.alerts).toHaveLength(minute === 20 ? 1 : 0);
    }
    expect(w.alerts[0]!.text).toContain(
      "The Este finde Reel preview for Nov 20–22 hasn't reached Slack"
    );
    expect(w.alerts[0]!.text).toContain("3rd failed try in a row");
    expect(w.alerts[0]!.text).toContain(
      "Building its video took longer than the 10-minute limit. The VPS was short on memory then (450 MB free)."
    );
  });
});

describe("Este finde Reel: Friday daytime events", () => {
  /** The carousel picks three Friday daytime events without an end time, as on 2026-11-20. */
  function daytime() {
    const w = new World();
    w.catalog = [
      ...w.catalog.slice(3),
      ...[12, 13, 14].map((hour, i) => ({
        ...w.catalog[i]!,
        startsAt: baInstant("2026-11-20", hour).toISOString(),
      })),
    ];
    return w;
  }

  it("leaves them out, so neither the slot nor a late ✅ before the deadline is held", async () => {
    for (const [hour, minute] of [
      [12, 0],
      [17, 50],
    ] as const) {
      const w = daytime();
      w.catalog.push(
        ...[4, 5, 6].map((n) => ({
          ...w.catalog[0]!,
          id: uuid(n + 10),
          venue: `Otra sala ${n}`,
          startsAt: baInstant("2026-11-21", 20 + (n % 3)).toISOString(),
        }))
      );
      await w.job().tick();
      expect(w.draft().events.map((event) => event.id)).toEqual(
        expect.arrayContaining([uuid(1), uuid(2), uuid(3)])
      );
      w.at("2026-11-19", 18, 5);
      await w.job().tick();
      const reel = w.reel()!;
      expect(
        reel.events
          .map((event) => event.id)
          .filter((id) => [uuid(1), uuid(2), uuid(3)].includes(id))
      ).toEqual([]);
      w.reelReactions = [{ name: "white_check_mark", users: [HANIF] }];
      w.at("2026-11-20", hour, minute);
      await w.job().tick();
      expect(w.reel()!.state).toBe("published");
    }
  });
});

describe("Este finde Reel: a container that never finishes processing", () => {
  async function stuck() {
    const w = new World();
    await w.job().tick();
    w.at("2026-11-19", 18, 5);
    await w.job().tick();
    w.reelReactions = [{ name: "white_check_mark", users: [HANIF] }];
    w.ig.reelStatus = "IN_PROGRESS";
    w.at("2026-11-20", 12);
    await w.job().tick();
    expect(w.reel()!.state).toBe("publishing");
    expect(w.reel()!.publish!.units[0]!.containerId).not.toBeNull();
    return w;
  }
  const polls = (w: World) =>
    w.ig.calls.filter((call) => /^GET c\d+$/.test(call)).length;

  it("stops polling and skips on ❌", async () => {
    const w = await stuck();
    w.reelReactions = [{ name: "x", users: [HANIF] }];
    const before = polls(w);
    w.at("2026-11-20", 12, 10);
    await w.job().tick();
    expect(polls(w)).toBe(before);
    expect(w.reel()!.state).toBe("skipped");
    expect(
      w.slackPosts
        .filter((post) => post.threadTs === w.reel()!.slack.ts)
        .map((post) => post.text)
    ).toEqual(["Skipped: you reacted ❌"]);
  });

  it("pauses without polling while the ✅ is removed", async () => {
    const w = await stuck();
    w.reelReactions = [];
    const before = polls(w);
    w.at("2026-11-20", 12, 10);
    await w.job().tick();
    expect(polls(w)).toBe(before);
    expect(w.reel()!.state).toBe("publishing");
  });

  it('ends at the deadline with the "not published by" reply', async () => {
    const w = await stuck();
    const before = polls(w);
    w.at("2026-11-20", 18);
    await w.job().tick();
    expect(polls(w)).toBe(before);
    expect(w.reel()!.state).toBe("skipped");
    expect(
      w.slackPosts
        .filter((post) => post.threadTs === w.reel()!.slack.ts)
        .map((post) => post.text)
    ).toEqual(["Skipped: not published by 18:00"]);
    expect(w.ig.published).toHaveLength(0);
  });
});

describe("Este finde Reel: recovering a failed track-only regenerate", () => {
  it("saves the requested track and names it in the recovery command", async () => {
    const w = new World();
    await w.job().tick();
    w.at("2026-11-19", 18, 5);
    await w.job().tick();
    w.at("2026-11-19", 19);
    const job = w.job();
    const services = job.s as { renderReel: unknown };
    services.renderReel = async () => {
      throw new Error("render crashed");
    };
    await expect(job.regenerate("reel-2026-11-20", [], "b")).rejects.toThrow(
      /render crashed/
    );
    expect(w.reel()!.state).toBe("rebuilding");
    expect(w.reel()!.track!.id).toBe("b");
    w.at("2026-11-19", 19, 10);
    await w.job().tick();
    const alert = w.alerts.find((a) => a.key === "draft/reel-2026-11-20")!;
    expect(alert.text).toContain("regenerate reel-2026-11-20 --track b");
  });
});
