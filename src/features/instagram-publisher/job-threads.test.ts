/** Drives `tick` and `regenerate` through the draft lifecycle with fake Slack, D1, R2, rendering, and Instagram. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { HANIF } from "./approval.ts";
import { addDays, baInstant } from "./format.ts";
import {
  previewed,
  threadsPreviewed,
  uuid,
  weekend,
  World,
} from "./job-test.fixture.ts";
import { dryRun, Job } from "./job.ts";
import { threadsApi } from "./threads-api.ts";
import { threadsReport } from "./threads-report.ts";

describe("Threads in the publisher tick", () => {
  it("never accepts a ✅ on an Instagram-only preview for Threads", async () => {
    const w = new World();
    w.config.auto.finde =
      w.config.threads.enabled =
      w.config.threads.auto.finde =
        true;
    await w.job().tick();
    w.config.auto.finde =
      w.config.threads.enabled =
      w.config.threads.auto.finde =
        false;
    await w.job().tick();
    const instagramTs = w.draft().slack.ts;
    expect(w.slackPosts[0]?.text).not.toContain("*Threads post*");
    expect(w.draft().threads?.threadTs).toBeUndefined();
    w.approve();
    const services = w.services();
    services.slackReactions = async (ts) =>
      ts === instagramTs ? w.reactions : [];
    const job = new Job(services);
    w.at("2026-11-19", 11, 50);
    await job.tick();
    const instagramApprovedAt = w.draft().approvedSeenAt;
    expect(instagramApprovedAt).toBeTruthy();
    w.config.threads.enabled = true;
    w.at("2026-11-19", 12);
    await job.tick();
    expect(w.draft().approvedSeenAt).toBe(instagramApprovedAt);
    expect(w.ig.published).toHaveLength(1);
    expect(w.threads.posts).toEqual([]);
    expect(w.slackPosts.findLast((post) => !post.threadTs)?.text).toMatch(
      /^📸 \*Threads post /u
    );
    expect(w.slackPosts.findLast((post) => !post.threadTs)?.text).toContain(
      "react ✅ by Fri 12:00 to publish it"
    );
    expect(
      w.slackPosts.find((post) => post.text.startsWith("Posted:"))?.threadTs
    ).toBe(instagramTs);
    const threadsTs = w.draft().threads?.threadTs;
    expect(threadsTs).toBeTruthy();
    expect(threadsTs).not.toBe(instagramTs);
    expect(
      w.slackPosts.find((post) => post.text.includes("*Threads post*"))
    ).toBeDefined();
    services.slackReactions = async (ts) =>
      ts === threadsTs ? w.reactions : [];
    await job.tick();
    expect(w.threads.posts).toHaveLength(1);
  });

  it.each(["reject", "unreadable"])(
    "checks every shown preview even after a replacement (%s)",
    async (action) => {
      const w = await threadsPreviewed();
      const originalTs = w.draft().slack.ts;
      const job = w.job();
      const rebuilt = await job.regenerate(w.draft().id, [uuid(1)]);
      expect(rebuilt.slack.ts).not.toBe(originalTs);
      w.approve();
      job.s.slackReactions = async (ts) => {
        if (ts !== originalTs) return w.reactions;
        if (action === "unreadable")
          throw new Error("Slack reactions.get failed: ratelimited");
        return [{ name: "x", users: [HANIF] }];
      };
      w.at("2026-11-19", 12);
      await job.tick();
      expect(w.ig.published).toEqual([]);
      expect(w.threads.posts).toEqual([]);
      if (action === "reject") expect(w.draft().state).toBe("skipped");
      else {
        job.s.slackReactions = async (ts) =>
          ts === originalTs ? [] : w.reactions;
        w.at("2026-11-19", 12, 10);
        await job.tick();
        expect(w.ig.published).toHaveLength(1);
        expect(w.threads.posts).toHaveLength(1);
      }
    }
  );

  it.each(["Instagram", "Threads"])(
    "publishes automatic %s when the other destination cannot get a preview",
    async (automatic) => {
      const w = new World();
      const date = "2026-11-17";
      w.config.threads.enabled = true;
      w.config.auto.hoy = automatic === "Instagram";
      w.config.threads.auto.hoy = automatic === "Threads";
      w.catalog = weekend()
        .slice(0, 2)
        .map((event) => ({
          ...event,
          startsAt: baInstant(date, 20).toISOString(),
        }));
      const job = w.job();
      job.s.slackUploadFiles = async () => {
        throw new Error("Slack unavailable before upload");
      };
      w.at(date, 11, 30);
      await job.tick();
      w.at(date, 17);
      await job.tick();
      expect(w.ig.published).toHaveLength(automatic === "Instagram" ? 8 : 0);
      expect(w.threads.posts).toHaveLength(automatic === "Threads" ? 1 : 0);
      expect(w.slackCalls).toEqual([]);
    }
  );

  it("alerts an unthreaded Threads hold and resolves it after the replacement publishes", async () => {
    const w = new World();
    const date = "2026-11-17";
    w.config.threads.enabled =
      w.config.threads.auto.hoy =
      w.config.auto.hoy =
        true;
    w.catalog = weekend()
      .slice(0, 3)
      .map((event) => ({
        ...event,
        startsAt: baInstant(date, 20).toISOString(),
      }));
    w.at(date, 11);
    const job = w.job();
    await job.tick();
    w.statuses.set(uuid(1), "cancelled");
    w.at(date, 11, 30);
    await job.tick();
    const draft = job.loadDraft(`hoy-${date}`)!;
    expect(draft.threads).toMatchObject({
      state: "held",
      hold: { id: uuid(1), title: "Evento 1", why: "cancelled" },
    });
    expect(w.alerts).toContainEqual(
      expect.objectContaining({
        key: `draft/hoy-${date}/threads`,
        text: expect.stringContaining("Evento 1 was cancelled"),
      })
    );
    expect(w.alerts[0]?.text).toContain("regenerate");
    expect(w.threads.posts).toEqual([]);
    expect(w.slackCalls).toEqual([]);
    const key = `draft/${draft.id}/threads`;
    w.at(date, 11, 40);
    await job.regenerate(draft.id, [uuid(1)]);
    const resolve = job.s.resolveAlert;
    job.s.resolveAlert = async (id, text) =>
      id === key ? false : resolve(id, text);
    await job.tick();
    expect(w.threads.posts).toHaveLength(1);
    expect(w.openAlerts.has(key)).toBe(true);
    job.s.resolveAlert = resolve;
    w.at(date, 11, 50);
    await job.tick();
    expect(w.threads.posts).toHaveLength(1);
    expect(w.openAlerts.has(key)).toBe(false);
  });
  it("appends the saved text to one preview and publishes both channels from that same later approval", async () => {
    const w = await threadsPreviewed();
    const { ts } = w.draft().slack;
    expect(w.slackPosts).toHaveLength(1);
    const preview = w.slackPosts[0]!.text;
    expect(preview).toContain(`*Threads post*\n${w.draft().threads!.text!}`);
    expect(preview.split(w.draft().threads!.text!)).toHaveLength(2);
    w.at("2026-11-19", 12);
    w.reactions = [{ name: "white_check_mark", users: ["NOT_HANIF"] }];
    await w.job().tick();
    expect(w.threads.calls).toEqual([]);
    expect(w.ig.published).toHaveLength(0);
    w.approve();
    w.at("2026-11-19", 12, 10);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(1);
    expect(w.threads.posts[0]?.text).toBe(w.draft().threads?.text);
    expect(w.threads.calls).toEqual([
      "limit",
      "create",
      "status c1",
      "limit",
      "recent",
      "publish c1",
      "permalink m2",
      "reply m2",
      "status c3",
      "publish-reply c3",
    ]);
    expect(w.threads.replyPosts).toHaveLength(1);
    expect(w.threads.replyPosts[0]?.parentId).toBe("m2");
    expect(w.threads.replyPosts[0]?.text).toBe(
      "Hay 3 planes más para este finde en Buenos Aires: baeventos.com/agenda/fin-de-semana"
    );
    const sharedDraft = w.draft();
    expect(w.threads.createdOptions.get("c1")?.imageUrl).toBe(
      `https://ig.example/instagram/${sharedDraft.id}/${sharedDraft.framesHash}/frame-2.jpg`
    );
    expect(w.r2.filter((key) => key.startsWith("threads/"))).toEqual([]);
    expect(w.draft()).toMatchObject({
      state: "published",
      threads: {
        state: "published",
        containerId: "c1",
        mediaId: "m2",
        permalink: w.threads.posts[0]!.permalink,
      },
    });
    expect(w.slackPosts).toContainEqual({
      text: `Threads: publicado ${w.threads.posts[0]!.permalink}`,
      threadTs: ts,
    });
    expect(
      await threadsReport(
        w.job().allDrafts(),
        w.threads,
        baInstant("2026-11-20", 16),
        28
      )
    ).toContain(
      `2026-11-19\tfinde\t100\t2\t—\t—\t—\t3\t${w.threads.posts[0]!.permalink}\nFollowers: 31`
    );
    expect(
      await threadsReport(
        w.job().allDrafts(),
        w.threads,
        baInstant("2027-01-01", 12),
        28
      )
    ).not.toContain("finde");
  });

  it.each([false, true])(
    "needs a ✅ when only the preview or only the current config allows auto (preview auto: %s)",
    async (previewAuto) => {
      const w = new World();
      w.config.threads.enabled = true;
      w.config.auto.finde = w.config.threads.auto.finde = previewAuto;
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        slack: { auto: previewAuto },
        threads: { auto: previewAuto },
      });
      expect(
        w.slackCalls.some(
          (call) => call.method === "files.completeUploadExternal"
        )
      ).toBe(!previewAuto);
      w.config.auto.finde = w.config.threads.auto.finde = !previewAuto;
      w.at("2026-11-19", 12);
      await w.job().tick();
      expect(
        w.slackCalls.filter(
          (call) => call.method === "files.completeUploadExternal"
        )
      ).toHaveLength(1);
      expect(w.ig.published).toHaveLength(0);
      expect(w.threads.calls).toEqual([]);
      w.approve();
      await w.job().tick();
      expect(w.ig.published).toHaveLength(1);
      expect(w.threads.posts).toHaveLength(1);
    }
  );

  it("skips both on ❌ on an existing auto preview, even with a ✅", async () => {
    const w = new World();
    w.config.threads.enabled = w.config.threads.auto.finde = true;
    await w.job().tick();
    const saved = w.draft();
    expect(saved.slack.ts).not.toBeNull();
    saved.slack.auto = w.config.auto.finde = true;
    writeFileSync(w.job().draftFile(saved.id), JSON.stringify(saved));
    w.at("2026-11-19", 12);
    w.reject();
    w.reactions.push({ name: "white_check_mark", users: [HANIF] });
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "skipped",
      threads: { state: "skipped" },
    });
    expect(w.threads.calls).toEqual([]);
    expect(w.replies()).toEqual([
      "Skipped: you reacted ❌",
      "Threads: omitido, reaccionaste ❌.",
    ]);
  });

  it("publishes Hoy at 11:30 with Threads auto on and does not approve Instagram", async () => {
    const w = new World();
    w.config.threads.enabled = w.config.threads.auto.hoy = true;
    w.catalog = weekend()
      .slice(0, 2)
      .map((event) => ({
        ...event,
        startsAt: baInstant("2026-11-17", 20).toISOString(),
      }));
    w.at("2026-11-17", 11, 20);
    await w.job().tick();
    expect(w.slackPosts[0]?.text).toContain(
      "Threads goes out at 11:30 without a ✅."
    );
    expect(w.threads.calls).toEqual([]);
    w.at("2026-11-17", 11, 30);
    await w.job().tick();
    expect(w.threads.posts).toHaveLength(1);
    expect(w.ig.published).toHaveLength(0);
    const hoyDraft = w.job().loadDraft("hoy-2026-11-17")!;
    expect(hoyDraft).toMatchObject({
      state: "previewed",
      threads: { state: "published" },
    });
    const expectedKey = `threads/${hoyDraft.id}/${hoyDraft.framesHash.slice(0, 12)}/card-1.jpg`;
    expect(w.r2).toContain(expectedKey);
    expect(w.r2Files.get(expectedKey)).toBe(hoyDraft.frames[1]);
    expect(w.threads.createdOptions.get("c1")?.imageUrl).toBe(
      `https://ig.example/${expectedKey}`
    );
  });

  it("refuses to upload a tampered frame for Threads and falls back to TEXT cleanly, and falls back to TEXT when R2 is unset", async () => {
    // Tampered Slide 1 frame: verifyFrames rejects before r2Put, so Threads posts as TEXT with no upload.
    const tampered = new World();
    tampered.config.threads.enabled = tampered.config.threads.auto.hoy = true;
    tampered.catalog = weekend()
      .slice(0, 2)
      .map((event) => ({
        ...event,
        startsAt: baInstant("2026-11-17", 20).toISOString(),
      }));
    tampered.at("2026-11-17", 11, 20);
    await tampered.job().tick();
    const draft = tampered.job().loadDraft("hoy-2026-11-17")!;
    writeFileSync(draft.frames[1]!, "tampered-bytes");
    tampered.approve();
    tampered.at("2026-11-17", 11, 30);
    await tampered.job().tick();
    expect(tampered.r2.filter((key) => key.startsWith("threads/"))).toEqual([]);
    expect(tampered.threads.createdOptions.get("c1")?.imageUrl).toBeNull();
    expect(tampered.threads.posts).toHaveLength(1);
    expect(
      tampered.logs.some((line) => line.includes("imagen no disponible"))
    ).toBe(true);

    // No R2 configured: no uploads attempted and Threads publishes cleanly as TEXT.
    const noR2 = new World();
    noR2.config.r2 = null;
    noR2.config.threads.enabled = noR2.config.threads.auto.hoy = true;
    noR2.catalog = weekend()
      .slice(0, 2)
      .map((event) => ({
        ...event,
        startsAt: baInstant("2026-11-17", 20).toISOString(),
      }));
    noR2.at("2026-11-17", 11, 20);
    await noR2.job().tick();
    noR2.at("2026-11-17", 11, 30);
    await noR2.job().tick();
    expect(noR2.r2).toEqual([]);
    expect(noR2.threads.createdOptions.get("c1")?.imageUrl).toBeNull();
    expect(noR2.threads.posts).toHaveLength(1);
  });

  it.each(["published", "unclear"])(
    "rebuilds the Hoy Story after an afternoon cancellation with a %s Threads send",
    async (mode) => {
      const w = new World();
      const job = w.job();
      const date = "2026-11-17";
      const id = `hoy-${date}`;
      w.config.threads.enabled = true;
      w.catalog = weekend()
        .slice(0, 3)
        .map((event, i) => ({
          ...event,
          startsAt: baInstant(date, 19 + i).toISOString(),
        }));
      w.at(date, 11);
      await job.tick();
      w.approve();
      w.slackFails = 1;
      w.slackFailPrefix = "Threads:";
      if (mode === "unclear") w.threads.publishFault = "after";
      w.at(date, 11, 30);
      await job.tick();
      const original = job.loadDraft(id)!;
      expect(original.threads?.state).toBe(
        mode === "published" ? "published" : "publishing"
      );
      expect(original.state).toBe("previewed");
      const cancelled = original.events[0]!;
      w.statuses.set(cancelled.id, "cancelled");
      w.config.slack.channel = "C_TEST_MOVED";
      w.at(date, 13);
      const rebuilt = await job.regenerate(id, [cancelled.id]);
      expect(rebuilt.revision).toBe(2);
      expect(rebuilt.events.map((event) => event.id)).not.toContain(
        cancelled.id
      );
      expect(rebuilt.slack.ts).not.toBe(original.slack.ts);
      expect(rebuilt.slack.channel).toBe("C_TEST_MOVED");
      expect(rebuilt.threads).toEqual({
        ...original.threads,
        threadTs: original.slack.ts,
        threadChannel: "C0CG3EGKKP1",
      });
      const preview = w.slackPosts.findLast((post) => !post.threadTs)!.text;
      expect(preview).not.toContain("*Threads post*");
      expect(preview).not.toContain(original.threads!.text);
      expect(
        preview.includes("The earlier version already went out on Threads.")
      ).toBe(mode === "published");
      w.slackFails = 0;
      job.s.slackReactions = async (ts) =>
        ts === original.slack.ts ? w.reactions : [];
      await job.tick();
      expect(job.loadDraft(id)?.approvedSeenAt).toBeNull();
      expect(job.loadDraft(id)?.threads?.state).toBe("published");
      expect(w.slackCalls).toContainEqual({
        method: "chat.postMessage",
        text: `Threads: publicado ${w.threads.posts[0]!.permalink}`,
        ts: original.slack.ts,
        channel: "C0CG3EGKKP1",
      });
      job.s.slackReactions = async (ts) =>
        ts === rebuilt.slack.ts ? w.reactions : [];
      w.at(date, 16, 50);
      await job.tick();
      w.at(date, 17);
      await job.tick();
      expect(job.loadDraft(id)?.state).toBe("published");
      expect(
        w.threads.calls.filter((call) => call.startsWith("publish "))
      ).toHaveLength(1);
    }
  );

  it.each(["past cutoff", "skipped", "failed"])(
    "does not promise Threads in an Instagram rebuild when Threads is %s",
    async (phase) => {
      const w = await threadsPreviewed();
      const job = w.job();
      const id = w.draft().id;
      if (phase === "past cutoff") {
        w.at("2026-11-20", 12, 5);
      } else if (phase === "skipped") {
        w.reject();
        await job.tick();
        expect(w.draft().threads?.state).toBe("skipped");
        await expect(job.regenerate(id, [])).rejects.toThrow(
          "a Slack reaction stopped the rebuild"
        );
        w.reactions = []; // A manual rebuild is possible only after Hanif removes the veto.
      } else {
        w.config.r2 = null;
        w.threads.atLimit = true;
        w.approve();
        for (let i = 0; i < 6; i++) {
          w.at("2026-11-19", 12, 10 * i);
          await job.tick();
        }
        expect(w.draft().threads?.state).toBe("failed");
      }
      const original = w.draft();
      const rebuilt = await job.regenerate(id, []);
      const preview = w.slackPosts.findLast((post) => !post.threadTs)!.text;
      expect(preview).not.toContain("Threads");
      expect(rebuilt.threads).toEqual(original.threads);
      expect(rebuilt.slack.ts).not.toBe(original.slack.ts);
    }
  );

  it("does not read Threads approval during six pre-slot Slack outages, then publishes on the noon ✅", async () => {
    const w = await threadsPreviewed();
    const job = w.job();
    let reads = 0;
    job.s.slackReactions = async () => {
      reads++;
      throw new Error("Slack reactions.get failed");
    };
    for (let i = 0; i < 6; i++) {
      w.at("2026-11-19", 10, i * 10);
      await job.tick();
    }
    expect(reads).toBe(6); // Only Instagram checked before the slot.
    expect(w.draft().threads).toMatchObject({ state: "waiting", failures: 0 });
    w.approve();
    job.s.slackReactions = async () => w.reactions;
    w.at("2026-11-19", 12);
    await job.tick();
    expect(w.draft().threads?.state).toBe("published");
  });

  it("does not spend the Threads API retry budget on Slack reads at or after the slot", async () => {
    const w = await threadsPreviewed();
    const job = w.job();
    job.s.slackReactions = async () => {
      throw new Error("Slack reactions.get failed");
    };
    for (let i = 0; i < 6; i++) {
      w.at("2026-11-19", 12, i * 10);
      await job.tick();
    }
    expect(w.draft().threads).toMatchObject({ state: "waiting", failures: 0 });
    w.approve();
    job.s.slackReactions = async () => w.reactions;
    w.at("2026-11-19", 13);
    await job.tick();
    expect(w.draft().threads?.state).toBe("published");
  });

  it.each(["hoy", "finde", "gratis"] as const)(
    "does not start %s Threads at its cutoff",
    async (format) => {
      const w = new World();
      const from = {
        hoy: "2026-11-17",
        finde: "2026-11-20",
        gratis: "2026-11-16",
      }[format];
      w.config.threads.enabled = true;
      const eventDay = format === "gratis" ? addDays(from, 1) : from;
      w.catalog = weekend().map((event) => ({
        ...event,
        isFree: true,
        startsAt: baInstant(eventDay, 21).toISOString(),
      }));
      w.at(from, 11);
      const job = w.job();
      const draft = await job.createDraft(format, from, [], 1);
      // No new runs to draft during the cutoff check.
      job.s.readCatalog = async () => [];
      w.approve();
      w.at(eventDay, format === "hoy" ? 17 : 12);
      await job.tick();
      expect(w.job().loadDraft(draft.id)?.threads?.state).toBe("skipped");
      expect(w.threads.calls).toEqual([]);
      expect(w.replies()).toContain(
        `Threads: omitido, no se publicó antes de las ${format === "hoy" ? "17:00" : "12:00"}.`
      );
    }
  );

  it("keeps a slow container, then checks fresh reactions and cutoff after the publishing-limit read", async () => {
    const w = await threadsPreviewed();
    w.approve();
    w.threads.containerStatus = "IN_PROGRESS";
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.draft().threads).toMatchObject({
      state: "publishing",
      containerId: "c1",
      failures: 0,
      attemptedAt: null,
    });
    w.threads.containerStatus = "FINISHED";
    w.threads.checkLimit = async () => {
      w.reactions = [];
    };
    await w.job().tick();
    expect(w.threads.posts).toHaveLength(0);
    w.approve();
    w.threads.checkLimit = async () => {
      w.at("2026-11-20", 12);
    };
    await w.job().tick();
    expect(w.draft().threads?.state).toBe("skipped");
    expect(w.threads.posts).toHaveLength(0);
    expect(w.threads.calls.filter((call) => call === "create")).toHaveLength(1);
  });

  it("does not create a Threads container if disabled during the quota check", async () => {
    const w = await threadsPreviewed();
    const checkLimit = w.threads.checkLimit.bind(w.threads);
    w.threads.checkLimit = async () => {
      await checkLimit();
      w.config.threads.enabled = false;
    };
    w.approve();
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.threads.calls).toEqual(["limit"]);
    expect(w.draft().threads).toMatchObject({
      state: "waiting",
      containerId: null,
      attemptedAt: null,
      failures: 0,
    });
  });

  it("pauses a saved container when Threads is disabled during status polling and reuses it once enabled", async () => {
    const w = await threadsPreviewed();
    const status = w.threads.status.bind(w.threads);
    w.threads.status = async (id) => {
      const result = await status(id);
      w.config.threads.enabled = false;
      return result;
    };
    w.approve();
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.threads.calls).toEqual(["limit", "create", "status c1"]);
    expect(w.threads.posts).toHaveLength(0);
    expect(w.draft().threads).toMatchObject({
      state: "publishing",
      containerId: "c1",
      attemptedAt: null,
      failures: 0,
    });

    await w.job().tick();
    expect(w.threads.calls).toHaveLength(3);
    w.threads.status = status;
    w.config.threads.enabled = true;
    w.at("2026-11-19", 12, 10);
    await w.job().tick();
    expect(w.threads.calls.slice(3)).toEqual([
      "status c1",
      "limit",
      "recent",
      "publish c1",
      "permalink m2",
      "reply m2",
      "status c3",
      "publish-reply c3",
    ]);
    expect(w.draft().threads).toMatchObject({
      state: "published",
      containerId: "c1",
      mediaId: "m2",
    });
  });

  it.each([true, false])(
    "holds a cancelled pick before any Threads write (Instagram can write: %s)",
    async (instagramAvailable) => {
      const w = await threadsPreviewed();
      if (!instagramAvailable) w.config.r2 = null;
      const event = w.draft().events[0]!;
      w.statuses.set(event.id, "cancelled");
      w.approve();
      w.at("2026-11-19", 12);
      await w.job().tick();
      expect(w.draft().state).toBe(instagramAvailable ? "held" : "previewed");
      expect(w.draft().threads?.state).toBe("held");
      expect(w.threads.calls).toEqual([]);
      expect(w.replies()).toContain(
        `Threads: retenido, ${event.title} cambió (se canceló, ya pasó o salió de la agenda).`
      );
    }
  );

  it("recovers an unclear publish by exact later text after ❌ and cutoff, without a second write", async () => {
    const w = await threadsPreviewed();
    const text = w.draft().threads!.text!;
    w.threads.publishFault = "after";
    w.approve();
    w.at("2026-11-19", 12);
    w.threads.post(text, w.clock.getTime() - 1000);
    await w.job().tick();
    const ownedId = w.threads.posts[0]!.id;
    expect(w.draft().threads).toMatchObject({
      mediaId: null,
      attemptedAt: w.clock.toISOString(),
      containerId: expect.any(String),
    });
    w.threads.post(`${text}!`);
    w.reject();
    w.at("2026-11-20", 12);
    await w.job().tick();
    expect(w.draft().threads).toMatchObject({
      state: "published",
      mediaId: ownedId,
    });
    expect(
      w.threads.calls.filter((call) => call.startsWith("publish"))
    ).toHaveLength(1);
  });

  it("reconciles a same-second fake send after an unknown Graph error, excluding the pre-dispatch identical post", async () => {
    const w = await threadsPreviewed();
    const text = w.draft().threads!.text!;
    w.approve();
    w.at("2026-11-19", 12);
    const existing = w.threads.post(text, w.clock.getTime());
    w.clock = new Date(w.clock.getTime() + 650);
    w.threads.clock = w.clock.getTime();
    const graphWrites: string[] = [];
    const client = await threadsApi("synthetic", async (_url, request) => {
      if (request?.method === "GET")
        return Response.json({ id: "42", username: "baeventos.app" });
      graphWrites.push(String(request?.body));
      w.threads.post(text); // Graph sends successfully but returns a generic error to the caller.
      return Response.json(
        { error: { code: 1, message: "An unknown error occurred" } },
        { status: 400 }
      );
    });
    w.threads.publish = client.publish;
    await w.job().tick();
    const ownPost = w.threads.posts[0]!;
    const canonicalTimestamp = ownPost.timestamp!;
    expect(Date.parse(canonicalTimestamp)).toBe(
      Math.floor(w.clock.getTime() / 1000) * 1000
    );
    ownPost.timestamp = "2026-11-19T15:00:00+0000"; // Graph's compact offset, not canonical ISO.
    expect(w.draft().threads).toMatchObject({
      attemptedAt: w.clock.toISOString(),
      beforeIds: [existing],
      mediaId: null,
    });
    w.at("2026-11-19", 12, 10);
    await w.job().tick();
    expect(w.draft().threads).toMatchObject({
      state: "published",
      mediaId: ownPost.id,
      publishedAt: canonicalTimestamp,
    });
    const report = await threadsReport(
      w.job().allDrafts(),
      w.threads,
      w.clock,
      28
    );
    expect(report).toContain("2026-11-19\tfinde\t");
    expect(graphWrites).toEqual(["creation_id=c2"]);
  });

  it("never adopts a different post by time or a pre-dispatch exact match, and does not blindly retry", async () => {
    const w = await threadsPreviewed();
    w.threads.publishFault = "before";
    w.approve();
    w.at("2026-11-19", 12);
    w.threads.post(w.draft().threads!.text!, w.clock.getTime());
    await w.job().tick();
    w.threads.post("Publicación manual");
    w.reactions = [];
    w.at("2026-11-20", 12);
    await w.job().tick();
    expect(w.draft().threads).toMatchObject({ state: "failed", mediaId: null });
    expect(
      w.threads.calls.filter((call) => call.startsWith("publish"))
    ).toHaveLength(1);
    expect(w.replies()).toContain(
      "Threads: falló (no se pudo confirmar la publicación). Hermes lo revisa."
    );
    expect(w.alerts).toContainEqual(
      expect.objectContaining({
        key: "draft/finde-2026-11-20/threads",
        text: expect.stringContaining("could not confirm"),
      })
    );
  });

  it("keeps a Threads failure alert pending until the alert command reports success", async () => {
    const w = await threadsPreviewed();
    const job = w.job();
    const alert = job.s.alert;
    let raises = 0;
    job.s.alert = async (key, ...args) => {
      if (key.endsWith("/threads") && ++raises === 1) return false;
      await alert(key, ...args);
      return true;
    };
    w.threads.atLimit = true;
    w.config.r2 = null;
    w.approve();
    for (let i = 0; i < 6; i++) {
      w.at("2026-11-19", 12, 10 * i);
      await job.tick();
    }
    expect(w.draft().threads?.state).toBe("failed");
    expect(w.draft().threads?.failureAlertSent).not.toBe(true);
    expect(raises).toBe(1);
    w.at("2026-11-19", 13);
    await job.tick();
    expect(w.draft().threads?.failureAlertSent).toBe(true);
    expect(raises).toBe(2);
    await job.tick();
    expect(raises).toBe(2);
  });

  it("saves IDs across a definite publish rejection and a subsequent permalink failure", async () => {
    const w = await threadsPreviewed();
    const publish = w.threads.publish.bind(w.threads);
    w.threads.publish = async (id) => {
      expect(w.draft().threads).toMatchObject({
        containerId: id,
        attemptedAt: w.clock.toISOString(),
      });
      return publish(id);
    };
    w.approve();
    w.at("2026-11-19", 12);
    w.threads.publishFault = "rejected";
    await w.job().tick();
    expect(w.draft().threads).toMatchObject({
      containerId: "c1",
      mediaId: null,
      attemptedAt: null,
    });
    w.threads.publishFault = null;
    w.threads.permalinkUnavailable = true;
    await w.job().tick();
    expect(w.draft().threads).toMatchObject({
      containerId: "c1",
      mediaId: "m2",
      permalink: null,
    });
    w.threads.permalinkUnavailable = false;
    w.reactions = [];
    await w.job().tick();
    expect(w.draft().threads?.state).toBe("published");
    expect(
      w.threads.calls.filter((call) => call.startsWith("publish"))
    ).toEqual(["publish c1", "publish c1"]);
    expect(w.threads.posts).toHaveLength(1);
  });

  it("checks quota before creating a Threads container without blocking Instagram", async () => {
    const w = await threadsPreviewed();
    w.threads.atLimit = true;
    w.approve();
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "published",
      threads: { state: "waiting", containerId: null, failures: 1 },
    });
    expect(w.threads.calls).toEqual(["limit"]);
    w.threads.atLimit = false;
    await w.job().tick();
    expect(w.draft().threads?.state).toBe("published");
    expect(w.threads.calls.filter((call) => call === "create")).toHaveLength(1);
  });

  it("publishes Threads through Instagram and Slack failures without resending the post", async () => {
    const w = await threadsPreviewed();
    w.ig.publishFault = "before";
    w.slackFails = 1;
    w.slackFailPrefix = "Threads:";
    w.threadsWarning = "Could not refresh the Threads token.";
    w.approve();
    w.at("2026-11-19", 12);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(0);
    expect(w.alerts).toContainEqual(
      expect.objectContaining({ key: "threads-token" })
    );
    expect(w.draft().threads).toMatchObject({
      state: "published",
      notify: expect.stringContaining("Threads: publicado"),
    });
    await w.job().tick();
    expect(w.draft().threads?.notify).toBeNull();
    expect(w.threads.posts).toHaveLength(1);
  });

  it("never contacts Threads when disabled and never backfills one of those previews", async () => {
    const w = await previewed();
    w.at("2026-11-19", 12);
    w.approve();
    await w.job().tick();
    expect(w.slackPosts.every((post) => !post.text.includes("Threads"))).toBe(
      true
    );
    expect(w.draft().threads).toBeUndefined();
    expect(w.threadsTokenReads).toBe(0);
    expect(w.threadsConnections).toBe(0);
    w.config.threads.enabled = true;
    await w.job().tick();
    expect(w.draft().threads).toBeUndefined();
    expect(w.threadsConnections).toBe(0);
    w.at("2026-11-19", 18);
    await w.job().tick();
    expect(w.reel()?.threads).toBeUndefined();
  });
});

const titles = [
  "LA NOCHE DE LOS FAROLES @ Sala Jacarandá",
  "Cuarteto del Patio",
  "Obra breve: Un mapa de la lluvia",
  "Cineclub: La Casa del Viento",
  "Taller de fanzines y collage",
  "Lecturas junto al río",
];
const venues = [
  "Sala Jacarandá",
  "Club del Patio",
  "La Linterna",
  "Cine La Vuelta",
  "Casa Aguafuerte",
  "Biblioteca del Pasaje",
];

describe("Threads fixture dry runs", () => {
  it.each(["hoy", "finde", "gratis"] as const)(
    "writes the exact %s Threads text from a synthetic catalog",
    async (format) => {
      const w = new World();
      const from = {
        hoy: "2026-11-21",
        finde: "2026-11-20",
        gratis: "2026-11-16",
      }[format];
      const long =
        " — piezas inéditas para escuchar de cerca en una noche de encuentros entre artistas y vecinos del barrio".repeat(
          2
        );
      w.catalog = weekend().map((event, i) => ({
        ...event,
        name:
          format === "finde"
            ? `${titles[i]!.split(" @ ")[0]}${long}`
            : titles[i]!,
        venue: venues[i]!,
        startsAt: baInstant(
          addDays(from, format === "hoy" ? 0 : i % 3),
          18 + i,
          30
        ).toISOString(),
        isFree: format === "gratis" || i === 0,
        price: i === 1 ? 12000 : null,
        payWhatYouWant: format !== "gratis" && i === 2,
      }));
      w.config.threads.enabled = format !== "hoy";
      const out = join(w.dir, "dry-run");
      await dryRun(format, from, out, {
        threads: format === "hoy",
        job: w.job(),
      });
      const text = readFileSync(join(out, "threads.txt"), "utf8");
      expect(Array.from(text).length).toBeLessThanOrEqual(500);
      if (format === "finde") {
        expect(text.match(/^• /gm)).toHaveLength(3);
        expect(text.match(/…/g)).toHaveLength(3);
      }
      await expect(text).toMatchFileSnapshot(
        `./fixtures/threads/${format}/threads.txt`
      );
      expect(w.threadsTokenReads).toBe(0);
      expect(w.threadsConnections).toBe(0);
      expect(w.slackPosts).toHaveLength(0);
    }
  );
});
