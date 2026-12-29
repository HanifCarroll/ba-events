import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import type { Browser } from "@cloudflare/playwright";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { Window } from "happy-dom";

import {
  normalizePageText,
  officialSites,
  publicPageUrl,
  readOfficialPage,
  renderedPageRead,
  siteOf,
  verifyOfficialPagesEffect,
  visibleText,
  type PageFacts,
} from "./official-page.ts";
import { officialPageRenderer } from "./render-official-page.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8");

const page = (body: string, init: ResponseInit = {}) =>
  new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    ...init,
  });
const readHtml = (html: string) => (url: string, sites: ReadonlySet<string>) =>
  readOfficialPage(url, sites, (async () => page(html)) as typeof fetch);
const sites = officialSites({
  website: "https://www.teatro.example.org",
  captions: ["Entradas: https://down.example.org/obra"],
});
const facts = {
  name: "Forever Sintético",
  date: "2026-11-23",
  time: "21:00",
  sites,
  venueWebsite: "https://www.teatro.example.org",
};
const SHOWTIMES = `<html><head><title>Sala Sintética</title><script>var s = "LUNES 1 ENERO 09:00"</script></head><body><h1>Forever&nbsp;Sint&eacute;tico</h1>
  <div class="sp-funcion-fecha">
      LUNES 23 NOVIEMBRE
  </div>
  <div class="sp-funcion-hora">21:00</div>
  <p hidden>LUNES 23 DE NOVIEMBRE 21:00</p><p style="display: none">MIÉRCOLES 25 NOVIEMBRE</p>
  <p>Teatro&nbsp;Sint&eacute;tico, Pasaje Ficticio 1234</p>
</body></html>`;
const evidence = (
  url: string,
  excerpt: string,
  fields: Array<"date" | "time" | "venue" | "doors_time"> = ["date", "time"]
) => ({ kind: "official_page" as const, url, fields, excerpt });
describe("official-page evidence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.live.each(["–", "—", "-", "|"])(
    "accepts a venue or final host brand after %s",
    (separator) =>
      Effect.gen(function* () {
        const url = "https://www.teatroelanden.example/obra";
        const check = (html: string, venueName?: string) =>
          verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            { ...facts, venueName, sites: officialSites({ website: url }) },
            readHtml(`${html}<p>${officialQuote}</p>`)
          );
        expect(
          yield* check(
            `<title>${facts.name} ${separator} TEATRO EL ANDÉN</title>`
          )
        ).toEqual([]);
        expect(
          yield* check(
            `<h1>${facts.name} ${separator} Sala del Río</h1>`,
            "SALA DEL RIO"
          )
        ).toEqual([]);
      })
  );

  it.live(
    "does not drop unrelated suffixes or replace an unrelated H1 with a suffixed title",
    () =>
      Effect.gen(function* () {
        const check = (html: string) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, officialQuote)],
            { ...facts, venueName: "Sala del Río" },
            readHtml(`${html}<p>${officialQuote}</p>`)
          );
        expect(
          yield* check(`<title>${facts.name} – Sala del Río Norte</title>`)
        ).toEqual([expect.stringContaining("does not name")]);
        expect(
          yield* check(
            `<title>${facts.name} – Sala del Río</title><h1>Otro espectáculo</h1>`
          )
        ).toEqual([expect.stringContaining("does not name")]);
      })
  );

  it.live.each([
    ["Wednesday, December 16  •  7 PM - 9 PM", "19:00"],
    ["Wednesday, December 16 • 19pm - 21pm", "19:00"],
    ["Wednesday, December 16, 2026\u00a0 •   7:30 PM - 9 PM", "19:30"],
  ])("reads an English date and range start: %s", ([line, time]) =>
    Effect.gen(function* () {
      const url = "https://www.eventbrite.com.ar/e/funcion-sintetica";
      expect(
        yield* verifyOfficialPagesEffect(
          [evidence(url, line)],
          { ...facts, date: "2026-12-16", time },
          readHtml(`<h1>${facts.name}</h1><p>${line}</p>`)
        )
      ).toEqual([]);
    })
  );

  it.live.each([
    ["Sábado 19 de diciembre a las 24:00", "2026-12-20"],
    ["Sábado 31 de octubre a las 24 h", "2026-11-01"],
    ["Jueves 31 de diciembre de 2026 a las 24 hs", "2027-01-01"],
  ])("reads the next day's midnight from %s", ([line, date]) =>
    Effect.gen(function* () {
      const reasons = yield* verifyOfficialPagesEffect(
        [evidence(officialUrl, line)],
        { ...facts, date, time: "00:00" },
        readHtml(`<h1>${facts.name}</h1><p>${line}</p>`)
      );

      expect(reasons).toEqual([]);
    })
  );

  it.live.each([
    ["Sábado 19 de diciembre a las 24:00", "2026-12-19", "00:00"],
    ["Sábado 19 de diciembre a las 24:00", "2026-12-20", "00:30"],
    ["Domingo 19 de diciembre a las 24:00", "2026-12-20", "00:00"],
    ["Sábado 19 de noviembre a las 24:00", "2026-12-20", "00:00"],
    ["Jueves 31 de diciembre de 2025 a las 24 hs", "2027-01-01", "00:00"],
    ["Sábado 19 a las 24:00", "2026-12-20", "00:00"],
    ["Sábado 19 de diciembre de 21:00 a 24:00", "2026-12-20", "00:00"],
    ["Sábado 19 de diciembre hasta las 24:00", "2026-12-20", "00:00"],
    [
      "Sábado 19 de diciembre a las 24 hs de anticipación",
      "2026-12-20",
      "00:00",
    ],
    ["Sábado 19 de diciembre: 24 hs de música", "2026-12-20", "00:00"],
    [
      "Inscripciones hasta: sábado 19 de diciembre a las 24:00",
      "2026-12-20",
      "00:00",
      "sábado 19 de diciembre a las 24:00",
    ],
    [
      "Inscripciones hasta: sábado 19 de diciembre a las 24:00",
      "2026-12-20",
      "00:00",
    ],
    ["Sábado 19 de diciembre a las 24:15", "2026-12-20", "00:00"],
    ["Sábado 19 de diciembre a las 24:00 o 01:00", "2026-12-20", "00:00"],
    [
      "Domingo 19 de diciembre a las 24:00",
      "2026-12-20",
      "00:00",
      "19 de diciembre a las 24:00",
    ],
    ["Sábado 19 de diciembre a las 24:00", "2026-12-20", "00:00", "24:00"],
    ["Sábado 19 de diciembre a las 24:00", "2026-13-01", "00:00"],
  ])(
    "does not verify %s for %s at %s (quote: %s)",
    ([line, date, time, excerpt = line]) =>
      Effect.gen(function* () {
        const reasons = yield* verifyOfficialPagesEffect(
          [evidence(officialUrl, excerpt)],
          { ...facts, date, time },
          readHtml(`<h1>${facts.name}</h1><p>${line}</p>`)
        );

        expect(reasons).not.toEqual([]);
      })
  );

  it.live(
    "does not verify the printed date when the date-only quote omits the midnight clock",
    () =>
      Effect.gen(function* () {
        const excerpt = "Sábado 19 de diciembre";
        const reasons = yield* verifyOfficialPagesEffect(
          [evidence(officialUrl, excerpt, ["date"])],
          { ...facts, date: "2026-12-19", time: "00:00" },
          readHtml(`<h1>${facts.name}</h1><p>${excerpt} a las 24:00</p>`)
        );

        expect(reasons).not.toEqual([]);
      })
  );

  it.live(
    "does not shift a date when the quote clips a midnight duration",
    () =>
      Effect.gen(function* () {
        const excerpt = "Sábado 19 de diciembre a las 24 hs";
        const reasons = yield* verifyOfficialPagesEffect(
          [evidence(officialUrl, excerpt, ["date"])],
          { ...facts, date: "2026-12-20", time: "00:00" },
          readHtml(`<h1>${facts.name}</h1><p>${excerpt} de anticipación</p>`)
        );

        expect(reasons).not.toEqual([]);
      })
  );

  it.live.each([
    [
      "Wednesday, December 16 • 7 PM - 9 PM",
      "2026-12-17",
      "19:00",
      "does not state the day 17",
    ],
    [
      "Wednesday, December 16 • 7 PM - 9 PM",
      "2026-12-16",
      "21:00",
      "does not state the time 21:00",
    ],
    [
      "Thursday, December 16 • 7 PM - 9 PM",
      "2026-12-16",
      "19:00",
      "states a weekday that does not match",
    ],
    [
      "Wednesday, November 16 • 7 PM - 9 PM",
      "2026-12-16",
      "19:00",
      "does not state the month 12",
    ],
    [
      "Wednesday, December 16, 2027 • 7 PM - 9 PM",
      "2026-12-16",
      "19:00",
      "does not state the year 2026",
    ],
    [
      "Wednesday, December 16 • 7 PM • 9 PM",
      "2026-12-16",
      "19:00",
      "lists multiple dates or start times",
    ],
  ])(
    "rejects an English excerpt with conflicting evidence: %s for %s at %s",
    ([line, date, time, reason]) =>
      Effect.gen(function* () {
        const url = "https://www.eventbrite.com.ar/e/funcion-sintetica";
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, line)],
            { ...facts, date, time },
            readHtml(`<h1>${facts.name}</h1><p>${line}</p>`)
          )
        ).toEqual([expect.stringContaining(reason)]);
      })
  );

  it.live(
    "reads a comma clock on an official page without mistaking it for a list",
    () =>
      Effect.gen(function* () {
        const quote = "Lunes 23 de noviembre • 17,30 hs";
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, quote)],
            { ...facts, time: "17:30" },
            readHtml(`<h1>${facts.name}</h1><p>${quote}</p>`)
          )
        ).toEqual([]);
      })
  );

  it.live.each(["alternativa.ar", "www.alternativa.ar"])(
    "trusts the exact Alternativa seller host %s",
    (host) =>
      Effect.gen(function* () {
        const url = `https://${host}/entradas1-funcion-sintetica`;
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            facts,
            readHtml(
              `<title>Alternativa Teatral – ${facts.name}</title><p>${officialQuote}</p>`
            )
          )
        ).toEqual([]);
      })
  );

  it.live.each([
    "pagos.alternativa.ar",
    "www.pagos.alternativa.ar",
    "alternativa.ar.example.net",
    "pagos.alternativateatral.com",
  ])("does not authorize %s as an Alternativa seller", (host) =>
    Effect.gen(function* () {
      const url = `https://${host}/entradas1-funcion-sintetica`;
      const read = vi.fn(
        readHtml(`<h1>${facts.name}</h1><p>${officialQuote}</p>`)
      );
      expect(
        yield* verifyOfficialPagesEffect(
          [evidence(url, officialQuote)],
          facts,
          read
        )
      ).toEqual([expect.stringContaining("or a known ticket seller")]);
      expect(read).not.toHaveBeenCalled();
    })
  );

  it.live(
    "does not authorize an Alternativa subdomain reached by redirect",
    () =>
      Effect.gen(function* () {
        const url = "https://www.alternativa.ar/entradas1-funcion-sintetica";
        const fetcher = vi.fn(
          async () =>
            new Response(null, {
              status: 302,
              headers: { location: "https://pagos.alternativa.ar/entradas1" },
            })
        );
        const reasons = yield* verifyOfficialPagesEffect(
          [evidence(url, officialQuote)],
          facts,
          (address, allowed) => readOfficialPage(address, allowed, fetcher)
        );
        expect(reasons).toEqual([
          expect.stringContaining("redirected to pagos.alternativa.ar"),
        ]);
        expect(fetcher).toHaveBeenCalledOnce();
      })
  );

  it.live(
    "ignores standalone hashtag tokens, not unrelated H1 title words",
    () =>
      Effect.gen(function* () {
        const url = "https://www.passline.com/eventos/funcion-sintetica";
        const check = (heading: string) =>
          verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            facts,
            readHtml(
              `<title>Passline - ${facts.name}</title><h1>${heading}</h1><p>${officialQuote}</p>`
            )
          );
        expect(yield* check(`#teátro | ${facts.name} — (#estreno_2)`)).toEqual(
          []
        );
        expect(yield* check(`#teátro | Otro Forever Sintético`)).toEqual([
          expect.stringContaining("does not name"),
        ]);
        expect(yield* check(`${facts.name}#secuela`)).toEqual([
          expect.stringContaining("does not name"),
        ]);
      })
  );

  describe("Atlas Cines selected-day citations", () => {
    const url =
      "https://www.atlascines.com/pelicula/funcion-sintetica?dia=2026-12-11";
    const date = "2026-12-11",
      time = "16:40",
      tabs = "HOY 11 DIC MAÑ 12 DIC DOM 13 DIC";
    const excerpt = `${tabs} Sala Sintética 16:40`;
    const showtime = '<a class="hora" data-inicio="20261211 16:40">16:40</a>';
    const html = (
      times: string
    ) => `<h1>${facts.name}</h1><section aria-labelledby="t-horarios">
      <nav class="dias"><a class="dia" aria-current="page"><span>HOY</span><span>11</span><span>DIC</span></a>
      <a class="dia"><span>MAÑ</span><span>12</span><span>DIC</span></a><a class="dia">DOM 13 DIC</a></nav>
      <div class="cine-funcs"><h3>Sala Sintética</h3><div>${times}</div></div></section>`;
    const at = { ...facts, date, time, sites: officialSites({ website: url }) };
    const verify = (
      quote = excerpt,
      changes: Partial<PageFacts> = {},
      times = showtime,
      address = url
    ) =>
      verifyOfficialPagesEffect(
        [evidence(address, quote)],
        { ...at, ...changes },
        readHtml(html(times))
      );

    it.live("separates other day tabs from one selected Start Time", () =>
      Effect.gen(function* () {
        expect(yield* verify()).toEqual([]);
        expect(yield* verify(excerpt.replace(/^HOY /, ""))).toEqual([]);
      })
    );
    it.live("uses the active MAÑ tab rather than the first tab", () =>
      Effect.gen(function* () {
        const next = url.replace("2026-12-11", "2026-12-12");
        const body = html(showtime.replace("20261211", "20261212"))
          .replace(' aria-current="page"', "")
          .replace(
            '<a class="dia"><span>MAÑ',
            '<a class="dia" aria-current="page"><span>MAÑ'
          );
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(next, "MAÑ 12 DIC DOM 13 DIC Sala Sintética 16:40")],
            { ...at, date: "2026-12-12" },
            readHtml(body)
          )
        ).toEqual([]);
      })
    );
    it.live(
      "accepts a canonical redirect that drops dia only when the page still confirms the same day",
      () =>
        Effect.gen(function* () {
          const read = (address: string, allowed: ReadonlySet<string>) =>
            readOfficialPage(address, allowed, async (input) =>
              String(input) === address
                ? new Response(null, {
                    status: 301,
                    headers: { location: address.split("?")[0] },
                  })
                : page(html(showtime))
            );
          expect(
            yield* verifyOfficialPagesEffect([evidence(url, excerpt)], at, read)
          ).toEqual([]);
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(url.replace("-11", "-12"), excerpt)],
              at,
              read
            )
          ).toEqual([expect.stringContaining("selected cinema day")]);
        })
    );
    it.live(
      "rejects the wrong day, the wrong time, a bare day, and alternative Start Times",
      () =>
        Effect.gen(function* () {
          expect(yield* verify(excerpt, { date: "2026-12-12" })).toEqual([
            expect.stringContaining("selected cinema day"),
          ]);
          expect(yield* verify(excerpt, { time: "18:40" })).toEqual([
            expect.stringContaining("does not state the time 18:40"),
          ]);
          expect(yield* verify("11 DIC")).toEqual([
            expect.stringContaining("too short"),
          ]);
          expect(
            yield* verify(
              `${excerpt} / 18:40`,
              {},
              `${showtime} / ${showtime.replaceAll("16:40", "18:40")}`
            )
          ).toEqual([expect.stringContaining("multiple dates or start times")]);
          expect(
            yield* verify(excerpt, {}, showtime.replace("20261211", "20261212"))
          ).toEqual([expect.stringContaining("selected cinema day")]);
          expect(
            yield* verify("MAÑ 12 DIC DOM 13 DIC Sala Sintética 16:40")
          ).toEqual([expect.stringContaining("selected cinema day")]);
          expect(yield* verify(excerpt, { name: "Otra película" })).toEqual([
            expect.stringContaining("does not name"),
          ]);
        })
    );
    it.live(
      "uses ordinary excerpt checks for an Atlas Cines URL without dia",
      () =>
        Effect.gen(function* () {
          const ordinary = url.split("?")[0];
          const line = "Viernes 11 de diciembre, 16:40";
          const read = readHtml(`${html(showtime)}<p>${line}</p>`);
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(ordinary, line)],
              at,
              read
            )
          ).toEqual([]);
          expect(yield* verify(excerpt, {}, showtime, ordinary)).toEqual([
            expect.stringContaining("multiple dates or start times"),
          ]);
        })
    );
    it.live(
      "does not treat dia on unrelated pages as a selected cinema day",
      () =>
        Effect.gen(function* () {
          const other = url.replace("www.atlascines.com", "teatro.example.org");
          expect(yield* verify(excerpt, { sites }, showtime, other)).toEqual([
            expect.stringContaining("multiple dates or start times"),
          ]);
        })
    );
  });

  it.live.each([
    "Puerta 20 hs | Show 20:30 hs",
    "Acceso:20 (por boletería) | Música a las 20:30",
  ])("verifies both clocks the agent cites on one line: %s", (excerpt) =>
    Effect.gen(function* () {
      const at = { ...facts, time: "20:30", doorsTime: "20:00" };
      const read = readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`);
      expect(
        yield* verifyOfficialPagesEffect(
          [evidence(officialUrl, excerpt, ["doors_time", "time"])],
          at,
          read
        )
      ).toEqual([]);
    })
  );

  it.live.each([
    ["Lunes 23 de noviembre, de 20 a 24 h", "20:00", "00:00"],
    ["Lunes 23 - 21 hs", "21:00", "23:00"],
    ["Lunes 23 21 hs", "21:00", "23:21"],
    ["23/11 21 hs", "21:00", "11:21"],
    ["Lunes 23 desde las 21", "21:00", "21:30"],
    ["Lunes 23 21 30hrs", "21:30", "21:00"],
    ["Lunes 23 de noviembre: 18 a 21 hs", "18:00", "21:00"],
    ["Lunes 23 de noviembre, 18–21 hs", "18:00", "21:00"],
    ["Show 21 hs $8000 anticipada", "21:00", "20:00"],
    ["Precios: 10–15:50 USD. Show: 21 hs", "21:00", "10:00"],
    ["Duración: de 2 a 3 horas. Show: 21 hs", "21:00", "02:00"],
    ["de 9 a 13 horas. Show: 13 horas", "13:00", "12:00"],
    ["de 8 a 11 pm. Puerta: 21 hs", "21:00", "23:00"],
  ])(
    "uses shared clock rules without losing the page date in %s",
    ([excerpt, time, invalid]) =>
      Effect.gen(function* () {
        const read = readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`);
        const citation = evidence(officialUrl, excerpt, ["time"]);
        const verify = (time: string) =>
          verifyOfficialPagesEffect([citation], { ...facts, time }, read);
        expect(yield* verify(time)).toEqual([]);
        expect(yield* verify(invalid)).toEqual([
          `Official page excerpt does not state the time ${invalid}: ${officialUrl}`,
        ]);
      })
  );

  it.live.each([
    ["Viernes", "states a weekday that does not match 2026-11-23"],
    ["Diciembre", "does not state the month 11"],
    ["2027", "does not state the year 2026"],
    ["Lunes", null],
    ["Noviembre", null],
    ["2026", null],
  ])(
    "checks a partial calendar constraint before a clock with no day number: %s",
    ([prefix, reason]) =>
      Effect.gen(function* () {
        const clock = "Show 21:00";
        const line = `${prefix}: ${clock}`;
        const read = readHtml(`<h1>${facts.name}</h1><p>${line}</p>`);
        for (const quote of [line, clock]) {
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(officialUrl, quote, ["time"])],
              facts,
              read
            )
          ).toEqual(
            reason ? [`Official page excerpt ${reason}: ${officialUrl}`] : []
          );
        }
      })
  );

  it.live.each(["/", "|"])(
    "rejects alternative performance clocks with parenthetical notes and a %s separator",
    (separator) =>
      Effect.gen(function* () {
        const first = "18:00 (primera función)";
        const line = `Lunes 23 de noviembre: ${first} ${separator} 21:00 (segunda función)`;
        const read = readHtml(`<h1>${facts.name}</h1><p>${line}</p>`);
        const at = { ...facts, doorsTime: "18:00" };
        const reason = `Official page excerpt lists multiple dates or start times; cite the single occurrence's line: ${officialUrl}`;
        const verify = (citation: ReturnType<typeof evidence>) =>
          verifyOfficialPagesEffect([citation], at, read);
        expect(
          yield* verify(
            evidence(officialUrl, line, ["date", "doors_time", "time"])
          )
        ).toEqual([reason]);
        expect(
          yield* verify(evidence(officialUrl, first, ["doors_time"]))
        ).toEqual([reason]);
      })
  );

  it.live(
    "accepts the start, not the end, of a compact slash range with an hours unit",
    () =>
      Effect.gen(function* () {
        const excerpt = "INAUGURACIÓN 23 DE NOVIEMBRE 18/20 h";
        const verify = (line: string, time: string, quote = line) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, quote, ["time"])],
            { ...facts, time },
            readHtml(`<h1>${facts.name}</h1><p>${line}</p>`)
          );
        expect(yield* verify(excerpt, "18:00")).toEqual([]);
        expect(yield* verify(excerpt.replace(" h", " hs"), "18:00")).toEqual(
          []
        );
        expect(yield* verify("Inauguración 23/11, 18/20 h", "18:00")).toEqual(
          []
        );
        expect(yield* verify(excerpt, "20:00")).toEqual([
          `Official page excerpt does not state the time 20:00: ${officialUrl}`,
        ]);
        expect(
          yield* verify(excerpt, "18:00", "INAUGURACIÓN 23 DE NOVIEMBRE 18")
        ).toEqual([
          `Official page excerpt cuts a clock token; quote the complete date and time: ${officialUrl}`,
        ]);
        expect(yield* verify("INAUGURACIÓN 23/11", "23:00")).toEqual([
          `Official page excerpt does not state the time 23:00: ${officialUrl}`,
        ]);
      })
  );

  it.live(
    "requires two printed digits per slash-range hour and tells operators not to pad quotes",
    () =>
      Effect.gen(function* () {
        const verify = (hours: string, time: string, quotedHours = hours) => {
          const line = `Lunes 23 de noviembre ${hours}`;
          return verifyOfficialPagesEffect(
            [evidence(officialUrl, `Lunes 23 de noviembre ${quotedHours}`)],
            { ...facts, time },
            readHtml(`<h1>${facts.name}</h1><p>${line}</p>`)
          );
        };
        expect(yield* verify("09/12 h", "09:00")).toEqual([]);
        for (const [source, padded, time] of [
          ["9/12 h", "09/12 h", "09:00"],
          ["06/9 h", "06/09 h", "06:00"],
        ]) {
          expect((yield* verify(source, time))[0]).toContain(
            "lists multiple dates or start times"
          );
          expect((yield* verify(source, time, padded))[0]).toContain(
            "must be an excerpt of the page's visible text"
          );
        }
        const runbook = readFileSync(
          new URL("../../../../docs/instagram-intake.md", import.meta.url),
          "utf8"
        );
        const rangeGuidance = runbook
          .split("\n")
          .find((line) => line.includes("18/20 h"));
        expect(rangeGuidance).toContain(
          "Both hours must have two digits as printed"
        );
        expect(rangeGuidance).toContain("Do not pad a source excerpt");
      })
  );

  it("accepts only public HTTPS host names", () => {
    expect(publicPageUrl("https://www.teatro-sintetico.com.ar/obra/x/")).toBe(
      true
    );
    for (const url of [
      "http://teatro.example.org/",
      "https://127.0.0.1/",
      "https://10.0.0.8/",
      "https://[::1]/",
      "https://printer.local/",
      "https://localhost/",
      "https://user:pw@example.org/",
      "https://example.org:8443/",
      "https://intranet/",
      "not a url",
    ]) {
      expect(publicPageUrl(url), url).toBe(false);
    }
  });

  it("reads visible text only: no scripts, head, or hidden elements", () => {
    const text = visibleText(SHOWTIMES);
    expect(text).toContain("LUNES 23 NOVIEMBRE");
    expect(text).toContain("Teatro\u00a0Sintético");
    expect(text).not.toContain("ENERO");
    expect(text).not.toContain("LUNES 23 DE NOVIEMBRE");
    expect(text).not.toContain("MIÉRCOLES");
    expect(text).not.toContain("Sala Sintética");
  });

  it.live(
    "matches the Picadero shape across separate date and time elements, case, and accents",
    () =>
      Effect.gen(function* () {
        const reasons = yield* verifyOfficialPagesEffect(
          [
            evidence(
              "https://teatro.example.org/obra",
              "Lunes 23 noviembre 21:00"
            ),
            evidence(
              "https://teatro.example.org/obra",
              "teatro sintetico, pasaje ficticio 1234",
              ["venue"]
            ),
          ],
          facts,
          readHtml(SHOWTIMES)
        );
        expect(reasons).toEqual([]);
        expect(normalizePageText(" Á  b\u00a0C ")).toBe("a b c");
        expect(
          normalizePageText(
            visibleText("<p><span>LUNES</span><span>23</span></p>")
          )
        ).toBe("lunes 23");
      })
  );

  it.live(
    'keeps token boundaries: "sábado 2 21:00" is not "sábado 22 1:00" or "12 21:00"',
    () =>
      Effect.gen(function* () {
        const page = readHtml(
          "<h1>Forever Sintético</h1><p>sábado 22 1:00</p><p>viernes 12 21:00</p>"
        );
        const day2 = { ...facts, date: "2026-05-02" };
        for (const excerpt of ["sábado 2 21:00", "el 2 21:00 y más"]) {
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence("https://teatro.example.org/obra", excerpt)],
              day2,
              page
            )
          ).toEqual([
            "Official page evidence must be an excerpt of the page's visible text: https://teatro.example.org/obra",
          ]);
        }
      })
  );

  it.live(
    "requires the show's name on the page and the cited date and time in the excerpt",
    () =>
      Effect.gen(function* () {
        const run = (
          excerpt: string,
          fields?: Array<"date" | "time">,
          html = SHOWTIMES,
          at = facts
        ) =>
          verifyOfficialPagesEffect(
            [evidence("https://teatro.example.org/obra", excerpt, fields)],
            at,
            readHtml(html)
          );
        expect(
          yield* run(
            "LUNES 23 NOVIEMBRE 21:00",
            undefined,
            SHOWTIMES.replace(/Forever&nbsp;Sint&eacute;tico/, "Otra obra")
          )
        ).toEqual([
          'Official page does not name "Forever Sintético" (page title: "Sala Sintética"; H1: "Otra obra"): https://teatro.example.org/obra',
        ]);
        expect(
          yield* run(
            "NOVIEMBRE 2026 en cartel",
            ["date"],
            "<h1>Forever Sintético</h1><p>NOVIEMBRE 2026 en cartel</p>"
          )
        ).toEqual([
          "Official page excerpt does not state the day 23: https://teatro.example.org/obra",
        ]);
        expect(
          yield* run("LUNES 23 NOVIEMBRE 21:00", undefined, SHOWTIMES, {
            ...facts,
            time: "21:30",
          })
        ).toEqual([
          "Official page excerpt does not state the time 21:30: https://teatro.example.org/obra",
        ]);
        // Leading zeros and 12-hour times with p.m. count.
        expect(
          yield* run(
            "lunes 02/11 9 p.m.",
            undefined,
            "<h1>Forever Sintético</h1><p>Lunes 02/11 9 p.m.</p>",
            { ...facts, date: "2026-11-02" }
          )
        ).toEqual([]);
      })
  );

  it.live.each([
    ["viernes 20.11 21:00 hs", "2026-11-21", "20:00", "day 21"],
    ["viernes 20.11 21:00 hs", "2026-11-20", "20:00", "time 20:00"],
    ["viernes 20.11 21:00 hs", "2026-12-20", "21:00", "month 12"],
    ["20/11/2025, 18:30 hs", "2026-11-20", "18:30", "year 2026"],
    ["Empieza el sáb 28 de nov 2025 22:00", "2026-11-28", "22:00", "year 2026"],
    [
      "Viernes 20 de noviembre del 2025 a las 21:00",
      "2026-11-20",
      "21:00",
      "year 2026",
    ],
    ["diciembre: viernes 20 a las 21:00", "2026-11-20", "21:00", "month 11"],
    ["viernes 20/11, 2025 - 21:00", "2026-11-20", "21:00", "year 2026"],
    ["20/11/2026 entradas", "2026-11-20", "20:00", "time 20:00"],
    ["21:23 hs", "2026-11-23", "21:23", "day 23"],
    [
      "Viernes, 20 de Noviembre 21:00 - 23:30 hs",
      "2026-11-20",
      "23:30",
      "time 23:30",
    ],
    [
      "viernes 20 de noviembre de 21:00 a las 23:30 hs",
      "2026-11-20",
      "23:30",
      "time 23:30",
    ],
    [
      "viernes 20 de noviembre de 21 a 23 hs",
      "2026-11-20",
      "23:00",
      "time 23:00",
    ],
    ["20/11/2026 de 21 a 23 hs", "2026-11-20", "23:00", "time 23:00"],
    ["20/11/2026 de 21 a 23:30 hs", "2026-11-20", "23:30", "time 23:30"],
    ["20/11/2026 de 8 a 10 p.m.", "2026-11-20", "22:00", "time 22:00"],
    ["2 funciones: 21:00", "2026-11-02", "21:00", "day 2"],
    ["24 MAR 21:00 hs", "2026-11-24", "21:00", "month 11"],
  ])(
    "does not use %s as evidence for %s at %s",
    ([excerpt, date, time, missing]) =>
      Effect.gen(function* () {
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt)],
            { ...facts, date, time },
            readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`)
          )
        ).toEqual([
          `Official page excerpt does not state the ${missing}: ${officialUrl}`,
        ]);
      })
  );

  it.live.each([
    ["Empieza el sáb 28 de nov 2026 22:00", "2026-11-28", "22:00"],
    ["20/11/2026, 18:30 hs", "2026-11-20", "18:30"],
    ["viernes 20/11/2026 - 21:00 hs", "2026-11-20", "21:00"],
    ["VIE 15 ENE 20:30 hs", "2027-01-15", "20:30"],
    ["MAR 24 NOV 21:00 hs", "2026-11-24", "21:00"],
    ["24 MAR 21:00 hs", "2027-03-24", "21:00"],
    ["viernes 20 de noviembre a las 20.30 hs", "2026-11-20", "20:30"],
    ["viernes 20 de noviembre a las 21", "2026-11-20", "21:00"],
    ["Noviembre: viernes 20 a las 21", "2026-11-20", "21:00"],
    ["viernes 20/11, 2026 - 21:00", "2026-11-20", "21:00"],
    ["viernes 20/11/26, 21:00 hs", "2026-11-20", "21:00"],
    ["17 de 12 de 2026: Puerta 20 hs | Show 21 hs", "2026-12-17", "21:00"],
    ["17 dic/2026 - Puerta 20 hs | Show 21 hs", "2026-12-17", "21:00"],
    ["viernes 20 de noviembre 21:00 hasta 23:30 hs", "2026-11-20", "21:00"],
    ["Viernes, 20 de Noviembre\n21:00 - 23:30 hs", "2026-11-20", "21:00"],
    ["viernes 20 de noviembre de 21:00 a las 23:30 hs", "2026-11-20", "21:00"],
    ["viernes 20 de noviembre de 21 a 23 hs", "2026-11-20", "21:00"],
    ["20/11/2026 de 21 a 23 hs", "2026-11-20", "21:00"],
    ["20/11/2026 de 21 a 23:30 hs", "2026-11-20", "21:00"],
    ["19/12, de 17 a 23", "2026-12-19", "17:00"],
    ["20/11/2026 21:00-23:30 hs", "2026-11-20", "21:00"],
    ["20/11/2026 21 a 23 hs", "2026-11-20", "21:00"],
    ["viernes 20 a las 21 hs", "2026-11-20", "21:00"],
    ["día 20 a las 21:00", "2026-11-20", "21:00"],
    ["viernes: 20 (función especial) 21:00 hs", "2026-11-20", "21:00"],
    ["sábado el 21 - 18:00 hs", "2026-11-21", "18:00"],
    ["día 21 - 18:00 hs", "2026-11-21", "18:00"],
    ["Noviembre 20 a las 21:00", "2026-11-20", "21:00"],
    ["viernes 20.11 21:00 hs", "2026-11-20", "21:00"],
    ["Lunes 02/11 12 a.m.", "2026-11-02", "00:00"],
  ])("accepts %s for %s at %s", ([excerpt, date, time]) =>
    Effect.gen(function* () {
      expect(
        yield* verifyOfficialPagesEffect(
          [evidence(officialUrl, excerpt)],
          { ...facts, date, time },
          readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`)
        )
      ).toEqual([]);
    })
  );

  it.live.each([
    ["Viernes 20 a las 21:00 y sábado 21 a las 18:00", "2026-11-20", "18:00"],
    ["2 funciones: 18:00 y 21:00", "2026-11-02", "21:00"],
    ["20/11/2026, 2 funciones: 18 y 21 hs", "2026-11-20", "21:00"],
    ["Viernes 20 a las 18 y 21", "2026-11-20", "18:00"],
    ["Viernes 20/11 y sábado 21 a las 18:00", "2026-11-21", "18:00"],
    ["Viernes 20/11 y sábado 21 - 18:00 hs", "2026-11-20", "21:00"],
    ["Viernes 20/11 y sábado el 21 - 18:00 hs", "2026-11-20", "21:00"],
    ["Viernes 20/11 y día 21 - 18:00 hs", "2026-11-20", "21:00"],
    ["20 y 21 de noviembre a las 18:00", "2026-11-21", "18:00"],
    ["Viernes 20 a las 18:00 y 21:00", "2026-11-20", "21:00"],
  ])(
    "asks for a single occurrence when the quote is %s",
    ([excerpt, date, time]) =>
      Effect.gen(function* () {
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt)],
            { ...facts, date, time },
            readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`)
          )
        ).toEqual([
          `Official page excerpt lists multiple dates or start times; cite the single occurrence's line: ${officialUrl}`,
        ]);
      })
  );

  it.live.each([
    ["Jueves 17 de diciembre a las 20", ":30", "2026-12-17", "20:00", "20:30"],
    ["Viernes 8 de enero a las 19", ".45 hs", "2027-01-08", "19:00", "19:45"],
    ["Domingo 10 de enero a las 18", ".15", "2027-01-10", "18:00", "18:15"],
    [
      "Lunes 23 de noviembre a las 9:00",
      " p.m.",
      "2026-11-23",
      "09:00",
      "21:00",
    ],
    ["Domingo 10 de enero 18:15", " horas", "2027-01-10", "18:15", "18:15"],
  ])(
    "requires the complete page clock token when the quote ends at %s",
    ([excerpt, tail, date, wrongTime, time]) =>
      Effect.gen(function* () {
        const line = excerpt + tail;
        const read = readHtml(`<h1>${facts.name}</h1><p>${line}</p>`);
        for (const fields of [["date"], ["time"]] as const) {
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(officialUrl, excerpt, [...fields])],
              { ...facts, date, time: wrongTime },
              read
            )
          ).toEqual([
            `Official page excerpt cuts a clock token; quote the complete date and time: ${officialUrl}`,
          ]);
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(officialUrl, line, [...fields])],
              { ...facts, date, time },
              read
            )
          ).toEqual([]);
        }
      })
  );

  it.live.each([
    [
      "Jueves 17 de diciembre: ",
      "20 / 22 hs",
      "2026-12-17",
      ["20:00", "22:00"],
    ],
    [
      "8 de enero de 2027 a las ",
      "18 | 21 horas",
      "2027-01-08",
      ["18:00", "21:00"],
    ],
    ["10 de enero de 2027: ", "17; 19 h", "2027-01-10", ["17:00", "19:00"]],
    [
      "10 de enero de 2027: ",
      "16/18/20 hs",
      "2027-01-10",
      ["16:00", "18:00", "20:00"],
    ],
    [
      "10 de enero de 2027: ",
      "16 y 18/20 hs",
      "2027-01-10",
      ["16:00", "18:00"],
    ],
    ["10 de enero de 2027: ", "18/20 hs, 22", "2027-01-10", ["18:00", "22:00"]],
    ["10 de enero de 2027: ", "19 y 21:30", "2027-01-10", ["19:00", "21:30"]],
  ] as const)(
    "holds shared-unit time lists: %s%s",
    ([dateLabel, clocks, date, times]) =>
      Effect.gen(function* () {
        const line = dateLabel + clocks;
        const read = readHtml(`<h1>${facts.name}</h1><p>${line}</p>`);
        for (const time of times) {
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(officialUrl, line)],
              { ...facts, date, time },
              read
            )
          ).toEqual([
            `Official page excerpt lists multiple dates or start times; cite the single occurrence's line: ${officialUrl}`,
          ]);
        }
        if (dateLabel.endsWith("a las ")) {
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(officialUrl, dateLabel + clocks.slice(0, 2))],
              { ...facts, date, time: times[0] },
              read
            )
          ).toEqual([
            `Official page excerpt lists multiple dates or start times; cite the single occurrence's line: ${officialUrl}`,
          ]);
        }
      })
  );

  it.live.each([
    ["Sábados hasta el ", "20 de diciembre 21 hs", "2026-12-20", "21:00"],
    ["En cartel al ", "08/01/2027 a las 19:30", "2027-01-08", "19:30"],
    ["Disponible hasta el día ", "10 18:15", "2027-01-10", "18:15"],
    ["En cartel hasta ", "Vie. 8 de enero 19:30", "2027-01-08", "19:30"],
    ["Del 8 a ", "10 de enero 18:15", "2027-01-10", "18:15"],
  ])(
    "does not take a run end as a performance date: %s%s",
    ([prefix, dateAndTime, date, time]) =>
      Effect.gen(function* () {
        const line = prefix + dateAndTime;
        const read = readHtml(`<h1>${facts.name}</h1><p>${line}</p>`);
        for (const excerpt of [
          line,
          ...(dateAndTime === "10 18:15" ? ["día 10 18:15"] : [dateAndTime]),
        ]) {
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(officialUrl, excerpt)],
              { ...facts, date, time },
              read
            )
          ).toEqual([
            `Official page excerpt states the end of a run, not a performance date: ${officialUrl}`,
          ]);
        }
      })
  );

  it.live.each([
    ["Puertas:21", "21:00"],
    ["Abrimos las puertas a las 21h", "21:00"],
    ["Ingreso 17h", "17:00"],
    ["Ingreso a las 20.30", "20:30"],
    [
      "Ingreso a las 20:30. Servimos la cena y luego comienza el espectáculo",
      "20:30",
    ],
    [
      "Ingreso a las 20:30. El espectáculo comienza después de la cena.",
      "20:30",
    ],
    [
      "Ingreso a las 21. A las 21:45 aproximadamente comienza el espectáculo.",
      "21:00",
    ],
    ["Apertura de sala 21 hs", "21:00"],
    ["20.30", "20:30"],
  ])(
    "matches a clock in the excerpt cited for doors: %s",
    ([excerpt, doorsTime]) =>
      Effect.gen(function* () {
        const name = "Cuarteto Prisma";
        const url = "https://sala-nube.example.com/entradas/prisma";
        const available = {
          ...facts,
          name,
          time: null,
          doorsTime,
          sites: officialSites({ website: url }),
        };
        const read = readHtml(`<h1>${name}</h1><p>${excerpt}</p>`);
        const verify = (
          fields: Parameters<typeof evidence>[2],
          at: PageFacts = available,
          page = read,
          quote = excerpt
        ) =>
          verifyOfficialPagesEffect([evidence(url, quote, fields)], at, page);
        expect(yield* verify(["doors_time"])).toEqual([]);
        expect(
          yield* verify(["doors_time"], { ...available, doorsTime: "19:00" })
        ).toEqual([
          `Official page excerpt does not state the doors time 19:00: ${url}`,
        ]);
        expect(
          yield* verify(
            ["doors_time"],
            available,
            readHtml(`<h1>Otro show</h1><p>${excerpt}</p>`)
          )
        ).toEqual([
          `Official page does not name "${name}" (H1: "Otro show"): ${url}`,
        ]);
        expect(yield* verify(["date", "doors_time"])).toHaveLength(1);
        expect(
          yield* verify(["doors_time"], {
            ...available,
            doorsDate: "2026-11-24",
          })
        ).toHaveLength(1);
      })
  );

  it.live(
    "rejects a fabricated entry quote and a clock present only outside the quoted entry",
    () =>
      Effect.gen(function* () {
        const read = readHtml(
          `<h1>${facts.name}</h1><p>Ingreso 20 hs</p><p>Show 21 hs</p>`
        );
        const at = { ...facts, time: null, doorsTime: "21:00" };
        const verify = (quote: string) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, quote, ["doors_time"])],
            at,
            read
          );
        expect(yield* verify("Ingreso 21 hs")).toEqual([
          `Official page evidence must be an excerpt of the page's visible text: ${officialUrl}`,
        ]);
        expect(yield* verify("Ingreso 20 hs")).toEqual([
          `Official page excerpt does not state the doors time 21:00: ${officialUrl}`,
        ]);
      })
  );

  it.live(
    "checks the full clock in rendered text as well as in static HTML",
    () =>
      Effect.gen(function* () {
        const excerpt = "Ingreso 9:00";
        const render = async () =>
          renderedPageRead(officialUrl, {
            url: officialUrl,
            title: facts.name,
            headings: [{ text: facts.name }],
            hasH1: true,
            ogTitle: null,
            siteName: null,
            visible: `${facts.name}\n${excerpt} p. m.`,
            challenge: false,
            nextData: "",
            fanzLinks: [],
            singleDate: "",
          });
        const at = { ...facts, time: null, doorsTime: "21:00" };
        const verify = (quote: string) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, quote, ["doors_time"])],
            at,
            readHtml(`<h1>${facts.name}</h1>`),
            render
          );
        expect(yield* verify(excerpt)).toEqual([
          `Official page excerpt cuts a clock token; quote the complete date and time: ${officialUrl}`,
        ]);
        expect(yield* verify(excerpt + " p. m.")).toEqual([]);
      })
  );

  it.live.each([
    ["Sábado 22 de noviembre 21:00", false],
    ["Sábados 22 de noviembre 21:00", false],
    ["21:00 Mar. 22", false],
    ["Domingo 22 de noviembre 21:00", true],
    ["Domingos 22 de noviembre 21:00", true],
    ["22 de noviembre 21:00", true],
  ] as const)(
    "checks explicit weekdays on ordinary timing excerpts: %s",
    ([excerpt, matches]) =>
      Effect.gen(function* () {
        const date = "2026-11-22";
        for (const field of ["date", "time"] as const) {
          const reasons = yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt, [field])],
            { ...facts, date },
            readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`)
          );
          expect(reasons).toEqual(
            matches
              ? []
              : [
                  `Official page excerpt states a weekday that does not match ${date}: ${officialUrl}`,
                ]
          );
        }
      })
  );

  it.live.each([
    ["Miérc.", "17 de diciembre 20:30", "20:30", "2026-12-17", "2025-12-17"],
    ["mier", "13 de enero 19 hs", "19:00", "2028-01-13", "2027-01-13"],
    ["mié.", "13 de enero 19 hs", "19:00", "2028-01-13", "2027-01-13"],
    ["juev", "8 de enero 18:30", "18:30", "2027-01-08", "2026-01-08"],
    ["vier.", "9 de enero 18:30", "18:30", "2027-01-09", "2026-01-09"],
    ["lun.", "11 de enero 18:30", "18:30", "2026-01-11", "2027-01-11"],
    ["mar.", "12 de enero 18:30", "18:30", "2026-01-12", "2027-01-12"],
    ["sáb", "9 de enero 18:30", "18:30", "2026-01-09", "2027-01-09"],
    ["dom.", "10 de enero 18:30", "18:30", "2026-01-10", "2027-01-10"],
  ])(
    "checks abbreviated weekday %s against the stated date",
    ([weekday, dateAndTime, time, wrongDate, date]) =>
      Effect.gen(function* () {
        const excerpt = `${weekday} ${dateAndTime}`;
        const read = readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`);
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt)],
            { ...facts, date, time },
            read
          )
        ).toEqual([]);
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt)],
            { ...facts, date: wrongDate, time },
            read
          )
        ).toEqual([
          `Official page excerpt states a weekday that does not match ${wrongDate}: ${officialUrl}`,
        ]);
      })
  );

  it.live.each([
    ["Jueves 17 de enero - Puerta 20 hs | Show 21 hs", "2027-01-17"],
    ["Jue. 17/01/2027 - Puerta 20 hs | Show 21 hs", "2027-01-17"],
  ])(
    "rejects a doors pair whose weekday contradicts the candidate date: %s",
    ([excerpt, date]) =>
      Effect.gen(function* () {
        const read = readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`);
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt)],
            { ...facts, date },
            read
          )
        ).toEqual([
          `Official page excerpt states a weekday that does not match ${date}: ${officialUrl}`,
        ]);
      })
  );

  it.live(
    "verifies the live Konex doors/show line with and without its ticket sector",
    () =>
      Effect.gen(function* () {
        const url = "https://entradas.cckonex.org/event/dancing-mood";
        const candidate = {
          name: "Dancing Mood",
          date: "2026-12-17",
          time: "20:30",
          doorsTime: "20:00",
          sites: officialSites({ website: url }),
        };
        const pair = "Jueves 17 de diciembre - Puerta 20 hs | Show 20:30 hs";
        const line = `${pair}. Sector General`;
        // Visible text and headings from the live Konex page captured on 2026-11-26, trimmed to the timing line and page chrome.
        const visible =
          `Ir a la compra de entradas\nDancing Mood\nSoporte\nIngresar / Registrarse\nUBICACIONES Y TARIFAS\n\n` +
          `BOTÓN DE ARREPENTIMIENTO\n Español English Português\n${line}`;
        const read = readHtml("<h1>Dancing Mood</h1>");
        const render = async () =>
          renderedPageRead(url, {
            url,
            title: "🐴 Dancing Mood",
            headings: [
              "Dancing Mood",
              "Ingresar en tu cuenta",
              "Crear cuenta",
            ].map((text) => ({ text })),
            hasH1: true,
            visible,
            ogTitle: null,
            siteName: null,
            fanzLinks: [],
            nextData: "",
            singleDate: "",
            challenge: false,
          });
        for (const excerpt of [pair, line]) {
          for (const fields of [
            ["date", "time"],
            ["date", "time", "doors_time"],
          ] as const) {
            expect(
              yield* verifyOfficialPagesEffect(
                [evidence(url, excerpt, [...fields])],
                candidate,
                read,
                render
              ),
              `${fields.join(",")}: ${excerpt}`
            ).toEqual([]);
          }
        }
      })
  );

  it.live(
    "does not let a shortened quote remove the run marker from a doors pair",
    () =>
      Effect.gen(function* () {
        const excerpt = "20 de diciembre - Puerta 20 hs | Show 21 hs";
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt)],
            { ...facts, date: "2026-12-20" },
            readHtml(`<h1>${facts.name}</h1><p>Sábados hasta el ${excerpt}</p>`)
          )
        ).toEqual([
          `Official page excerpt states the end of a run, not a performance date: ${officialUrl}`,
        ]);
      })
  );

  it.live.each(["Cada jueves", "Todos los jueves", "Desde el"])(
    "does not treat %s as one occurrence on a doors/show line",
    (prefix) =>
      Effect.gen(function* () {
        const excerpt = "17 de diciembre - Puerta 20 hs | Show 21 hs";
        const read = readHtml(
          `<h1>${facts.name}</h1><p>${prefix} ${excerpt}</p>`
        );
        for (const quote of [excerpt, `${prefix} ${excerpt}`]) {
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(officialUrl, quote)],
              { ...facts, date: "2026-12-17" },
              read
            )
          ).toEqual([
            `Official page excerpt states a run schedule, not a performance date: ${officialUrl}`,
          ]);
        }
      })
  );

  it.live(
    "requires the page to state a different local doors date, including after midnight",
    () =>
      Effect.gen(function* () {
        const entry = "Lunes 23 de noviembre a las 00:30";
        const read = readHtml(`<h1>${facts.name}</h1><p>${entry}</p>`);
        const at = {
          ...facts,
          date: "2026-11-24",
          doorsDate: "2026-11-23",
          doorsTime: "00:30",
        };
        const verify = (quote: string) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, quote, ["doors_time"])],
            at,
            read
          );
        expect(yield* verify(entry)).toEqual([]);
        expect(yield* verify("a las 00:30")).toEqual([
          `Official page excerpt does not state the day 23: ${officialUrl}`,
        ]);
      })
  );

  it.live(
    "rejects an ambiguous time list, even with a unit on both clocks",
    () =>
      Effect.gen(function* () {
        const excerpt = "Lunes 23 de noviembre - 21 hs | 22 hs";
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt)],
            { ...facts, time: "22:00" },
            readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`)
          )
        ).toEqual([
          `Official page excerpt lists multiple dates or start times; cite the single occurrence's line: ${officialUrl}`,
        ]);
      })
  );

  it.live(
    'reads "20 hs" after a weekday as a clock, so a range end never becomes the start',
    () =>
      Effect.gen(function* () {
        const excerpt = "Todos los viernes 20 hs - 22 hs";
        const reasons = yield* verifyOfficialPagesEffect(
          [evidence(officialUrl, excerpt)],
          { ...facts, date: "2026-11-20", time: "22:00" },
          readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`)
        );
        expect(reasons).not.toEqual([]);
      })
  );

  it.live("allows the date and either clock to be cited independently", () =>
    Effect.gen(function* () {
      const date = "LUNES 23 NOVIEMBRE",
        time = "a las 21",
        doors = "Apertura de sala 20.30";
      const read = readHtml(
        `<h1>${facts.name}</h1><p>${date}</p><p>${time}</p><p>${doors}</p>`
      );
      expect(
        yield* verifyOfficialPagesEffect(
          [
            evidence(officialUrl, date, ["date"]),
            evidence(officialUrl, time, ["time"]),
            evidence(officialUrl, doors, ["doors_time"]),
          ],
          { ...facts, doorsTime: "20:30" },
          read
        )
      ).toEqual([]);
    })
  );

  it.live(
    "rejects a contradictory date even when an excerpt is cited only for time",
    () =>
      Effect.gen(function* () {
        const excerpt = "23 diciembre 21:00";
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt, ["time"])],
            facts,
            readHtml(`<h1>${facts.name}</h1><p>${excerpt}</p>`)
          )
        ).toEqual([
          `Official page excerpt does not state the month 11: ${officialUrl}`,
        ]);
      })
  );

  const officialUrl = "https://teatro.example.org/obra";
  const officialQuote = "LUNES 23 NOVIEMBRE 21:00";
  const verifyShow = (name: string, html: string) =>
    verifyOfficialPagesEffect(
      [evidence(officialUrl, officialQuote)],
      { ...facts, name },
      readHtml(html)
    );

  it.live.each([
    [
      "Culto Gitano — Un homenaje a Sandro",
      "Comprar entradas para CULTO GITANO UN HOMENAJE A SANDRO",
      "entradauno.com",
    ],
    ["Fiesta ¡FA!", "Passline - FIESTA ¡FA!", "passline.com"],
    [
      "Emmanuel Horvilleur despide el año en C Art Media",
      "Passline - EMMANUEL HORVILLEUR DESPIDE EL AÑO EN C ART MEDIA",
      "passline.com",
    ],
    [
      "Festival Sintético",
      "Tu Entrada – FESTIVAL SINTÉTICO",
      "www.tuentrada.com",
    ],
  ])("matches the seller page title %s: %s", ([name, title, host]) =>
    Effect.gen(function* () {
      const url = `https://${host}/obra`;
      const read = readHtml(`<title>${title}</title><p>${officialQuote}</p>`);
      expect(
        yield* verifyOfficialPagesEffect(
          [evidence(url, officialQuote)],
          { ...facts, name },
          read
        )
      ).toEqual([]);
    })
  );

  it.live(
    "ignores a leading weekday or numeric date without accepting partial or different show names",
    () =>
      Effect.gen(function* () {
        const name = "Sí, Otra Vez – Una comedia",
          label = "Si, Otra Vez – Una comedia",
          brand = "Sala Sintética";
        for (const prefix of [
          "Sábado 12/12: ",
          "Sáb. 12/12 - ",
          "12/12 | ",
          "Sábado: ",
        ]) {
          const title = `<title>${prefix}${label} - ${brand}</title><meta property="og:site_name" content="${brand}">`;
          const excerpt = `<p>${officialQuote}</p>`;
          expect(yield* verifyShow(name, title + excerpt)).toEqual([]);
          expect(
            yield* verifyShow(
              name,
              title + `<h1>${prefix}${label}</h1>` + excerpt
            )
          ).toEqual([]);
          expect(
            (yield* verifyShow(name, title + "<h1>Otra obra</h1>" + excerpt))[0]
          ).toContain("Official page does not name");
          expect((yield* verifyShow("Otra Vez", title + excerpt))[0]).toContain(
            "Official page does not name"
          );
        }
        expect(
          (yield* verifyShow(
            name,
            `<title>Función 12/12: ${label}</title><p>${officialQuote}</p>`
          ))[0]
        ).toContain("Official page does not name");
        expect(
          (yield* verifyShow(
            name,
            `<title>12/12: ${label} - Otra obra</title><p>${officialQuote}</p>`
          ))[0]
        ).toContain("Official page does not name");
      })
  );

  it.live(
    "recognizes Entradas BA and its seller prefix without authorizing the rest of the government domain",
    () =>
      Effect.gen(function* () {
        const url = "https://entradasba.buenosaires.gob.ar/evento/sintetico";
        const read = readHtml(
          `<title>Entradas BA | ${facts.name}</title><p>${officialQuote}</p>`
        );
        const verify = (address: string) =>
          verifyOfficialPagesEffect(
            [evidence(address, officialQuote)],
            { ...facts, sites: officialSites({}) },
            read
          );
        expect(yield* verify(url)).toEqual([]);
        for (const host of [
          "buenosaires.gob.ar",
          "cultura.buenosaires.gob.ar",
          "other.entradasba.buenosaires.gob.ar",
          "entradasba.buenosaires.gob.ar.example.org",
        ]) {
          const address = `https://${host}/evento/sintetico`;
          expect(yield* verify(address)).toEqual([
            `Official page must be on the venue's website, a site a cited post links to, the post-backed ticket site, or a known ticket seller: ${address}`,
          ]);
        }
        const sibling = "https://cultura.buenosaires.gob.ar/evento/sintetico";
        const redirect: typeof fetch = async () => Response.redirect(sibling);
        const rejected = yield* verifyOfficialPagesEffect(
          [evidence(url, officialQuote)],
          { ...facts, sites: officialSites({ ticketUrl: url }) },
          (requested, allowed) => readOfficialPage(requested, allowed, redirect)
        );
        expect(rejected[0]).toContain(
          "redirected to cultura.buenosaires.gob.ar"
        );
      })
  );

  it.live(
    "does not let an independently cited Entradas BA subdomain authorize other city sites",
    () =>
      Effect.gen(function* () {
        const url =
          "https://www.entradasba.buenosaires.gob.ar/evento/sintetico";
        const read = readHtml(
          `<title>${facts.name}</title><p>${officialQuote}</p>`
        );
        const at = {
          ...facts,
          sites: officialSites({ captions: [`Entradas: ${url}`] }),
        };
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            at,
            read
          )
        ).toEqual([]);
        const sibling = "https://cultura.buenosaires.gob.ar/evento/sintetico";
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(sibling, officialQuote)],
            at,
            read
          )
        ).toEqual([
          `Official page must be on the venue's website, a site a cited post links to, the post-backed ticket site, or a known ticket seller: ${sibling}`,
        ]);
      })
  );

  it.live("keeps the Fiesta ¡FA! event H1 on the styled Passline page", () =>
    Effect.gen(function* () {
      const url = "https://www.passline.com/eventos/fiesta-fa-581061",
        name = "Fiesta ¡FA!",
        h1 = "FIESTA ¡FA!",
        title = `Passline - ${h1}`;
      const excerpt = "Lunes 14 de Diciembre 2026 - 19:00 hrs.";
      const read =
        readHtml(`<title>${title}</title><meta property="og:title" content="${title}">
      <link rel="stylesheet" href="/evento.css"><h1 class="titulo_evento">${h1}</h1><p>${excerpt}</p>`);
      const render = vi.fn(async () =>
        renderedPageRead(url, {
          url,
          title,
          headings: [{ text: h1 }],
          hasH1: true,
          ogTitle: title,
          siteName: null,
          visible: `${h1}\n${excerpt}`,
          fanzLinks: [],
          nextData: "",
          singleDate: "",
          challenge: false,
        })
      );
      expect(
        yield* verifyOfficialPagesEffect(
          [evidence(url, excerpt)],
          { ...facts, name, date: "2026-12-14", time: "19:00" },
          read,
          render
        )
      ).toEqual([]);
      expect(render).not.toHaveBeenCalled();
    })
  );

  it.live.each([
    "Tus entradas para",
    "Entradas para",
    "Comprá tus entradas para",
  ])("does not remove %s from a document title", (prefix) =>
    Effect.gen(function* () {
      const title = `${prefix} X`;
      expect(
        yield* verifyShow("X", `<title>${title}</title><p>${officialQuote}</p>`)
      ).toEqual([
        `Official page does not name "X" (page title: "${title}"): ${officialUrl}`,
      ]);
    })
  );

  it.live.each([
    "Algo - FIESTA ¡FA!",
    "Ticketek - FIESTA ¡FA!",
    "Passline FIESTA ¡FA!",
  ])("keeps an unverified title prefix: %s", (title) =>
    Effect.gen(function* () {
      const url = "https://passline.com/obra",
        name = "Fiesta ¡FA!";
      const read = readHtml(`<title>${title}</title><p>${officialQuote}</p>`);
      expect(
        yield* verifyOfficialPagesEffect(
          [evidence(url, officialQuote)],
          { ...facts, name },
          read
        )
      ).toEqual([
        `Official page does not name "${name}" (page title: ${JSON.stringify(title)}): ${url}`,
      ]);
    })
  );

  it.live(
    "does not let a seller-branded title override another show in the H1",
    () =>
      Effect.gen(function* () {
        const url = "https://passline.com/obra",
          name = "Festival Sintético",
          title = "Passline - Festival Sintético";
        const read = readHtml(
          `<title>${title}</title><h1>Otra obra</h1><p>${officialQuote}</p>`
        );
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            { ...facts, name },
            read
          )
        ).toEqual([
          `Official page does not name "${name}" (page title: "${title}"; H1: "Otra obra"): ${url}`,
        ]);
      })
  );

  it.live(
    "uses the final seller after a redirect to check a branded title",
    () =>
      Effect.gen(function* () {
        const url = "https://passline.com/obra",
          destination = "https://tuentrada.com/obra",
          name = "Festival Sintético";
        const title = "Passline - Festival Sintético";
        const fetcher: typeof fetch = async (input) =>
          input === url
            ? Response.redirect(destination)
            : page(`<title>${title}</title><p>${officialQuote}</p>`);
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            { ...facts, name },
            (requested, allowed) =>
              readOfficialPage(requested, allowed, fetcher)
          )
        ).toEqual([
          `Official page does not name "${name}" (page title: "${title}"): ${url}`,
        ]);
      })
  );

  it.live(
    "normalizes the Fiorel show name without treating a different spelling as equal",
    () =>
      Effect.gen(function* () {
        const name =
          "Fiorel y Crezco del Viento + Joaquin y Orquesta de Bolsillo";
        const label =
          "Fiorel y crezco del viento - Joaquín y orquesta de bolsillo";
        const schedule = `<p>${officialQuote}</p>`;
        expect(
          yield* verifyShow(
            name,
            `<head><title>${label}</title></head><body>${schedule}</body>`
          )
        ).toEqual([]);
        expect(yield* verifyShow(name, `<h1>${label}</h1>${schedule}`)).toEqual(
          []
        );
        const wrong = name.replace("Joaquin", "Joaquinx");
        expect(
          yield* verifyShow(wrong, `<h1>${label}</h1>${schedule}`)
        ).toEqual([
          `Official page does not name "${wrong}" (H1: "${label}"): ${officialUrl}`,
        ]);
      })
  );

  it.live.each([
    ["Tus entradas para", "Música en órbita - Sesión 1"],
    ["Entradas para", "Un tren a la luna"],
    ["Comprá tus entradas para", "María + Los Faros"],
  ])(
    "verifies a checkout H1 starting with %s only for the exact show",
    ([prefix, name]) =>
      Effect.gen(function* () {
        const heading = `${prefix} ${name}`.replace("+", "y");
        const html = (text: string) =>
          `<title>Entradas para ${name} - Boletería Ficticia</title><h1>${text}</h1><p>${officialQuote}</p>`;
        expect(yield* verifyShow(name, html(heading))).toEqual([]);
        expect(
          (yield* verifyShow(name, html(`${heading} - Segunda función`)))[0]
        ).toContain("Official page does not name");
        expect(
          (yield* verifyShow(name, html(`Abono: ${heading}`)))[0]
        ).toContain("Official page does not name");
        expect(
          (yield* verifyShow(
            name.split(" ").slice(1).join(" "),
            html(heading)
          ))[0]
        ).toContain("Official page does not name");
      })
  );

  it.live(
    "uses an exact event title with corroborated site branding when the lone H1 names the institution",
    () =>
      Effect.gen(function* () {
        const show = "La habitación, el patio y la lluvia";
        const html = `<title>${show} - Centro de Escena - Universidad de Ejemplo</title>
      <meta property="og:site_name" content="Universidad de Ejemplo"><h1>Centro de Escena</h1><h2>${show}</h2><p>${officialQuote}</p>`;
        expect(yield* verifyShow(show, html)).toEqual([]);
        expect((yield* verifyShow("La habitación", html))[0]).toContain(
          "Official page does not name"
        );
        expect(
          (yield* verifyShow(
            show,
            html.replace("<h1>Centro de Escena</h1>", "<h1>Otra obra</h1>")
          ))[0]
        ).toContain('H1: "Otra obra"');
        expect(
          (yield* verifyShow(
            show,
            html.replace('property="og:site_name"', 'name="description"')
          ))[0]
        ).toContain("Official page does not name");
      })
  );

  it.live(
    "recognizes a decorated brand suffix corroborated by og:site_name, not an arbitrary suffix or a listing heading",
    () =>
      Effect.gen(function* () {
        const verify = (brand: string) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, officialQuote)],
            facts,
            readHtml(`<head><title>${facts.name} - S ★ L A</title><meta property="og:site_name" content="${brand}"></head>
        <body><h3>${facts.name}</h3><p>${officialQuote}</p></body>`)
          );
        expect(yield* verify("SALA")).toEqual([]); // The star stands in for a letter of the brand.
        expect(yield* verify("SLA")).toEqual([]); // The same mark can be a separator.
        expect((yield* verify("SOLB"))[0]).toContain(
          "Official page does not name"
        );
        expect((yield* verify("Otra Sala"))[0]).toContain(
          "Official page does not name"
        );
        expect((yield* verify(""))[0]).toContain("Official page does not name");
      })
  );

  it.live(
    "uses only the rendered La Tangente product heading, not a title on a listing page or elsewhere",
    () =>
      Effect.gen(function* () {
        const detail =
          "https://tickets.latangente.com.ar/musica/forever-sintetico";
        const at = {
          ...facts,
          sites: officialSites({ website: "https://latangente.com.ar" }),
        };
        const verify = (
          url: string,
          productName?: string,
          headings: string[] = []
        ) =>
          verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            at,
            readHtml('<body><div id="app"></div></body>'),
            async () =>
              renderedPageRead(url, {
                url,
                title: "Compra entradas para La Tangente",
                headings: headings.map((text) => ({ text })),
                hasH1: headings.length > 0,
                visible: `${facts.name}\n${officialQuote}`,
                ogTitle: null,
                siteName: null,
                fanzLinks: [],
                nextData: "",
                singleDate: "",
                challenge: false,
                productName,
              })
          );
        expect(yield* verify(detail, facts.name)).toEqual([]);
        expect((yield* verify(detail))[0]).toContain(
          "Official page does not name"
        );
        expect((yield* verify(detail, facts.name, ["Otra obra"]))[0]).toContain(
          'H1: "Otra obra"'
        );
        expect(
          (yield* verify(
            "https://tickets.latangente.com.ar/musica",
            facts.name
          ))[0]
        ).toContain("Official page does not name");
        expect(
          (yield* verify(
            "https://other.latangente.com.ar/musica/forever-sintetico",
            facts.name
          ))[0]
        ).toContain("Official page does not name");
      })
  );

  it.live(
    "authorizes only the exact Fanz host directly linked by the stored venue site",
    () =>
      Effect.gen(function* () {
        const venueWebsite = "https://sala.example.org/";
        const host = "sala-sintetica.fanz.com.ar";
        const event = `https://${host}/event/42-show`;
        const sibling = "https://otra-sala.fanz.com.ar/event/42-show";
        const at = {
          ...facts,
          venueWebsite,
          sites: officialSites({ website: venueWebsite }),
        };
        const link = `<a href="https://${host}/"><img src="/entradas.png" alt="Entradas"></a>`;
        const verify = (
          urls: string[],
          venueHtml: string,
          redirect = venueWebsite,
          ticketRedirect?: string
        ) => {
          const fetcher = vi.fn(async (url: string) => {
            if (url === venueWebsite && redirect !== venueWebsite)
              return new Response(null, {
                status: 302,
                headers: { location: redirect },
              });
            if (url === redirect)
              return page(`<p>Sala Sintética</p>${venueHtml}`);
            if (url === event && ticketRedirect)
              return new Response(null, {
                status: 302,
                headers: { location: ticketRedirect },
              });
            return page(SHOWTIMES);
          });
          return Effect.map(
            verifyOfficialPagesEffect(
              urls.map((url) => evidence(url, officialQuote)),
              at,
              (url, allowed) =>
                readOfficialPage(url, allowed, fetcher as typeof fetch)
            ),
            (reasons) => ({
              reasons,
              requests: fetcher.mock.calls.map(([url]) => url),
            })
          );
        };
        expect(yield* verify([event, `${event}-2`], link)).toEqual({
          reasons: [],
          requests: [venueWebsite, event, `${event}-2`],
        });
        expect(
          (yield* verify([event], link, "https://www.sala.example.org/"))
            .reasons
        ).toEqual([]);
        for (const html of [
          link.replace("href=", "data-href="),
          link.replace(host, `${host}.example.org`),
          `<div hidden>${link}</div>`,
        ]) {
          const result = yield* verify([event], html);
          expect(result.reasons[0]).toContain(
            "Official page must be on the venue"
          );
          expect(result.requests).toEqual([venueWebsite]);
        }
        expect(
          (yield* verify([event], link, "https://attendee.example.org/"))
            .reasons[0]
        ).toContain("Official page must be on the venue");
        expect((yield* verify([sibling], link)).requests).toEqual([
          venueWebsite,
        ]);
        expect(
          (yield* verify(
            ["https://www.fanz.com.ar/event/42-show"],
            link.replace(host, "www.fanz.com.ar")
          )).requests
        ).toEqual([]);
        const redirected = yield* verify([event], link, venueWebsite, sibling);
        expect(redirected.reasons[0]).toContain(
          "redirected to otra-sala.fanz.com.ar"
        );
        expect(redirected.requests).toEqual([venueWebsite, event]);
      })
  );

  it.live(
    "accepts a site suffix on the title or H1 only when corroborated",
    () =>
      Effect.gen(function* () {
        const show = "Ritmos de papel";
        const site = "Casa Ficticia - Sala Azul";
        const og = `<meta property="og:site_name" content="${site}">`;
        const title = `<title>${show} - ${site}</title>`;
        const schedule = `<p>${officialQuote}</p>`;
        expect(yield* verifyShow(show, `${title}${og}${schedule}`)).toEqual([]);
        expect(
          yield* verifyShow(show, `${og}<h1>${show} - ${site}</h1>${schedule}`)
        ).toEqual([]);
        expect(
          yield* verifyShow(show, `${title}<h1>${site}</h1>${schedule}`)
        ).toEqual([]);
        expect(
          yield* verifyShow(
            show,
            `${title}<h1>${site}</h1><h1>${show} - ${site}</h1>${schedule}`
          )
        ).toEqual([]);
        for (const html of [
          title,
          `<h1>${show} - ${site}</h1>`,
          `${title}<h1>${show} - ${site}</h1>`,
          `${og}<h1>${show} - Otra función - ${site}</h1>`,
        ]) {
          expect((yield* verifyShow(show, html + schedule))[0]).toContain(
            "Official page does not name"
          );
        }
      })
  );

  it.live(
    "ignores only a listed rating that is its own leading or trailing child of the identity H1",
    () =>
      Effect.gen(function* () {
        const show = "¡Órbita! Único show en Buenos Aires";
        const html = (heading: string) =>
          `<h1>${heading}</h1><p>${officialQuote}</p>`;
        expect(
          yield* verifyShow(
            show,
            html(
              `<span data-evt-title>${show}</span><span data-evt-age>ATP</span>`
            )
          )
        ).toEqual([]);
        for (const rating of [
          "ATP",
          "Apto todo público",
          "+13",
          "+16",
          "+18",
          "SAM 13",
          "SAM 16",
          "SAM 18",
          "R13",
          "R16",
          "R18",
        ]) {
          expect(
            yield* verifyShow(show, html(`<span>${rating}</span> ${show}`)),
            rating
          ).toEqual([]);
          expect(
            yield* verifyShow(show, html(`${show} <span>${rating}</span>`)),
            rating
          ).toEqual([]);
        }
        for (const heading of [
          "Otra obra <span>ATP</span>",
          `${show} <span>VIP</span>`,
          `${show} ATP`,
          `ATP ${show}`,
          `<span>${show} +18</span>`,
          `${show} <span>Clasificación ATP</span>`,
          "¡Órbita! <span>ATP</span> Único show en Buenos Aires",
        ]) {
          expect(
            (yield* verifyShow(show, html(heading)))[0],
            heading
          ).toContain("Official page does not name");
        }
        expect(yield* verifyShow(`${show} ATP`, html(`${show} ATP`))).toEqual(
          []
        );
        expect(
          (yield* verifyShow(
            show,
            `<title>${show} ATP</title><p>${officialQuote}</p>`
          ))[0]
        ).toContain("Official page does not name");
      })
  );

  it.live(
    "does not shorten a plain age-like title, including after browser rendering",
    () =>
      Effect.gen(function* () {
        const name = "Impro";
        const heading = "Impro +18";
        const reason = `Official page does not name "${name}" (H1: "${heading}"): ${officialUrl}`;
        expect(
          yield* verifyShow(name, `<h1>${heading}</h1><p>${officialQuote}</p>`)
        ).toEqual([reason]);
        expect(
          yield* verifyShow(
            heading,
            `<h1>${heading}</h1><p>${officialQuote}</p>`
          )
        ).toEqual([]);
        const render = async () =>
          renderedPageRead(officialUrl, {
            url: officialUrl,
            visible: `${heading}\n${officialQuote}`,
            title: "",
            headings: [{ text: heading }],
            hasH1: true,
            ogTitle: null,
            siteName: null,
            fanzLinks: [],
            nextData: "",
            singleDate: "",
            challenge: false,
          });
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, officialQuote)],
            { ...facts, name },
            readHtml(`<h1>${heading}</h1>`),
            render
          )
        ).toEqual([reason]);
      })
  );

  it.live(
    "uses a document title without head tags for the name, but never for the excerpt",
    () =>
      Effect.gen(function* () {
        const show = "Sol y Luna";
        expect(
          yield* verifyShow(
            show,
            `<title>${show}</title><p>${officialQuote}</p>`
          )
        ).toEqual([]);
        expect(
          yield* verifyShow(
            show,
            `<html><title>${show}</title><body><p>${officialQuote}</p></body></html>`
          )
        ).toEqual([]);
        expect(
          yield* verifyShow(
            show,
            `<title>${officialQuote}</title><h1>${show}</h1>`
          )
        ).toEqual([
          `Official page evidence must be an excerpt of the page's visible text: ${officialUrl}`,
        ]);
      })
  );

  it.live.each([
    ["La lluvia, el patio y el mar", "La lluvia, el patio y el mar"],
    ["Fábulas + Sombras", "Fabulas y sombras"],
  ])(
    "uses an exact og:title on a branded page with only H2s: %s",
    ([name, ogTitle]) =>
      Effect.gen(function* () {
        const html = `<html><head><title>${name} - Centro de Escena - Universidad de Ejemplo</title>
      <meta property="og:title" content="${ogTitle}"></head>
      <body><h2>Centro de Escena</h2><h2>${name}</h2><p>${officialQuote}</p></body></html>`;
        expect(yield* verifyShow(name, html)).toEqual([]);
      })
  );

  it.live(
    "does not use a missing, unrelated, or partial og:title as a match",
    () =>
      Effect.gen(function* () {
        const name = "Sol y Luna";
        const schedule = `<p>${officialQuote}</p>`;
        for (const metadata of [
          "",
          '<meta property="og:title" content="Otra obra">',
          `<meta property="og:title" content="${name} - Segunda función">`,
        ]) {
          const html = `<title>${name} - Centro de Escena - Universidad de Ejemplo</title>${metadata}${schedule}`;
          expect((yield* verifyShow(name, html))[0]).toContain(
            "Official page does not name"
          );
        }
        expect(
          yield* verifyShow(
            name,
            `<title>${name}</title><meta property="og:title" content="Otra obra">${schedule}`
          )
        ).toEqual([]);
        expect(
          yield* verifyShow(
            name,
            `<title>${name}</title><meta property="og:title" content="${officialQuote}"><h2>Programación</h2>`
          )
        ).toEqual([
          `Official page evidence must be an excerpt of the page's visible text: ${officialUrl}`,
        ]);
      })
  );

  it.live(
    "does not use og:title when any H1 exists, even if it is ignored for visible identity",
    () =>
      Effect.gen(function* () {
        const name = "Sol y Luna";
        const metadata = `<meta property="og:title" content="${name}"><meta property="og:site_name" content="Centro de Escena">`;
        for (const heading of [
          "<h1>Otra obra</h1>",
          "<h1 hidden>Otra obra</h1>",
          "<h1></h1>",
          "<h1>Centro de Escena</h1>",
        ]) {
          const html = `<title>Cartelera - Centro de Escena</title>${metadata}${heading}<p>${officialQuote}</p>`;
          expect((yield* verifyShow(name, html))[0], heading).toContain(
            "Official page does not name"
          );
        }
      })
  );

  it.live(
    "uses rendered og:title only when the rendered document has no H1",
    () =>
      Effect.gen(function* () {
        const title = `${facts.name} - Centro de Escena - Universidad de Ejemplo`;
        const verify = (hasH1: boolean, headings: string[]) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, officialQuote)],
            facts,
            readHtml("<body></body>"),
            async () =>
              renderedPageRead(officialUrl, {
                url: officialUrl,
                visible: officialQuote,
                title,
                headings: headings.map((text) => ({ text })),
                hasH1,
                ogTitle: facts.name,
                siteName: null,
                fanzLinks: [],
                nextData: "",
                singleDate: "",
                challenge: false,
              })
          );
        expect(yield* verify(false, [])).toEqual([]);
        expect((yield* verify(true, ["Otra obra"]))[0]).toContain(
          'H1: "Otra obra"'
        );
        expect((yield* verify(true, []))[0]).toContain(
          "Official page does not name"
        );
      })
  );

  it.live(
    "uses the next visible H1 after a corroborated site header, or the title when none remains",
    () =>
      Effect.gen(function* () {
        const header = `<header><h1>Bolsa Sintética</h1></header><p>${officialQuote}</p>`;
        const title = "<title>Sol y Luna - Bolsa Sintética</title>";
        expect(yield* verifyShow("Sol + Luna", `${title}${header}`)).toEqual(
          []
        );
        expect(
          (yield* verifyShow(
            "Sol + Luna",
            `${title}${header.replace("Bolsa Sintética", "Bolsa Sintética Agenda")}`
          ))[0]
        ).toContain('H1: "Bolsa Sintética Agenda"');
        expect(
          yield* verifyShow(
            "Sol + Luna",
            `${title}${header}<h1 hidden>Otra obra oculta</h1><h1>Sol y Luna</h1>`
          )
        ).toEqual([]);
        expect(
          yield* verifyShow(
            "Sol + Luna",
            `<title>Bolsa Sintética | Sol y Luna</title>${header}<h1>Sol y Luna</h1>`
          )
        ).toEqual([]);
        expect(
          (yield* verifyShow(
            "Sol + Luna",
            `${title}${header}<h1>Agenda</h1>`
          ))[0]
        ).toContain('H1: "Bolsa Sintética"');
        const og = `<meta property="og:site_name" content="Bolsa Sintética">${title}${header}`;
        expect(yield* verifyShow("Sol + Luna", og)).toEqual([]);
        expect(
          (yield* verifyShow(
            "Sol + Luna",
            `${og}<h1>Agenda</h1><h2>Sol y Luna</h2>`
          ))[0]
        ).toContain('H1: "Agenda"');
        expect(
          yield* verifyShow(
            "Sol + Luna",
            `<title>Bolsa Sintética - Sol y Luna</title><meta property="og:site_name" content="Bolsa Sintética"><h1>Sol y Luna</h1><h1>Agenda</h1><p>${officialQuote}</p>`
          )
        ).toEqual([]);
        const logo = '<h1><img src="/logo.svg" alt="Bolsa Sintética"></h1>';
        expect(
          yield* verifyShow(
            "Sol + Luna",
            `<title>Sol y Luna</title>${logo}<p>${officialQuote}</p>`
          )
        ).toEqual([]);
        expect(
          yield* verifyShow(
            "Sol + Luna",
            `${logo}<h1>Sol y Luna</h1><p>${officialQuote}</p>`
          )
        ).toEqual([]);
      })
  );

  const homeLinkTitle = "Danza de papel";
  const homeLinkHeader = `<nav><h1><img src="/logo.svg" alt="UE"></h1></nav>
    <h1 id="logo"><a href="/">Universidad de Ejemplo</a></h1>`;
  const homeLinkEvent = `<h1 class="event">${homeLinkTitle}</h1>`;
  const homeLinkPage = (header = homeLinkHeader, event = homeLinkEvent) =>
    `<title>${homeLinkTitle}</title>${header}${event}<p>${officialQuote}</p>
    <footer><h1><a href="/"><img src="/logo.svg" alt="UE"></a></h1></footer>`;

  // Run the production snapshot code against a synthetic DOM, without any browser traffic.
  const renderHomeLinkPage = (html: string) =>
    officialPageRenderer(async () => {
      const window = new Window({ url: officialUrl });
      window.document.write(html);
      const browserPage = {
        context: () => ({
          route: async () => {},
          newCDPSession: async () => ({
            on: () => {},
            send: async () => ({ frameTree: { frame: { id: "main" } } }),
          }),
        }),
        goto: async () => ({
          ok: () => true,
          request: () => ({
            url: () => officialUrl,
            redirectedFrom: () => null,
          }),
        }),
        waitForFunction: async () => {},
        evaluate: async (expression: string) =>
          runInNewContext(expression, {
            document: window.document,
            location: window.location,
            NodeFilter: window.NodeFilter,
            getComputedStyle: (
              element: Parameters<typeof window.getComputedStyle>[0]
            ) => {
              const { display, opacity } = window.getComputedStyle(element);
              return { display, opacity: opacity || "1" };
            },
          }),
      };
      return {
        browser: { newPage: async () => browserPage } as unknown as Browser,
        close: () => window.happyDOM.close(),
        openedAt: 0,
        pagesUsed: 0,
      };
    });
  const verifyRenderedHomeLink = (
    name: string,
    html: string,
    initial: string
  ) =>
    verifyOfficialPagesEffect(
      [evidence(officialUrl, officialQuote)],
      { ...facts, name },
      readHtml(initial),
      renderHomeLinkPage(html)
    );

  it.live("uses the event heading after a home-link H1", () =>
    Effect.gen(function* () {
      const html = homeLinkPage();
      const staticReasons = yield* verifyShow(homeLinkTitle, html);
      const styled = `<style>.menu { display: none }</style>${homeLinkPage(
        homeLinkHeader,
        `<h1 class="menu">Cartelera</h1>${homeLinkEvent}`
      )}`;
      const renderedReasons = yield* verifyRenderedHomeLink(
        homeLinkTitle,
        styled,
        styled
      );
      expect(staticReasons).toEqual([]);
      expect(renderedReasons).toEqual([]);
    })
  );

  it.live.each([
    [
      "no link",
      homeLinkPage(
        homeLinkHeader.replace('<a href="/">', "").replace("</a>", "")
      ),
    ],
    [
      "non-root link",
      homeLinkPage(homeLinkHeader.replace('href="/"', 'href="/cursos"')),
    ],
    [
      "another host on the same domain",
      homeLinkPage(
        homeLinkHeader.replace('href="/"', 'href="https://www.example.org/"')
      ),
    ],
    [
      "an external base URL",
      `<base href="https://www.example.org/">${homeLinkPage()}`,
    ],
    [
      "text beside the link",
      homeLinkPage(homeLinkHeader.replace("</a>", "</a> Agenda")),
    ],
    ["no following heading", homeLinkPage(homeLinkHeader, "")],
    [
      "a different following heading",
      homeLinkPage(homeLinkHeader, "<h1>Danza de papel - Segunda función</h1>"),
    ],
    [
      "a matching heading that also links home",
      homeLinkPage(homeLinkHeader, `<h1><a href="/">${homeLinkTitle}</a></h1>`),
    ],
    [
      "an intervening visible heading",
      homeLinkPage(homeLinkHeader, `<h1>Cartelera</h1>${homeLinkEvent}`),
    ],
  ])("does not skip the first H1 with %s", ([, html]) =>
    Effect.gen(function* () {
      const rejection = [
        expect.stringContaining('H1: "Universidad de Ejemplo'),
      ];
      const staticReasons = yield* verifyShow(homeLinkTitle, html);
      const renderedReasons = yield* verifyRenderedHomeLink(
        homeLinkTitle,
        html,
        ""
      );
      expect(staticReasons).toEqual(rejection);
      expect(renderedReasons).toEqual(rejection);
    })
  );

  it.live("rejects a different Event name after a home-link H1", () =>
    Effect.gen(function* () {
      const name = "Danza de madera";
      const html = homeLinkPage();
      const rejection = [expect.stringContaining(`H1: "${homeLinkTitle}"`)];
      const staticReasons = yield* verifyShow(name, html);
      const renderedReasons = yield* verifyRenderedHomeLink(name, html, "");
      expect(staticReasons).toEqual(rejection);
      expect(renderedReasons).toEqual(rejection);
    })
  );

  it.live(
    "does not let CSS hide the heading that corroborates a home-link skip",
    () =>
      Effect.gen(function* () {
        const hiddenEvent = `<style>.event { display: none }</style>${homeLinkPage()}`;
        const unconfirmed = [
          expect.stringContaining("needs its rendered heading"),
        ];
        const styledReasons = yield* verifyShow(homeLinkTitle, hiddenEvent);
        const hiddenEventReasons = yield* verifyRenderedHomeLink(
          homeLinkTitle,
          hiddenEvent,
          hiddenEvent
        );
        expect(styledReasons).toEqual(unconfirmed);
        expect(hiddenEventReasons).toEqual([
          expect.stringContaining('H1: "Universidad de Ejemplo"'),
        ]);
        const inlineHidden = homeLinkPage(
          homeLinkHeader,
          homeLinkEvent.replace('class="event"', 'style="visibility:collapse"')
        );
        const inlineReasons = yield* verifyShow(homeLinkTitle, inlineHidden);
        expect(inlineReasons).toEqual(unconfirmed);
        const streamed = homeLinkPage(
          homeLinkHeader,
          `<div style="visibility: collapse"><div id="P:0"></div></div>
          <div hidden id="S:0">${homeLinkEvent}</div><script>$RS("S:0","P:0")</script>`
        );
        const streamedReasons = yield* verifyShow(homeLinkTitle, streamed);
        expect(streamedReasons).toEqual(unconfirmed);
        const bothHidden = `<style>h1 { display: none }</style>${homeLinkPage()}`;
        const bothHiddenReasons = yield* verifyRenderedHomeLink(
          homeLinkTitle,
          bothHidden,
          bothHidden
        );
        expect(bothHiddenReasons).toEqual(unconfirmed);
      })
  );

  it.live(
    "confirms which heading is visible after a styled site header is skipped",
    () =>
      Effect.gen(function* () {
        const title = "Sol y Luna - Bolsa Sintética";
        const header = `<title>${title}</title><h1>Bolsa Sintética</h1>`;
        const actual = `${header}<h1>Otra obra</h1><p>${officialQuote}</p>`;
        const html = `<style>.mobile-only { display: none }</style>${header}<h1 class="mobile-only">Sol y Luna</h1><h1>Otra obra</h1><p>${officialQuote}</p>`;
        const render = vi.fn(async () => ({
          ...(await readHtml(actual)(officialUrl, sites)),
          url: officialUrl,
        }));
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, officialQuote)],
            { ...facts, name: "Sol + Luna" },
            readHtml(html),
            render
          )
        ).toEqual([
          `Official page does not name "Sol + Luna" (page title: "${title}"; H1: "Bolsa Sintética"): ${officialUrl}`,
        ]);
        expect(render).toHaveBeenCalledTimes(1);
      })
  );

  it.live(
    "renders when a styled intervening H1 might hide otherwise corroborating headings",
    () =>
      Effect.gen(function* () {
        const header =
          "<title>Sol y Luna - Bolsa Sintética</title><h1>Bolsa Sintética</h1>";
        const listing = `<h1>Sol y Luna</h1><p>${officialQuote}</p>`;
        const html = `<style>.mobile-only { display: none }</style>${header}<h1 class="mobile-only">Agenda</h1>${listing}`;
        const render = vi.fn(async () => ({
          ...(await readHtml(`${header}${listing}`)(officialUrl, sites)),
          url: officialUrl,
        }));
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(officialUrl, officialQuote)],
            { ...facts, name: "Sol + Luna" },
            readHtml(html),
            render
          )
        ).toEqual([]);
        expect(render).toHaveBeenCalledTimes(1);
      })
  );

  it.live(
    "only renders after a missing excerpt or an unreadable page and reuses that render for later evidence",
    () =>
      Effect.gen(function* () {
        const html = fixture("official-page-rendered");
        const makeRenderer = (rendered = html, url = officialUrl) =>
          vi.fn(
            async (
              _url: string,
              _sites: ReadonlySet<string>,
              _excerpts: readonly RegExp[]
            ) => ({ ...(await readHtml(rendered)(url, sites)), url })
          );
        const render = makeRenderer();
        const evidenceItems = [
          evidence(officialUrl, officialQuote),
          evidence(officialUrl, "Teatro Sintético, Pasaje Ficticio 1234", [
            "venue",
          ]),
        ];
        expect(
          yield* verifyOfficialPagesEffect(
            evidenceItems,
            facts,
            readHtml(SHOWTIMES),
            render
          )
        ).toEqual([]);
        expect(render).not.toHaveBeenCalled();
        expect(
          yield* verifyOfficialPagesEffect(
            evidenceItems,
            facts,
            readHtml(fixture("official-page-shell")),
            render
          )
        ).toEqual([]);
        expect(render).toHaveBeenCalledTimes(1);
        expect(
          yield* verifyOfficialPagesEffect(
            [...evidenceItems].reverse(),
            facts,
            readHtml("<body></body>"),
            render
          )
        ).toEqual([]);
        expect(render).toHaveBeenCalledTimes(2);
        for (const [, , excerpts] of render.mock.calls) {
          expect(excerpts).toHaveLength(2);
          for (const { excerpt } of evidenceItems)
            expect(
              excerpts.some((regex) => regex.test(normalizePageText(excerpt)))
            ).toBe(true);
        }
        for (const prefix of ["OCULTO", "OTRO", "CARROUSEL", "TRANSPARENTE"]) {
          const excerpt = `${prefix} 23 NOVIEMBRE 21:00`;
          expect(
            yield* verifyOfficialPagesEffect(
              [evidence(officialUrl, excerpt)],
              facts,
              readHtml("<body></body>"),
              render
            )
          ).toEqual([
            `Official page evidence must be an excerpt of the page's visible text: ${officialUrl}`,
          ]);
        }
        const wrong = makeRenderer(
          html.replace("Forever Sintético", "Otra obra")
        );
        expect(
          yield* verifyOfficialPagesEffect(
            [evidenceItems[0]],
            facts,
            readHtml("<body></body>"),
            wrong
          )
        ).toEqual([
          `Official page does not name "Forever Sintético" (page title: "Sala de Prueba"; H1: "Otra obra"): ${officialUrl}`,
        ]);
        const denied = vi.fn(async () => ({
          ...(await readHtml(html)(officialUrl, sites)),
          url: "https://unapproved.example.net/event",
        }));
        expect(
          (yield* verifyOfficialPagesEffect(
            [evidenceItems[0]],
            facts,
            readHtml("<body></body>"),
            denied
          ))[0]
        ).toContain("redirected to unapproved.example.net");
        const wall = vi.fn(async () => ({
          visible: `Verify you are human: ${officialQuote}`,
          title: "Just a moment...",
          h1: facts.name,
          url: officialUrl,
        }));
        expect(
          (yield* verifyOfficialPagesEffect(
            [evidenceItems[0]],
            facts,
            readHtml("<body></body>"),
            wall
          ))[0]
        ).toContain("Official page could not be read");
      })
  );

  it.live(
    "does not combine an earlier date with an address added after hydration",
    () =>
      Effect.gen(function* () {
        const address = "Teatro Sintético, Pasaje Ficticio 1234";
        const staticPage = readHtml(
          `<h1>${facts.name}</h1><p>${officialQuote}</p>`
        );
        const renderedPage = vi.fn(async () => ({
          h1: facts.name,
          title: null,
          visible: address,
          url: officialUrl,
        }));
        const items = [
          evidence(officialUrl, officialQuote),
          evidence(officialUrl, address, ["venue"]),
        ];
        for (const citations of [items, [...items].reverse()]) {
          expect(
            yield* verifyOfficialPagesEffect(
              citations,
              facts,
              staticPage,
              renderedPage
            )
          ).toEqual([
            `Official page evidence must be an excerpt of the page's visible text: ${officialUrl}`,
          ]);
        }
        expect(renderedPage).toHaveBeenCalledTimes(2);
      })
  );

  it.live(
    "ignores a sidebar recommendation and later H1s when the primary show differs",
    () =>
      Effect.gen(function* () {
        const html = `<head><title>Entradas para Otra Obra</title></head><body>
      <h1>Otra Obra</h1><p>${officialQuote}</p>
      <aside><h1>Sol y Luna</h1><p>${officialQuote}</p></aside></body>`;
        expect(yield* verifyShow("Sol + Luna", html)).toEqual([
          `Official page does not name "Sol + Luna" (page title: "Entradas para Otra Obra"; H1: "Otra Obra"): ${officialUrl}`,
        ]);
      })
  );

  it.live(
    "holds a page whose H1 names another show even when its title names this one",
    () =>
      Effect.gen(function* () {
        const html = `<head><title>Sol y Luna</title></head><body><h1>Otra Obra</h1><p>${officialQuote}</p></body>`;
        expect(yield* verifyShow("Sol + Luna", html)).toEqual([
          `Official page does not name "Sol + Luna" (page title: "Sol y Luna"; H1: "Otra Obra"): ${officialUrl}`,
        ]);
      })
  );

  it.live(
    "holds a calendar whose primary heading identifies the calendar rather than either show",
    () =>
      Effect.gen(function* () {
        const html = `<head><title>Teatro Flores | Cartelera</title></head><body><h1>Cartelera</h1>
      <section><h1>Sol y Luna</h1><p>MARTES 24 NOVIEMBRE 21:00</p></section>
      <section><h4>Otra Obra</h4><p>${officialQuote}</p></section></body>`;
        for (const name of ["Sol + Luna", "Otra Obra"]) {
          expect(yield* verifyShow(name, html)).toEqual([
            `Official page does not name "${name}" (page title: "Teatro Flores | Cartelera"; H1: "Cartelera"): ${officialUrl}`,
          ]);
        }
      })
  );

  it.live(
    "binds a structured calendar citation to its own show, day cell, and start",
    () =>
      Effect.gen(function* () {
        const url = "https://teatro.example.org/calendario/?mes=11&a=2026";
        const entry = (
          name: string,
          time: string
        ) => `<li><div class="calendar-hora">${time}hs.</div>
      <a href="/obra/sintetica/"><strong>${name}</strong></a></li>`;
        const html = `<title>Agenda del Teatro</title><h1>Cartelera</h1><table><tr>
      <td id="li-2026-11-23"><ul>${entry(facts.name, "21:00")}${entry("Otra Obra", "22:00")}${entry("Tercera Obra", "21:00")}</ul></td>
      <td id="li-2026-11-24"><ul>${entry(facts.name, "20:00")}${entry("El 21 de Septiembre", "18:00")}</ul></td>
      <td id="li-2026-11-31"><ul>${entry(facts.name, "14:00")}</ul></td>
      <td id="li-2026-11-25" hidden><ul>${entry(facts.name, "14:00")}</ul></td>
      <td id="li-2026-11-26"><ul>${entry(facts.name, "25:00")}</ul></td></tr></table>
      <p>2026-11-23 22:00 | ${facts.name}</p><p>2026-11-23 21:00</p>`;
        const verify = (
          excerpt: string,
          candidate: Partial<typeof facts> = {},
          fields?: Array<"date" | "time" | "venue">
        ) =>
          verifyOfficialPagesEffect(
            [evidence(url, excerpt, fields)],
            { ...facts, ...candidate },
            readHtml(html)
          );
        expect(yield* verify(`2026-11-23 21:00 | ${facts.name}`)).toEqual([]);
        expect(
          yield* verify(`2026-11-24 20:00 | ${facts.name}`, {
            date: "2026-11-24",
            time: "20:00",
          })
        ).toEqual([]);
        expect(
          yield* verify("2026-11-24 18:00 | El 21 de Septiembre", {
            name: "El 21 de Septiembre",
            date: "2026-11-24",
            time: "18:00",
          })
        ).toEqual([]);
        for (const [excerpt, candidate] of [
          ["2026-11-23 21:00 | Tercera Obra", {}],
          ["2026-11-23 22:00 | Otra Obra", { time: "22:00" }],
          [`2026-11-23 22:00 | ${facts.name}`, { time: "22:00" }],
          [`2026-11-24 20:00 | ${facts.name}`, { time: "20:00" }],
          [`2026-11-24 21:00 | ${facts.name}`, { date: "2026-11-24" }],
          [`2026-11-23 21:00 | ${facts.name}`, { date: "2026-11-24" }],
          [
            `2026-11-31 14:00 | ${facts.name}`,
            { date: "2026-11-31", time: "14:00" },
          ],
          [
            `2026-11-25 14:00 | ${facts.name}`,
            { date: "2026-11-25", time: "14:00" },
          ],
          [
            `2026-11-26 25:00 | ${facts.name}`,
            { date: "2026-11-26", time: "25:00" },
          ],
          ["2026-11-23 21:00", {}],
        ] as const)
          expect(yield* verify(excerpt, candidate), excerpt).not.toEqual([]);
        expect(
          yield* verify(`2026-11-23 21:00 | ${facts.name}`, {}, ["venue"])
        ).not.toEqual([]);
      })
  );

  it.live.each([
    "SUSPENDIDA",
    "Cancelada",
    "Réprogramadas",
    "Se suspende la función",
    "Se reprograma",
    "Cancelación",
    "Suspensión de la función",
    "POSTERGADA",
    "Se posterga la función",
    "Función pospuesta",
    "Se pospone la función",
  ])("does not verify a calendar entry marked %s", (status) =>
    Effect.gen(function* () {
      const entry = (
        name: string,
        badge: string
      ) => `<li><div class="calendar-hora">21:00 hs</div>
      <a href="/obra/sintetica/">${name}</a><span>${badge}</span></li>`;
      const read =
        readHtml(`<h1>${facts.name}</h1><p>2026-11-23 21:00 | ${facts.name}</p>
      <table><tr><td id="li-2026-11-23"><ul>${entry(facts.name, status)}${entry("Otra obra", "AGOTADA")}</ul></td></tr></table>`);
      const verify = (name: string) =>
        verifyOfficialPagesEffect(
          [evidence(officialUrl, `2026-11-23 21:00 | ${name}`)],
          { ...facts, name },
          read
        );
      expect(yield* verify(facts.name)).not.toEqual([]);
      expect(yield* verify("Otra obra")).toEqual([]);
    })
  );

  it.live(
    "asks for the calendar start when the candidate omits it or has a different time",
    () =>
      Effect.gen(function* () {
        const read =
          readHtml(`<table><tr><td id="li-2026-11-23"><ul><li><div class="calendar-hora">21:00 hs</div>
      <a href="/obra/sintetica/">${facts.name}</a></li></ul></td></tr></table>`);
        for (const time of [null, "22:00"]) {
          expect(
            yield* verifyOfficialPagesEffect(
              [
                evidence(officialUrl, `2026-11-23 21:00 | ${facts.name}`, [
                  "date",
                ]),
              ],
              { ...facts, time },
              read
            )
          ).toEqual([
            `Official page calendar performance starts at 21:00; set the candidate's start time to match: ${officialUrl}`,
          ]);
        }
      })
  );

  it.live.each(["Open Mic", "Abre el telón", "Apertura", "Puertas adentro"])(
    "treats doors words as title text only in a structured calendar: %s",
    (name) =>
      Effect.gen(function* () {
        const excerpt = `2026-11-23 21:00 | ${name}`;
        const html = `<table><tr><td id="li-2026-11-23"><ul><li><div class="calendar-hora">21:00 hs</div>
      <a href="/obra/sintetica/">${name}</a></li></ul></td></tr></table>`;
        const verify = (html: string) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, excerpt)],
            { ...facts, name },
            readHtml(html)
          );
        expect(yield* verify(html)).toEqual([]);
        expect(yield* verify(`<h1>${name}</h1><p>${excerpt}</p>`)).toEqual([]);
      })
  );

  it.live(
    "checks weekdays explicitly stated in a calendar day cell or performance row, not in the title",
    () =>
      Effect.gen(function* () {
        const name = "Domingo de fiesta";
        const verify = (cellLabel: string, entryLabel: string) =>
          verifyOfficialPagesEffect(
            [evidence(officialUrl, `2026-11-23 21:00 | ${name}`)],
            { ...facts, name },
            readHtml(`<table><tr><td id="li-2026-11-23"><span>${cellLabel}</span><ul><li><span>${entryLabel}</span>
        <div class="calendar-hora">21:00 hs</div><a href="/obra/domingo/">${name}</a></li></ul></td></tr></table>`)
          );
        expect(yield* verify("Lunes 23", "Lun.")).toEqual([]);
        expect(yield* verify("Jueves 23", "Lunes")).not.toEqual([]);
        expect(yield* verify("Lunes 23", "Domingo")).not.toEqual([]);
      })
  );

  it.live(
    "binds a structured calendar to the stored venue host after redirects, not a sibling host",
    () =>
      Effect.gen(function* () {
        const venueWebsite = "https://www.sala-a.wordpress.com";
        const ownUrl = "https://sala-a.wordpress.com/calendario";
        const siblingUrl = "https://sala-b.wordpress.com/calendario";
        const otherUrl = "https://tour.example.net/calendario";
        const allowed = officialSites({
          website: venueWebsite,
          captions: [`Gira: ${otherUrl}`],
        });
        const html = `<h1>${facts.name}</h1><p>2026-11-23 21:00 | ${facts.name}</p>
      <table><tr><td id="li-2026-11-23"><ul><li><div class="calendar-hora">21:00 hs</div>
      <a href="/obra/sintetica/">${facts.name}</a></li></ul></td></tr></table>`;
        const verify = (
          requested: string,
          final: string,
          venueWebsite?: string
        ) => {
          const fetcher: typeof fetch = async (url) =>
            String(url) === final
              ? page(html)
              : new Response(null, {
                  status: 302,
                  headers: { location: final },
                });
          return verifyOfficialPagesEffect(
            [evidence(requested, `2026-11-23 21:00 | ${facts.name}`)],
            { ...facts, sites: allowed, venueWebsite },
            (url, sites) => readOfficialPage(url, sites, fetcher)
          );
        };
        expect(yield* verify(ownUrl, ownUrl, venueWebsite)).toEqual([]);
        expect(yield* verify(otherUrl, ownUrl, venueWebsite)).toEqual([]);
        expect(yield* verify(siblingUrl, ownUrl, venueWebsite)).toEqual([]);
        for (const [requested, final, website] of [
          [otherUrl, otherUrl, venueWebsite],
          [ownUrl, otherUrl, venueWebsite],
          [siblingUrl, siblingUrl, venueWebsite],
          [ownUrl, siblingUrl, venueWebsite],
          [ownUrl, ownUrl, undefined],
        ] as const) {
          expect(yield* verify(requested, final, website)).toEqual([
            `Official page calendar evidence must be on the selected venue's stored website: ${requested}`,
          ]);
        }
      })
  );

  it.live(
    "does not apply calendar excerpt rules to ordinary pages with a text lookalike",
    () =>
      Effect.gen(function* () {
        const excerpt = "2026-11-23 21:00 | El 21 de Septiembre";
        const reasons = yield* verifyOfficialPagesEffect(
          [evidence(officialUrl, excerpt)],
          { ...facts, name: "El 21 de Septiembre" },
          readHtml(`<h1>El 21 de Septiembre</h1><p>${excerpt}</p>`)
        );
        expect(reasons[0]).toContain("lists multiple dates or start times");
      })
  );

  it.live(
    "accepts a single show whose schedule sits outside its header div",
    () =>
      Effect.gen(function* () {
        const html = `<head><title>Teatro Flores</title></head><body><h1 hidden>Otra Obra</h1>
      <div class="header"><h1>Sol y Luna</h1><span>Teatro Flores</span></div>
      <p>${officialQuote}</p></body>`;
        expect(yield* verifyShow("Sol + Luna", html)).toEqual([]);
        expect(yield* verifyShow("Otra Obra", html)).toEqual([
          `Official page does not name "Otra Obra" (page title: "Teatro Flores"; H1: "Sol y Luna"): ${officialUrl}`,
        ]);
      })
  );

  it.live(
    "rejects an excerpt the page lacks, hidden text, a failed read, a private address, and a too-short excerpt",
    () =>
      Effect.gen(function* () {
        let reads = 0;
        const reasons = yield* verifyOfficialPagesEffect(
          [
            evidence(
              "https://teatro.example.org/obra",
              "LUNES 23 DE NOVIEMBRE 21:00"
            ), // hidden on the page
            evidence(
              "https://teatro.example.org/obra",
              "LUNES, 23 DE NOVIEMBRE 21:00"
            ),
            evidence(
              "https://down.example.org/obra",
              "LUNES 23 NOVIEMBRE 21:00",
              ["date"]
            ),
            evidence("https://192.168.0.2/obra", "LUNES 23 NOVIEMBRE", [
              "date",
            ]),
            evidence("https://teatro.example.org/obra", "el 23", ["date"]),
          ],
          facts,
          async (url, allowed) => {
            reads++;
            if (url.includes("down")) throw new Error("answered 503");
            return readHtml(SHOWTIMES)(url, allowed);
          }
        );
        expect(reasons).toEqual([
          "Official page evidence must be an excerpt of the page's visible text: https://teatro.example.org/obra",
          "Official page evidence must be an excerpt of the page's visible text: https://teatro.example.org/obra",
          "Official page could not be read: https://down.example.org/obra (answered 503)",
          "Official page must be a public HTTPS address: https://192.168.0.2/obra",
          "Official page excerpt is too short to verify: https://teatro.example.org/obra",
        ]);
        expect(reads).toBe(2); // one read per page
      })
  );

  it("fetches without cookies or credentials and re-checks every redirect", async () => {
    const requests: Array<{ url: string; init?: RequestInit | undefined }> = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      requests.push({ url, init });
      if (url.endsWith("/old"))
        return new Response(null, {
          status: 301,
          headers: { location: "/obra" },
        });
      if (url.endsWith("/sneaky"))
        return new Response(null, {
          status: 302,
          headers: { location: "https://169.254.169.254/latest" },
        });
      return page(SHOWTIMES);
    }) as typeof fetch;
    expect(
      (await readOfficialPage("https://teatro.example.org/old", sites, fetcher))
        .visible
    ).toContain("LUNES 23 NOVIEMBRE");
    expect(requests.map((request) => request.url)).toEqual([
      "https://teatro.example.org/old",
      "https://teatro.example.org/obra",
    ]);
    expect(requests[0].init).toMatchObject({ redirect: "manual" });
    expect(
      Object.keys(requests[0].init!.headers as object).map((key) =>
        key.toLowerCase()
      )
    ).not.toContain("cookie");
    expect(requests[0].init!.credentials).toBeUndefined();
    await expect(
      readOfficialPage("https://teatro.example.org/sneaky", sites, fetcher)
    ).rejects.toThrow("not a public HTTPS page");
  });

  it.live("reports a seller waiting room without ever requesting it", () =>
    Effect.gen(function* () {
      const url = "https://www.passline.com/eventos-plano/obra";
      const fetches: string[] = [];
      const fetcher = (async (requested: string) => {
        fetches.push(requested);
        return new Response(null, {
          status: 302,
          headers: { location: "https://passline.queue-it.net/?c=passline" },
        });
      }) as typeof fetch;
      expect(
        yield* verifyOfficialPagesEffect(
          [evidence(url, "LUNES 23 NOVIEMBRE 21:00")],
          facts,
          (target, allowed) => readOfficialPage(target, allowed, fetcher)
        )
      ).toEqual([
        `Official page could not be read: ${url} (the page sits behind a waiting room; cite another official page)`,
      ]);
      expect(fetches).toEqual([url]);
    })
  );

  it("counts only the venue's site, sites cited posts link to, the post-backed ticket site, and known ticket sellers", () => {
    const allowed = officialSites({
      website: "teatropicadero.com.ar",
      ticketUrl: "https://entradas.sala.com.ar/x",
      captions: [
        "Info en www.organizador.org.ar/obra y https://linktr.ee/sala, también https://www.instagram.com/sala",
      ],
    });
    expect(siteOf("www.teatropicadero.com.ar")).toBe("teatropicadero.com.ar");
    for (const site of [
      "teatropicadero.com.ar",
      "sala.com.ar",
      "organizador.org.ar",
      "plateanet.com",
      "alternativateatral.com",
    ])
      expect(allowed.has(site), site).toBe(true);
    for (const site of ["linktr.ee", "instagram.com", "example.org"])
      expect(allowed.has(site), site).toBe(false);
    expect(
      officialSites({ website: "https://www.facebook.com/sala" }).has(
        "facebook.com"
      )
    ).toBe(false);
  });

  const fanzStorefront = "https://sala-sintetica.fanz.com.ar";
  const fanzEvidenceUrl = `${fanzStorefront}/event/42-show`;
  const siblingFanzEvidenceUrl = "https://otra-sala.fanz.com.ar/event/42-show";

  it.live.each([
    ["a cited caption", { captions: [`Entradas: ${fanzStorefront}/`] }],
    ["a post-backed ticket", { ticketUrl: fanzEvidenceUrl }],
    ["the stored venue website", { website: fanzStorefront }],
    [
      "a caption and a post-backed ticket together",
      {
        captions: [`Entradas: ${fanzStorefront}/`],
        ticketUrl: fanzEvidenceUrl,
      },
    ],
  ] as const)(
    "does not grant another Fanz tenant authority from %s",
    ([_label, source]) =>
      Effect.gen(function* () {
        const at = {
          ...facts,
          sites: officialSites(source),
          venueWebsite: "website" in source ? source.website : null,
        };
        const read = vi.fn(readHtml(SHOWTIMES));
        const cite = (url: string) => evidence(url, officialQuote);
        expect(
          yield* verifyOfficialPagesEffect(
            [cite(fanzEvidenceUrl), cite(siblingFanzEvidenceUrl)],
            at,
            read
          )
        ).toEqual([
          `Official page must be on the venue's website, a site a cited post links to, the post-backed ticket site, or a known ticket seller: ${siblingFanzEvidenceUrl}`,
        ]);
        expect(read.mock.calls.map(([url]) => url)).not.toContain(
          siblingFanzEvidenceUrl
        );
        const fetcher = vi.fn(
          async () =>
            new Response(null, {
              status: 302,
              headers: { location: siblingFanzEvidenceUrl },
            })
        );
        yield* Effect.promise(() =>
          expect(
            readOfficialPage(fanzEvidenceUrl, at.sites, fetcher as typeof fetch)
          ).rejects.toThrow("redirected to otra-sala.fanz.com.ar")
        );
        expect(fetcher).toHaveBeenCalledOnce();
      })
  );

  it.live.each(["https://fanz.com.ar/", "https://www.fanz.com.ar/"])(
    "does not inherit storefront authority from the marketplace %s",
    (website) =>
      Effect.gen(function* () {
        const read = vi.fn(readHtml(SHOWTIMES));
        const at = {
          ...facts,
          sites: officialSites({ website }),
          venueWebsite: website,
        };
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(siblingFanzEvidenceUrl, officialQuote)],
            at,
            read
          )
        ).toEqual([
          `Official page must be on the venue's website, a site a cited post links to, the post-backed ticket site, or a known ticket seller: ${siblingFanzEvidenceUrl}`,
        ]);
        expect(read.mock.calls.map(([url]) => url)).toEqual([website]);
      })
  );

  it.live.each(["etickets.com.ar", "www.etickets.com.ar"])(
    "accepts %s as a known ticket seller",
    (host) =>
      Effect.gen(function* () {
        const url = `https://${host}/forever-sintetico/`;
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, "LUNES 23 NOVIEMBRE 21:00")],
            facts,
            readHtml(SHOWTIMES)
          )
        ).toEqual([]);
      })
  );

  it.live.each(["etickets.com.ar.evil.example", "notetickets.com.ar"])(
    "rejects %s as a lookalike ticket seller",
    (host) =>
      Effect.gen(function* () {
        const url = `https://${host}/forever-sintetico/`;
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, "LUNES 23 NOVIEMBRE 21:00")],
            facts,
            readHtml(SHOWTIMES)
          )
        ).toEqual([
          `Official page must be on the venue's website, a site a cited post links to, the post-backed ticket site, or a known ticket seller: ${url}`,
        ]);
      })
  );

  it("reads a scheme-less ticket domain next to caption punctuation, but only if cited", () => {
    const source = { website: "https://sala.example.org" };
    expect(
      officialSites({ ...source, captions: ["Link en la bio"] }).has(
        "entradas-sinteticas.net"
      )
    ).toBe(false);
    for (const ending of ["", ".", ",", "!", "…"]) {
      expect(
        officialSites({
          ...source,
          captions: [
            `Entradas en www.entradas-sinteticas.net${ending} Link en la bio`,
          ],
        }).has("entradas-sinteticas.net"),
        ending
      ).toBe(true);
    }
  });

  it.live(
    "refuses a page or a redirect off the allowed sites, and social or wrapper hosts even when a venue links them",
    () =>
      Effect.gen(function* () {
        const reasons = yield* verifyOfficialPagesEffect(
          [
            evidence(
              "https://agenda.example.net/forever",
              "LUNES 23 NOVIEMBRE 21:00"
            ),
            evidence(
              "https://teatro-example-org.translate.goog/obra",
              "LUNES 23 NOVIEMBRE 21:00"
            ),
          ],
          { ...facts, sites: new Set([...sites, "translate.goog"]) },
          readHtml(SHOWTIMES)
        );
        expect(reasons).toEqual([
          "Official page must be on the venue's website, a site a cited post links to, the post-backed ticket site, or a known ticket seller: https://agenda.example.net/forever",
          "Official page must be on the venue's website, a site a cited post links to, the post-backed ticket site, or a known ticket seller: https://teatro-example-org.translate.goog/obra",
        ]);
        const fetcher = (async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://agenda.example.net/forever" },
          })) as unknown as typeof fetch;
        yield* Effect.promise(() =>
          expect(
            readOfficialPage(
              "https://www.teatro.example.org/obra",
              sites,
              fetcher
            )
          ).rejects.toThrow("redirected to agenda.example.net")
        );
      })
  );

  // Trimmed from revamos.com's event page (2026-11-18): Next.js streams the event into hidden segment S:2, and `$RS` moves it
  // into placeholder P:2. Flashpass has the same shape.
  const STREAMED = `<html><body><nav>Revamos Eventos Productoras Ingresar</nav><template id="P:2"></template><div hidden id="other">OCULTO 27/11/2026</div>
    <template><p>PLANTILLA 27/11/2026</p></template>
    <div hidden id="S:2"><h1>PositHIVo 6.0 Kiki Ball - La Era Roja</h1><div><h6>19:00 - 27/11/2026</h6><h6>Maquinal - Anchorena 364 - Abasto</h6></div></div>
    <script>$RS("S:2","P:2")</script></body></html>`;
  const kiki = (html: string) =>
    verifyOfficialPagesEffect(
      [
        evidence(
          "https://www.revamos.com/eventos/kiki-ball",
          "19:00 - 27/11/2026"
        ),
      ],
      {
        name: "PositHIVo 6.0 Kiki Ball - La Era Roja",
        date: "2026-11-27",
        time: "19:00",
        sites: new Set(["revamos.com"]),
      },
      (url, allowed) =>
        readOfficialPage(url, allowed, (async () =>
          page(html)) as unknown as typeof fetch)
    );

  it.live(
    "reads a React streaming segment the page reveals, but not other hidden elements or templates",
    () =>
      Effect.gen(function* () {
        const text = visibleText(STREAMED);
        expect(text).toContain("19:00 - 27/11/2026");
        expect(text).not.toContain("OCULTO");
        expect(text).not.toContain("PLANTILLA");
        expect(yield* kiki(STREAMED)).toEqual([]);
      })
  );

  it.live("moves a completed boundary into place and drops its fallback", () =>
    Effect.gen(function* () {
      const boundary = `<html><body><nav>Revamos Eventos Productoras Ingresar</nav><main><!--$?--><template id="B:0"></template><p>CARGANDO 01/01/2026</p><!--$--><i>anidado</i><!--/$--><!--/$--></main>
      <div hidden id="S:0"><h1>PositHIVo 6.0 Kiki Ball - La Era Roja</h1><h6>19:00 - 27/11/2026</h6></div>
      <script>$RC( 'B:0' , 'S:0' )</script></body></html>`;
      const text = visibleText(boundary);
      expect(text).not.toContain("CARGANDO");
      expect(text).not.toContain("anidado");
      expect(yield* kiki(boundary)).toEqual([]);
      // Without the boundary the segment has nowhere to go and stays hidden.
      expect(
        visibleText(boundary.replace('<template id="B:0"></template>', ""))
      ).not.toContain("27/11/2026");
    })
  );

  it.live(
    "keeps a segment hidden when it is moved into a parent segment the page never reveals",
    () =>
      Effect.gen(function* () {
        // Revamos' real shape: P:2 sits inside S:1, which only `$RC("B:1","S:1")` reveals.
        const nested = `<html><body><nav>Revamos Eventos Productoras Ingresar</nav><!--$?--><template id="B:1"></template><p>CARGANDO</p><!--/$-->
      <div hidden id="S:1"><template id="P:2"></template></div>
      <div hidden id="S:2"><h1>PositHIVo 6.0 Kiki Ball - La Era Roja</h1><h6>19:00 - 27/11/2026</h6></div>
      <script>$RS("S:2","P:2")</script></body></html>`;
        expect(yield* kiki(nested)).toEqual([
          "Official page evidence must be an excerpt of the page's visible text: https://www.revamos.com/eventos/kiki-ball",
        ]);
        expect(
          yield* kiki(
            nested.replace(
              '$RS("S:2","P:2")',
              '$RS("S:2","P:2");$RC("B:1","S:1")'
            )
          )
        ).toEqual([]);
      })
  );

  it.live(
    "keeps a streaming segment hidden when the page never reveals it",
    () =>
      Effect.gen(function* () {
        const unrevealed = STREAMED.replace(
          `<script>$RS("S:2","P:2")</script>`,
          `<script>$RC("B:1","S:1")</script>`
        );
        expect(visibleText(unrevealed)).not.toContain("27/11/2026");
        expect(yield* kiki(unrevealed)).toEqual([
          "Official page evidence must be an excerpt of the page's visible text: https://www.revamos.com/eventos/kiki-ball",
        ]);
      })
  );

  const CAMARIN_URL =
    "https://www.elcamarindelasmusas.com/event/42?eventDateId=17";
  const CAMARIN_SITES = new Set(["elcamarindelasmusas.com"]);
  const CAMARIN_EXCERPT = "Empieza el sáb 28 de nov 2026 22:00 - 23:15 hs";
  function camarinPage(id = "17", title = facts.name, extra = "") {
    const dates = [
      {
        id: 16,
        start: "2026-11-22T01:00:00.000Z",
        end: "2026-11-22T02:15:00.000Z",
      },
      {
        id: 17,
        start: "2026-11-29T01:00:00.000Z",
        end: "2026-11-29T02:15:00.000Z",
      },
    ];
    const data = {
      page: "/event/[eventId]",
      query: { eventId: "42", eventDateId: id },
      props: {
        pageProps: {
          event: {
            id: 42,
            title,
            isExternal: false,
            isFinished: false,
            timezone: "America/Buenos_Aires",
            Dates: dates,
            description: "OCULTO 28/11/2026",
          },
          related: [{ id: 17, name: "OTRA OBRA 28/11/2026" }],
        },
      },
    };
    const startLine =
      id === "17"
        ? CAMARIN_EXCERPT
        : "Empieza el sáb 21 de nov 2026 22:00 - 23:15 hs";
    return `<h1>${title}</h1><p>${startLine}</p><p hidden>OCULTO 22:00</p><footer><a href="https://fanz.com.ar">Fanz</a></footer>${extra}
      <script type="application/json" id="__NEXT_DATA__">${JSON.stringify(data)}</script>`;
  }
  const camarinRead = readHtml;
  const fanzJson = (html: string) =>
    /<script[^>]*>(.*)<\/script>/.exec(html)?.[1] ?? "";
  const camarinRender =
    (html: string) => async (url: string, sites: ReadonlySet<string>) => {
      const { title, visible, h1 } = await camarinRead(html)(url, sites);
      return renderedPageRead(url, {
        url,
        title: title ?? "",
        visible,
        headings: h1 ? [{ text: h1 }] : [],
        hasH1: h1 !== null,
        ogTitle: null,
        siteName: null,
        fanzLinks: ["https://fanz.com.ar"],
        nextData: fanzJson(html),
        singleDate: "",
        challenge: false,
      });
    };

  it.live(
    "reads only El Camarín’s URL-selected date from the current Fanz event, not other JSON or hidden text",
    () =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-20T12:00:00Z")
        );
        const fixture = camarinPage();
        const url = CAMARIN_URL;
        const excerpt = CAMARIN_EXCERPT;
        const allowed = CAMARIN_SITES;
        const fetcher = (async () => page(fixture)) as typeof fetch;
        const read = yield* Effect.promise(() =>
          readOfficialPage(url, allowed, fetcher)
        );
        expect(read).toMatchObject({
          visible: expect.stringContaining("Forever Sintético"),
          title: null,
          selected: {
            date: "2026-11-28",
            time: "22:00",
            lines: [excerpt],
            title: facts.name,
          },
        });
        expect(JSON.stringify(read)).not.toMatch(/sáb 21|OCULTO|OTRA OBRA/);
        const early = (async () =>
          page(
            fixture
              .replaceAll("2026-11-29T0", "2026-12-05T0")
              .replace(
                excerpt,
                "Empieza el vie 04 de dic 2026 22:00 - 23:15 hs"
              )
          )) as typeof fetch;
        expect(
          yield* Effect.promise(() => readOfficialPage(url, allowed, early))
        ).toMatchObject({
          selected: {
            date: "2026-12-04",
            lines: ["Empieza el vie 04 de dic 2026 22:00 - 23:15 hs"],
          },
        });
        const verify = (
          time: string,
          date = "2026-11-28",
          quote = excerpt,
          fields?: Array<"date" | "time" | "venue">
        ) =>
          verifyOfficialPagesEffect(
            [evidence(url, quote, fields)],
            { ...facts, date, time, sites: allowed },
            (target, sites) => readOfficialPage(target, sites, fetcher),
            camarinRender(fixture)
          );
        expect(yield* verify("22:00")).toEqual([]);
        expect(yield* verify("23:15")).toEqual([
          `Official page excerpt does not state the time 23:15: ${url}`,
        ]);
        expect(yield* verify("22:15")).toEqual([
          `Official page excerpt does not state the time 22:15: ${url}`,
        ]);
        expect(
          yield* verify("23:15", "2026-11-28", "23:15 hs", ["time"])
        ).toEqual([
          `Official page excerpt does not state the time 23:15: ${url}`,
        ]);
        expect(yield* verify("22:00", "2026-12-28")).toEqual([
          `Official page excerpt does not state the selected performance date 2026-12-28: ${url}`,
        ]);
        expect(yield* verify("22:00", "2026-11-21", excerpt, ["time"])).toEqual(
          [
            `Official page excerpt does not state the selected performance date 2026-11-21: ${url}`,
          ]
        );
        expect(
          yield* verify("22:00", "2026-11-28", excerpt, ["venue"])
        ).toEqual([
          `The selected performance excerpt can only support date and time: ${url}`,
        ]);
        for (const unsupported of [
          url.replace("17", "16"),
          url.replace("/42", "/99"),
          `${url}&eventDateId=16`,
        ]) {
          expect(
            yield* Effect.promise(() =>
              readOfficialPage(unsupported, allowed, fetcher)
            ),
            unsupported
          ).toMatchObject({ selected: null });
        }
        expect(
          (yield* Effect.promise(() =>
            readOfficialPage(url.split("?")[0], allowed, fetcher)
          )).selected
        ).toBeUndefined();
        const venueUrl =
          "https://teatro.example.org/event/42-synthetic-show?eventDateId=17";
        const sluggified = fixture.replace(
          '"eventId":"42"',
          '"eventId":"42-synthetic-show"'
        );
        expect(
          (yield* Effect.promise(() =>
            camarinRead(sluggified)(venueUrl, sites)
          )).selected
        ).toMatchObject({ date: "2026-11-28", time: "22:00" });
        const unbranded = sluggified.replace(
          "https://fanz.com.ar",
          "https://not-fanz.example.org"
        );
        expect(
          (yield* Effect.promise(() => camarinRead(unbranded)(venueUrl, sites)))
            .selected
        ).toMatchObject({ date: "2026-11-28", time: "22:00" });
        expect(
          (yield* Effect.promise(() =>
            camarinRead(unbranded.replace('"Dates":', '"changedDates":'))(
              venueUrl,
              sites
            )
          )).selected
        ).toBeNull();
        expect(
          (yield* Effect.promise(() =>
            camarinRead(
              unbranded.replace('"page":"/event/[eventId]"', '"page":"/other"')
            )(venueUrl, sites)
          )).selected
        ).toBeNull();
        vi.mocked(Date.now).mockReturnValue(Date.parse("2026-11-29T01:00:00Z"));
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(venueUrl, CAMARIN_EXCERPT)],
            { ...facts, date: "2026-11-28", time: "22:00" },
            readHtml(unbranded)
          )
        ).toEqual([
          `Official page could not verify the selected future Fanz performance: ${venueUrl}`,
        ]);
      })
  );

  it.live.each([
    [
      "Jazz en la terraza",
      "2026-11-23",
      "Empieza el lun. 23 de nov 2026 a las 18:00 - 20:00",
    ],
    [
      "Un piano de papel",
      "2026-12-04",
      "Empieza el vie. 4 de dic 2026 a las 18:00 - 20:00",
    ],
  ])(
    "verifies the rendered Fanz picker with a weekday period and a las for %s",
    ([name, date, line]) =>
      Effect.gen(function* () {
        const clock = vi
          .spyOn(Date, "now")
          .mockReturnValue(Date.parse("2026-11-20T12:00:00Z"));
        const slug = "42-synthetic-show";
        const url = `https://teatro.example.org/event/${slug}?eventDateId=17`;
        const html = camarinPage("17", name)
          .replace('"eventId":"42"', `"eventId":"${slug}"`)
          .replace(CAMARIN_EXCERPT, line)
          .replace("2026-11-29T01:00:00.000Z", `${date}T21:00:00.000Z`)
          .replace("2026-11-29T02:15:00.000Z", `${date}T23:00:00.000Z`);
        const visible = (quote: string) => `<h1>${name}</h1><p>${quote}</p>`;
        const render =
          (quote: string, json = fanzJson(html)) =>
          async () =>
            renderedPageRead(url, {
              url,
              title: name,
              headings: [{ text: name }],
              hasH1: true,
              ogTitle: null,
              visible: visibleText(visible(quote)),
              siteName: null,
              fanzLinks: ["https://fanz.com.ar"],
              nextData: json,
              singleDate: "",
              challenge: false,
            });
        const verify = (
          quote: string,
          renderer?: Parameters<typeof verifyOfficialPagesEffect>[3]
        ) =>
          verifyOfficialPagesEffect(
            [evidence(url, quote)],
            { ...facts, name, date, time: "18:00" },
            readHtml(html),
            renderer
          );
        const missing = [
          `Official page date or time evidence must quote the selected future performance: ${url}`,
        ];
        const invalid = [
          `Official page could not verify the selected future Fanz performance: ${url}`,
        ];
        expect(yield* verify(line)).toEqual(missing);
        expect(yield* verify(line, render(line))).toEqual([]);
        const ordinary = line.replace("Empieza el ", "") + " en la sala";
        expect(yield* verify(ordinary, render(ordinary))).toEqual(missing);
        expect(
          yield* verify(line, render(line.replace("20:00", "20:30")))
        ).toEqual(missing);
        expect(
          yield* verify(
            line,
            render(line, fanzJson(html).replace('"Dates":', '"changedDates":'))
          )
        ).toEqual(invalid);
        clock.mockReturnValue(Date.parse(`${date}T21:00:00Z`));
        expect(yield* verify(line, render(line))).toEqual(invalid);
      })
  );

  it.live(
    "accepts a separate entry line on a rendered selected performance without promoting the picker clock",
    () =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-20T12:00:00Z")
        );
        const entry = "Abrimos las puertas a las 21h";
        const html = camarinPage("17", facts.name, `<p>${entry}</p>`);
        const verify = (
          rendered = html,
          date = "2026-11-28",
          citations = [
            evidence(CAMARIN_URL, CAMARIN_EXCERPT, ["date"]),
            evidence(CAMARIN_URL, entry, ["doors_time"]),
          ]
        ) =>
          verifyOfficialPagesEffect(
            citations,
            {
              ...facts,
              date,
              time: null,
              doorsTime: "21:00",
              sites: CAMARIN_SITES,
            },
            readHtml(html),
            camarinRender(rendered)
          );
        expect(yield* verify()).toEqual([]);
        // The doors excerpt can use a date from the post instead, but cannot bypass a URL's selection.
        const doors = [evidence(CAMARIN_URL, entry, ["doors_time"])];
        expect(yield* verify(html, "2026-11-28", doors)).toEqual([]);
        expect(
          yield* verify(html.replace(CAMARIN_EXCERPT, ""), "2026-11-28", doors)
        ).toEqual([
          `Official page date or time evidence must quote the selected future performance: ${CAMARIN_URL}`,
        ]);
        expect(yield* verify(html, "2026-11-29", doors)).toEqual([
          `Official page excerpt does not state the selected performance date 2026-11-29: ${CAMARIN_URL}`,
        ]);
        expect(
          yield* verify(
            html.replace(`<p>${entry}</p>`, `<p hidden>${entry}</p>`)
          )
        ).toEqual([
          `Official page evidence must be an excerpt of the page's visible text: ${CAMARIN_URL}`,
        ]);
      })
  );

  it.live(
    "binds the Fanz date to the picker and lets a separate visible line supply the start",
    () =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-20T12:00:00Z")
        );
        const entry = "Apertura de sala 22 hs";
        const show = "Después de cenar, música a las 23";
        const html = camarinPage(
          "17",
          facts.name,
          `<p>${entry}</p><p>${show}</p>`
        );
        const verify = (
          time: string | null,
          citations: ReturnType<typeof evidence>[]
        ) =>
          verifyOfficialPagesEffect(
            citations,
            {
              ...facts,
              date: "2026-11-28",
              time,
              doorsTime: "22:00",
              sites: CAMARIN_SITES,
            },
            readHtml(html),
            camarinRender(html)
          );
        const date = evidence(CAMARIN_URL, CAMARIN_EXCERPT, ["date"]);
        const doors = evidence(CAMARIN_URL, entry, ["doors_time"]);
        expect(yield* verify(null, [date, doors])).toEqual([]);
        expect(
          yield* verify("23:00", [
            date,
            doors,
            evidence(CAMARIN_URL, show, ["time"]),
          ])
        ).toEqual([]);
        expect(
          yield* verify("23:00", [
            doors,
            evidence(CAMARIN_URL, show, ["date", "time"]),
          ])
        ).toEqual([
          `Official page date or time evidence must quote the selected future performance: ${CAMARIN_URL}`,
        ]);
      })
  );

  it.live(
    "does not accept Fanz JSON or a hidden date-picker line as visible evidence",
    () =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-20T12:00:00Z")
        );
        const raw = camarinPage().replace(
          `<p>${CAMARIN_EXCERPT}</p>`,
          `<p hidden>${CAMARIN_EXCERPT}</p>`
        );
        const read = readHtml(raw);
        const verify = (
          renderPage?: Parameters<typeof verifyOfficialPagesEffect>[3]
        ) =>
          verifyOfficialPagesEffect(
            [evidence(CAMARIN_URL, CAMARIN_EXCERPT)],
            {
              ...facts,
              sites: CAMARIN_SITES,
              date: "2026-11-28",
              time: "22:00",
            },
            read,
            renderPage
          );
        expect(yield* verify()).toEqual([
          `Official page date or time evidence must quote the selected future performance: ${CAMARIN_URL}`,
        ]);
        expect(yield* verify(camarinRender(camarinPage()))).toEqual([]);
      })
  );

  it.live(
    "verifies a Fanz single-date card only from the matching rendered start line, before start",
    () =>
      Effect.gen(function* () {
        const clock = vi
          .spyOn(Date, "now")
          .mockReturnValue(Date.parse("2026-11-20T12:00:00Z"));
        const url =
          "https://teatro.example.org/event/42-synthetic-show?eventDateId=17";
        const line = "Sábado, 28 de Noviembre\n22:00 - 23:15 hs";
        const raw = camarinPage()
          .replace(
            `<p>${CAMARIN_EXCERPT}</p>`,
            `<style>.inactive { display: none }</style>
      <div class="styles_singleDateContainer__synthetic inactive">${line}</div>`
          )
          .replace('"eventId":"42"', '"eventId":"42-synthetic-show"')
          .replace(
            '{"id":16,"start":"2026-11-22T01:00:00.000Z","end":"2026-11-22T02:15:00.000Z"},',
            ""
          );
        const verify = (
          shown: string,
          quote = line,
          at = "22:00",
          h1 = facts.name,
          date = "2026-11-28"
        ) =>
          verifyOfficialPagesEffect(
            [evidence(url, quote)],
            { ...facts, date, time: at },
            readHtml(raw),
            async () =>
              renderedPageRead(url, {
                url,
                visible: `${facts.name}\n${line}`,
                title: facts.name,
                headings: [{ text: h1 }],
                hasH1: true,
                ogTitle: null,
                siteName: null,
                fanzLinks: ["https://fanz.com.ar"],
                nextData: fanzJson(raw),
                singleDate: shown,
                challenge: false,
              })
          );
        const missing = [
          `Official page date or time evidence must quote the selected future performance: ${url}`,
        ];
        expect(yield* verify(line)).toEqual([]);
        expect(yield* verify(line, line, "22:00", facts.name, "2037-11-28")) // Same weekday, but still the wrong year.
          .toEqual([
            `Official page excerpt does not state the selected performance date 2037-11-28: ${url}`,
          ]);
        expect(yield* verify("")).toEqual(missing); // CSS-hidden in static HTML, and unrelated body text cannot stand in for the rendered card
        expect(yield* verify(line, line, "23:15")).toEqual([
          `Official page excerpt does not state the time 23:15: ${url}`,
        ]);
        expect((yield* verify(line, line, "22:00", "Otra obra"))[0]).toContain(
          'H1: "Otra obra"'
        );
        clock.mockReturnValue(Date.parse("2026-11-29T01:00:00Z"));
        expect(yield* verify(line)).toEqual([
          `Official page could not verify the selected future Fanz performance: ${url}`,
        ]);
      })
  );

  it.live.each([
    ["00:00", "03:00"],
    ["01:15", "04:15"],
  ])(
    "verifies a selected Fanz card ending at %s on its start date",
    ([end, utcEnd]) =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-20T12:00:00Z")
        );
        const line = `Sábado, 28 de Noviembre\n\n20:30 - ${end} hs`;
        const html = camarinPage()
          .replace(`<p>${CAMARIN_EXCERPT}</p>`, "")
          .replace("2026-11-29T01:00:00.000Z", "2026-11-28T23:30:00.000Z")
          .replace("2026-11-29T02:15:00.000Z", `2026-11-29T${utcEnd}:00.000Z`);
        const url = CAMARIN_URL;
        const verify = (
          date: string,
          time: string,
          singleDate = line,
          json = fanzJson(html)
        ) =>
          verifyOfficialPagesEffect(
            [evidence(url, line)],
            { ...facts, sites: CAMARIN_SITES, date, time },
            readHtml(html),
            async () =>
              renderedPageRead(url, {
                url,
                visible: `${facts.name}\n${line}`,
                title: facts.name,
                headings: [{ text: facts.name }],
                hasH1: true,
                ogTitle: null,
                siteName: null,
                fanzLinks: ["https://fanz.com.ar"],
                nextData: json,
                singleDate,
                challenge: false,
              })
          );
        expect(yield* verify("2026-11-28", "20:30")).toEqual([]);
        expect((yield* verify("2026-11-29", "20:30"))[0]).toContain(
          "does not state the selected performance date"
        );
        expect((yield* verify("2026-11-28", end))[0]).toContain(
          `does not state the time ${end}`
        );
        expect((yield* verify("2026-11-28", "20:30", ""))[0]).toContain(
          "must quote the selected future performance"
        );
        expect(
          (yield* verify(
            "2026-11-28",
            "20:30",
            line,
            fanzJson(html).replace(
              `2026-11-29T${utcEnd}`,
              `2026-11-30T${utcEnd}`
            )
          ))[0]
        ).toContain("could not verify the selected future Fanz performance");
      })
  );

  it.live("holds instead of using body text when a Fanz route changes", () =>
    Effect.gen(function* () {
      vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-20T12:00:00Z"));
      const html = camarinPage().replace(
        "https://fanz.com.ar",
        "https://not-fanz.example.org"
      );
      for (const [url, fixture] of [
        [
          CAMARIN_URL,
          html.replace(
            '"page":"/event/[eventId]"',
            '"page":"/functions/[eventId]"'
          ),
        ],
        [CAMARIN_URL.replace("/event/", "/functions/"), html],
        [
          CAMARIN_URL,
          html.replace(
            fanzJson(html),
            JSON.stringify({
              page: "/functions/[eventId]",
              query: { eventId: "42", eventDateId: "17" },
              props: { pageProps: { event: { id: 42, Dates: null } } },
            })
          ),
        ],
      ]) {
        const read = readHtml(fixture);
        const render = async () =>
          renderedPageRead(url, {
            url,
            visible: CAMARIN_EXCERPT,
            title: facts.name,
            headings: [{ text: facts.name }],
            hasH1: true,
            ogTitle: null,
            siteName: null,
            fanzLinks: [],
            nextData: fanzJson(fixture),
            singleDate: "",
            challenge: false,
          });
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, CAMARIN_EXCERPT)],
            {
              ...facts,
              date: "2026-11-28",
              time: "22:00",
              sites: CAMARIN_SITES,
            },
            read,
            render
          )
        ).toEqual([
          `Official page could not verify the selected future Fanz performance: ${url}`,
        ]);
      }
    })
  );

  it.live(
    "uses ordinary verification for a page that merely shares the URL shape",
    () =>
      Effect.gen(function* () {
        const url = "https://teatro.example.org/event/42?eventDateId=17";
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            facts,
            readHtml(SHOWTIMES)
          )
        ).toEqual([]);
      })
  );

  it.live(
    "does not downgrade a selected performance to a general schedule after redirect",
    () =>
      Effect.gen(function* () {
        const url = "https://teatro.example.org/event/42?eventDateId=17";
        const final = "https://teatro.example.org/schedule";
        const html = `<h1>${facts.name}</h1><p>${officialQuote}</p>`;
        const fetcher = ((requested: string) =>
          Promise.resolve(
            requested === url
              ? new Response(null, {
                  status: 302,
                  headers: { location: final },
                })
              : page(html)
          )) as typeof fetch;
        expect(
          (yield* Effect.promise(() => readOfficialPage(url, sites, fetcher)))
            .selected
        ).toBeNull();
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(url, officialQuote)],
            facts,
            (target, sites) => readOfficialPage(target, sites, fetcher),
            async () => ({
              ...(await readHtml(html)(final, sites)),
              url: final,
            })
          )
        ).toEqual([
          `Official page could not verify the selected future Fanz performance: ${url}`,
        ]);
      })
  );

  it.live(
    "does not let ordinary El Camarín page text stand in for the selected performance",
    () =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-20T12:00:00Z")
        );
        const quote = "viernes 27 de noviembre 20:30";
        const read = camarinRead(
          camarinPage("17", facts.name, `<p>${quote}</p>`)
        );
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(CAMARIN_URL, quote)],
            {
              ...facts,
              date: "2026-11-27",
              time: "20:30",
              sites: CAMARIN_SITES,
            },
            read
          )
        ).toEqual([
          `Official page date or time evidence must quote the selected future performance: ${CAMARIN_URL}`,
        ]);
      })
  );

  it.live(
    "binds the selected performance to its own title, not another show appearing on the page",
    () =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-20T12:00:00Z")
        );
        const html = camarinPage(
          "17",
          "Otra Obra Sintética",
          "<aside>También en cartel: Forever Sintético</aside>"
        );
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(CAMARIN_URL, CAMARIN_EXCERPT)],
            {
              ...facts,
              date: "2026-11-28",
              time: "22:00",
              sites: CAMARIN_SITES,
            },
            camarinRead(html),
            camarinRender(html)
          )
        ).toEqual([
          `Official page selected performance is not for "${facts.name}" (page title: "Otra Obra Sintética"): ${CAMARIN_URL}`,
        ]);
      })
  );

  it.live(
    "keeps a standalone y significant in the title of a selected El Camarín performance",
    () =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-20T12:00:00Z")
        );
        const html = camarinPage("17", "María y José");
        const verify = (name: string) =>
          verifyOfficialPagesEffect(
            [evidence(CAMARIN_URL, CAMARIN_EXCERPT)],
            {
              ...facts,
              name,
              date: "2026-11-28",
              time: "22:00",
              sites: CAMARIN_SITES,
            },
            camarinRead(html),
            camarinRender(html)
          );
        expect(yield* verify("Maria y Jose")).toEqual([]);
        expect(yield* verify("María José")).toEqual([
          `Official page selected performance is not for "María José" (page title: "María y José"): ${CAMARIN_URL}`,
        ]);
      })
  );

  it.live(
    "does not synthesize a past performance while the same event still has a future one",
    () =>
      Effect.gen(function* () {
        vi.spyOn(Date, "now").mockReturnValue(
          Date.parse("2026-11-23T12:00:00Z")
        );
        const pastUrl = CAMARIN_URL.replace("17", "16");
        const pastExcerpt = "Empieza el sáb 21 de nov 2026 22:00 - 23:15 hs";
        const past = camarinRead(
          camarinPage("16", facts.name, `<p>${pastExcerpt}</p>`)
        );
        expect(
          yield* Effect.promise(() => past(pastUrl, CAMARIN_SITES))
        ).toMatchObject({
          selected: null,
        });
        expect(
          yield* verifyOfficialPagesEffect(
            [evidence(pastUrl, pastExcerpt)],
            {
              ...facts,
              date: "2026-11-21",
              time: "22:00",
              sites: CAMARIN_SITES,
            },
            past
          )
        ).toEqual([
          `Official page could not verify the selected future Fanz performance: ${pastUrl}`,
        ]);
        expect(
          yield* Effect.promise(() =>
            camarinRead(camarinPage())(CAMARIN_URL, CAMARIN_SITES)
          )
        ).toMatchObject({ selected: { lines: [CAMARIN_EXCERPT] } });
      })
  );

  it.live("names a bot check or an empty page as unreadable", () =>
    Effect.gen(function* () {
      // Trimmed from plateanet.com (2026-11-18): Incapsula answers automated readers with this stub.
      const incapsula =
        '<html><head><META NAME="robots" CONTENT="noindex,nofollow"><script src="/_Incapsula_Resource?SWJIYLWA=0"></script><body></body></html>';
      const cloudflare =
        "<html><head><title>Just a moment...</title></head><body><p>Verificando 23 noviembre</p><script>window._cf_chl_opt = {}</script></body></html>";
      const titlelessIncapsula =
        "<html><body><p>Request unsuccessful. Incapsula incident ID: 99999</p></body></html>";
      for (const html of [
        incapsula,
        titlelessIncapsula,
        cloudflare,
        cloudflare.replace("Verificando", "Verificando ".repeat(30)),
        "<html><body> </body></html>",
      ]) {
        const reasons = yield* verifyOfficialPagesEffect(
          [
            evidence(
              "https://www.plateanet.com/obra/1",
              "LUNES 23 NOVIEMBRE 21:00"
            ),
          ],
          facts,
          (url, allowed) =>
            readOfficialPage(url, allowed, (async () =>
              page(html)) as unknown as typeof fetch)
        );
        expect(reasons).toEqual([
          "Official page could not be read: https://www.plateanet.com/obra/1 (the site shows a bot check or an empty page to automated readers; cite another official page)",
        ]);
      }

      // A full real listing page that embeds a Cloudflare protection script stays readable.
      const realListingWithProtection = `<html><head><title>Forever Sintético - Plateanet</title></head><body><h1>Forever Sintético</h1><p>LUNES 23 NOVIEMBRE 21:00 en Teatro Sintético. ${"Descripción de la obra y entradas disponibles en boletería. ".repeat(6)}</p><script>window._cf_chl_opt = {}</script></body></html>`;
      const okReasons = yield* verifyOfficialPagesEffect(
        [
          evidence(
            "https://www.plateanet.com/obra/1",
            "LUNES 23 NOVIEMBRE 21:00"
          ),
        ],
        facts,
        (url, allowed) =>
          readOfficialPage(url, allowed, (async () =>
            page(realListingWithProtection)) as unknown as typeof fetch)
      );
      expect(okReasons).toEqual([]);
    })
  );

  it.live(
    "reads a short real listing page that carries an Incapsula script",
    () =>
      Effect.gen(function* () {
        const listing = SHOWTIMES.replace(
          "</head>",
          '<script src="/_Incapsula_Resource?SWJIYLWA=0"></script></head>'
        );
        expect(normalizePageText(visibleText(listing)).length).toBeLessThan(
          200
        );
        const reasons = yield* verifyOfficialPagesEffect(
          [
            evidence(
              "https://www.plateanet.com/obra/1",
              "LUNES 23 NOVIEMBRE 21:00"
            ),
          ],
          facts,
          (url, allowed) =>
            readOfficialPage(url, allowed, (async () =>
              page(listing)) as unknown as typeof fetch)
        );
        expect(reasons).toEqual([]);
      })
  );

  it("refuses non-HTML bodies, error statuses, and oversized pages", async () => {
    const answer = (response: Response) =>
      (async () => response) as unknown as typeof fetch;
    await expect(
      readOfficialPage(
        "https://a.example.org/",
        new Set(["example.org"]),
        answer(page("x", { headers: { "content-type": "application/pdf" } }))
      )
    ).rejects.toThrow("not an HTML page");
    await expect(
      readOfficialPage(
        "https://a.example.org/",
        new Set(["example.org"]),
        answer(page("x", { status: 404 }))
      )
    ).rejects.toThrow("answered 404");
    await expect(
      readOfficialPage(
        "https://a.example.org/",
        new Set(["example.org"]),
        answer(page("x".repeat(2_097_153)))
      )
    ).rejects.toThrow("page exceeds 2 MB");
  });
});
