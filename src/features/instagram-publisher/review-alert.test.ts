import { describe, expect, it } from "vitest";

import { reviewFix } from "./alerts.ts";
import type { Draft } from "./job.ts";
import { eventReplyLines } from "./review-reply.ts";
import type { QuestionEvidence } from "./review-resolution.ts";

const id = "00000000-0000-4000-8000-000000000001";
const sourceUrl = "https://www.instagram.com/p/synthetic-open-mic/";
const card = { id, title: "Open Mic by Nati Lagos", date: "2026-11-29" };
const draft = {
  id: "hoy-2026-11-29",
  format: "hoy",
  from: "2026-11-29",
  revision: 3,
  state: "previewed",
  events: [],
  exclude: [id],
} satisfies Pick<
  Draft,
  "id" | "format" | "from" | "revision" | "state" | "events" | "exclude"
>;
const reason =
  "The card shows $10.000, but the organizer lists that only as the advance price.";
const suggestion = "Suggested fix: show “Anticipada $10.000”.";
const excerpt = "Anticipada al alias SYNTHETIC $10.000.";
const finding = {
  verdict: "wrong",
  field: "price",
  reason: suggestion,
  question: null,
} as const;
const record = {
  id,
  field: "price",
  question: reason,
  topic: "other",
  state: "complete",
  quotes: [],
  sources: [
    { label: "Source post", url: sourceUrl, quote: excerpt },
    {
      label: "Official page",
      url: "https://example.org/open-mic",
      quote: excerpt,
    },
  ],
  history: [
    {
      revision: 1,
      finding: {
        verdict: "fixed",
        fixes: [],
        checked: "The description was wrong.",
      },
    },
  ],
} satisfies QuestionEvidence;

describe("publisher review copy", () => {
  it("shows the price finding and exclusion, without repeating evidence or the corrected description", () => {
    const alert = reviewFix(draft, id, finding, {
      card,
      recordEvidence: record,
      recorded: {
        revision: 2,
        finding: {
          verdict: "exclude",
          reason,
          checked: `${sourceUrl} — “${excerpt}”`,
          hermes: suggestion,
        },
      },
      detailsFile: "/tmp/publisher/review-fixes/fixture.json",
    });
    expect(alert.title).toBe(
      "Price on “Open Mic by Nati Lagos” (Sun Nov 29) looks wrong"
    );
    expect(alert.text).toBe(
      [
        "⚠️ *Price on “Open Mic by Nati Lagos” (Sun Nov 29) looks wrong*. {triage}",
        `${reason} ${suggestion}`,
        "The publisher dropped it from the Hoy story for Nov 29.",
        `Links: <https://baeventos.com/events/${id}|BA Eventos event> · <${sourceUrl}|Source post> — “${excerpt}” · <https://example.org/open-mic|Official page>`,
        "`/tmp/publisher/review-fixes/fixture.json`",
      ].join("\n")
    );
    const reworded = reviewFix(
      { ...draft, revision: 4 },
      id,
      { ...finding, reason: "Show the advance price." },
      { card }
    );
    expect(reworded.fingerprint).toBe(alert.fingerprint);
  });

  it("does not replace the saved exclusion reason with a delivery-time conclusion", () => {
    const alert = reviewFix(draft, id, finding, {
      card,
      recorded: {
        revision: 3,
        finding: { verdict: "exclude", reason, hermes: suggestion },
      },
      recordEvidence: {
        ...record,
        conclusion: {
          id,
          verdict: "wrong",
          field: "price",
          question: reason,
          reason: "The catalog now lists a ticket price.",
          citations: [{ url: sourceUrl, quote: excerpt }],
        },
      },
    });
    expect(alert.text.split("\n")[1]).toBe(`${reason} ${suggestion}`);
  });

  it.each([false, true])(
    "names the listed start time and suggests removing it without inventing a replacement (legacy: %s)",
    (legacyProse) => {
      const flag = {
        ...finding,
        field: "time",
        reason: legacyProse
          ? "La hora es la de las puertas."
          : "The organizer confirms that this is the doors time.",
      };
      const quote = "Puertas: 21:00.";
      const alert = reviewFix(draft, id, flag, {
        card: { ...card, time: "21:00" },
        record: { revision: 3, stage: "quick" },
        legacyProse,
        recordEvidence: {
          ...record,
          conclusion: {
            id,
            verdict: "wrong",
            field: "time",
            question: "Is 21:00 showtime?",
            reason: flag.reason,
            citations: [{ url: sourceUrl, quote }],
          },
          sources: [],
        },
      });
      const source = legacyProse
        ? "the source contradicts the start time shown"
        : "the organizer confirms that this is the doors time";
      expect(alert.text.split("\n")[1]).toBe(
        `The card shows “21:00” as the start time; ${source}. Suggested fix: remove the listed start time unless the source confirms a replacement.`
      );
      expect(alert.text).toContain(`“${quote}”`);
    }
  );

  it("keeps the same identity for render and rendering, but not for a different field", () => {
    const first = reviewFix(draft, null, { ...finding, field: "render" });
    const second = reviewFix(draft, null, {
      ...finding,
      field: " rendering ",
      reason: "Part of the title is missing.",
    });
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(
      reviewFix(draft, null, { ...finding, field: "date" }).fingerprint
    ).not.toBe(first.fingerprint);
  });

  it("names a post-wide finding and says the post has already published", () => {
    const alert = reviewFix({ ...draft, state: "published" }, null, {
      ...finding,
      field: "rendering",
      reason: "The title is cut off. Suggested fix: shorten the title.",
    });
    expect(alert.text).toBe(
      [
        "⚠️ *Rendering on the Hoy story for Nov 29 looks wrong*. {triage}",
        "The title is cut off. Suggested fix: shorten the title.",
        "The publisher already published the Hoy story for Nov 29 on Instagram.",
      ].join("\n")
    );
  });

  it("keeps the English barrio alert and shows only one relevant source for a decision", () => {
    const detail =
      "The card says Palermo, but USIG lists Av. Example 1234 in Almagro.";
    const url = "https://usig.example/address";
    const barrio = {
      ...record,
      topic: "barrio",
      field: "barrio",
      question: detail,
      sources: [{ label: "Fuente", url: sourceUrl, quote: "Av. Example 1234" }],
      lookup: {
        url,
        address: "AV. EXAMPLE 1234",
        barrio: "Almagro",
        status: "checked",
      },
    } satisfies QuestionEvidence;
    const flag = { ...finding, field: "barrio", reason: detail };
    const alert = reviewFix({ ...draft, exclude: [], events: [] }, id, flag, {
      card,
      recordEvidence: barrio,
    });
    expect(alert.text).toContain(
      "*Neighborhood on “Open Mic by Nati Lagos” (Sun Nov 29) looks wrong*"
    );
    expect(alert.text).toContain(
      "The publisher is waiting to publish the Hoy story for Nov 29."
    );
    const choice = "✅ approves the story as is; ❌ skips it.";
    const item = {
      id,
      title: card.title,
      detail,
      flag: { ...flag, question: detail },
      record: barrio,
    };
    expect(eventReplyLines(item, undefined, choice, "hoy")).toEqual([
      `Open Mic by Nati Lagos: ${detail} USIG lists AV. EXAMPLE 1234 in Almagro. ${choice}\n<${url}|usig.example> — “Almagro”`,
    ]);
    expect(
      eventReplyLines({ ...item, record: undefined }, undefined, choice, "hoy")
    ).toEqual([
      `Open Mic by Nati Lagos: ${detail} ${choice}\n<https://baeventos.com/events/${id}|BA Eventos event>`,
    ]);
  });
});
