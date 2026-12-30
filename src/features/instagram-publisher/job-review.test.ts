/** Drives `tick` and `regenerate` through the draft lifecycle with fake Slack, D1, R2, rendering, and Instagram. */
import { readFileSync, writeFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { reviewFix } from "./alerts.ts";
import { HANIF } from "./approval.ts";
import { baInstant } from "./format.ts";
import {
  modelResponse,
  previewed,
  resolverResponse,
  selection,
  uuid,
  World,
} from "./job-test.fixture.ts";
import type { Draft } from "./job.ts";
import { resolveReviewQuestionsWithOpenAI } from "./review-resolution.ts";
import { OK, type Verdict } from "./review.ts";
import { DEFAULT_REVIEW, SlackRejected } from "./runtime.ts";

describe("tick: draft review", () => {
  const badId = uuid(1);
  const wrong: Verdict = {
    verdict: "wrong",
    field: "summary",
    reason: "The Teatro físico flyer is for a performance, not dog training.",
    question: null,
  };
  const question = {
    verdict: "question",
    field: null,
    reason: null,
    question: "Is 21:00 the show time or the doors time?",
  } satisfies Verdict;
  const postWrong = {
    verdict: "wrong",
    field: "date",
    reason: "The cover dates do not match the selected events.",
    question: null,
  } satisfies Verdict;
  const world = () => {
    const w = new World();
    w.config.auto.finde = true;
    w.config.threads.enabled = true;
    w.config.threads.auto.finde = true;
    Object.assign(w.catalog[0]!, {
      name: "18 mundos — Montaje anual",
      venue: "Café Artigas",
      summary:
        "Entrenamiento canino unipersonal para fortalecer la obediencia con tu perro.",
    });
    return w;
  };
  const slot = (w: World) => w.at("2026-11-19", 12);

  it("saves one review and auto-publishes both channels without any Slack calls", async () => {
    const w = world();
    await w.job().tick();
    const draft = w.draft();
    expect(draft.review?.result).toMatchObject({
      revision: 1,
      framesHash: draft.framesHash,
      model: "fake-vision",
    });
    expect(draft.slack.ts).toBeNull();
    slot(w);
    await w.job().tick();
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "published",
      threads: { state: "published" },
    });
    expect(w.reviewCalls).toBe(1);
    expect(w.slackCalls).toEqual([]);
  });

  it("posts no review reply when all items pass and a preview exists", async () => {
    const w = world();
    w.config.auto.finde = false;
    await w.job().tick();
    await w.job().tick();
    expect(w.draft().slack.ts).toBeTruthy();
    expect(w.draft().review?.replied).toBe(true);
    expect(
      w.slackCalls.filter((call) => call.method === "chat.postMessage")
    ).toEqual([]);
  });

  it.each(["none", "ok", "question"] as const)(
    "recovers a pre-upgrade post finding unless a new verdict supersedes it (replacement: %s)",
    async (replacement) => {
      const w = world();
      const job = w.job(),
        review = w.reviewer,
        alert = job.s.alert;
      w.reviewer = async (input) => {
        const { proseLanguage: _lang, ...rest } = await review(input);
        return { ...rest, post: postWrong };
      };
      job.s.alert = async () => false;
      await job.tick();
      const draft = w.draft();
      const key = `draft/${draft.id}/review-fix`;
      const text = `⚠️ *Fix a problem found by the publisher review*. {triage}\nDraft ${draft.id} r1 · Event not specific to one event · date: ${postWrong.reason}`;
      writeFileSync(
        job.draftFile(draft.id),
        JSON.stringify({
          ...draft,
          pendingReviewFixes: [
            { key, text, fingerprint: `date: ${postWrong.reason}` },
          ],
        })
      );
      if (replacement !== "none") {
        w.reviewer = async (input) => ({
          ...(await review(input)),
          post:
            replacement === "ok"
              ? OK
              : { ...question, question: "Are the cover dates correct?" },
        });
        await job.regenerate(draft.id, []);
      }
      job.s.alert = alert;
      await job.tick();
      const message = w.alerts.find((item) => item.key === key)?.text;
      expect(w.draft().pendingReviewFixes).toBeUndefined();
      if (replacement !== "none") {
        expect(w.draft().review?.result).toMatchObject({
          revision: 2,
          post: { verdict: replacement },
        });
        expect(message).toBeUndefined();
      } else {
        expect(message?.split("\n").slice(0, 2)).toEqual([
          "⚠️ *Date on the Este finde carousel for Nov 20–22 looks wrong*. {triage}",
          "The date on the cover needs correction.",
        ]);
        expect(message).not.toContain(`Draft ${draft.id}`);
      }
    }
  );

  it.each([false, true])(
    "delivers only the newest reviewed post finding after a failed alert (unreviewed rebuild: %s)",
    async (unreviewed) => {
      const w = world(),
        job = w.job(),
        review = w.reviewer,
        alert = job.s.alert;
      const key = "draft/finde-2026-11-20/review-fix";
      const cover: Verdict = {
        ...postWrong,
        field: "render",
        reason: "The cover title is clipped.",
      };
      const closing: Verdict = {
        ...cover,
        reason: "The closing-slide text overlaps the logo.",
      };
      w.reviewer = async (input) => ({ ...(await review(input)), post: cover });
      job.s.alert = async (...args) =>
        args[0] === key ? false : alert(...args);
      await job.tick();
      expect(w.draft().pendingReviewFixes).toMatchObject([
        { key, revision: 1, finding: cover },
      ]);
      expect(w.alerts).not.toContainEqual(expect.objectContaining({ key }));

      w.reviewer = async (input) => ({
        ...(await review(input)),
        post: closing,
      });
      await job.regenerate(w.draft().id, []);
      expect(w.draft().review?.result).toMatchObject({
        revision: 2,
        post: closing,
      });
      if (unreviewed) {
        w.reviewer = async () => {
          throw new Error("Synthetic reviewer outage");
        };
        await job.regenerate(w.draft().id, []);
        expect(w.draft().revision).toBe(3);
        expect(w.draft().review?.result).toBeUndefined();
      }
      job.s.alert = alert;
      await job.tick();

      const sent = w.alerts
        .filter((item) => item.key === key)
        .map((item) => item.text);
      expect(sent).toEqual([expect.stringContaining(closing.reason!)]);
      expect(sent[0]).not.toContain(cover.reason);
      expect(w.draft().pendingReviewFixes).toBeUndefined();
    }
  );

  it("reuses the fingerprint of an already-open legacy alert and refreshes the same details path", async () => {
    const w = world();
    const job = w.job(),
      review = w.reviewer,
      alert = job.s.alert;
    const key = "draft/finde-2026-11-20/review-fix";
    const legacyFingerprint = JSON.stringify([
      "render: The cover title is clipped.",
      "Old source check",
    ]);
    w.openAlerts.set(key, legacyFingerprint);
    const messages: string[] = [];
    job.s.alert = async (...args) => {
      if (args[0] === key) messages.push(args[2]);
      return alert(...args);
    };
    let post: Verdict = {
      ...postWrong,
      field: "render",
      reason: "The title is cut off at the bottom.",
    };
    w.reviewer = async (input) => ({ ...(await review(input)), post });
    await job.tick();
    post = {
      ...post,
      field: "rendering",
      reason: "The bottom of the heading is out of frame.",
    };
    await job.regenerate(w.draft().id, []);
    await job.tick();
    expect.soft(w.alerts).toEqual([]);
    expect(w.openAlerts.get(key)).toBe(legacyFingerprint);
    expect(messages).toHaveLength(2);
    const paths = messages.map((message) =>
      message.split("\n").at(-1)!.slice(1, -1)
    );
    expect(paths[1]).toBe(paths[0]);
    expect(JSON.parse(readFileSync(paths[0]!, "utf8"))).toMatchObject({
      latestDraftId: w.draft().id,
      drafts: {
        [w.draft().id]: {
          revision: 2,
          finding: post,
          reviews: [
            { revision: 2, post },
            { revision: 1, post: { field: "render" } },
          ],
        },
      },
    });
  });

  it("keeps both formats’ evidence at the open path and reuses a fieldless legacy fingerprint", async () => {
    const w = world(),
      job = w.job();
    const key = `review-fix/${badId}`;
    const fingerprint = "Repair the bad ticket link.";
    w.openAlerts.set(key, fingerprint);
    const messages: string[] = [];
    const alert = job.s.alert;
    job.s.alert = async (...args) => {
      if (args[0] === key) messages.push(args[2]);
      return alert(...args);
    };
    await job.tick();
    const draft = w.draft();
    const reel: Draft = {
      ...draft,
      id: "reel-2026-11-20",
      format: "reel",
      state: "published",
      review: undefined,
      threads: undefined,
    };
    const first: Verdict = {
      ...wrong,
      field: "ticket_url",
      reason: "The reservation goes to the wrong page.",
    };
    const second: Verdict = {
      ...first,
      reason: "Use the venue’s event-specific booking link.",
    };
    for (const [item, flag] of [
      [draft, first],
      [reel, second],
    ] as const) {
      writeFileSync(
        job.draftFile(item.id),
        JSON.stringify({
          ...item,
          pendingReviewFixes: [reviewFix(item, badId, flag)],
        })
      );
      await job.tick();
    }
    expect.soft(w.alerts).toEqual([]);
    expect.soft(w.openAlerts.get(key)).toBe(fingerprint);
    const paths = messages.map((message) =>
      message.split("\n").at(-1)!.slice(1, -1)
    );
    expect(paths).toEqual([paths[0], paths[0]]);
    expect(JSON.parse(readFileSync(paths[0]!, "utf8"))).toMatchObject({
      latestDraftId: reel.id,
      drafts: {
        [draft.id]: { draftId: draft.id, finding: first },
        [reel.id]: { draftId: reel.id, finding: second },
      },
    });
  });

  it.each([true, false])(
    "retries fix delivery after a source read fails (sources on retry: %s)",
    async (hasSource) => {
      const w = world();
      w.verdict = (id) => (id === badId ? wrong : OK);
      const job = w.job();
      job.s.reviewResources = async () => {
        throw new Error("Synthetic catalog read failed");
      };
      const key = `review-fix/${badId}`;
      await job.tick();
      expect(w.draft().pendingReviewFixes).toMatchObject([{ key }]);
      expect(w.alerts).not.toContainEqual(expect.objectContaining({ key }));
      const url = "https://venue.example.org/correction";
      job.s.reviewResources = async () =>
        new Map(
          hasSource
            ? [
                [
                  badId,
                  {
                    address: null,
                    observations: [],
                    officialPages: [
                      {
                        url,
                        excerpt: "Montaje teatral.",
                        fields: ["description"],
                      },
                    ],
                  },
                ],
              ]
            : []
        );
      await job.tick();
      expect(w.draft().pendingReviewFixes).toBeUndefined();
      const text = w.alerts.find((item) => item.key === key)?.text;
      expect(text).toContain("BA Eventos event");
      if (hasSource)
        expect(text).toContain(`<${url}|Official page> — “Montaje teatral.”`);
      else expect(text).not.toContain("Official page");
    }
  );

  it.each(["cutoff", "rebuild", "manual Threads"] as const)(
    "routes a confirmed post error to Hermes (%s)",
    async (outcome) => {
      const w = world();
      const review = w.reviewer;
      w.reviewer = async (input) => ({
        ...(await review(input)),
        post: postWrong,
      });
      if (outcome === "manual Threads") w.config.threads.auto.finde = false;
      await w.job().tick();
      const draft = w.draft();
      expect(draft).toMatchObject({ revision: 1, state: "previewed" });
      expect(w.alerts).toEqual([
        expect.objectContaining({
          key: `draft/${draft.id}/review-fix`,
          text: expect.stringContaining(postWrong.reason),
        }),
      ]);
      if (outcome === "manual Threads") {
        expect(draft.slack.previews).toEqual([
          expect.objectContaining({ instagram: false, threads: true }),
        ]);
        const preview = w.slackPosts.find((post) => !post.threadTs)?.text;
        expect(preview?.split("\n")[0]).toMatch(
          /^📸 \*Threads post .*react ✅ by Fri 12:00/u
        );
        expect(preview).toContain(`*Instagram caption*\n${draft.caption}`);
        expect(preview).toContain("Instagram is waiting for a correction.");
        w.approve();
      } else expect(w.slackCalls).toEqual([]);

      if (outcome === "rebuild") {
        w.catalog[0]!.startsAt = baInstant("2026-11-22", 19).toISOString();
        w.reviewer = review;
        await w.job().regenerate(draft.id, []);
      }
      slot(w);
      await w.job().tick();
      if (outcome === "rebuild") {
        expect(w.draft()).toMatchObject({
          revision: 2,
          state: "published",
          threads: { state: "published" },
        });
        expect(w.reviewCalls).toBe(2);
        expect(w.slackCalls).toEqual([]);
      } else {
        expect(w.ig.published).toEqual([]);
        if (outcome === "cutoff") {
          expect(w.threads.posts).toEqual([]);
          w.at("2026-11-20", 18);
          await w.job().tick();
          expect(w.draft()).toMatchObject({
            revision: 1,
            state: "skipped",
            threads: { state: "skipped" },
          });
          expect(w.slackCalls).toEqual([]);
        } else expect(w.threads.posts).toHaveLength(1);
      }
    }
  );

  it("names the held fact and event in the parent preview", async () => {
    const w = world();
    w.catalog[0]!.endsAt = baInstant("2026-11-20", 23, 30).toISOString();
    w.verdict = (id) =>
      id === badId
        ? {
            ...question,
            field: "ends_at",
            question: "Does the show end at 23:30?",
          }
        : OK;
    await w.job().tick();
    const first = w.slackPosts.find((post) => !post.threadTs)?.text;
    expect(first?.split("\n")[1]).toBe(
      "The review still needs to check the end time for 18 mundos — Montaje anual."
    );
    expect(w.broadcasts()[0]?.text).toContain("the card says “21:00 a 23:30”");
  });

  it("quotes the exact date printed on the weekend card", async () => {
    const w = world();
    w.verdict = (id) =>
      id === uuid(2)
        ? {
            ...question,
            field: "date",
            question: "Is the event scheduled for this day?",
          }
        : OK;
    await w.job().tick();
    const notice = w.broadcasts()[0]?.text;
    expect(notice).toContain(
      "Evento 2: The card says “Sábado 21”. Is the event scheduled for this day?"
    );
    expect(notice).not.toContain("“Nov 21”");
  });

  it("does not offer a Threads reaction after its cutoff on a shared preview", async () => {
    const w = world();
    const review = w.reviewer;
    w.reviewer = async () => {
      throw new Error("Review temporarily unavailable");
    };
    await w.job().tick();
    expect(w.draft().slack.previews).toEqual([
      expect.objectContaining({ instagram: true, threads: true }),
    ]);
    w.reviewer = review;
    w.verdict = (id) => (id === badId ? question : OK);
    w.at("2026-11-20", 13);
    await w.job().tick();
    const notice = w.broadcasts()[0]?.text;
    expect(notice).toContain("✅ approves the carousel as is; ❌ skips it.");
    expect(notice).not.toContain("Threads");
    expect(w.ig.published).toEqual([]);
    expect(w.threads.posts).toEqual([]);
  });

  it.each(["question", "wrong"] as const)(
    "shows just one source for a quick-review %s, or routes it to Hermes",
    async (verdict) => {
      const w = world();
      w.config.auto.finde = false;
      w.verdict = (id) =>
        id === badId ? (verdict === "question" ? question : wrong) : OK;
      const postUrl = "https://www.instagram.com/p/synthetic-review/";
      const url = "https://sala.example.org/programa?funcion=1&dia=viernes";
      const excerpt = "Función de *teatro físico* <@U123> & muestra.";
      const job = w.job();
      job.s.reviewResources = async () =>
        new Map([
          [
            badId,
            {
              address: null,
              observations: [
                {
                  postUrl,
                  caption: "",
                  publishedAt: null,
                  excerpts: [{ fields: ["description", "time"], excerpt }],
                },
              ],
              officialPages: [
                {
                  url,
                  fields: ["description", "time"],
                  excerpt: "Show 21:00 · teatro físico",
                },
                {
                  url: "https://sala.example.org/private?access_token=synthetic-secret",
                  fields: ["time"],
                  excerpt: "Do not expose credentials.",
                },
              ],
            },
          ],
        ]);
      if (verdict === "wrong") {
        // Use an existing manual preview and a spent rebuild budget so the error is reported on this revision.
        const review = w.reviewer;
        w.reviewer = async () => {
          throw new Error("Review unavailable");
        };
        await w.job().tick();
        w.reviewer = review;
        const draft = w.draft();
        draft.reviewRebuilds = { day: "2026-11-18", count: 2 };
        writeFileSync(job.draftFile(draft.id), JSON.stringify(draft));
      }
      await job.tick();
      expect(w.broadcasts()).toHaveLength(verdict === "question" ? 1 : 0);
      if (verdict === "wrong") {
        expect(
          w.slackCalls.filter((call) => call.method === "chat.postMessage")
        ).toEqual([]);
        expect(
          w.alerts.find((alert) => alert.key === `review-fix/${badId}`)?.text
        ).toContain(wrong.reason);
        return;
      }
      const reply = w.reviewPosts[0]?.text;
      expect(reply).toContain(question.question);
      expect(reply?.match(/<https?:\/\//gu)).toHaveLength(1);
      expect(reply).toContain(
        `<${postUrl}|Instagram> — “\`Función de *teatro físico* &lt;@U123&gt; &amp; muestra.\`”`
      );
      expect(reply).not.toContain("synthetic-secret");
      expect(reply).not.toContain("<@U123>");
      expect(
        w.draft().review?.result?.questionResolution?.quick?.records?.[0]
          ?.sources
      ).toMatchObject([{ url: postUrl }, { url }]);
    }
  );

  it.each([
    { legacy: false, failure: "first ack" },
    { legacy: true, failure: "first ack" },
    { legacy: false, failure: "continuation ack" },
    { legacy: false, failure: "continuation not sent" },
    { legacy: true, failure: "refused" },
  ])(
    "preserves oversized evidence across $failure (legacy preview: $legacy)",
    async ({ legacy, failure }) => {
      const w = world();
      if (legacy) w.config.slack.channel = "C0CHBCSEV3R";
      const ids = [badId, uuid(4)];
      w.verdict = (id) => (ids.includes(id) ? question : OK);
      const links = ids.map(
        (_, i) => `https://www.instagram.com/p/${i}${"a".repeat(1950)}/`
      );
      const job = w.job();
      job.s.reviewResources = async () =>
        new Map(
          ids.map((id, i) => [
            id,
            {
              address: null,
              observations: [
                {
                  postUrl: links[i]!,
                  caption: "Función a las 21:00.",
                  publishedAt: null,
                  excerpts: [],
                },
              ],
              officialPages: [],
            },
          ])
        );
      const post = job.s.slackPost;
      let parent: string | undefined;
      let failed = false;
      const receipts = new Map<string, string>();
      const seen: string[] = [];
      job.s.slackReviewReceipt = async (_channel, _thread, receipt) => {
        seen.push(receipt.id);
        return receipts.get(receipt.id) ?? null;
      };
      job.s.slackPost = async (...args) => {
        const continuation = args[0].includes(links[1]!);
        const receipt = args[4]?.id;
        const fail =
          !failed &&
          (continuation ? failure !== "first ack" : failure === "first ack");
        expect(w.draft().pendingReviewReplies).toHaveLength(1);
        if (!continuation)
          expect(w.draft().pendingReviewReplies?.[0]).toMatchObject({
            channel: args[2],
            threadTs: args[1],
            firstDecision: {
              text: args[0],
              receipt: args[4],
              broadcast: !legacy,
            },
            parts: [expect.stringContaining(links[1]!)],
          });
        if (fail) failed = true;
        if (fail && failure === "refused")
          throw new SlackRejected("rate limited");
        if (fail && failure === "continuation not sent")
          throw new Error("lost before posting");
        const response = (await post(...args)) as { ts: string };
        if (receipt) receipts.set(receipt, response.ts);
        if (!args[1]) parent = response.ts;
        if (fail) throw new Error("posted but lost acknowledgement");
        return response;
      };
      await job.tick();
      const ts = legacy ? parent : w.draft().slack.ts;
      expect(w.draft().pendingReviewReplies).toHaveLength(1);
      const verdict = () => w.draft().review?.result;
      const checked = verdict()?.questionResolution?.quick;
      expect(checked).toMatchObject({
        resolved: [],
        records: ids.map((id, i) => ({
          id,
          question: question.question,
          state: "complete",
          sources: [{ url: links[i] }],
        })),
      });
      expect(verdict()?.events).toContainEqual({ id: badId, ...question });
      await job.tick();
      expect(verdict()?.questionResolution?.quick).toEqual(checked);
      expect(verdict()?.events).toContainEqual({ id: badId, ...question });
      expect(seen).toHaveLength(failure === "refused" ? 0 : 1);
      const posts = w.slackCalls.filter(
        (call) =>
          call.method === "chat.postMessage" &&
          call.text?.includes("✅ approves")
      );
      expect(posts).toHaveLength(2);
      expect(
        posts.every(
          (call) => call.text!.length <= 4000 && call.channel === "C0CG3EGKKP1"
        )
      ).toBe(true);
      expect(posts[1]).toMatchObject({ ts });
      expect(posts[0]?.text).toContain(question.question);
      expect(posts[1]?.reply_broadcast).toBeUndefined();
      for (const link of links)
        expect(
          posts.filter((call) => call.text!.includes(`<${link}|`))
        ).toHaveLength(1);
      expect(w.draft().pendingReviewReplies).toEqual([]);
    }
  );

  it.each(["quick", "fallback"] as const)(
    "reports and rebuilds a directly contradicted %s question without asking",
    async (stage) => {
      const w = world();
      if (stage === "fallback")
        w.investigator = {
          start: async () => {
            throw new Error("Should be capped");
          },
          running: async () => false,
        };
      const job = w.job();
      if (stage === "fallback") await job.tick();
      w.verdict = (id) =>
        id === badId
          ? {
              ...question,
              question: "Can you confirm that admission is free?",
              field: "price",
            }
          : OK;
      if (stage === "fallback") {
        const draft = await job.regenerate(w.draft().id, []);
        draft.investigationCount = 2;
        expect(
          draft.review!.result!.questionResolution?.quick?.records?.[0]
        ).toMatchObject({ state: "complete" });
        writeFileSync(job.draftFile(draft.id), JSON.stringify(draft));
      }
      const url = "https://sala.example.org/entradas";
      const quote = "Las entradas cuestan $5000.";
      job.s.reviewResources = async () =>
        new Map([
          [
            badId,
            {
              address: null,
              observations: [],
              officialPages: [{ url, fields: ["price"], excerpt: quote }],
            },
          ],
        ]);
      job.s.resolveQuestions = (input, questions) =>
        resolveReviewQuestionsWithOpenAI(
          DEFAULT_REVIEW,
          "synthetic-key",
          "test",
          input,
          questions,
          async (_url, request) =>
            JSON.parse(String(request?.body)).text.format.name ===
            "publisher_citation_check"
              ? modelResponse({ direct: [badId], venue: [] })
              : resolverResponse([
                  {
                    id: badId,
                    verdict: "wrong",
                    field: "price",
                    reason: "The ticket page states paid admission.",
                    citations: [{ url, quote }],
                    fix:
                      stage === "quick"
                        ? {
                            shown: "The card shows “Gratis”",
                            correction: "show the $5.000 admission price",
                          }
                        : null,
                  },
                ])
        );
      await job.tick();
      expect(w.draft()).toMatchObject({
        revision: stage === "quick" ? 2 : 3,
        exclude: [badId],
      });
      expect(
        w.draft().reviewHistory?.at(-1)?.questionResolution?.[stage]?.resolved
      ).toMatchObject([
        { id: badId, verdict: "wrong", citations: [{ url, quote }] },
      ]);
      const alert = w.alerts.find(
        (alert) => alert.key === `review-fix/${badId}`
      );
      for (const resource of [
        `https://baeventos.com/events/${badId}`,
        url,
        quote,
      ])
        expect(alert?.text).toContain(resource);
      const correction =
        stage === "quick"
          ? "show the $5.000 admission price"
          : "show the verified admission price and any conditions";
      expect(alert?.text.split("\n")[1]).toBe(
        `The card shows “Gratis”; the ticket page states paid admission. Suggested fix: ${correction}.`
      );
      expect(w.broadcasts()).toEqual([]);
    }
  );

  it.each(["selected", "one omission", "unavailable"] as const)(
    "shows one selected quote and saves the rest when the resolver is %s",
    async (mode) => {
      const w = world();
      w.verdict = (id) =>
        id === badId
          ? {
              ...question,
              field: "price",
              question: "Is there a charge at the door?",
            }
          : OK;
      const job = w.job();
      const pairs = [
        [
          "https://www.instagram.com/p/venue/",
          "No se cobra entrada a menores.",
        ],
        ["https://www.instagram.com/p/organizer/", "FUNCIONES GRATUITAS"],
        [
          "https://venue.example.org/events",
          "Acceso gratuito hasta agotar capacidad.",
        ],
        ["https://tickets.example.org/show", "Entrada general $9000."],
      ] as const;
      const opening = "Hoy a las 20:00.";
      job.s.reviewResources = async () =>
        new Map([
          [
            badId,
            {
              address: null,
              observations: [
                {
                  postUrl: pairs[0][0],
                  caption: `${opening}\n${pairs[0][1]}`,
                  publishedAt: null,
                  excerpts: [],
                },
                {
                  postUrl: pairs[1][0],
                  caption: "Montaje anual de teatro.",
                  publishedAt: null,
                  excerpts: [{ fields: ["description"], excerpt: pairs[1][1] }],
                },
              ],
              officialPages: pairs
                .slice(2)
                .map(([url, excerpt]) => ({ url, fields: ["price"], excerpt })),
            },
          ],
        ]);
      job.s.resolveQuestions = (input, questions) =>
        resolveReviewQuestionsWithOpenAI(
          DEFAULT_REVIEW,
          "synthetic",
          "test",
          input,
          questions,
          async () => {
            if (mode === "unavailable")
              throw new Error("The resolver timed out");
            return resolverResponse(
              [],
              [
                selection(
                  badId,
                  (mode === "one omission" ? pairs.slice(2) : pairs).map(
                    ([url, quote]) => ({ url, quote })
                  )
                ),
              ]
            );
          }
        );
      await job.tick();
      if (mode === "unavailable") {
        expect(w.broadcasts()).toEqual([]);
        expect(
          w.draft().review?.result?.questionResolution?.quick?.records
        ).toMatchObject([{ state: "unavailable" }]);
        return;
      }
      const text = w.broadcasts()[0]?.text;
      expect(text).toContain(
        "The available sources do not confirm this for the event."
      );
      const result = w.draft().review?.result;
      expect(result?.events).toContainEqual({
        id: badId,
        ...question,
        field: "price",
        question: "Is there a charge at the door?",
      });
      expect(result?.questionResolution?.quick).toMatchObject({
        resolved: [],
        records: [
          {
            id: badId,
            field: "price",
            state: "complete",
            sources: pairs.map(([url]) => ({ url })),
          },
        ],
      });
      const [url, quote] = pairs[mode === "selected" ? 0 : 2];
      expect(text).toContain(
        `<${url}|${mode === "selected" ? "Instagram" : "venue.example.org"}> — “${quote}”`
      );
      expect(text?.match(/<https?:\/\//gu)).toHaveLength(1);
      expect(result?.questionResolution?.quick?.records?.[0]?.quotes).toEqual(
        (mode === "selected" ? pairs : pairs.slice(2)).map(([url, quote]) => ({
          url,
          quote,
        }))
      );
    }
  );

  it("retries an unreadable evidence set and renders the exact checked snapshot without rereading it", async () => {
    const w = world();
    const job = w.job();
    w.verdict = (id) =>
      id === badId
        ? {
            ...question,
            field: "price",
            question: "¿La entrada general es gratuita?",
          }
        : OK;
    const review = w.reviewer;
    w.reviewer = async (input) => {
      const { proseLanguage: _lang, ...rest } = await review(input);
      return rest;
    }; // A stored revision without an English contract.
    const officialPages = [
      {
        url: "https://venue.example.org/event",
        excerpt: "Entrada libre hasta las 20:00.",
        fields: ["price"],
      },
      {
        url: "https://tickets.example.org/event",
        excerpt: "Entrada general $9000.",
        fields: ["price"],
      },
    ];
    let reads = 0;
    job.s.reviewResources = async () => {
      if (++reads === 1) throw new Error("Synthetic evidence outage");
      return new Map([
        [
          badId,
          {
            address: null,
            observations: [],
            officialPages: reads === 2 ? officialPages : [],
          },
        ],
      ]);
    };
    job.s.resolveQuestions = async (_input, subjects) => {
      if (subjects[0]?.evidence)
        expect(subjects[0].evidence.officialPages).toEqual(officialPages);
      return { model: "synthetic", resolved: [] };
    };
    await job.tick();
    expect(w.broadcasts()).toEqual([]);
    expect(w.draft().slack.ts).toBeNull();
    expect(
      w.draft().review?.result?.questionResolution?.quick?.records
    ).toMatchObject([{ state: "unavailable" }]);
    slot(w);
    await job.tick();
    const [notice] = w.broadcasts();
    expect(reads).toBe(2);
    const result = w.draft().review?.result;
    expect(result?.events).toContainEqual({
      id: badId,
      ...question,
      field: "price",
      question: "¿La entrada general es gratuita?",
    });
    expect(result?.questionResolution?.quick).toMatchObject({
      resolved: [],
      records: [
        {
          id: badId,
          field: "price",
          state: "complete",
          sources: officialPages.map(({ url, excerpt }) => ({
            url,
            quote: excerpt,
          })),
        },
      ],
    });
    expect(notice?.text).toContain(
      "The card shows “Gratis”. Is the admission price correct?"
    );
    expect(notice?.text).not.toContain("¿La entrada general es gratuita?");
    expect(notice?.text).toContain(
      "The available sources do not confirm this for the event."
    );
    expect(notice?.text).toContain(
      `<${officialPages[0]!.url}|venue.example.org> — “${officialPages[0]!.excerpt}”`
    );
    expect(notice?.text).not.toContain(officialPages[1]!.url);
  });

  it("leaves a barrio question open when the public address is only for ticket pickup", async () => {
    const w = world();
    const job = w.job();
    const flag = {
      ...question,
      field: "barrio",
      question: "Which barrio is the performance venue in?",
    };
    w.verdict = (id) => (id === badId ? flag : OK);
    const postUrl = "https://www.instagram.com/p/synthetic-ticket-pickup/";
    const quote =
      "Retirá las entradas en Thames 1500. La función es en Sala Nube.";
    job.s.reviewResources = async () =>
      new Map([
        [
          badId,
          {
            address: "Thames 1500",
            officialPages: [],
            observations: [
              { postUrl, caption: quote, excerpts: [], publishedAt: null },
            ],
          },
        ],
      ]);
    const address = { url: postUrl, quote, street: "Thames", number: "1500" };
    const formats: string[] = [];
    let usigCalls = 0;
    job.s.fetchUsig = async () => {
      usigCalls++;
      return Response.json({ barrio: "Palermo" });
    };
    job.s.resolveQuestions = (input, questions) =>
      resolveReviewQuestionsWithOpenAI(
        DEFAULT_REVIEW,
        "synthetic",
        "test",
        input,
        questions,
        async (_url, request) => {
          const body = JSON.parse(String(request?.body));
          const format = body.text.format.name;
          formats.push(format);
          if (format === "publisher_citation_check") {
            expect(
              JSON.parse(body.input[0].content[0].text).claims[0].venue
            ).toMatchObject(address);
            return modelResponse({ direct: [], venue: [] });
          }
          return resolverResponse(
            [],
            [selection(badId, [{ url: postUrl, quote }], address)]
          );
        }
      );
    await job.tick();
    const saved = w.draft().review?.result;
    expect(formats).toEqual([
      "publisher_question_resolution",
      "publisher_citation_check",
    ]);
    expect(usigCalls).toBe(0);
    expect(saved?.events).toContainEqual({ id: badId, ...flag });
    expect(saved?.questionResolution?.quick).toMatchObject({
      resolved: [],
      records: [
        {
          field: "barrio",
          question: flag.question,
          state: "complete",
          sources: [{ url: postUrl, quote }],
        },
      ],
    });
    expect(w.broadcasts()).toHaveLength(1);
    const text = w.broadcasts()[0]?.text;
    for (const line of [
      flag.question,
      postUrl,
      `“${quote}”`,
      "No source confirmed the street and number of the performance venue.",
    ])
      expect(text).toContain(line);
    expect(text).not.toContain("barrio oficial:");
    expect(text).not.toContain("ws.usig.buenosaires.gob.ar");
  });

  it("keeps a completed contradiction through a sibling retry, mixed reply, and queued fix", async () => {
    const w = world();
    const job = w.job();
    const sibling = uuid(2);
    const contradicted = {
      ...question,
      field: "price",
      question: "Is admission free?",
    };
    const pending = {
      ...question,
      field: "time",
      question: "When does the second event start?",
    };
    w.verdict = (id) =>
      id === badId ? contradicted : id === sibling ? pending : OK;
    const url = "https://tickets.example.org/admission";
    const quote = "Entrada general $5000.";
    const reads: string[][] = [];
    job.s.reviewResources = async (ids) => {
      reads.push(ids);
      return new Map(
        ids.map((id) => [
          id,
          {
            address: null,
            observations: [],
            officialPages:
              id === badId
                ? [
                    {
                      url,
                      fields: ["price"],
                      excerpt:
                        reads.length === 1
                          ? quote
                          : "A later, unverified price.",
                    },
                  ]
                : [],
          },
        ])
      );
    };
    const verified = {
      id: badId,
      verdict: "wrong",
      field: "price",
      question: contradicted.question,
      proseLanguage: "en" as const,
      reason: "General admission is paid.",
      citations: [{ url, quote }],
    } as const;
    const checks: string[][] = [];
    job.s.resolveQuestions = async (_input, subjects) => {
      checks.push(subjects.map((item) => item.id));
      return checks.length === 1
        ? {
            model: "synthetic",
            resolved: [{ ...verified, citations: [...verified.citations] }],
            incomplete: [sibling],
          }
        : { model: "synthetic", resolved: [] };
    };
    const alert = job.s.alert;
    job.s.alert = async (...args) =>
      args[0] === `review-fix/${badId}` ? false : alert(...args);
    await job.tick();
    const draft = w.draft();
    const completed =
      draft.review?.result?.questionResolution?.quick?.records?.find(
        (item) => item.id === badId
      );
    expect(completed).toMatchObject({
      state: "complete",
      conclusion: verified,
      sources: [{ url, quote }],
    });
    expect(w.broadcasts()).toEqual([]);
    draft.reviewRebuilds = { day: "2026-11-18", count: 2 };
    writeFileSync(job.draftFile(draft.id), JSON.stringify(draft));
    await job.tick();
    const reported = w.draft();
    expect(
      reported.review?.result?.questionResolution?.quick?.records?.find(
        (item) => item.id === badId
      )
    ).toEqual(completed);
    expect(reported.review?.result?.events).toEqual(
      expect.arrayContaining([
        {
          id: badId,
          verdict: "wrong",
          field: "price",
          question: null,
          reason: verified.reason,
        },
        { id: sibling, ...pending },
      ])
    );
    expect(reported.pendingReviewFixes?.[0]?.event?.record).toEqual({
      revision: 1,
      stage: "quick",
    });
    const notice = w.broadcasts()[0]?.text;
    expect(notice).toContain(pending.question);
    for (const resource of [verified.reason, contradicted.question, url])
      expect(notice).not.toContain(resource);
    job.s.alert = alert;
    await job.tick();
    expect(reads).toEqual([[badId, sibling], [sibling]]);
    expect(checks).toEqual(reads);
    expect(
      w.alerts.find((item) => item.key === `review-fix/${badId}`)?.text
    ).toContain(`<${url}|Official page> — “${quote}”`);
  });

  it("asks Hanif about a post question, even with a separate confirmed event error", async () => {
    const w = world();
    const review = w.reviewer;
    w.reviewer = async (input) => ({
      ...(await review(input)),
      post: question,
    });
    w.verdict = (id) => (id === badId ? wrong : OK);
    await w.job().tick();
    expect(
      w.slackCalls.some(
        (call) => call.method === "files.completeUploadExternal"
      )
    ).toBe(true);
    expect(w.broadcasts()).toEqual([
      expect.objectContaining({
        text: expect.stringContaining(question.question),
      }),
    ]);
  });

  it.each([
    {
      previewChannel: "C_TEST_APPROVALS",
      loseResponse: false,
      failLookup: false,
    },
    { previewChannel: "C0CHBCSEV3R", loseResponse: false, failLookup: true },
    {
      previewChannel: "C_TEST_APPROVALS",
      loseResponse: true,
      failLookup: false,
    },
  ])(
    "posts one question in #alerts with the $previewChannel override still set (lost response: $loseResponse, permalink fails: $failLookup)",
    async ({ previewChannel, loseResponse, failLookup }) => {
      const w = world();
      const alertsChannel = w.config.slack.channel;
      w.config.slack.channel = previewChannel;
      const reviewer = w.reviewer;
      w.reviewer = async () => {
        throw new Error("Review unavailable");
      };
      await w.job().tick();
      const draft = w.draft();
      expect(draft.slack).toMatchObject({
        channel: previewChannel,
        ts: expect.any(String),
      });
      if (previewChannel === "C0CHBCSEV3R") {
        delete draft.slack.channel;
        delete draft.slack.previews;
        writeFileSync(w.job().draftFile(draft.id), JSON.stringify(draft));
      }
      w.reviewer = async (input) => ({
        ...(await reviewer(input)),
        post: question,
      });
      w.slackCalls = [];
      const job = w.job();
      const lookup = job.s.slackPermalink;
      job.s.slackPermalink = async (...args) => {
        const url = await lookup(...args);
        if (failLookup) throw new Error("Slack could not find the permalink");
        return url;
      };
      const post = job.s.slackPost;
      job.s.slackPost = async (...args) => {
        const response = await post(...args);
        if (loseResponse && args[1] === null)
          throw new Error("Lost Slack response after posting");
        return response;
      };
      slot(w);
      await job.tick();
      await w.job().tick();
      expect(w.config.slack.channel).toBe(previewChannel);
      expect(
        w.slackCalls.filter((call) => call.method === "chat.getPermalink")
      ).toEqual([
        {
          method: "chat.getPermalink",
          ts: draft.slack.ts,
          channel: previewChannel,
        },
      ]);
      const domain = failLookup ? "app.slack.com" : "test-workspace.slack.com";
      expect(
        w.slackCalls.filter((call) => call.method === "chat.postMessage")
      ).toEqual([
        {
          method: "chat.postMessage",
          channel: alertsChannel,
          text: `<https://${domain}/archives/${previewChannel}/p10|Open the Slack preview>\n\n> ${question.question} ✅ approves the carousel and the Threads post as shown; ❌ skips both.`,
        },
      ]);
      expect(w.ig.published).toHaveLength(0);
      expect(w.threads.posts).toHaveLength(0);
      w.approve();
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        state: "published",
        threads: { state: "published" },
      });
      const approvalReads = w.slackCalls.filter(
        (call) => call.method === "reactions.get"
      );
      expect(approvalReads.length).toBeGreaterThan(0);
      expect(
        approvalReads.every(
          (call) =>
            call.channel === previewChannel && call.ts === draft.slack.ts
        )
      ).toBe(true);
    }
  );

  it("reserves the broadcast before sending and never repeats it after a lost response or rebuild", async () => {
    const w = world();
    w.verdict = (id) => (id === badId ? question : OK);
    w.loseBroadcastResponse = true;
    const job = w.job();
    const post = job.s.slackPost;
    const savedAtSend: Draft[] = [];
    job.s.slackPost = async (text, ts, channel, broadcast) => {
      if (broadcast) savedAtSend.push(w.draft());
      return post(text, ts, channel, broadcast);
    };
    await job.tick();
    expect(savedAtSend).toEqual([
      expect.objectContaining({ decisionBroadcastAttempted: true }),
    ]);
    slot(w);
    await w.job().tick();
    expect(
      w.slackCalls.filter((call) => call.method === "chat.postMessage")
    ).toEqual(w.broadcasts());
    expect(w.broadcasts()).toHaveLength(1);
    expect(w.draft().decisionBroadcastAttempted).toBe(true);
    await w.job().regenerate(w.draft().id, []);
    await w.job().tick();
    expect(w.draft().revision).toBe(2);
    expect(w.reviewPosts.at(-1)?.threadTs).toBe(w.draft().slack.ts);
    expect(w.broadcasts()).toHaveLength(1);
  });

  it("releases a refused broadcast and retries once on the next tick", async () => {
    const w = world();
    w.verdict = (id) => (id === badId ? question : OK);
    w.slackFails = 1;
    w.slackFailPrefix = "18 mundos — Montaje anual:";
    await w.job().tick();
    expect(w.broadcasts()).toHaveLength(1);
    expect(w.draft().decisionBroadcastAttempted).toBeUndefined();
    expect(w.draft().review?.replied).toBeUndefined();
    expect(w.reviewPosts).toEqual([]);
    await w.job().tick();
    await w.job().tick();
    expect(w.broadcasts()).toHaveLength(2);
    expect(w.reviewPosts).toHaveLength(1);
    expect(w.draft().decisionBroadcastAttempted).toBe(true);
  });

  it("waits for the current preview before broadcasting a question", async () => {
    const w = await previewed();
    const oldTs = w.draft().slack.ts;
    w.verdict = (id) => (id === badId ? question : OK);
    const job = w.job();
    const share = job.s.slackShareFiles;
    job.s.slackShareFiles = async () => {
      throw new SlackRejected("Slack refused the replacement preview");
    };
    await expect(job.regenerate(w.draft().id, [])).rejects.toThrow(
      "Slack refused the replacement preview"
    );
    await job.tick();
    expect(w.draft().slack.ts).toBe(oldTs);
    expect(w.broadcasts()).toEqual([]);
    job.s.slackShareFiles = share;
    await job.tick();
    const { ts } = w.draft().slack;
    expect(ts).not.toBe(oldTs);
    expect(w.broadcasts()).toEqual([expect.objectContaining({ ts })]);
  });

  it("reads approval and posts replies in #ba-eventos for an older draft with no stored channel", async () => {
    const w = await previewed();
    const draft = w.draft();
    delete draft.slack.channel;
    delete draft.slack.previews;
    writeFileSync(w.job().draftFile(draft.id), JSON.stringify(draft));
    w.slackCalls = [];
    w.approve();
    slot(w);
    await w.job().tick();
    expect(w.draft().state).toBe("published");
    expect(w.slackCalls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: "reactions.get",
          ts: draft.slack.ts,
          channel: "C0CHBCSEV3R",
        }),
        expect.objectContaining({
          method: "chat.postMessage",
          ts: draft.slack.ts,
          channel: "C0CHBCSEV3R",
        }),
      ])
    );
  });

  it("excludes the dance/theatre flyer misread as dog training and reviews the replacement", async () => {
    const w = world();
    const reviewer = w.reviewer;
    w.reviewer = async (input) => {
      const event = input.events.find((event) => event.id === badId);
      if (event) {
        expect(event.description).toContain("Entrenamiento canino");
        expect(input.threads).toContain("18 mundos");
        w.verdict = (id) => (id === badId ? wrong : OK);
      }
      return reviewer(input);
    };
    await w.job().tick();
    expect(w.draft()).toMatchObject({ revision: 2, exclude: [badId] });
    expect(w.alerts).toEqual([
      expect.objectContaining({
        key: `review-fix/${badId}`,
        text: expect.stringContaining("Summary on"),
      }),
    ]);
    slot(w);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "published",
      threads: { state: "published" },
    });
    expect(w.draft().threads?.text).not.toContain("18 mundos");
    expect(w.reviewCalls).toBe(2);
    expect(w.draft().reviewHistory).toEqual([
      expect.objectContaining({
        revision: 1,
        events: expect.arrayContaining([{ id: badId, ...wrong }]),
      }),
    ]);
  });

  it("skips both channels and replies to the previous preview if removing the event leaves too few", async () => {
    const w = world();
    w.catalog = w.catalog.slice(0, 4);
    w.config.auto.finde = false; // Only a draft that already needed a preview has a thread for the skip.
    w.verdict = (id) => (id === badId ? wrong : OK);
    await w.job().tick();
    expect(w.draft().state).toBe("skipped");
    expect(w.slackPosts).toContainEqual({
      text: expect.stringContaining("only 3 events qualified"),
      threadTs: "1.0",
    });
    slot(w);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(0);
    expect(w.threads.posts).toHaveLength(0);
  });

  it.each(["question", "missing", "wrong"] as const)(
    "does not auto-publish with %s, but accepts ✅ on the same revision",
    async (outcome) => {
      const w = world();
      if (outcome === "missing")
        w.reviewer = async () => {
          w.reviewCalls++;
          throw new Error("Review unavailable");
        };
      else
        w.verdict = (id) =>
          id === badId ? (outcome === "question" ? question : wrong) : OK;
      if (outcome === "wrong") {
        // Both destinations are approval-only. This doesn't test approval of an automatic destination blocked by a known error.
        w.config.auto.finde = w.config.threads.auto.finde = false;
        w.approve();
      }
      await w.job().tick();
      w.reactions = [];
      if (outcome === "wrong") {
        // An unrepairable wrong revision still needs a ✅, including after its rebuild budget is used.
        const saved = w.draft();
        saved.reviewRebuilds = { day: "2026-11-19", count: 2 };
        writeFileSync(w.job().draftFile(saved.id), JSON.stringify(saved));
      }
      w.at("2026-11-19", 11, 30);
      await w.job().tick();
      slot(w);
      await w.job().tick();
      expect(w.ig.published).toHaveLength(0);
      expect(w.threads.posts).toHaveLength(0);
      if (outcome === "question") {
        expect(w.reviewPosts[0]?.text).toContain(question.question);
        expect(w.broadcasts()).toEqual([
          expect.objectContaining({
            text: expect.stringContaining(
              "✅ approves the carousel and the Threads post as shown; ❌ skips both."
            ),
          }),
        ]);
      }
      if (outcome === "missing") {
        expect(
          w.alerts.filter((alert) => alert.key.endsWith("/review"))
        ).toHaveLength(1);
        expect(w.reviewCalls).toBe(3);
      }
      w.approve();
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        revision: 1,
        state: "published",
        threads: { state: "published" },
      });
    }
  );

  it("tries no third rebuild even across ticks and keeps previous exclusions", async () => {
    const w = world();
    const reviewer = w.reviewer;
    w.reviewer = (input) => {
      w.verdict = (id) => (id === input.events[0]?.id ? wrong : OK);
      return reviewer(input);
    };
    slot(w);
    await w.job().tick();
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      revision: 3,
      reviewRebuilds: { count: 2 },
      state: "previewed",
    });
    expect(w.draft().exclude).toHaveLength(2);
    expect(w.reviewCalls).toBe(3);
    expect(w.ig.published).toHaveLength(0);
    expect(w.threads.posts).toHaveLength(0);
    expect(w.slackCalls).toEqual([]);
  });

  it("keeps Hermes fixes pending if alerts fail, without delaying the replacement", async () => {
    const w = world();
    w.verdict = (id) => (id === badId ? wrong : OK);
    const job = w.job();
    const alert = job.s.alert;
    job.s.alert = async (...args) =>
      args[0].startsWith("review-fix/") ? false : alert(...args);
    await job.tick();
    expect(w.draft()).toMatchObject({
      revision: 2,
      pendingReviewFixes: [{ key: `review-fix/${badId}` }],
    });
    slot(w);
    await w.job().tick();
    expect(w.draft().state).toBe("published");
    expect(w.draft().pendingReviewFixes).toBeUndefined();
    expect(w.alerts.some((item) => item.key === `review-fix/${badId}`)).toBe(
      true
    );
  });

  it.each(["revision", "framesHash", "threads", "disk"] as const)(
    "rejects an earlier result if %s differs",
    async (field) => {
      const w = world();
      await w.job().tick();
      const saved = w.draft();
      if (field === "threads") saved.threads!.text += "\nDifferent text";
      else if (field === "revision") saved.review!.result!.revision++;
      else if (field === "framesHash")
        saved.review!.result!.framesHash = "another hash";
      else writeFileSync(saved.frames[0]!, "changed after review");
      writeFileSync(w.job().draftFile(saved.id), JSON.stringify(saved));
      slot(w);
      await w.job().tick();
      expect(w.ig.published).toHaveLength(0);
      expect(w.threads.posts).toHaveLength(0);
      expect(w.reviewCalls).toBe(1);
    }
  );

  it.each(["legacy", "rejected"])(
    "preserves the rules for a %s preview",
    async (scenario) => {
      const w = world();
      w.config.auto.finde = false; // Force a preview, then model an auto preview already sent before this change.
      await w.job().tick();
      const saved = w.draft();
      delete saved.slack.channel;
      delete saved.slack.previews;
      delete saved.threads!.threadChannel;
      saved.slack.auto = w.config.auto.finde = true;
      if (scenario === "legacy") delete saved.review;
      writeFileSync(w.job().draftFile(saved.id), JSON.stringify(saved));
      if (scenario === "rejected") {
        w.approve();
        w.reactions.push({ name: "x", users: [HANIF] });
      }
      slot(w);
      await w.job().tick();
      const state = scenario === "legacy" ? "published" : "skipped";
      expect(w.draft()).toMatchObject({ state, threads: { state } });
      expect(w.reviewCalls).toBe(1);
    }
  );

  it("states one review-hold verdict and still releases both posts when a retry passes", async () => {
    const w = world();
    const review = w.reviewer;
    w.reviewer = async () => {
      throw new Error("Review temporarily unavailable");
    };
    await w.job().tick();
    const preview = w.slackPosts[0]?.text;
    expect(preview).toContain(
      "react ✅ by Fri 12:00 for both or by Fri 18:00 for Instagram only"
    );
    expect(preview).toContain("The review is waiting for a fact check.");
    expect(preview).not.toContain("publish automatically");
    w.reviewer = review;
    slot(w);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "published",
      threads: { state: "published" },
    });
  });

  it("retries unavailable reviews and resolves the Hermes alert when the same revision passes", async () => {
    const w = world();
    const reviewer = w.reviewer;
    w.reviewer = async () => {
      throw new Error("Review unavailable");
    };
    w.at("2026-11-19", 11, 30);
    await w.job().tick();
    expect(w.alerts.map((item) => item.key)).toEqual([
      "draft/finde-2026-11-20/review",
    ]);
    w.reviewer = reviewer;
    slot(w);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      revision: 1,
      state: "published",
      threads: { state: "published" },
    });
    expect(w.recovery).toContainEqual({
      key: "draft/finde-2026-11-20/review",
      text: "✅ Review completed for finde-2026-11-20 r1.",
    });
  });

  it("sends the saved Reel cover, video, and card sample times to the reviewer", async () => {
    const w = world();
    const job = w.job();
    const from = "2026-11-20";
    const reel = await job.createDraft("reel", from, [], 1);
    const reviewer = w.reviewer;
    w.reviewer = (input) => {
      expect(input.format).toBe("reel");
      expect(input.frames.map((path) => path.split("/").at(-1))).toEqual([
        "reel.mp4",
        "cover.jpg",
      ]);
      expect(input.reelHoldMids).toHaveLength(input.events.length + 1); // event cards and closing card; cover is already saved
      expect(input.caption).toBe(reel.caption);
      expect(input.threads).toBeNull();
      return reviewer(input);
    };
    await job.review(reel.id);
    expect(w.reviewCalls).toBe(2);
  });

  it("prints a fresh verdict on request without changing draft state or notifying anyone", async () => {
    const w = world();
    const job = w.job();
    await job.tick();
    const path = job.draftFile(w.draft().id);
    const before = readFileSync(path, "utf8");
    w.verdict = (id) => (id === badId ? wrong : OK);
    const result = await job.review(w.draft().id);
    expect(result.events).toContainEqual({ id: badId, ...wrong });
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(w.slackCalls).toEqual([]);
    expect(w.alerts).toEqual([]);
    expect(w.broadcasts()).toEqual([]);
  });
});
