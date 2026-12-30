/** Drives `tick` and `regenerate` through the draft lifecycle with fake Slack, D1, R2, rendering, and Instagram. */
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { HANIF } from "./approval.ts";
import { baInstant } from "./format.ts";
import type { Finding, InvestigationRequest } from "./investigation.ts";
import {
  modelResponse,
  resolverResponse,
  selection,
  uuid,
  World,
} from "./job-test.fixture.ts";
import type { Services } from "./job.ts";
import { resolveReviewQuestionsWithOpenAI } from "./review-resolution.ts";
import { OK, type Verdict } from "./review.ts";
import { DEFAULT_REVIEW } from "./runtime.ts";

describe("tick: publisher investigation", () => {
  const flaggedId = uuid(1);
  const question: Verdict = {
    verdict: "question",
    field: null,
    reason: null,
    question: "Is 21:00 the start or the doors time?",
  };
  const wrong: Verdict = {
    verdict: "wrong",
    field: "summary",
    reason: "Entrenamiento Perro is a theatre group, not a dog-training class.",
    question: null,
  };
  const ok: Finding = {
    verdict: "ok",
    reason: "The venue lists the start at 21:00.",
    url: "https://venue.example/18-mundos",
  };
  const exclude: Finding = {
    verdict: "exclude",
    reason: "This occurrence is out of scope.",
  };
  const ask: Finding = {
    verdict: "ask",
    question: "Does the show start at 21:00?",
    checked: "The venue and ticket pages do not agree.",
  };
  const world = (verdict = question) => {
    const w = new World();
    w.config.auto.finde =
      w.config.threads.auto.finde =
      w.config.threads.enabled =
        true;
    Object.assign(w.catalog[0]!, {
      name: "18 mundos — Montaje anual",
      venue: "Café Artigas",
      summary: "Entrenamiento canino.",
    });
    w.verdict = (id) => (id === flaggedId ? verdict : OK);
    const runs: Array<{ request: InvestigationRequest; dir: string }> = [];
    w.investigator = {
      start: async (request, dir) => {
        runs.push({ request, dir });
      },
      running: async () => true,
    };
    const finish = (
      finding: Finding,
      id = flaggedId,
      at = w.clock.getTime(),
      english = true
    ) => {
      const { dir } = runs.at(-1)!;
      writeFileSync(
        join(dir, `${id}.result.json`),
        JSON.stringify({
          at,
          finding: { ...finding, proseLanguage: english ? "en" : undefined },
        })
      );
      writeFileSync(join(dir, "completed.json"), JSON.stringify({ at }));
    };
    return { w, runs, finish };
  };
  const during = (w: World, minute = 15) => w.at("2026-11-18", 18, minute);
  const slot = (w: World) => w.at("2026-11-19", 12);

  it("releases a quick-review false positive with investigator evidence for the same revision and no preview", async () => {
    const { w, runs, finish } = world(wrong);
    await w.job().tick();
    expect(runs).toHaveLength(1);
    expect(w.slackCalls).toEqual([]);
    during(w);
    finish(ok);
    await w.job().tick();
    slot(w);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      revision: 1,
      state: "published",
      threads: { state: "published" },
    });
    expect(w.slackCalls).toEqual([]);
  });

  it.each([
    "checked note",
    "exclusion note",
    "referenced fix receipt",
    "referenced fix receipt with a long excerpt",
  ] as const)(
    "verifies cited research from a %s without reusing a prior verdict",
    async (source) => {
      const { w, runs, finish } = world();
      const job = w.job();
      await job.tick();
      const venue = "https://venue.example.org/event";
      const older = "https://organizer.example.org/announcement";
      const tickets = "https://tickets.example.org/event";
      const doors = "Apertura de puertas: 20:00.";
      const excerpt = "Corrección: la función comienza a las 21:00.";
      const longReceipt =
        source === "referenced fix receipt with a long excerpt";
      const paragraph =
        "El ingreso es por la puerta principal del centro cultural. La boletería abre una hora antes de cada función. Hay un espacio para dejar bicicletas y personal para orientar a quienes visitan la sala por primera vez. La exposición del vestíbulo se puede recorrer antes de la función. Al finalizar, les pedimos que dejen libres las escaleras y salgan por la misma puerta. ";
      const olderQuote =
        source === "checked note"
          ? doors
          : longReceipt
            ? paragraph + excerpt
            : excerpt;
      const currentQuote = source === "checked note" ? excerpt : doors;
      const citedUrl = source === "checked note" ? tickets : older;
      const bareUrl = "https://notes.example.org/no-quote";
      const olderEvidence = `${older} — “${olderQuote}”${longReceipt ? "" : `; ${bareUrl}`}`;
      if (longReceipt) {
        expect(olderQuote.length).toBeGreaterThan(400);
        expect(olderEvidence.length).toBeLessThanOrEqual(500);
      }
      during(w);
      if (source === "checked note")
        finish({
          ...ok,
          reason: "Earlier unproven conclusion.",
          checked: olderEvidence,
        });
      else if (source === "exclusion note")
        finish({
          verdict: "exclude",
          reason: "Earlier unproven conclusion.",
          hermes: olderEvidence,
          hermes_field: "start time",
        });
      else {
        const receipt = {
          operation: uuid(20),
          id: flaggedId,
          field: "starts_at",
          from: "2026-11-20T23:00:00.000Z",
          to: w.catalog[0]!.startsAt,
          allOccurrences: false,
          at: w.clock.toISOString(),
          evidence: olderEvidence,
          changes: [
            {
              id: flaggedId,
              from: "2026-11-20T23:00:00.000Z",
              to: w.catalog[0]!.startsAt,
            },
          ],
        };
        const unreferenced = {
          ...receipt,
          operation: uuid(21),
          evidence: "https://notes.example.org/unreferenced — “Otro evento.”",
        };
        writeFileSync(
          join(runs[0]!.dir, "fixes.jsonl"),
          [receipt, unreferenced]
            .map((item) => JSON.stringify({ state: "applied", receipt: item }))
            .join("\n") + "\n"
        );
        finish({ verdict: "fixed", fixes: [receipt.operation] });
      }
      await job.regenerate(w.draft().id, []);
      await job.tick();
      expect(runs.map((run) => run.request.revision)).toEqual([1, 2]);
      job.s.reviewResources = async () =>
        new Map([
          [
            flaggedId,
            {
              address: null,
              observations: [],
              officialPages: [
                {
                  url: venue,
                  excerpt: "La función comienza a las 20:00.",
                  fields: ["time"],
                },
              ],
            },
          ],
        ]);
      const research = [
        { revision: 1, url: older, excerpt: olderQuote },
        { revision: 2, url: tickets, excerpt: currentQuote },
      ];
      job.s.resolveQuestions = (input, subjects) =>
        resolveReviewQuestionsWithOpenAI(
          DEFAULT_REVIEW,
          "synthetic-key",
          "test",
          input,
          subjects,
          async (_url, request) => {
            const { input: messages, text } = JSON.parse(String(request?.body));
            const payload = JSON.parse(messages[0].content[0].text);
            for (const ignored of [
              "Earlier unproven conclusion.",
              bareUrl,
              "unreferenced",
            ])
              expect(JSON.stringify(payload)).not.toContain(ignored);
            if (text.format.name === "publisher_citation_check") {
              expect(payload.claims).toMatchObject([
                {
                  id: flaggedId,
                  research,
                  proposed: { citations: [{ url: citedUrl, quote: excerpt }] },
                },
              ]);
              return modelResponse({ direct: [flaggedId], venue: [] });
            }
            expect(payload.events).toMatchObject([
              {
                id: flaggedId,
                question: ask.question,
                pages: [{ url: venue }],
                research,
              },
            ]);
            return resolverResponse([
              {
                id: flaggedId,
                field: "starts_at",
                verdict: "ok",
                reason: "The correction confirms the start.",
                citations: [{ url: citedUrl, quote: excerpt }],
              },
            ]);
          }
        );
      during(w, 20);
      finish({ ...ask, checked: `${tickets} — “${currentQuote}”` });
      await job.tick();
      const draft = w.draft();
      expect(
        draft.review?.result?.questionResolution?.fallback?.records
      ).toMatchObject([
        {
          id: flaggedId,
          question: ask.question,
          history: [{ revision: 1 }, { revision: 2 }],
          sources: [
            { url: venue },
            { url: older, quote: longReceipt ? excerpt : olderQuote },
            { url: tickets, quote: currentQuote },
          ],
          conclusion: {
            verdict: "ok",
            citations: [{ url: citedUrl, quote: excerpt }],
          },
        },
      ]);
      expect(draft.slack.ts).toBeNull();
      expect(w.broadcasts()).toEqual([]);
      slot(w);
      await job.tick();
      expect(w.draft()).toMatchObject({
        state: "published",
        threads: { state: "published" },
      });
    }
  );

  it.each([
    "answered",
    "still open",
    "retry",
    "contradicted",
    "both contradicted",
  ] as const)(
    "rechecks the original admission question after a barrio answer (%s)",
    async (outcome) => {
      const priceFlag = {
        ...question,
        field: "price",
        question: "Is general admission free?",
      };
      const { w, finish } = world(priceFlag);
      const bothWrong = outcome === "both contradicted";
      const priceWrong = outcome === "contradicted" || bothWrong;
      w.catalog[0]!.barrio = bothWrong ? "Chacarita" : "Agronomía";
      const job = w.job();
      const venue = "https://venue.example.org/performance";
      const venueQuote = "La función es en Av. San Martín 5885.";
      const tickets = "https://tickets.example.org/performance";
      const ticketQuote =
        outcome === "still open"
          ? "Entrada libre hasta las 20:00."
          : priceWrong
            ? "La entrada general cuesta $5000."
            : "La entrada general es libre y gratuita.";
      const paid = "The ticket page confirms paid admission.";
      const barrioQuestion = "Which barrio is the performance venue in?";
      job.s.reviewResources = async () =>
        new Map([
          [
            flaggedId,
            {
              address: null,
              observations: [],
              officialPages: [
                { url: venue, excerpt: venueQuote, fields: ["venue"] },
              ],
            },
          ],
        ]);
      job.s.fetchUsig = async () => Response.json({ barrio: "Agronomia" });
      let rechecks = 0;
      const scanned: string[] = [];
      job.s.resolveQuestions = (input, subjects) =>
        resolveReviewQuestionsWithOpenAI(
          DEFAULT_REVIEW,
          "synthetic",
          "test",
          input,
          subjects,
          async (_url, request) => {
            const { input: messages, text } = JSON.parse(String(request?.body));
            const payload = JSON.parse(messages[0].content[0].text);
            if (text.format.name === "publisher_citation_check") {
              return modelResponse(
                payload.claims[0].topic === "barrio"
                  ? { direct: [], venue: [flaggedId] }
                  : { direct: [flaggedId], venue: [] }
              );
            }
            const [subject] = payload.events;
            scanned.push(subject.field);
            if (subject.field === "barrio")
              return resolverResponse(
                [],
                [
                  selection(flaggedId, [{ url: venue, quote: venueQuote }], {
                    url: venue,
                    quote: venueQuote,
                    street: "Av. San Martín",
                    number: "5885",
                  }),
                ]
              );
            if (!subject.research.length) return resolverResponse([]);
            expect(subject).toMatchObject({
              question: priceFlag.question,
              research: [{ revision: 1, url: tickets, excerpt: ticketQuote }],
            });
            rechecks++;
            if (outcome === "retry" && rechecks === 1)
              throw new Error("Price verifier unavailable");
            return resolverResponse(
              outcome === "still open"
                ? []
                : [
                    {
                      id: flaggedId,
                      field: "price",
                      verdict: priceWrong ? "wrong" : "ok",
                      reason: priceWrong
                        ? paid
                        : "The ticket page confirms free admission.",
                      citations: [{ url: tickets, quote: ticketQuote }],
                    },
                  ]
            );
          }
        );
      await job.tick();
      expect(w.draft().review?.result?.questionResolution?.quick).toMatchObject(
        { resolved: [], records: [{ state: "complete" }] }
      );
      if (outcome === "contradicted") {
        const draft = w.draft();
        draft.reviewRebuilds = { day: "2026-11-18", count: 2 };
        writeFileSync(job.draftFile(draft.id), JSON.stringify(draft));
      }
      const alert = job.s.alert;
      if (bothWrong)
        job.s.alert = async (...args) =>
          args[0].startsWith("review-fix/") ? false : alert(...args);
      during(w);
      finish({
        ...ask,
        field: "barrio",
        question: barrioQuestion,
        checked: `${tickets} — “${ticketQuote}”`,
      });
      await job.tick();
      const first = w.draft().review?.result?.questionResolution;
      if (outcome === "retry") {
        expect(first?.rechecked?.records).toMatchObject([
          { state: "unavailable" },
        ]);
        expect(w.broadcasts()).toEqual([]);
        during(w, 20);
        await job.tick();
        expect(w.draft().review?.result?.questionResolution?.fallback).toEqual(
          first?.fallback
        );
      }
      const draft = w.draft();
      expect(scanned).toEqual(
        outcome === "retry"
          ? ["price", "barrio", "price", "price"]
          : ["price", "barrio", "price"]
      );
      const audit = (
        bothWrong
          ? draft.reviewHistory?.find((review) => review.revision === 1)
          : draft.review?.result
      )?.questionResolution;
      expect(audit?.fallback?.records).toMatchObject([
        {
          field: "barrio",
          conclusion: { verdict: bothWrong ? "wrong" : "ok" },
        },
      ]);
      const checked = audit?.rechecked?.records?.[0];
      expect(checked).toMatchObject({
        field: "price",
        question: priceFlag.question,
        state: "complete",
        sources: expect.arrayContaining([
          { url: tickets, label: "Investigation source", quote: ticketQuote },
        ]),
      });
      if (outcome === "still open") {
        expect(checked?.conclusion).toBeUndefined();
        expect(w.broadcasts()).toHaveLength(1);
        const text = w.broadcasts()[0]?.text;
        for (const line of [
          priceFlag.question,
          "The available sources do not confirm this for the event.",
          `<${tickets}|tickets.example.org> — “${ticketQuote}”`,
        ])
          expect(text).toContain(line);
        expect(text).not.toContain(barrioQuestion);
      } else if (bothWrong) {
        expect(checked?.conclusion).toMatchObject({
          verdict: "wrong",
          citations: [{ url: tickets, quote: ticketQuote }],
        });
        expect(draft).toMatchObject({ revision: 2, exclude: [flaggedId] });
        expect(w.slackCalls).toEqual([]);
        expect(draft.pendingReviewFixes).toHaveLength(2);
        expect(draft.pendingReviewFixes).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              event: expect.objectContaining({
                flag: expect.objectContaining({ field: "price" }),
                record: { revision: 1, stage: "rechecked" },
              }),
            }),
            expect.objectContaining({
              event: expect.objectContaining({
                flag: expect.objectContaining({ field: "barrio" }),
                record: { revision: 1, stage: "fallback" },
              }),
            }),
          ])
        );
        job.s.alert = alert;
        await job.tick();
        expect(w.draft().pendingReviewFixes).toBeUndefined();
        const fixes = w.alerts.filter((item) =>
          item.key.startsWith(`review-fix/${flaggedId}`)
        );
        expect(new Set(fixes.map((item) => item.key)).size).toBe(2);
        const official =
          "USIG lists SAN MARTIN AV. 5885 in Agronomia, not Chacarita.";
        const admission = fixes.find((item) =>
          item.text.toLowerCase().includes(paid.toLowerCase())
        )?.text;
        expect(admission).toContain(
          `<${tickets}|Investigation source> — “${ticketQuote}”`
        );
        expect(admission).not.toContain(official);
        const barrio = fixes.find((item) => item.text.includes(official))?.text;
        expect(barrio).toContain(`<${venue}|Official page> — “${venueQuote}”`);
        expect(barrio).toContain("in Agronomia");
        expect(barrio).not.toContain(paid);
      } else if (priceWrong) {
        expect(checked?.conclusion).toMatchObject({
          verdict: "wrong",
          citations: [{ url: tickets, quote: ticketQuote }],
        });
        expect(
          draft.review?.investigation?.findings?.[flaggedId]
        ).toMatchObject({ verdict: "exclude" });
        expect(w.broadcasts()).toEqual([]);
        const fix = w.alerts.find(
          (item) => item.key === `review-fix/${flaggedId}`
        )?.text;
        expect(fix).toContain("the ticket page confirms paid admission.");
        expect(fix).toContain(
          `<${tickets}|Investigation source> — “${ticketQuote}”`
        );
        expect(fix).not.toContain("USIG address lookup");
      } else {
        expect(checked?.conclusion).toMatchObject({
          verdict: "ok",
          citations: [{ url: tickets, quote: ticketQuote }],
        });
        expect(
          draft.review?.investigation?.findings?.[flaggedId]
        ).toMatchObject({ verdict: "ok" });
        expect(w.broadcasts()).toEqual([]);
        slot(w);
        await job.tick();
        expect(w.draft()).toMatchObject({
          state: "published",
          threads: { state: "published" },
        });
      }
    }
  );

  it("uses the saved answer to a reworded investigator question in a mixed decision notice", async () => {
    const { w, finish } = world();
    const other = uuid(2);
    w.verdict = (id) =>
      id === flaggedId || id === other ? { ...question, field: "time" } : OK;
    const job = w.job();
    await job.tick();
    during(w);
    const answered = {
      ...ask,
      field: "time",
      question: "Does the start on the card include the opening act?",
    };
    const unanswered = {
      ...ask,
      field: "time",
      question: "What time does the second event start?",
    };
    finish(answered);
    finish(unanswered, other);
    const url = "https://venue.example.org/corrected-program";
    const quote = "21:00: comienzo de la función con el acto de apertura.";
    const excerpt = `${quote} La información adicional de la sala queda en el registro privado.`;
    let reads = 0;
    job.s.reviewResources = async (ids) => {
      reads++;
      return new Map(
        ids.map((id) => [
          id,
          {
            address: null,
            observations: [],
            officialPages:
              id === flaggedId && reads === 1
                ? [{ url, excerpt, fields: ["time"] }]
                : [],
          },
        ])
      );
    };
    job.s.resolveQuestions = (input, subjects) =>
      resolveReviewQuestionsWithOpenAI(
        DEFAULT_REVIEW,
        "synthetic",
        "test",
        input,
        subjects,
        async (_url, request) =>
          JSON.parse(String(request?.body)).text.format.name ===
          "publisher_citation_check"
            ? modelResponse({ direct: [flaggedId], venue: [] })
            : resolverResponse([
                {
                  id: flaggedId,
                  field: "time",
                  verdict: "ok",
                  reason: "The program confirms the opening act is at 21:00.",
                  citations: [{ url, quote }],
                },
              ])
      );
    await job.tick();
    const saved = w.draft().review;
    expect(reads).toBe(1);
    expect(saved?.investigation?.findings).toMatchObject({
      [flaggedId]: { verdict: "ok" },
      [other]: unanswered,
    });
    expect(saved?.result?.questionResolution?.fallback?.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          question: answered.question,
          conclusion: expect.objectContaining({ citations: [{ url, quote }] }),
        }),
      ])
    );
    expect(w.broadcasts()).toHaveLength(1);
    const text = w.broadcasts()[0]?.text;
    expect(text).toContain(unanswered.question);
    expect(text).not.toContain(url);
    expect(text).not.toContain(answered.question);
    expect(
      w.alerts.filter((alert) => alert.key.startsWith("review-fix/"))
    ).toEqual([]);
    const file = join(w.dir, "review-fixes", `${w.draft().id}-r1.json`);
    const archive = JSON.parse(readFileSync(file, "utf8")).drafts[w.draft().id];
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(archive).toMatchObject({
      review: {
        questionResolution: {
          fallback: saved?.result?.questionResolution?.fallback,
        },
      },
      checks: {
        [flaggedId]: [{ revision: 1, finding: answered }],
        [other]: [{ revision: 1, finding: unanswered }],
      },
      questionSources: { [flaggedId]: { officialPages: [{ url, excerpt }] } },
      findings: { [flaggedId]: { verdict: "ok" }, [other]: unanswered },
    });
  });

  it.each(["publish", "reject", "slack-down"])(
    "keeps a visible thread through a silent rebuild (%s)",
    async (action) => {
      const { w, finish } = world(wrong);
      const review = w.reviewer;
      w.reviewer = async () => {
        throw new Error("Review temporarily unavailable");
      };
      await w.job().tick();
      const { ts, channel } = w.draft().slack;
      expect(ts).toBeTruthy();
      w.reviewer = review;
      during(w);
      await w.job().tick();
      finish(exclude);
      w.verdict = () => OK;
      if (action === "slack-down") w.slackFails = 100;
      await w.job().tick();
      expect(w.draft()).toMatchObject({ revision: 2, slack: { ts, channel } });
      if (action !== "slack-down")
        expect(w.replies()).toContainEqual(expect.stringMatching(/Rebuilt/));
      expect(
        w.slackCalls.filter(
          (call) => call.method === "files.completeUploadExternal"
        )
      ).toHaveLength(1);
      if (action === "reject") w.reject();
      slot(w);
      const job = w.job();
      if (action === "slack-down")
        job.s.slackReactions = async () => {
          throw new Error("Slack down");
        };
      await job.tick();
      if (action === "slack-down") {
        expect(w.draft()).toMatchObject({
          state: "previewed",
          threads: { state: "waiting" },
        });
        expect(w.ig.published).toEqual([]);
        expect(w.threads.posts).toEqual([]);
        w.at("2026-11-19", 12, 10);
        await w.job().tick();
      }
      const expected = action === "reject" ? "skipped" : "published";
      expect(w.draft()).toMatchObject({
        state: expected,
        threads: { state: expected },
      });
      if (action === "publish") {
        expect(
          w.slackCalls.filter(
            (call) =>
              call.method === "chat.postMessage" &&
              /^(Posted:|Threads: publicado)/.test(call.text!)
          )
        ).toEqual([
          expect.objectContaining({
            ts,
            channel,
            text: expect.stringContaining("Posted:"),
          }),
          expect.objectContaining({
            ts,
            channel,
            text: expect.stringContaining("Threads: publicado"),
          }),
        ]);
      }
    }
  );

  it("never delivers or saves an earlier revision after a second rebuild publishes", async () => {
    const { w, runs, finish } = world(wrong);
    const review = w.reviewer;
    w.at("2026-11-19", 11, 20);
    w.reviewer = async () => {
      throw new Error("Review temporarily unavailable");
    };
    await w.job().tick();
    w.reviewer = review;
    w.at("2026-11-19", 11, 30);
    await w.job().tick();
    w.at("2026-11-19", 11, 40);
    finish(exclude);
    w.verdict = (id) => (id === uuid(2) ? wrong : OK);
    w.slackFailPrefix = "Rebuilt:";
    w.slackFails = 20;
    await w.job().tick();
    expect(runs).toHaveLength(2);
    expect(w.draft()).toMatchObject({ revision: 2, notify: { rebuilt: true } });
    w.at("2026-11-19", 11, 55);
    finish(exclude, uuid(2));
    w.verdict = () => OK;
    w.slackFails = 0;
    slot(w);
    await w.job().tick();
    expect(
      w.replies().some((text) => text.startsWith("Rebuilt: revision 2"))
    ).toBe(false);
    expect(w.draft()).toMatchObject({ revision: 3, state: "published" });
    w.at("2026-11-19", 12, 10);
    await w.job().tick();
    expect(w.ig.published).toHaveLength(1);
  });

  it("reads the inherited veto before offering a different preview", async () => {
    const { w, finish } = world(wrong);
    const review = w.reviewer;
    w.reviewer = async () => {
      throw new Error("Review temporarily unavailable");
    };
    await w.job().tick();
    const oldTs = w.draft().slack.ts;
    w.reviewer = review;
    during(w);
    await w.job().tick();
    finish(exclude);
    w.verdict = () => OK;
    await w.job().tick();
    expect(w.draft()).toMatchObject({ revision: 2, slack: { ts: oldTs } });
    w.config.threads.auto.finde = false;
    w.reject();
    slot(w);
    const job = w.job();
    job.s.slackReactions = async (ts) => (ts === oldTs ? w.reactions : []);
    await job.tick();
    expect(w.slackPosts.filter((post) => !post.threadTs)).toHaveLength(1);
    expect(w.draft()).toMatchObject({
      state: "skipped",
      threads: { state: "skipped" },
    });
    expect(w.ig.published).toEqual([]);
  });

  it("defers an investigator rebuild while the existing vote cannot be read", async () => {
    const { w, finish } = world(wrong);
    w.config.auto.finde = false;
    await w.job().tick();
    const oldTs = w.draft().slack.ts;
    during(w);
    finish(exclude);
    w.reject();
    const job = w.job();
    job.s.slackReactions = async (ts) => {
      if (ts === oldTs) throw new Error("Slack rate limited the vote read");
      return [];
    };
    await job.tick();
    expect(w.draft()).toMatchObject({ revision: 1, slack: { ts: oldTs } });
    expect(w.slackPosts.filter((post) => !post.threadTs)).toHaveLength(1);
    job.s.slackReactions = async (ts) => (ts === oldTs ? w.reactions : []);
    slot(w);
    await job.tick();
    expect(w.draft()).toMatchObject({
      state: "skipped",
      threads: { state: "skipped" },
    });
    expect(w.threads.posts).toEqual([]);
  });

  it("queues once and lets an all-ok investigation clear only that exact preview for both channels", async () => {
    const { w, runs, finish } = world();
    await w.job().tick();
    during(w);
    await w.job().tick();
    expect(runs).toHaveLength(1);
    const saved = w.draft();
    expect(runs[0]?.request).toMatchObject({
      revision: 1,
      framesHash: saved.framesHash,
      events: [{ id: flaggedId, ...question }],
    });
    expect(runs[0]!.request.endsAt - runs[0]!.request.startsAt).toBe(
      30 * 60_000
    );
    expect(w.reviewPosts).toHaveLength(0);
    finish(ok);
    await w.job().tick();
    expect(w.slackCalls).toEqual([]);
    slot(w);
    await w.job().tick();
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      revision: 1,
      state: "published",
      threads: { state: "published" },
    });
    expect(w.threads.posts).toHaveLength(1);
    expect(w.reviewCalls).toBe(1);
    expect(w.broadcasts()).toEqual([]);
  });

  it("posts nothing after the investigator clears all flags on a preview", async () => {
    const { w, finish } = world();
    w.config.auto.finde = false;
    await w.job().tick();
    const ts = w.draft().slack.ts;
    expect(ts).toBeTruthy();
    during(w);
    finish(ok);
    await w.job().tick();
    await w.job().tick();
    expect(
      w.draft().review?.investigation?.findings?.[flaggedId]
    ).toMatchObject({ verdict: "ok" });
    expect(
      w.slackCalls.filter((call) => call.method === "chat.postMessage")
    ).toEqual([]);
  });

  it("rebuilds the card with only its confirmed start after the investigator clears an unsupported end", async () => {
    const flag = {
      verdict: "question",
      field: "ends_at",
      reason: null,
      question: "Does a source confirm the 23:30 end time?",
    } satisfies Verdict;
    const { w, runs, finish } = world(flag);
    w.config.auto.finde = false;
    const event = w.catalog[0]!;
    event.endsAt = baInstant("2026-11-20", 23, 30).toISOString();
    await w.job().tick();
    const ts = w.draft().slack.ts;
    expect(w.draft().events.find((card) => card.id === flaggedId)?.time).toBe(
      "21:00 a 23:30"
    );
    during(w);
    const url = "https://www.passline.com/eventos/synthetic-program";
    const quote = "La función comienza a las 21:00.";
    const receipt = {
      operation: uuid(22),
      id: flaggedId,
      field: "ends_at",
      from: event.endsAt,
      to: null,
      allOccurrences: false,
      at: w.clock.toISOString(),
      evidence: `${url} — “${quote}” No end time listed.`,
      changes: [{ id: flaggedId, from: event.endsAt, to: null }],
    };
    event.endsAt = null;
    writeFileSync(
      join(runs[0]!.dir, "fixes.jsonl"),
      `${JSON.stringify({ state: "applied", receipt })}\n`
    );
    finish({ verdict: "fixed", fixes: [receipt.operation] });
    w.verdict = () => OK;
    await w.job().tick();
    await w.job().tick();
    expect(w.draft()).toMatchObject({ revision: 2, catalogFixes: [receipt] });
    expect(w.draft().events.find((card) => card.id === flaggedId)?.time).toBe(
      "21:00"
    );
    const replacement = w.draft().slack.ts;
    expect(replacement).toBeTruthy();
    expect(replacement).not.toBe(ts);
    expect(w.reviewPosts).toEqual([
      {
        threadTs: replacement,
        text: `Changed: 18 mundos — Montaje anual: now shows only 21:00 (no source confirms the end time).\n<${url}|Passline> — “${quote}”`,
      },
    ]);
    expect(w.broadcasts()).toEqual([]);
  });

  it.each([
    "replacement",
    "first preview",
    "no replacement",
    "recovered replacement",
    "different quoted source",
    "matching quote after unrelated caption",
  ] as const)(
    "routes a visible correction and keeps its evidence (%s)",
    async (delivery) => {
      const { w, runs, finish } = world(wrong);
      w.config.auto.finde = delivery === "first preview";
      const job = w.job();
      await job.tick();
      const ts = w.draft().slack.ts;
      expect(Boolean(ts)).toBe(delivery !== "first preview");
      during(w);
      const summary = "Un montaje de teatro físico.";
      w.catalog[0]!.summary = summary;
      const url = "https://venue.example/program";
      const checked = `${url} — “${summary}”`;
      const evidence =
        delivery === "replacement"
          ? "Retained flyer, second slide."
          : delivery === "different quoted source"
            ? "https://flyer.example/post"
            : url;
      const receipt = {
        operation: uuid(21),
        id: flaggedId,
        field: "description_summary_es",
        from: "Entrenamiento canino.",
        to: summary,
        allOccurrences: false,
        at: w.clock.toISOString(),
        evidence,
        changes: [
          { id: flaggedId, from: "Entrenamiento canino.", to: summary },
        ],
      };
      writeFileSync(
        join(runs[0]!.dir, "fixes.jsonl"),
        `${JSON.stringify({ state: "applied", receipt })}\n`
      );
      const observations =
        delivery === "matching quote after unrelated caption"
          ? [
              {
                postUrl: "https://www.instagram.com/p/synthetic-program/",
                caption: "Puertas a las 19",
                publishedAt: null,
                excerpts: [],
              },
            ]
          : [];
      if (evidence === url)
        writeFileSync(
          join(runs[0]!.dir, "evidence.json"),
          JSON.stringify({
            events: [
              {
                id: flaggedId,
                source: {
                  address: null,
                  observations,
                  officialPages: [
                    { url, fields: ["summary"], excerpt: summary },
                  ],
                },
              },
            ],
          })
        );
      finish({
        verdict: "fixed",
        fixes: [receipt.operation],
        ...(evidence === url ? {} : { checked }),
      });
      w.verdict = () => OK;
      if (delivery === "no replacement") w.config.auto.finde = true;
      if (delivery === "first preview") {
        const review = w.reviewer;
        w.reviewer = async (input) => {
          w.config.auto.finde = false;
          return review(input);
        };
      }
      const shareTs = job.s.slackShareTs;
      if (delivery === "recovered replacement")
        job.s.slackShareTs = async () => null;
      await job.tick();
      if (delivery === "recovered replacement") {
        expect(w.draft().slack.pending?.revision).toBe(2);
        expect(w.reviewPosts).toEqual([]);
        job.s.slackShareTs = shareTs;
      }
      await job.tick();
      await job.tick();
      expect(w.draft()).toMatchObject({ revision: 2, catalogFixes: [receipt] });
      expect(
        w.draft().events.find((event) => event.id === flaggedId)?.description
      ).toBe(summary);
      const target = w.draft().slack.ts;
      expect(target).toBeTruthy();
      expect(target === ts).toBe(delivery === "no replacement");
      expect(w.reviewPosts).toEqual([
        {
          threadTs: target,
          text: `Changed: 18 mundos — Montaje anual: now shows “${summary}” (the source supports the corrected Spanish summary).\n<${url}|venue.example> — “${summary}”`,
        },
      ]);
      expect(w.broadcasts()).toEqual([]);
    }
  );

  it.each([
    "earlier thread",
    "replacement preview",
    "removed card",
    "reversed correction",
  ] as const)(
    "checks a pending correction against the final card after two rebuilds (%s)",
    async (outcome) => {
      const { w, runs, finish } = world(wrong);
      const job = w.job();
      const review = w.reviewer;
      w.reviewer = async () => {
        throw new Error("Review temporarily unavailable");
      };
      await job.tick();
      const original = w.draft().slack.ts;
      expect(original).toBeTruthy();
      w.reviewer = review;
      during(w, 10);
      await job.tick();
      during(w);
      const other = uuid(2);
      const card = w.catalog[0]!;
      const from = card.summary;
      const summary = "Un montaje de teatro físico.";
      const url = "https://venue.example/program";
      const receipt = {
        operation: uuid(21),
        id: flaggedId,
        field: "description_summary_es",
        from,
        to: summary,
        allOccurrences: false,
        at: w.clock.toISOString(),
        evidence: `${url} — “${summary}”`,
        changes: [{ id: flaggedId, from, to: summary }],
      };
      writeFileSync(
        join(runs[0]!.dir, "fixes.jsonl"),
        `${JSON.stringify({ state: "applied", receipt })}\n`
      );
      card.summary = summary;
      finish({ verdict: "fixed", fixes: [receipt.operation] });
      w.verdict = (id) => (id === other ? wrong : OK);
      during(w, 16);
      await job.tick();
      expect(runs).toHaveLength(2);
      expect(w.draft()).toMatchObject({
        revision: 2,
        slack: { ts: original, revision: 1 },
      });
      expect(
        w.draft().events.find((event) => event.id === flaggedId)?.description
      ).toBe(summary);
      expect(w.reviewPosts).toEqual([]);

      during(w, 20);
      finish(exclude, other);
      w.verdict = () => OK;
      if (outcome === "removed card")
        w.catalog = w.catalog.filter((event) => event.id !== flaggedId);
      if (outcome === "reversed correction") card.summary = from;
      if (outcome === "replacement preview")
        w.reviewer = async (input) => {
          w.config.auto.finde = false;
          return review(input);
        };
      await job.tick();
      await job.tick();
      const final = w.draft();
      expect(final).toMatchObject({ revision: 3, exclude: [other] });
      const finalCard = final.events.find((event) => event.id === flaggedId);
      if (outcome === "removed card" || outcome === "reversed correction") {
        expect(finalCard?.description).toBe(
          outcome === "removed card" ? undefined : from
        );
        expect(w.reviewPosts).toEqual([]);
      } else {
        expect(finalCard?.description).toBe(summary);
        expect(final.slack.revision).toBe(
          outcome === "replacement preview" ? 3 : 1
        );
        expect(w.reviewPosts).toEqual([
          {
            threadTs: final.slack.ts,
            text: `Changed: 18 mundos — Montaje anual: now shows “${summary}” (the source supports the corrected Spanish summary).\n<${url}|venue.example> — “${summary}”`,
          },
        ]);
      }
    }
  );

  it("keeps the verified 18 mundos performance after a catalog fix, rebuilds, and reviews the new card", async () => {
    const { w, runs, finish } = world(wrong);
    await w.job().tick();
    during(w);
    const summary = "Un montaje de teatro físico.";
    w.catalog[0]!.summary = summary;
    const receipt = {
      operation: uuid(20),
      id: flaggedId,
      field: "description_summary_es",
      from: "Entrenamiento canino.",
      to: summary,
      allOccurrences: true,
      at: w.clock.toISOString(),
      evidence: "Flyer: teatro físico.",
      changes: [{ id: flaggedId, from: "Entrenamiento canino.", to: summary }],
    };
    writeFileSync(
      join(runs[0]!.dir, "fixes.jsonl"),
      `${JSON.stringify({ state: "applied", receipt })}\n`
    );
    w.verdict = () => OK;
    finish({ verdict: "fixed", fixes: [receipt.operation] });
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      revision: 2,
      catalogFixes: [receipt],
      exclude: [],
      reviewRebuilds: { count: 1 },
    });
    expect(
      w.draft().events.find((event) => event.id === flaggedId)?.description
    ).toBe(summary);
    expect(w.reviewCalls).toBe(2);
    expect(w.slackCalls).toEqual([]);
    slot(w);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "published",
      threads: { state: "published" },
    });
  });

  it.each([
    "before findings",
    "while investigating",
    "as findings are saved",
  ] as const)(
    "Threads-only approval %s still routes a confirmed Instagram fix to Hermes",
    async (approval) => {
      const { w, runs, finish } = world(wrong);
      w.config.threads.auto.finde = false;
      const late = approval === "as findings are saved";
      w.at("2026-11-19", 11, 35);
      await w.job().tick();
      const original = w.draft();
      expect(original.slack.previews).toEqual([
        expect.objectContaining({ instagram: false, threads: true }),
      ]);
      if (!late) w.approve();
      if (approval === "while investigating") {
        w.at("2026-11-19", 11, 45);
        await w.job().tick();
        expect(w.draft().review?.investigation?.findings).toBeUndefined();
      }
      w.at("2026-11-19", 11, 50);
      const name = "Montaje de teatro físico";
      const receipt = {
        operation: uuid(20),
        id: flaggedId,
        field: "name",
        from: w.catalog[0]!.name,
        to: name,
        allOccurrences: true,
        at: w.clock.toISOString(),
        evidence: "Flyer: Montaje de teatro físico.",
        changes: [{ id: flaggedId, from: w.catalog[0]!.name, to: name }],
      };
      w.catalog[0]!.name = name;
      w.verdict = () => OK;
      writeFileSync(
        join(runs[0]!.dir, "fixes.jsonl"),
        `${JSON.stringify({ state: "applied", receipt })}\n`
      );
      finish({ verdict: "fixed", fixes: [receipt.operation] });
      const job = w.job();
      if (late) {
        const read = job.s.slackReactions;
        job.s.slackReactions = async (...args) => {
          if (w.draft().review?.investigation?.findings) w.approve();
          return read(...args);
        };
      }
      await job.tick();
      const message = w.alerts.find(
        (item) => item.key === `review-fix/${flaggedId}`
      )?.text;
      expect
        .soft(message?.split("\n")[0])
        .toMatch(/^⚠️ \*Title on .* needs a new render\*/u);
      expect(message).toContain("Rebuild before publishing.");
      expect(w.reviewPosts).toEqual([]);
      expect(w.draft()).toMatchObject({
        revision: 1,
        threads: { text: original.threads!.text },
      });

      slot(w);
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        revision: 1,
        state: "previewed",
        threads: { state: "published", text: original.threads!.text },
      });
      expect(w.ig.published).toEqual([]);

      w.at("2026-11-19", 12, 10);
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        revision: 2,
        state: "published",
        catalogFixes: [receipt],
        threads: {
          revision: 1,
          state: "published",
          text: original.threads!.text,
          threadTs: original.slack.ts,
        },
      });
      expect(
        w.draft().events.find((event) => event.id === flaggedId)?.title
      ).toBe(name);
      expect(w.threads.posts).toHaveLength(1);
      expect(
        w.slackCalls.filter(
          (call) => call.method === "files.completeUploadExternal"
        )
      ).toHaveLength(1);
    }
  );

  it("drops an undelivered render request once a replacement revision has been reviewed", async () => {
    const { w, runs, finish } = world(wrong);
    w.config.threads.auto.finde = false;
    w.at("2026-11-19", 11, 35);
    await w.job().tick();
    w.approve();
    w.at("2026-11-19", 11, 50);
    const receipt = {
      operation: uuid(20),
      id: flaggedId,
      field: "name",
      from: w.catalog[0]!.name,
      to: "Correct title",
      allOccurrences: false,
      at: w.clock.toISOString(),
      evidence: "The venue confirms the title.",
      changes: [
        { id: flaggedId, from: w.catalog[0]!.name, to: "Correct title" },
      ],
    };
    writeFileSync(
      join(runs[0]!.dir, "fixes.jsonl"),
      `${JSON.stringify({ state: "applied", receipt })}\n`
    );
    w.catalog[0]!.name = receipt.to;
    w.verdict = () => OK;
    finish({ verdict: "fixed", fixes: [receipt.operation] });
    const job = w.job(),
      alert = job.s.alert;
    const key = `review-fix/${flaggedId}`;
    job.s.alert = async (...args) => (args[0] === key ? false : alert(...args));
    await job.tick();
    expect(w.draft().pendingReviewFixes).toMatchObject([{ key }]);
    slot(w);
    await job.tick();
    job.s.alert = alert;
    w.at("2026-11-19", 12, 10);
    await job.tick();
    expect(w.draft()).toMatchObject({
      revision: 2,
      review: { result: { revision: 2, post: OK } },
    });
    expect(w.draft().pendingReviewFixes).toBeUndefined();
    expect(w.alerts).not.toContainEqual(expect.objectContaining({ key }));
  });

  it("Instagram-only approval does not silence a confirmed error on automatic Threads", async () => {
    const { w, finish } = world(wrong);
    w.config.auto.finde = false;
    await w.job().tick();
    expect(w.draft().slack.previews).toEqual([
      expect.objectContaining({ instagram: true, threads: false }),
    ]);
    w.approve();
    during(w);
    finish(exclude);
    await w.job().tick();
    expect(w.alerts).toContainEqual(
      expect.objectContaining({
        key: `review-fix/${flaggedId}`,
        text: expect.stringContaining(exclude.reason),
      })
    );
    slot(w);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      revision: 1,
      state: "published",
      threads: { state: "waiting" },
    });
    expect(w.threads.posts).toEqual([]);
  });

  it.each([false, true])(
    "excludes a settled event and applies the minimum (below minimum: %s)",
    async (tooFew) => {
      const { w, finish } = world(wrong);
      if (tooFew) w.catalog = w.catalog.slice(0, 4);
      await w.job().tick();
      during(w);
      finish(exclude);
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        revision: 2,
        exclude: [flaggedId],
        state: tooFew ? "skipped" : "previewed",
      });
      expect(w.draft().events.some((event) => event.id === flaggedId)).toBe(
        false
      );
    }
  );

  it("excludes a confirmed wrong venue, alerts Hermes, and publishes the re-reviewed preview without asking Hanif", async () => {
    const { w, finish } = world({
      ...wrong,
      field: "venue",
      reason: "The organizer lists a different venue.",
    });
    await w.job().tick();
    during(w);
    const reason = "The card gives the wrong venue.";
    const hermes = "Correct the venue on the catalog row.";
    const correction = "https://venue.example/18-mundos-correction";
    const checked = `The venue posted a correction to its announcement: ${correction}`;
    finish({
      verdict: "exclude",
      reason,
      hermes,
      hermes_field: "venue",
      checked,
    });
    const job = w.job();
    const alert = job.s.alert;
    job.s.alert = async (...args) =>
      args[0].startsWith("review-fix/") ? false : alert(...args);
    await job.tick();
    expect(w.draft()).toMatchObject({
      revision: 2,
      exclude: [flaggedId],
      pendingReviewFixes: [
        { event: { recorded: { revision: 1, finding: { reason, checked } } } },
      ],
    });
    expect(w.reviewCalls).toBe(2);
    expect(w.slackCalls).toEqual([]);
    await w.job().tick();
    const fix = w.alerts.find(
      (alert) => alert.key === `review-fix/${flaggedId}`
    );
    expect(fix?.text).toContain(hermes);
    expect(fix?.text).toContain(`<${correction}|Investigation source>`);
    expect(fix?.text).not.toContain("Checked (r1)");
    slot(w);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      state: "published",
      threads: { state: "published" },
    });
    expect(w.broadcasts()).toEqual([]);
  });

  it("keeps earlier findings in private details, not the fix alert after rebuilding", async () => {
    const { w, finish } = world(wrong);
    const job = w.job();
    await job.tick();
    during(w);
    const priorUrl = "https://venue.example/previous-announcement";
    finish({
      verdict: "exclude",
      reason: "The first announcement gives a different venue.",
      hermes: `Check the organizer’s first correction: ${priorUrl}`,
      hermes_field: "venue",
    });
    // Regenerate before consuming r1; leave its on-time finding in the recorded research.
    await job.regenerate(w.draft().id, []);
    await job.tick();

    during(w, 20);
    const currentUrl = "https://venue.example/correction";
    finish({
      verdict: "exclude",
      reason: `The venue moved the performance: ${currentUrl}`,
      hermes: "Correct the catalog venue.",
      hermes_field: "venue",
    });
    await job.tick();
    expect(w.draft()).toMatchObject({ revision: 3, exclude: [flaggedId] });
    expect(w.slackCalls).toEqual([]);
    const fix = w.alerts.find(
      (alert) => alert.key === `review-fix/${flaggedId}`
    );
    expect(fix?.text.split("\n")[0]).toMatch(/^⚠️ \*Venue on /u);
    expect(fix?.text).toContain("Correct the catalog venue.");
    expect(fix?.text).toContain(
      "The venue moved the performance. Correct the catalog venue."
    );
    expect(fix?.text).toContain(`<${currentUrl}|Investigation source>`);
    expect(fix?.text).not.toContain(priorUrl);
    expect(fix?.text).not.toContain("Checked (r");
    const detailsFile = fix!.text.split("\n").at(-1)!.slice(1, -1);
    expect(
      JSON.parse(readFileSync(detailsFile, "utf8")).drafts[w.draft().id]
    ).toMatchObject({
      draftId: w.draft().id,
      revision: 2,
      currentRevision: 3,
      eventId: flaggedId,
      excluded: true,
      checks: [
        { revision: 1, finding: { hermes: expect.stringContaining(priorUrl) } },
        {
          revision: 2,
          finding: { reason: expect.stringContaining(currentUrl) },
        },
      ],
    });
  });

  it.each(["fixed", "exclude"] as const)(
    "routes a %s finding to Hermes when the rebuild budget is exhausted",
    async (verdict) => {
      const { w, runs, finish } = world(wrong);
      await w.job().tick();
      const draft = w.draft();
      draft.reviewRebuilds = { day: "2026-11-18", count: 2 };
      writeFileSync(w.job().draftFile(draft.id), JSON.stringify(draft));
      during(w);
      if (verdict === "fixed") {
        const receipt = {
          operation: uuid(20),
          id: flaggedId,
          field: "description_summary_es",
          from: "Entrenamiento canino.",
          to: "Un montaje de teatro físico.",
          allOccurrences: true,
          at: w.clock.toISOString(),
          evidence: "Flyer: teatro físico.",
          changes: [
            {
              id: flaggedId,
              from: "Entrenamiento canino.",
              to: "Un montaje de teatro físico.",
            },
          ],
        };
        writeFileSync(
          join(runs[0]!.dir, "fixes.jsonl"),
          `${JSON.stringify({ state: "applied", receipt })}\n`
        );
        finish({ verdict, fixes: [receipt.operation] });
      } else finish(exclude);
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        revision: 1,
        state: "previewed",
        review: { investigation: { findings: { [flaggedId]: { verdict } } } },
      });
      expect(w.alerts).toContainEqual(
        expect.objectContaining({
          key: `review-fix/${flaggedId}`,
          text: expect.stringContaining(
            verdict === "fixed" ? "needs a new render" : "looks wrong"
          ),
        })
      );
      expect(w.slackCalls).toEqual([]);
    }
  );

  it.each([false, true])(
    "broadcasts one Slack question even with a separate Hermes fix (Hermes fix: %s)",
    async (needsFix) => {
      const { w, finish } = world();
      await w.job().tick();
      during(w);
      const hermes = "The ticket link on the catalog row needs correcting.";
      finish(
        needsFix
          ? { ...ask, field: "time", hermes, hermes_field: "ticket_url" }
          : ask
      );
      await w.job().tick();
      slot(w);
      await w.job().tick();
      expect(w.broadcasts()).toEqual([
        {
          method: "chat.postMessage",
          channel: w.config.slack.channel,
          ts: w.draft().slack.ts,
          reply_broadcast: true,
          text: `18 mundos — Montaje anual: ${needsFix ? "The card says “21:00”. " : ""}${ask.question} No public sources are linked. ✅ approves the carousel and the Threads post as shown; ❌ skips both.\n<https://baeventos.com/events/${flaggedId}|BA Eventos event>`,
        },
      ]);
      expect(w.reviewPosts).toHaveLength(1);
      const fix = w.alerts.find(
        (alert) => alert.key === `review-fix/${flaggedId}`
      )?.text;
      if (needsFix) {
        expect(fix?.split("\n")[0]).toMatch(/^⚠️ \*Ticket link on /u);
        expect(fix).toContain(hermes);
      } else expect(fix).toBeUndefined();
      expect(w.draft().state).toBe("previewed");
      expect(w.threads.posts).toHaveLength(0);
      w.approve();
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        revision: 1,
        state: "published",
        threads: { state: "published" },
      });
    }
  );

  it("does not guess the field of a saved repair or post a legacy Spanish exclusion in a mixed decision reply", async () => {
    const { w, finish } = world(wrong);
    const questionId = uuid(2);
    w.verdict = (id) =>
      id === flaggedId ? wrong : id === questionId ? question : OK;
    const job = w.job();
    await job.tick();
    during(w);
    const url = "https://venue.example/correction";
    const quote = "El evento cambió de sede.";
    finish(
      {
        verdict: "exclude",
        reason: quote,
        hermes: "Corrige la sede.",
        checked: `${url} — “${quote}”`,
      },
      flaggedId,
      w.clock.getTime(),
      false
    );
    finish(ask, questionId);
    await job.tick();
    const reply = w.broadcasts()[0]?.text;
    expect(reply).toContain(ask.question);
    expect(reply).not.toContain(url);
    expect(reply).not.toContain(quote);
    const alert = w.alerts.find(
      (item) => item.key === `review-fix/${flaggedId}`
    )?.text;
    expect(alert?.split("\n")[0]).toMatch(/^⚠️ \*Catalog correction on /u);
    expect(alert).toContain(`<${url}|Investigation source> — “${quote}”`);
    expect(alert).not.toContain("Corrige la sede.");
  });

  it.each([undefined, "The initial announcement did not list the new venue."])(
    "keeps the excluded event’s correction out of a mixed decision reply (checked: %s)",
    async (checked) => {
      const { w, runs, finish } = world(wrong);
      const questionId = uuid(2);
      w.verdict = (id) =>
        id === flaggedId ? wrong : id === questionId ? question : OK;
      await w.job().tick();
      expect(runs[0]?.request.events.map((event) => event.id)).toEqual(
        expect.arrayContaining([flaggedId, questionId])
      );
      during(w);
      const url = "https://venue.example/current-correction";
      const reason = "The venue moved the performance.";
      finish({
        verdict: "exclude",
        reason,
        hermes: `Correct the catalog venue per ${url}`,
        hermes_field: "venue",
        ...(checked !== undefined ? { checked } : {}),
      });
      finish(ask, questionId);
      await w.job().tick();

      expect(w.broadcasts()).toHaveLength(1);
      const decision = w.broadcasts()[0]?.text;
      expect(decision).toContain(ask.question);
      expect(decision).not.toContain(reason);
      expect(decision).not.toContain(url);
      expect(
        w.alerts.find((item) => item.key === `review-fix/${flaggedId}`)?.text
      ).toContain(`<${url}|Investigation source>`);
      if (checked) expect(decision).not.toContain(checked);
    }
  );

  it.each(["not sent", "ack lost"] as const)(
    "recovers the first ordinary investigation reply part when %s",
    async (failure) => {
      const { w, finish } = world();
      w.config.auto.finde = false;
      const ids = [flaggedId, uuid(4)];
      w.verdict = (id) => (ids.includes(id) ? question : OK);
      await w.job().tick();
      const draft = w.draft();
      const job = w.job();
      draft.decisionBroadcastAttempted = true; // An earlier revision already asked Hanif.
      writeFileSync(job.draftFile(draft.id), JSON.stringify(draft));
      during(w);
      for (const id of ids) finish(ask, id);
      const links = ids.map(
        (_, i) => `https://www.instagram.com/p/${i}${"s".repeat(1950)}/`
      );
      job.s.reviewResources = async () =>
        new Map(
          ids.map((id, i) => [
            id,
            {
              address: null,
              officialPages: [],
              observations: [
                {
                  postUrl: links[i]!,
                  caption: "Función de teatro físico.",
                  publishedAt: null,
                  excerpts: [],
                },
              ],
            },
          ])
        );
      const receipts = new Map<string, string>();
      job.s.slackReviewReceipt = async (_channel, _thread, receipt) =>
        receipts.get(receipt.id) ?? null;
      const post = job.s.slackPost;
      let interrupted = false;
      job.s.slackPost = async (...args) => {
        const receipt = args[4];
        const interrupt = !interrupted && args[0].includes(links[0]!);
        if (interrupt) {
          interrupted = true;
          expect(receipt).toBeDefined();
          expect(w.draft().pendingReviewReplies?.[0]).toMatchObject({
            inFlight: receipt,
            parts: [args[0], expect.stringContaining(links[1]!)],
          });
          if (failure === "not sent")
            throw new Error("Stopped before the first post reached Slack");
        }
        const response = (await post(...args)) as { ts: string };
        if (receipt) receipts.set(receipt.id, response.ts);
        if (interrupt)
          throw new Error("Posted but lost the first acknowledgement");
        return response;
      };
      await job.tick();
      expect(w.draft().pendingReviewReplies).toHaveLength(1);
      const before = w.draft().review;
      expect(before?.investigation?.findings).toMatchObject({
        [flaggedId]: ask,
      });
      expect(before?.result?.questionResolution?.fallback).toMatchObject({
        resolved: [],
        records: ids.map((id, i) => ({
          id,
          question: ask.question,
          state: "complete",
          sources: [{ url: links[i] }],
        })),
      });
      await job.tick();
      expect(w.draft().pendingReviewReplies).toEqual([]);
      expect(w.draft().review?.result?.questionResolution?.fallback).toEqual(
        before?.result?.questionResolution?.fallback
      );
      expect(w.draft().review?.investigation?.findings).toEqual(
        before?.investigation?.findings
      );
      const posts = w.reviewPosts;
      expect(posts).toHaveLength(2);
      expect(posts[0]?.text).toContain(ask.question);
      expect(posts.map((post) => post.text.split(":")[0])).toEqual([
        "18 mundos — Montaje anual",
        "Evento 4",
      ]);
      for (const link of links)
        expect(
          posts.filter((post) => post.text.includes(`<${link}|`))
        ).toHaveLength(1);
      expect(w.broadcasts()).toEqual([]);
    }
  );

  it.each(["missing", "unreadable"] as const)(
    "delivers a new thread report even when the old notice is %s",
    async (oldNotice) => {
      const { w, finish } = world();
      w.config.auto.finde = false;
      w.config.slack.channel = "C_TEST_APPROVALS";
      const job = w.job();
      const ids = [flaggedId, uuid(4)];
      w.verdict = (id) => (ids.includes(id) ? question : OK);
      const links = ids.map(
        (_, i) => `https://www.instagram.com/p/${i}${"s".repeat(1950)}/`
      );
      job.s.reviewResources = async () =>
        new Map(
          ids.map((id, i) => [
            id,
            {
              address: null,
              officialPages: [],
              observations: [
                {
                  postUrl: links[i]!,
                  caption: "Función de teatro físico.",
                  publishedAt: null,
                  excerpts: [],
                },
              ],
            },
          ])
        );
      const post = job.s.slackPost;
      let notices = 0;
      job.s.slackPost = async (...args) => {
        if (!args[1] && args[0].includes(links[0]!)) {
          notices++;
          expect(w.draft().pendingReviewReplies?.[0]).toMatchObject({
            firstDecision: {
              text: args[0],
              receipt: args[4],
              broadcast: false,
            },
            parts: [expect.stringContaining(links[1]!)],
          });
          throw new Error("Stopped before the notice reached Slack");
        }
        return post(...args);
      };
      job.s.slackReviewReceipt = async () => {
        if (oldNotice === "unreadable")
          throw new Error("The Slack history read failed");
        return null;
      };

      await job.tick();
      during(w);
      for (const id of ids) finish(ask, id);
      await job.tick();
      const draft = w.draft();
      expect(draft).toMatchObject({
        decisionBroadcastAttempted: true,
        pendingReviewReplies: [
          {
            channel: "C0CG3EGKKP1",
            threadTs: null,
            firstDecision: {
              text: expect.stringContaining(ask.question),
              receipt: expect.any(Object),
            },
          },
        ],
      });
      await job.regenerate(draft.id, []);
      const revised = w.draft();
      expect(revised.slack.ts).toBeTruthy();
      expect(revised.slack.ts).not.toBe(draft.slack.ts);
      await job.tick();
      during(w, 20);
      for (const id of ids) finish(ask, id);
      await job.tick();

      const posts = w.slackCalls.filter(
        (call) =>
          call.ts === revised.slack.ts && call.text?.includes("✅ approves")
      );
      expect(posts.map((post) => post.text?.split(":")[0])).toEqual([
        "18 mundos — Montaje anual",
        "Evento 4",
      ]);
      for (const link of links)
        expect(
          posts.filter((post) => post.text?.includes(`<${link}|`))
        ).toHaveLength(1);
      expect(w.draft().pendingReviewReplies).toEqual(
        draft.pendingReviewReplies
      );
      expect(notices).toBe(1);
      expect(w.broadcasts()).toEqual([]);
    }
  );

  it("keeps a later part of the same thread behind an uncertain send", async () => {
    const { w } = world();
    w.config.auto.finde = false;
    const job = w.job();
    await job.tick();
    const draft = w.draft();
    const destination = {
      channel: w.config.slack.channel,
      threadTs: draft.slack.ts,
    };
    const older = "Review: primera parte";
    const newer = "Review: segunda parte";
    const sentTo = (ts: string | null) =>
      w.slackCalls
        .filter((call) => call.ts === ts && call.text?.startsWith("Review:"))
        .map((call) => call.text);
    draft.pendingReviewReplies = [
      {
        ...destination,
        parts: [older],
        inFlight: { id: uuid(30), since: w.clock.getTime() },
      },
      { ...destination, parts: [newer] },
      { ...destination, threadTs: "99.0", parts: ["Review: otro hilo"] },
    ];
    writeFileSync(job.draftFile(draft.id), JSON.stringify(draft));
    job.s.slackReviewReceipt = async () => {
      throw new Error("Could not confirm the first send");
    };
    await job.tick();
    expect(sentTo(destination.threadTs)).toEqual([]);
    expect(sentTo("99.0")).toEqual(["Review: otro hilo"]);

    job.s.slackReviewReceipt = async () => null;
    await job.tick();
    expect(sentTo(destination.threadTs)).toEqual([older, newer]);
    expect(w.draft().pendingReviewReplies).toEqual([]);
  });

  it("keeps the verified barrio private without releasing the separate summary error", async () => {
    const { w, finish } = world(wrong);
    w.config.auto.finde = false; // Keep a preview where the publisher can report the outcome.
    await w.job().tick();
    during(w);
    finish({
      ...ask,
      field: "barrio",
      question: "Which barrio should we show for the venue?",
    });
    const job = w.job();
    const postUrl = "https://www.instagram.com/p/venue-with-address/";
    job.s.reviewResources = async () =>
      new Map([
        [
          flaggedId,
          {
            address: null,
            observations: [
              {
                postUrl,
                caption: "Av. San Martín 5885",
                publishedAt: null,
                excerpts: [
                  {
                    fields: ["description"],
                    excerpt: "Una performance teatral.",
                  },
                ],
              },
            ],
            officialPages: [],
          },
        ],
      ]);
    job.s.fetchUsig = async (url) => {
      expect(String(url)).toContain("SAN%20MARTIN%20AV.&altura=5885");
      return Response.json({ barrio: "Agronomia" });
    };
    const quote = "Av. San Martín 5885";
    job.s.resolveQuestions = (input, questions) =>
      resolveReviewQuestionsWithOpenAI(
        DEFAULT_REVIEW,
        "synthetic",
        "test",
        input,
        questions,
        async (_url, options) => {
          const body = JSON.parse(String(options?.body));
          if (body.text.format.name === "publisher_citation_check")
            return modelResponse({ direct: [], venue: [flaggedId] });
          expect(
            JSON.parse(body.input[0].content[0].text).events[0]
          ).toMatchObject({
            question: "Which barrio should we show for the venue?",
            field: "barrio",
          });
          return resolverResponse(
            [],
            [
              selection(flaggedId, [{ url: postUrl, quote }], {
                url: postUrl,
                quote,
                street: "Av. San Martín",
                number: "5885",
              }),
            ]
          );
        }
      );
    await job.tick();
    const draft = w.draft();
    expect(draft.review?.result?.events).toContainEqual({
      id: flaggedId,
      ...wrong,
    });
    expect(
      draft.review?.result?.questionResolution?.fallback?.records
    ).toMatchObject([
      {
        field: "barrio",
        question: "Which barrio should we show for the venue?",
        state: "complete",
        conclusion: {
          field: "barrio",
          reason: expect.stringContaining("Agronomia"),
        },
      },
    ]);
    expect(draft.review?.investigation?.findings?.[flaggedId]?.verdict).toBe(
      "ask"
    ); // The original flag is not cleared.
    expect(w.reviewPosts).toEqual([]);
    expect(
      w.alerts.find((alert) => alert.key === `review-fix/${flaggedId}`)?.text
    ).toContain(wrong.reason);
    expect(w.broadcasts()).toEqual([]);
    expect(w.ig.published).toEqual([]);
    expect(w.threads.posts).toEqual([]);
  });

  it("keeps the quick price contradiction in the repair alert and reports the barrio separately", async () => {
    const priceFlag = {
      ...question,
      field: "price",
      question: "Is general admission free?",
    };
    const { w, finish, runs } = world(priceFlag);
    w.config.auto.finde = false;
    w.catalog[0]!.barrio = "Agronomía";
    const job = w.job();
    const tickets = "https://tickets.example.org/paid-performance";
    const price = "La entrada general cuesta $5000.";
    const priceReason = "The ticket page contradicts free admission.";
    const venue = "https://venue.example.org/performance-address";
    const address = "Av. San Martín 5885";
    let reads = 0;
    job.s.reviewResources = async () =>
      new Map([
        [
          flaggedId,
          {
            address: null,
            observations: [],
            officialPages: [
              ++reads === 1
                ? { url: tickets, excerpt: price, fields: ["price"] }
                : { url: venue, excerpt: address, fields: ["venue"] },
            ],
          },
        ],
      ]);
    job.s.fetchUsig = async () => Response.json({ barrio: "Agronomia" });
    job.s.resolveQuestions = (input, subjects) =>
      resolveReviewQuestionsWithOpenAI(
        DEFAULT_REVIEW,
        "synthetic",
        "test",
        input,
        subjects,
        async (_url, request) => {
          const { input: messages, text } = JSON.parse(String(request?.body));
          const payload = JSON.parse(messages[0].content[0].text);
          if (text.format.name === "publisher_citation_check")
            return modelResponse({ direct: [flaggedId], venue: [flaggedId] });
          return payload.events[0].field === "price"
            ? resolverResponse([
                {
                  id: flaggedId,
                  field: "price",
                  verdict: "wrong",
                  reason: priceReason,
                  citations: [{ url: tickets, quote: price }],
                },
              ])
            : resolverResponse(
                [],
                [
                  selection(flaggedId, [{ url: venue, quote: address }], {
                    url: venue,
                    quote: address,
                    street: "Av. San Martín",
                    number: "5885",
                  }),
                ]
              );
        }
      );
    await job.tick();
    expect(runs[0]?.request.events).toMatchObject([
      { id: flaggedId, field: "price", verdict: "wrong", reason: priceReason },
    ]);
    const alert = job.s.alert;
    job.s.alert = async (...args) =>
      args[0] === `review-fix/${flaggedId}` ? false : alert(...args);
    during(w);
    const barrioQuestion = "Which barrio is the performance venue in?";
    finish({ ...ask, field: "barrio", question: barrioQuestion });
    await job.tick();
    const draft = w.draft();
    expect(draft.pendingReviewFixes?.map((fix) => fix.event?.record)).toEqual([
      { revision: 1, stage: "quick" },
    ]);
    expect(
      draft.review?.result?.questionResolution?.quick?.records
    ).toMatchObject([
      { field: "price", conclusion: { verdict: "wrong", reason: priceReason } },
    ]);
    expect(
      draft.review?.result?.questionResolution?.fallback?.records
    ).toMatchObject([{ field: "barrio", conclusion: { verdict: "ok" } }]);
    expect(draft.review?.investigation?.findings?.[flaggedId]).toMatchObject({
      verdict: "ask",
    });
    expect(w.reviewPosts).toEqual([]);
    expect(w.broadcasts()).toEqual([]);
    job.s.alert = alert;
    await job.tick();
    expect(reads).toBe(2);
    const fix = w.alerts.find(
      (item) => item.key === `review-fix/${flaggedId}`
    )?.text;
    expect(fix?.toLowerCase()).toContain(priceReason.toLowerCase());
    expect(fix).toContain(`<${tickets}|Official page> — “${price}”`);
    for (const unrelated of [venue, address, "Agronomia"])
      expect(fix).not.toContain(unrelated);
  });

  it.each(["legacy notification", "approval", "rejection", "cutoff"] as const)(
    "does not broadcast finished findings after %s",
    async (blocker) => {
      const { w, finish } = world();
      w.config.auto.finde = false; // Keep the preview visible while the investigator works.
      await w.job().tick();
      during(w);
      finish(ask);
      const draft = w.draft();
      if (blocker === "legacy notification") {
        draft.review!.homeAttempted = true;
        writeFileSync(w.job().draftFile(draft.id), JSON.stringify(draft));
      }
      if (blocker === "approval") w.approve();
      if (blocker === "rejection") w.reject();
      if (blocker === "cutoff") w.at("2026-11-20", 18);
      await w.job().tick();
      expect(
        w.reviewPosts.some((post) => post.text.includes(ask.question))
      ).toBe(blocker === "legacy notification");
      expect(w.broadcasts()).toEqual([]);
      if (blocker === "legacy notification") {
        await w.job().regenerate(draft.id, []);
        during(w, 20);
        await w.job().tick();
        finish(ask);
        await w.job().tick();
        expect(w.draft()).toMatchObject({
          revision: 2,
          decisionBroadcastAttempted: true,
        });
        expect(w.broadcasts()).toEqual([]);
      }
    }
  );

  it("waits through intermittent unit probe failures and accepts completion during a probe", async () => {
    const { w, finish } = world();
    await w.job().tick();
    during(w, 10);
    w.investigator!.running = async () => {
      throw new Error("Could not reach the systemd user bus");
    };
    await w.job().tick();
    expect(w.draft().review?.investigation?.findings).toBeUndefined();
    during(w, 20);
    w.investigator!.running = async () => true;
    await w.job().tick();
    during(w, 30);
    w.investigator!.running = async () => false;
    await w.job().tick();
    expect(w.draft().review?.investigation?.findings).toBeUndefined();
    expect(w.alerts).toHaveLength(0);
    w.investigator!.running = async () => {
      finish(ok);
      return false;
    };
    await w.job().tick();
    expect(w.draft().review?.investigation?.findings?.[flaggedId]).toEqual({
      ...ok,
      proseLanguage: "en",
    });
    expect(w.alerts).toHaveLength(0);
  });

  it("does not turn a confirmed event error into an approval request when the investigator fails", async () => {
    const { w } = world(wrong);
    w.investigator!.start = async () => {
      throw new Error("No user service");
    };
    await w.job().tick();
    slot(w);
    await w.job().tick();
    expect(w.alerts.map((alert) => alert.key)).toEqual([
      "investigator",
      `review-fix/${flaggedId}`,
    ]);
    expect(w.slackCalls).toEqual([]);
    expect(w.ig.published).toEqual([]);
    expect(w.threads.posts).toEqual([]);
  });

  it.each([
    "start",
    "crash",
    "missing",
    "invalid",
    "late",
    "unacknowledged",
  ] as const)("fails closed on %s and alerts Hermes only", async (failure) => {
    const { w, runs, finish } = world();
    if (failure === "start")
      w.investigator!.start = async () => {
        throw new Error("No user service");
      };
    await w.job().tick();
    if (failure === "crash") {
      w.investigator!.running = async () => false;
      during(w);
      await w.job().tick();
      expect(w.draft().review?.investigation?.findings).toBeUndefined();
      expect(w.alerts).toHaveLength(0);
      during(w, 25);
    }
    if (failure === "missing" || failure === "late") during(w, 40);
    if (failure === "late") finish(ok);
    if (failure === "invalid") finish(ok, uuid(20));
    if (failure === "unacknowledged") {
      writeFileSync(
        join(runs[0]!.dir, "fixes.jsonl"),
        '{"state":"submitted","receipt":{"operation":"unconfirmed"}}\n'
      );
      finish(ok);
    }
    await w.job().tick();
    expect(
      w.draft().review?.investigation?.findings?.[flaggedId]?.verdict
    ).toBe("ask");
    expect(w.alerts.map((alert) => alert.key)).toContain("investigator");
    slot(w);
    await w.job().tick();
    expect(w.broadcasts()).toEqual([]);
    expect(w.draft().state).toBe("previewed");
    expect(w.threads.posts).toHaveLength(0);
  });

  it("keeps both destinations on hold when a catalog correction has no acknowledgement, even with a fallback answer", async () => {
    const { w, runs, finish } = world();
    await w.job().tick();
    during(w);
    writeFileSync(
      join(runs[0]!.dir, "fixes.jsonl"),
      '{"state":"submitted","receipt":{"operation":"unconfirmed"}}\n'
    );
    finish(ok);
    const job = w.job();
    let checks = 0;
    job.s.resolveQuestions = async (_input, [subject]) => {
      checks++;
      return {
        model: "fake-vision",
        resolved: [
          {
            id: flaggedId,
            field: "time",
            question: subject!.question,
            verdict: "ok",
            reason: "The venue lists showtime.",
            citations: [
              { url: "https://venue.example/show", quote: "Show 21:00" },
            ],
          },
        ],
      };
    };
    await job.tick();
    slot(w);
    await job.tick();
    expect(checks).toBe(1);
    expect(
      w.draft().review?.result?.questionResolution?.fallback?.records
    ).toMatchObject([{ conclusion: { verdict: "ok" } }]);
    expect(w.draft().review?.investigation).toMatchObject({
      catalogWriteHold: true,
      findings: { [flaggedId]: { verdict: "ask" } },
    });
    expect(w.broadcasts()).toEqual([]);
    expect(w.ig.published).toHaveLength(0);
    expect(w.threads.posts).toHaveLength(0);
  });

  it.each(["wrong", "question"] as const)(
    "after two investigations, routes a quick-review %s without a third launch or rebuild",
    async (verdict) => {
      const { w, runs, finish } = world();
      w.verdict = (id) =>
        w.catalog.find(
          (event) =>
            !w.job().loadDraft("finde-2026-11-20")?.exclude.includes(event.id)
        )?.id === id
          ? wrong
          : OK;
      await w.job().tick();
      during(w);
      finish(exclude);
      await w.job().tick();
      finish(exclude, uuid(2));
      if (verdict === "question") {
        const previous = w.verdict;
        w.verdict = (id) => (previous(id).verdict === "wrong" ? question : OK);
      }
      await w.job().tick();
      expect(runs).toHaveLength(2);
      expect(w.draft()).toMatchObject({
        revision: 3,
        exclude: [flaggedId, uuid(2)],
        reviewRebuilds: { count: 2 },
      });
      if (verdict === "question") {
        expect(w.broadcasts()).toEqual([
          expect.objectContaining({
            text: expect.stringContaining(
              "Is 21:00 the start or the doors time?"
            ),
          }),
        ]);
      } else {
        expect(w.slackCalls).toEqual([]);
        expect(w.alerts).toContainEqual(
          expect.objectContaining({ key: `review-fix/${uuid(3)}` })
        );
      }
    }
  );

  it.each([
    { mode: "quick", usigFails: false, silent: false },
    { mode: "fallback", usigFails: false, silent: false },
    { mode: "fallback", usigFails: true, silent: true },
  ])(
    "handles reel-2026-11-27 r3 evidence ($mode, USIG failure: $usigFails, silent price: $silent)",
    async ({ mode, usigFails, silent }) => {
      const w = new World();
      const id = "reel-2026-11-27";
      const [nomades, cepa] = [uuid(1), uuid(2)];
      const nomadesPost = "https://www.instagram.com/p/DgFAIHrpkXN/";
      const genericPost = "https://www.instagram.com/p/DgFlHsKkS0p/";
      const pricePost = "https://www.instagram.com/p/DgDPZYOvzgM/";
      const usig =
        "https://ws.usig.buenosaires.gob.ar/datos_utiles?calle=SAN%20MARTIN%20AV.&altura=5885";
      const priceCaption = "•Entrada libre y gratuita.";
      const priceFlyer =
        "Sábado 28 · Exposición de diseño · 11 a 20 h · Entrada gratuita sujeta a capacidad de sala.";
      const addressFlyer = "Av. San Martín 5885 · Orange Devoto";
      w.config.auto.reel = true;
      w.at("2026-11-26", 18, 5);
      w.catalog.forEach((event) => {
        event.startsAt = new Date(
          Date.parse(event.startsAt) + 7 * 86_400_000
        ).toISOString();
      });
      Object.assign(w.catalog[0]!, {
        name: "Nómades Artificiales",
        venue: "Orange Devoto",
        barrio: "Agronomía",
      });
      Object.assign(w.catalog[1]!, {
        name: "CEPA: El Abrazo del Diseño",
        isFree: true,
        price: 0,
      });
      w.investigator = {
        start: async () => {
          throw new Error("The cap should stop a third investigation");
        },
        running: async () => false,
      };
      const job = w.job();
      await job.tick();
      await job.regenerate(id, []);
      const review = w.reviewer;
      w.reviewer = async (input) => {
        const result = await review(input);
        if (input.format !== "reel") return result;
        return {
          ...result,
          events: result.events.map((event) => ({
            ...event,
            ...(event.id === nomades
              ? {
                  verdict: "question",
                  question:
                    "The flyer lists Av. San Martín 5885 in Devoto, but the card says Agronomía. Which barrio is correct?",
                }
              : event.id === cepa
                ? {
                    verdict: "question",
                    question:
                      "Can you confirm CEPA is free? The venue post does not state a price.",
                  }
                : {}),
          })),
        };
      };
      const { mkdirSync } = await import("node:fs");
      const priorDir = join(w.dir, "drafts", id, "investigation-2");
      const at = w.clock.getTime();
      mkdirSync(priorDir, { recursive: true });
      writeFileSync(
        join(priorDir, "request.json"),
        JSON.stringify({
          id,
          revision: 2,
          startsAt: at - 20_000,
          endsAt: at - 1,
          events: [{ id: nomades }],
        })
      );
      writeFileSync(
        join(priorDir, `${nomades}.result.json`),
        JSON.stringify({
          at: at - 10_000,
          finding: {
            verdict: "ok",
            reason: "USIG places this street number in Agronomía.",
            url: usig,
          },
        })
      );
      writeFileSync(
        join(priorDir, "completed.json"),
        JSON.stringify({ at: at - 9_000 })
      );
      job.s.reviewResources = async () =>
        new Map([
          [
            nomades,
            {
              address: null,
              observations: [
                {
                  postUrl: nomadesPost,
                  caption: addressFlyer,
                  publishedAt: null,
                  excerpts: [{ fields: ["date"], excerpt: "Sábado 28" }],
                },
              ],
              officialPages: [],
            },
          ],
          [
            cepa,
            {
              address: null,
              observations: [
                {
                  postUrl: genericPost,
                  caption: "La muestra abre el sábado.",
                  publishedAt: null,
                  excerpts: [],
                },
                {
                  postUrl: pricePost,
                  caption: silent
                    ? "Vení a descubrir el diseño local."
                    : priceCaption,
                  publishedAt: null,
                  excerpts: [
                    ...(silent
                      ? []
                      : [{ fields: ["price"], excerpt: priceFlyer }]),
                    { fields: ["name"], excerpt: "El abrazo del diseño" },
                  ],
                },
              ],
              officialPages: [],
            },
          ],
        ]);
      const lookedUp: string[] = [];
      job.s.fetchUsig = async (url, options) => {
        lookedUp.push(String(url));
        expect(options).toMatchObject({
          redirect: "error",
          signal: expect.any(AbortSignal),
        });
        if (usigFails && lookedUp.length === 1)
          throw new DOMException("Timeout", "TimeoutError");
        return Response.json({ barrio: "Agronomia" });
      };
      const resolver: Services["resolveQuestions"] = (input, questions) =>
        resolveReviewQuestionsWithOpenAI(
          DEFAULT_REVIEW,
          "synthetic-key",
          "test",
          input,
          questions,
          async (_url, request) => {
            const body = JSON.parse(String(request?.body));
            const payload = JSON.parse(body.input[0].content[0].text);
            if (body.text.format.name === "publisher_citation_check") {
              expect(payload.claims).toContainEqual(
                expect.objectContaining({
                  id: nomades,
                  venue: expect.objectContaining({
                    url: nomadesPost,
                    quote: addressFlyer,
                  }),
                })
              );
              if (!silent)
                expect(payload.claims).toContainEqual(
                  expect.objectContaining({
                    id: cepa,
                    proposed: expect.objectContaining({
                      citations: [{ url: pricePost, quote: priceCaption }],
                    }),
                  })
                );
              return modelResponse({ direct: [cepa], venue: [nomades] });
            }
            expect(body.text.format.name).toBe("publisher_question_resolution");
            if (lookedUp.length)
              expect(questions.map((item) => item.id)).toEqual([nomades]);
            else
              expect(payload.events).toContainEqual(
                expect.objectContaining({
                  id: cepa,
                  posts: [
                    expect.objectContaining({ url: genericPost }),
                    expect.objectContaining({ url: pricePost }),
                  ],
                })
              );
            // If a source lacks the cited fact, even a confident model output cannot clear that question.
            return resolverResponse(
              [
                {
                  id: cepa,
                  verdict: "ok",
                  field: "price",
                  reason: "The linked caption explicitly says entry is free.",
                  citations: [{ url: pricePost, quote: priceCaption }],
                },
              ],
              [
                selection(
                  nomades,
                  [{ url: nomadesPost, quote: addressFlyer }],
                  {
                    url: nomadesPost,
                    quote: addressFlyer,
                    street: "Av. San Martín",
                    number: "5885",
                  }
                ),
                selection(cepa, [{ url: pricePost, quote: priceFlyer }]),
              ]
            );
          }
        );
      if (mode === "quick") job.s.resolveQuestions = resolver;
      const draft = await job.regenerate(id, []);
      draft.investigationCount = 2;
      if (mode === "fallback") {
        // The first check left these questions open. Run the independent check at the investigation cap.
        expect(
          draft.review!.result!.questionResolution?.quick?.records
        ).toHaveLength(2);
        job.s.resolveQuestions = resolver;
      }
      writeFileSync(job.draftFile(id), JSON.stringify(draft));
      await job.tick();
      expect(w.reel(id)).toMatchObject({
        revision: 3,
        state: "previewed",
        investigationCount: 2,
      });
      expect(lookedUp).toEqual([usig]);
      if (usigFails) {
        expect(w.broadcasts()).toEqual([]);
        const records = () =>
          w.reel(id)?.review?.result?.questionResolution?.fallback?.records;
        expect(records()?.find((item) => item.id === nomades)).toMatchObject({
          state: "unavailable",
          lookup: { status: "unavailable" },
        });
        const sibling = records()?.find((item) => item.id === cepa);
        expect(sibling).toMatchObject({ state: "complete" });
        await job.tick();
        expect(lookedUp).toEqual([usig, usig]);
        expect(records()?.find((item) => item.id === nomades)).toMatchObject({
          state: "complete",
          conclusion: { verdict: "ok" },
        });
        expect(records()?.find((item) => item.id === cepa)).toEqual(sibling);
      }
      if (!silent) {
        expect(w.reel(id)?.slack.ts).toBeNull();
        expect(w.broadcasts()).toEqual([]);
        const audit =
          w.reel(id)?.review?.result?.questionResolution?.[
            mode === "quick" ? "quick" : "fallback"
          ];
        expect(audit?.resolved).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: nomades,
              verdict: "ok",
              citations: [
                { url: nomadesPost, quote: addressFlyer },
                { url: usig, quote: "Agronomia" },
              ],
            }),
            expect.objectContaining({
              id: cepa,
              verdict: "ok",
              citations: [{ url: pricePost, quote: priceCaption }],
            }),
          ])
        );
        expect(audit?.resolved).toHaveLength(2);
        w.at("2026-11-27", 12, 1);
        await job.tick();
        expect(w.reel(id)?.state).toBe("published");
        return;
      }
      const notices = w
        .broadcasts()
        .filter((post) => post.ts === w.reel(id)?.slack.ts);
      expect(notices).toHaveLength(1);
      const text = notices[0]!.text!;
      expect(text).toContain(`<${genericPost}|Instagram>`);
      expect(text.match(/<https?:\/\//gu)).toHaveLength(1);
      for (const privateDetail of [
        nomadesPost,
        pricePost,
        addressFlyer,
        priceCaption,
        usig,
        "in Agronomia.",
        "Checked (r",
      ]) {
        expect(text).not.toContain(privateDetail);
      }
      expect(text).not.toContain("The USIG address lookup failed.");
      expect(text).not.toContain("Which barrio is correct?");
      expect(text).not.toContain("Not investigated:");
      expect(text).not.toContain("Checked: Two revisions");
    }
  );

  it.each([false, true])(
    "honors a reaction while the investigation is running (rejected: %s)",
    async (rejected) => {
      const { w, runs } = world();
      w.config.auto.finde = false; // Manual Instagram needs a preview while the investigation runs.
      w.at("2026-11-19", 11, 55);
      await w.job().tick();
      slot(w);
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        state: "previewed",
        threads: { state: "waiting" },
      });
      expect(w.ig.published).toHaveLength(0);
      w.approve();
      if (rejected) w.reactions.push({ name: "x", users: [HANIF] });
      await w.job().tick();
      expect(readFileSync(join(runs[0]!.dir, "stopped"), "utf8")).toContain(
        "reaction"
      );
      await w.job().tick();
      expect(w.draft()).toMatchObject({
        revision: 1,
        state: rejected ? "skipped" : "published",
      });
      expect(w.threads.posts).toHaveLength(rejected ? 0 : 1);
      expect(w.broadcasts()).toEqual([]);
    }
  );

  it("does not post a completed finding or replace a preview Hanif already approved", async () => {
    const { w, finish } = world(wrong);
    w.config.auto.finde = false;
    await w.job().tick();
    during(w);
    finish(exclude);
    w.approve();
    slot(w);
    await w.job().tick();
    expect(w.draft()).toMatchObject({
      revision: 1,
      state: "published",
      exclude: [],
    });
    expect(w.reviewPosts).toEqual([]);
    expect(w.draft().review?.investigation?.findings).toMatchObject({
      [flaggedId]: exclude,
    });
    expect(w.broadcasts()).toEqual([]);
  });

  it("does not reuse an all-ok resolution after the outgoing copy changes", async () => {
    const { w, finish } = world();
    await w.job().tick();
    during(w);
    finish(ok);
    await w.job().tick();
    const draft = w.draft();
    draft.caption += "\nChanged after investigation";
    writeFileSync(w.job().draftFile(draft.id), JSON.stringify(draft));
    slot(w);
    await w.job().tick();
    expect(w.draft().state).toBe("previewed");
    expect(w.threads.posts).toHaveLength(0);
  });

  it("prints a dry-run plan without writing or starting a new investigation", async () => {
    const { w, runs } = world();
    const fake = w.investigator;
    w.investigator = undefined;
    await w.job().tick();
    w.investigator = fake;
    const draft = w.draft();
    expect(await w.job().investigate(draft.id, true)).toMatchObject({
      round: 1,
      request: { revision: 1, id: draft.id },
    });
    expect(w.draft()).toEqual(draft);
    expect(runs).toHaveLength(0);
  });
});
