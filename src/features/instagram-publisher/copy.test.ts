import { readFileSync } from "node:fs";

import { load } from "cheerio";
import { describe, expect, it } from "vitest";

import {
  caption,
  cardKicker,
  closingLead,
  cover,
  eventLine,
  footerHandle,
  heldText,
  hoyClosingHeadline,
  reelClosingHeadline,
  skipText,
  slackPreview,
  tooFewText,
} from "./copy.ts";
import { baInstant } from "./format.ts";
import { runWindow } from "./formats.ts";
import { framesHtml } from "./html.ts";
import type { PostEvent } from "./select.ts";
import { threadsWindow } from "./threads-copy.ts";

const approved = readFileSync(new URL("./copy.md", import.meta.url), "utf8");
const section = (heading: string) =>
  approved.split(/^## /m).find((block) => block.startsWith(heading))!;
const field = (block: string, name: string) => {
  const line = block
    .split("\n")
    .find((line) => new RegExp(`^- ${name}[:,]`).test(line.trimStart()))!;
  return Array.from(line.matchAll(/"([^"]+)"/g), ([, text]) => text!);
};
const fill = (template: string, values: Record<string, string>) =>
  template.replace(
    /\{([^{}]+)\}/g,
    (placeholder, key: string) => values[key] ?? placeholder
  );
const captionSections = (heading: string, values: Record<string, string>) =>
  fill(section(heading).split("\n```\n")[1]!, values).split("\n\n");
const approvedCover = (heading: string, values: Record<string, string>) => {
  const block = section(heading).split("**Cover")[1]!.split("\n\n")[0]!;
  return {
    kicker: fill(field(block, "Kicker")[0]!, values),
    headline: field(block, "Headline").map((line) => fill(line, values)),
    footer: block.includes("- Footer:") ? field(block, "Footer")[0]! : null,
  };
};
const slackSection = section("Slack preview message");
const [, draftTemplate, , musicTemplate] = slackSection.split("\n```\n");

const post = (
  date: string,
  time: string,
  title: string,
  handle: string | null,
  barrio: string,
  price: string | null,
  venue = "Sala",
  via = false
): PostEvent => ({
  id: title,
  date,
  startsAt: "",
  title,
  time,
  description: null,
  venue,
  barrio,
  price,
  handle,
  artworkRef: null,
  via,
});

const weekend: PostEvent[] = [
  post(
    "2026-11-20",
    "21:00",
    "Trío del Patio",
    "patio.ejemplo",
    "San Cristóbal",
    "$15.000"
  ),
  post(
    "2026-11-21",
    "11:00 a 16:30",
    "Cine en el Patio",
    "cine_ejemplo",
    "Saavedra",
    "Gratis"
  ),
  post(
    "2026-11-21",
    "21:30",
    "Canciones en el Taller",
    "taller_ejemplo",
    "Villa General Mitre",
    "A la gorra"
  ),
  post(
    "2026-11-22",
    "14:00",
    "Feria del Andén",
    null,
    "Parque Patricios",
    "Gratis",
    "Sala del Andén"
  ),
  post(
    "2026-11-22",
    "17:00",
    "Taller de Papel",
    "papel_ejemplo",
    "Almagro",
    "Gratis"
  ),
  post(
    "2026-11-22",
    "20:00",
    "Dúo de la Plaza",
    null,
    "Parque Patricios",
    null,
    "Sala del Andén"
  ),
];

describe("Este finde", () => {
  const window = runWindow("finde", "2026-11-20");

  it("opens with the search hook, lists each event in order with its ticket terms, and closes with the save ask, the link, and three hashtags", () => {
    const lines = caption("finde", window, weekend)?.split("\n\n");
    const [intro, , ...closing] = captionSections("2. Este finde", {
      N: "6",
      "date range": "20 al 22 de noviembre",
    });
    expect(closing).toHaveLength(3);
    expect(lines?.[0]).toBe(intro);
    expect(lines?.slice(1, -3)).toEqual([
      "Viernes 20, 21:00. Trío del Patio en @patio.ejemplo, San Cristóbal. $15.000.",
      "Sábado 21, 11:00 a 16:30. Cine en el Patio en @cine_ejemplo, Saavedra. Gratis.",
      "Sábado 21, 21:30. Canciones en el Taller en @taller_ejemplo, Villa General Mitre. A la gorra.",
      "Domingo 22, 14:00. Feria del Andén en Sala del Andén, Parque Patricios. Gratis.",
      "Domingo 22, 17:00. Taller de Papel en @papel_ejemplo, Almagro. Gratis.",
      "Domingo 22, 20:00. Dúo de la Plaza en Sala del Andén, Parque Patricios.",
    ]);
    expect(lines?.slice(-3)).toEqual(closing);
  });

  it("formats the dates and pick count on the cover and cards", () => {
    expect(cover("finde", window, weekend.length)).toEqual(
      approvedCover("2. Este finde", {
        "date range Friday to Sunday": "20 al 22 de noviembre",
        N: "6",
      })
    );
    expect(cardKicker("finde", weekend[1]!)).toBe("Sábado 21 · 11:00 a 16:30");
    expect(cardKicker("finde", { ...weekend[0]!, kind: "theater" })).toBe(
      "Viernes 20 · 21:00 · Teatro"
    );
    expect(cardKicker("hoy", { ...weekend[0]!, kind: "music" })).toBe(
      "Hoy · 21:00 · Música"
    );
    expect(eventLine("finde", { ...weekend[0]!, kind: "theater" })).toBe(
      "Viernes 20, 21:00 · Teatro. Trío del Patio en @patio.ejemplo, San Cristóbal. $15.000."
    );
    expect(
      eventLine("gratis", { ...weekend[0]!, kind: "fair", price: "Gratis" })
    ).toBe(
      "Viernes 20, 21:00 · Feria. Trío del Patio en @patio.ejemplo, San Cristóbal."
    );
  });
});

describe("Gratis esta semana", () => {
  it("counts five free picks and leaves prices out of the event lines", () => {
    const window = runWindow("gratis", "2026-11-30");
    const free = weekend
      .slice(0, 5)
      .map((event) => ({ ...event, price: "Gratis" }));
    const sections = caption("gratis", window, free)!.split("\n\n");
    const [intro, , ...closing] = captionSections("3. Gratis esta semana", {
      N: "5",
      "date range": "30 de noviembre al 6 de diciembre",
    });
    expect(sections[0]).toBe(intro);
    const events = sections.slice(1, -3);
    expect(events).toHaveLength(5);
    expect(events[0]).toBe(
      "Viernes 20, 21:00. Trío del Patio en @patio.ejemplo, San Cristóbal."
    );
    expect(events.join("\n")).not.toContain("Gratis");
    expect(sections.slice(-3)).toEqual(closing);
    const expected = approvedCover("3. Gratis esta semana", {
      "date range Monday to Sunday": "30 de noviembre al 6 de diciembre",
      N: "5",
    });
    expect(expected.headline).toEqual(["Gratis", "5 planes esta semana"]);
    expect(cover("gratis", window, free.length)).toEqual(expected);
  });
});

it("writes no English in any caption", () => {
  expect(approved).toContain("The English caption line is removed");
  for (const format of ["finde", "gratis", "reel"] as const) {
    const text = caption(
      format,
      runWindow(format, format === "gratis" ? "2026-11-23" : "2026-11-20"),
      weekend,
      'Música: "Intención" de Sapajou.'
    )!;
    expect(text).not.toMatch(/\b(events?|this week|weekend|More at|free)\b/i);
  }
});

it("renders the approved closing copy on the last carousel and Hoy frames", () => {
  const assets = { fontsDir: "/fonts", logo: "/logo.svg" };
  for (const { format, day, events, heading, skip, fields } of [
    {
      format: "finde",
      day: "2026-11-20",
      events: weekend,
      heading: "- **Closing slide** (carousels):",
      skip: ["Body (Gratis)", "Button (Gratis)"] as readonly string[],
      fields: 5,
    },
    {
      format: "gratis",
      day: "2026-11-23",
      events: weekend,
      heading: "- **Closing slide** (carousels):",
      skip: ["Body (Este finde)", "Button (Este finde)"] as readonly string[],
      fields: 5,
    },
    {
      format: "hoy",
      day: "2026-11-22",
      events: weekend.slice(-3),
      heading: "**Closing frame**",
      skip: [] as readonly string[],
      fields: 3,
    },
  ] as const) {
    const section =
      approved.split(`${heading}\n`)[1]?.split(/\n\n|\n- \*\*/)[0] ?? "";
    const lines = Array.from(section.matchAll(/^\s*- ([^:"]+): "(.+)"$/gm))
      .filter(([, name]) => !skip.includes(name!))
      .map(([, , text]) => text);
    expect(lines, heading).toHaveLength(fields);
    const $ = load(framesHtml(format, runWindow(format, day), events, assets));
    const closing = $(".s").last();
    expect(
      closing
        .find("[data-role]")
        .map((_, node) => $(node).text().trim())
        .get(),
      format
    ).toEqual(lines);
  }
});

describe("a handle that is the posting account, not the venue", () => {
  const festival = post(
    "2026-11-27",
    "19:30",
    "Festival del Puente",
    "agenda.ejemplo",
    "Recoleta",
    "Gratis",
    "Sala del Puente",
    true
  );
  const tango = post(
    "2026-11-27",
    "18:00",
    "Tango del Andén",
    "tango.ejemplo",
    "Monserrat",
    "$5.000",
    "Sala del Andén",
    true
  );
  const shared = section("Shared pieces");

  it('names the venue and credits the full dotted account with "Vía"', () => {
    const [template] = field(shared, "Caption line");
    const withoutPrice = template!.replace("{Price}. ", "");
    const fields = (event: PostEvent) => ({
      Weekday: "Viernes",
      d: "27",
      time: event.time,
      Title: event.title,
      Venue: event.venue,
      Barrio: event.barrio,
      Price: event.price ?? "",
      handle: event.handle!,
    });
    expect(eventLine("finde", tango)).toBe(fill(template!, fields(tango)));
    expect(eventLine("gratis", festival)).toBe(
      fill(withoutPrice, fields(festival))
    );
    expect(eventLine("finde", { ...tango, price: null })).toBe(
      fill(withoutPrice, fields(tango))
    );
  });

  it('writes "Vía @handle" in the footer, and "@handle" for the venue\'s own account', () => {
    const [curator, venue] = field(shared, "Card and frame footer");
    expect(footerHandle(festival)).toBe(
      fill(curator!, { handle: "agenda.ejemplo" })
    );
    expect(footerHandle(weekend[0]!)).toBe(
      fill(venue!, { handle: "patio.ejemplo" })
    );
    expect(footerHandle(weekend[5]!)).toBe("");
  });
});

describe("Hoy", () => {
  it("has a cover, cards, and no caption", () => {
    const window = runWindow("hoy", "2026-11-18");
    expect(cover("hoy", window, 3)).toEqual(
      approvedCover("1. Hoy", {
        Weekday: "Miércoles",
        d: "18",
        mes: "noviembre",
        N: "3",
      })
    );
    expect(cardKicker("hoy", weekend[0]!)).toBe("Hoy · 21:00");
    expect(caption("hoy", window, weekend)).toBeNull();
  });
});

describe("Slack", () => {
  it("tells operators when the post goes out and how to approve or skip it", () => {
    const window = runWindow("finde", "2026-11-20");
    const hoy = runWindow("hoy", "2026-11-18");
    expect(slackPreview("hoy", hoy, null, { instagram: "approval" })).toBe(
      draftTemplate!.trim()
    );
    expect(slackPreview("hoy", hoy, null, { instagram: "auto" })).toBe(
      "📸 *Hoy story for today*: it goes out at 17:00 unless you react ❌."
    );
    expect(slackPreview("hoy", hoy, null, { instagram: "review-hold" })).toBe(
      `${draftTemplate!.trim()}\nThe review is waiting for a fact check.`
    );
    expect(slackPreview("finde", window, "C", { instagram: "auto" })).toBe(
      "📸 *Este finde carousel for Fri 20 to Sun 22 Nov*: it goes out at Thu 12:00 unless you react ❌.\n\nC"
    );
  });

  it("uses one copy of the Threads post, retaining captions and distinguishing the clocks", () => {
    const window = runWindow("finde", "2026-12-04");
    const threads = {
      ...threadsWindow("finde", window.from),
      text: "Este finde: planes en Buenos Aires.",
    };
    expect(
      slackPreview("finde", window, "CAPTION", {
        instagram: "approval",
        threads: { ...threads, gate: "approval" },
      })
    ).toBe(
      "📸 *Este finde carousel and Threads post for Fri 4 to Sun 6 Dec*: react ✅ by Fri 12:00 for both or by Fri 18:00 for Instagram only; ❌ skips either post that hasn’t gone out.\n\nCAPTION\n\n*Threads post*\nEste finde: planes en Buenos Aires."
    );
    const sharedAuto = slackPreview("finde", window, "CAPTION", {
      instagram: "auto",
      threads: { ...threads, gate: "auto" },
    });
    expect(sharedAuto.split("\n")[0]).toBe(
      "📸 *Este finde carousel and Threads post for Fri 4 to Sun 6 Dec*: both go out at Thu 12:00 unless you react ❌."
    );
    const split = slackPreview("finde", window, "CAPTION", {
      instagram: "review-hold",
      threads: { ...threads, gate: "auto" },
    });
    expect(split.split("\n\n")[0]?.split("\n")).toEqual([
      "📸 *Este finde carousel for Fri 4 to Sun 6 Dec*: react ✅ by Fri 18:00 to publish it; ❌ skips either post that hasn’t gone out.",
      "The review is waiting for a fact check.",
      "Threads goes out at Thu 12:00 without a ✅.",
    ]);
    expect(split.split(threads.text)).toHaveLength(2);
  });

  it("leads with Threads when only Threads needs approval", () => {
    const window = runWindow("finde", "2026-12-04");
    const threads = {
      ...threadsWindow("finde", window.from),
      text: "Un plan para el finde.",
      gate: "approval",
    } as const;
    const preview = slackPreview("finde", window, "CAPTION", {
      instagram: "auto",
      threads,
    });
    expect(preview.split("\n").slice(0, 2)).toEqual([
      "📸 *Threads post for Fri 4 to Sun 6 Dec*: react ✅ by Fri 12:00 to publish it; ❌ skips either post that hasn’t gone out.",
      "Instagram goes out at Thu 12:00 without a ✅.",
    ]);
    expect(preview).toContain("*Instagram caption*\nCAPTION");
  });

  it("uses one verdict with one cutoff when review holds Hoy and Threads", () => {
    const window = runWindow("hoy", "2026-12-01");
    const threads = {
      ...threadsWindow("hoy", window.from),
      text: "Un plan para hoy.",
      gate: "review-hold",
    } as const;
    expect(
      slackPreview("hoy", window, null, { instagram: "review-hold", threads })
        .split("\n")
        .slice(0, 2)
    ).toEqual([
      "📸 *Hoy story and Threads post for today*: react ✅ by 17:00 to publish both, or ❌ to skip both.",
      "The review is waiting for a fact check.",
    ]);
  });

  it("gives the skip reasons", () => {
    expect(skipText({ kind: "rejected" })).toBe("Skipped: you reacted ❌");
    expect(
      skipText({ kind: "no-approval", by: baInstant("2026-11-18", 17) })
    ).toBe("Skipped: no ✅ by 17:00");
    expect(skipText({ kind: "too-few", count: 3 })).toBe(
      "Skipped: only 3 events qualified"
    );
    expect(skipText({ kind: "late", by: baInstant("2026-11-18", 19) })).toBe(
      "Skipped: not published by 19:00"
    );
    expect(heldText("Cine en el Patio")).toBe(
      "Held: Cine en el Patio was cancelled. Ask Hermes to regenerate it."
    );
    expect(heldText("Cine en el Patio", "over")).toBe(
      "Held: Cine en el Patio has already happened. Ask Hermes to regenerate it."
    );
    expect(slackSection).toContain(`"${heldText("{title}")}"`);
    expect(slackSection).toContain(`"${heldText("{title}", "over")}"`);
    expect(slackSection).toContain('"not published by {HH:MM}"');
    expect(tooFewText("gratis", runWindow("gratis", "2026-11-23"), 3)).toBe(
      "Instagram draft: Gratis esta semana carousel for November 23 to 29. Skipped: only 3 events qualified"
    );
  });
});

describe("Este finde Reel", () => {
  const window = runWindow("reel", "2026-11-20");

  it('uses the carousel caption word for word, with a credit line between "Más planes" and the hashtags when the track has one', () => {
    const finde = caption("finde", runWindow("finde", "2026-11-20"), weekend)!;
    expect(caption("reel", window, weekend)).toBe(finde);
    const credited = caption(
      "reel",
      window,
      weekend,
      'Música: "Intención" de Sapajou (auboutdufil.com), CC BY 3.0.'
    )!;
    expect(credited).toBe(
      finde.replace(
        "Mirá la agenda completa en baeventos.com/agenda/fin-de-semana (link en la bio).\n\n#",
        'Mirá la agenda completa en baeventos.com/agenda/fin-de-semana (link en la bio).\n\nMúsica: "Intención" de Sapajou (auboutdufil.com), CC BY 3.0.\n\n#'
      )
    );
  });

  it("includes live catalog counts in captions and closing cards when more events qualify", () => {
    const findeCaption = caption(
      "finde",
      runWindow("finde", "2026-11-20"),
      weekend,
      null,
      42
    )!;
    expect(findeCaption).toContain(
      "Elegimos 6 de los 42 planes de este finde. Mirá los otros 36 en baeventos.com/agenda/fin-de-semana (link en la bio)."
    );
    const gratisCaption = caption(
      "gratis",
      runWindow("gratis", "2026-11-23"),
      weekend.slice(0, 5),
      null,
      20
    )!;
    expect(gratisCaption).toContain(
      "Elegimos 5 de los 20 planes gratis de esta semana. Mirá los otros 15 en baeventos.com/agenda/gratis (link en la bio)."
    );
    expect(closingLead("finde", 6, 42)).toBe(
      "Hay 36 planes más para este finde. Filtrá por barrio o precio:"
    );
    expect(closingLead("gratis", 5, 20)).toBe(
      "Hay 15 planes más gratis esta semana. Filtrá por barrio o precio:"
    );
    expect(hoyClosingHeadline(4, 18)).toBe("Hay 14 planes más para hoy");
    expect(reelClosingHeadline(6, 42)).toBe("36 planes más este finde");
    expect(reelClosingHeadline(6, 8)).toBe("Encontrá más planes");
    expect(reelClosingHeadline(6, 9)).toBe("3 planes más este finde");
    expect(closingLead("finde", 6, 8)).toBe(
      "Filtrá por barrio, día o precio, gratis y sin registrarte:"
    );
    expect(closingLead("finde", 6, 9)).toBe(
      "Hay 3 planes más para este finde. Filtrá por barrio o precio:"
    );
    expect(hoyClosingHeadline(4, 5)).toBe("Más planes para hoy");
    expect(hoyClosingHeadline(4, 6)).toBe("Hay 2 planes más para hoy");
    // When a featured pick has no image (outside Agenda-visible set), use extra-only wording without N-of-M.
    const mixedCaption = caption("finde", window, weekend, null, {
      total: 8,
      extra: 3,
      allShownVisible: false,
    })!;
    expect(mixedCaption).toContain(
      "Hay 3 planes más para este finde en baeventos.com/agenda/fin-de-semana (link en la bio)."
    );
    expect(mixedCaption).not.toContain("Elegimos 6 de los");
    expect(
      closingLead("finde", 6, { total: 8, extra: 3, allShownVisible: false })
    ).toBe("Hay 3 planes más para este finde. Filtrá por barrio o precio:");
  });

  it("has its own cover headline and no footer", () => {
    const block = section("4. Este finde Reel");
    expect(cover("reel", window, 6)).toEqual({
      kicker: "20 al 22 de noviembre",
      headline: [
        fill(field(block.split("**Cover card**")[1]!, "Headline")[0]!, {
          N: "6",
        }),
      ],
      footer: null,
    });
    expect(cardKicker("reel", weekend[1]!)).toBe("Sábado 21 · 11:00 a 16:30");
  });

  it("previews with the Reel name, Friday 18:00 cutoff, and the track line last", () => {
    const music = fill(musicTemplate!, {
      title: "Intención",
      artist: "Sapajou",
    });
    expect(
      slackPreview("reel", window, "CAPTION", {
        instagram: "approval",
        track: { title: "Intención", artist: "Sapajou" },
      })
    ).toBe(
      `📸 *Este finde Reel for Fri 20 to Sun 22 Nov*: react ✅ by Fri 18:00 to publish it, or ❌ to skip it.\n\nCAPTION\n\n${music.trim()}`
    );
  });
});
