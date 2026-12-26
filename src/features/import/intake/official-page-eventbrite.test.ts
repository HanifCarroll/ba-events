import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import {
  officialSites,
  readOfficialPage,
  renderedPageRead,
  verifyOfficialPagesEffect,
  type PageFacts,
  type ReadPage,
} from "./official-page.ts";
import type { Evidence } from "./schema.ts";

const url = "https://www.eventbrite.com.ar/e/concierto-ficticio-tickets-12345";
const name = "Concierto Ficticio";
const line = `2027-01-15 20:30 | ${name}`;
const facts = {
  name,
  date: "2027-01-15",
  time: "20:30",
  sites: officialSites({}),
};
const timezone = "America/Argentina/Buenos_Aires";
const startDate = {
  timezone,
  local: "2027-01-15T20:30:00",
  utc: "2027-01-15T23:30:00Z",
};
const endDate = {
  timezone,
  local: "2027-01-15T22:00:00",
  utc: "2027-01-16T01:00:00Z",
};
const basicInfo = {
  id: "12345",
  name,
  isSeries: true,
  isParentEvent: false,
  status: "live",
  hideStartDate: false,
  startDate,
  endDate,
};
const now = TestClock.setTime(Date.parse("2027-01-01T00:00:00Z"));
const json = (info: unknown) =>
  JSON.stringify({ props: { pageProps: { context: { basicInfo: info } } } });
const script = (data: string) =>
  `<script id="__NEXT_DATA__" type="application/json">${data}</script>`;
const html = (data: string, visible = "", heading = name) =>
  `<h1>${heading}</h1><p>Multiple dates</p><p>Check availability</p>${visible}${data}`;
const response = (body: string) =>
  new Response(body, { headers: { "content-type": "text/html" } });
const read =
  (body: string): ReadPage =>
  (address, sites) =>
    readOfficialPage(address, sites, async () => response(body));
const cite = (
  fields: Evidence["fields"] = ["date", "time"],
  excerpt = line,
  address = url
): Evidence => ({ kind: "official_page", url: address, fields, excerpt });
const session = html(script(json(basicInfo)));
const singleDateData = json({ ...basicInfo, isSeries: false });
const parentData = json({
  ...basicInfo,
  isParentEvent: true,
  status: "started",
});
const printedDate = "Viernes 15 de enero de 2027";
const venue = "Sala Inventada, Pasaje Ficticio 1234";
const invalidSession = expect.stringContaining("cite the session's own page");
const verify = (citations = [cite()], body = session, at: PageFacts = facts) =>
  verifyOfficialPagesEffect(citations, at, read(body));
const rendered = (
  requested: string,
  final: string,
  visible: string,
  nextData: string
) =>
  renderedPageRead(requested, {
    url: final,
    visible,
    title: name,
    headings: [{ text: name }],
    hasH1: true,
    ogTitle: null,
    siteName: null,
    fanzLinks: [],
    nextData,
    singleDate: "",
    challenge: false,
  });

describe("official Eventbrite session evidence", () => {
  it.effect.each([url, "https://eventbrite.com/e/12345"])(
    "verifies the date and time without render on %s",
    (address) =>
      Effect.gen(function* () {
        yield* now;
        const reasons = yield* verifyOfficialPagesEffect(
          [cite(["date", "time"], line, address)],
          facts,
          read(session),
          async () => {
            throw new Error("the verified session should not render");
          }
        );
        expect(reasons).toEqual([]);
      })
  );

  it.effect.each([
    ["a different payload ID", { id: "87654" }],
    ["a missing series flag", { isSeries: undefined }],
    ["a missing parent flag", { isParentEvent: undefined }],
    ["an inactive session", { status: "started" }],
    ["a hidden start", { hideStartDate: true }],
    ["a missing hidden-start flag", { hideStartDate: undefined }],
    [
      "the wrong start timezone",
      { startDate: { ...startDate, timezone: "America/Santiago" } },
    ],
    [
      "a mismatched UTC clock",
      { startDate: { ...startDate, utc: "2027-01-15T22:30:00Z" } },
    ],
    ["a missing UTC clock", { startDate: { ...startDate, utc: undefined } }],
    [
      "an impossible local date",
      {
        startDate: {
          ...startDate,
          local: "2027-02-30T20:30:00",
          utc: "2027-03-02T23:30:00Z",
        },
      },
    ],
    ["a missing end", { endDate: undefined }],
    ["a malformed end", { endDate: { ...endDate, local: "later" } }],
    [
      "an end before the start",
      {
        endDate: {
          ...startDate,
          local: "2027-01-15T20:00:00",
          utc: "2027-01-15T23:00:00Z",
        },
      },
    ],
    ["an end at the start", { endDate: startDate }],
  ] as const)("rejects %s", ([, override]) =>
    Effect.gen(function* () {
      yield* now;
      const body = html(script(json({ ...basicInfo, ...override })));
      const reasons = yield* verify([cite()], body);
      expect(reasons).toEqual([invalidSession]);
    })
  );

  it.effect.each([
    ["no embedded data", ""],
    ["malformed JSON", script("{broken")],
    [
      "more than one data script",
      script(json(basicInfo)) + script(json(basicInfo)),
    ],
  ])("rejects %s", ([, data]) =>
    Effect.gen(function* () {
      yield* now;
      const reasons = yield* verify([cite()], html(data));
      expect(reasons).toEqual([invalidSession]);
    })
  );

  it.effect.each([
    "https://www.eventbrite.com.ar/events/concierto-ficticio-12345",
    "https://tickets.eventbrite.com.ar/e/12345",
    "https://www.eventbrite.com.ar.ejemplo.org/e/12345",
  ])("does not read session data from %s", (address) =>
    Effect.gen(function* () {
      yield* now;
      const sites = officialSites({ website: address });
      const reasons = yield* verifyOfficialPagesEffect(
        [cite(["date"], line, address)],
        { ...facts, sites },
        read(session)
      );
      expect(reasons).toHaveLength(1);
    })
  );

  it.effect(
    "rejects a redirect to a different session even if its data matches the final URL",
    () =>
      Effect.gen(function* () {
        yield* now;
        const other = "https://eventbrite.com.ar/e/67890";
        const reasons = yield* verifyOfficialPagesEffect(
          [cite()],
          facts,
          (address, sites) =>
            readOfficialPage(address, sites, async (target) =>
              target === url
                ? new Response(null, {
                    status: 302,
                    headers: { location: other },
                  })
                : response(html(script(json({ ...basicInfo, id: "67890" }))))
            )
        );
        expect(reasons).toEqual([invalidSession]);
      })
  );

  it.effect("does not accept a session that starts now", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(startDate.utc));
      const reasons = yield* verify();
      expect(reasons).toEqual([invalidSession]);
    })
  );

  it.effect(
    "tells the operator to cite a session's own page instead of the parent",
    () =>
      Effect.gen(function* () {
        yield* now;
        const parent = html(script(parentData), `<p>${line}</p>`);
        const reasons = yield* verify([cite()], parent);
        expect(reasons).toEqual([invalidSession]);
      })
  );

  it.effect.each([
    ["a proven parent", parentData, [invalidSession]],
    ["a page without data", "", []],
    [
      "an unbound parent record",
      json({ ...basicInfo, isParentEvent: true, id: "54321" }),
      [],
    ],
  ] as const)("checks a visible date on %s", ([, data, expected]) =>
    Effect.gen(function* () {
      yield* now;
      const reasons = yield* verify(
        [cite(["date"], printedDate)],
        html(script(data), `<p>${printedDate}</p>`)
      );
      expect(reasons).toEqual(expected);
    })
  );

  it.effect("does not restore a proven parent's date after rendering", () =>
    Effect.gen(function* () {
      yield* now;
      const reasons = yield* verifyOfficialPagesEffect(
        [cite(["date"], printedDate), cite(["venue"], venue)],
        facts,
        read(html(script(parentData), `<p>${printedDate}</p>`)),
        async (requested) =>
          rendered(requested, url, `${name}\n${printedDate}\n${venue}`, "")
      );
      expect(reasons).toEqual([invalidSession]);
    })
  );

  it.effect(
    "rejects an impossible UTC date even when it normalizes to the matching instant",
    () =>
      Effect.gen(function* () {
        yield* now;
        const date = "2027-03-02";
        const body = html(
          script(
            json({
              ...basicInfo,
              startDate: {
                timezone,
                local: `${date}T20:30:00`,
                utc: "2027-02-30T23:30:00Z",
              },
              endDate: {
                timezone,
                local: `${date}T22:00:00`,
                utc: "2027-03-03T01:00:00Z",
              },
            })
          )
        );
        const reasons = yield* verify(
          [cite(["date", "time"], `${date} 20:30 | ${name}`)],
          body,
          { ...facts, date }
        );
        expect(reasons).toEqual([invalidSession]);
      })
  );

  it.effect(
    "lets a date-only citation coexist with a later start, doors, and venue in visible text",
    () =>
      Effect.gen(function* () {
        yield* now;
        const visible = `<p>Puertas: 20:30 hs</p><p>Show: 21:00 hs</p><p>${venue}</p><p>Entrada: $4000</p>`;
        const reasons = yield* verify(
          [
            cite(["date"]),
            cite(["doors_time"], "Puertas: 20:30 hs"),
            cite(["time"], "Show: 21:00 hs"),
            cite(["venue"], venue),
            cite(["price"], "Entrada: $4000"),
          ],
          html(script(json(basicInfo)), visible),
          { ...facts, time: "21:00", doorsTime: "20:30" }
        );
        expect(reasons).toEqual([]);
      })
  );

  it.effect("keeps ordinary visible excerpts on single-date pages", () =>
    Effect.gen(function* () {
      yield* now;
      const ordinary = `2027-01-15 21:00 | ${name}`;
      const body = html(script(singleDateData), `<p>${ordinary}</p>`);
      const visibleReasons = yield* verify(
        [cite(["date", "time"], ordinary)],
        body,
        {
          ...facts,
          time: "21:00",
        }
      );
      const structuredReasons = yield* verify([cite()], body);
      expect(visibleReasons).toEqual([]);
      expect(structuredReasons).toEqual([
        expect.stringContaining("excerpt of the page's visible text"),
      ]);
    })
  );

  it.effect("does not round a non-minute start to verify a Start Time", () =>
    Effect.gen(function* () {
      yield* now;
      const body = html(
        script(
          json({
            ...basicInfo,
            startDate: {
              ...startDate,
              local: "2027-01-15T20:30:05",
              utc: "2027-01-15T23:30:05Z",
            },
          })
        )
      );
      const dateReasons = yield* verify([cite(["date"])], body);
      const timeReasons = yield* verify([cite(["time"])], body);
      expect(dateReasons).toEqual([]);
      expect(timeReasons).toEqual([expect.stringContaining("date only")]);
    })
  );

  it.effect.each([
    [
      "a different date",
      cite(["date"]),
      { date: "2027-01-16" },
      "date 2027-01-16",
    ],
    ["a different time", cite(["time"]), { time: "21:00" }, "starts at 20:30"],
    ["time TBA", cite(["time"]), { time: null }, "starts at 20:30"],
    [
      "a venue field",
      cite(["date", "venue"]),
      {},
      "only support date and time",
    ],
    [
      "an altered line",
      cite(["date"], line.replace("20:30", "21:00")),
      {},
      "matching session line",
    ],
  ] as const)(
    "rejects %s on a valid session",
    ([, evidence, override, reason]) =>
      Effect.gen(function* () {
        yield* now;
        const reasons = yield* verify([evidence], session, {
          ...facts,
          ...override,
        });
        expect(reasons).toEqual([expect.stringContaining(reason)]);
      })
  );

  it.effect("checks the page heading and embedded name independently", () =>
    Effect.gen(function* () {
      yield* now;
      const different = "Otro Concierto";
      const headingReasons = yield* verify(
        [cite()],
        html(script(json(basicInfo)), "", different)
      );
      const renamed = html(script(json({ ...basicInfo, name: different })));
      const nameReasons = yield* verify(
        [cite(["date"], line.replace(name, different))],
        renamed
      );
      expect(headingReasons).toEqual([
        expect.stringContaining(`does not name "${name}"`),
      ]);
      expect(nameReasons).toEqual([
        expect.stringContaining(`session is not for "${name}"`),
      ]);
    })
  );

  it.effect.each([
    ["the same session", url, json(basicInfo), true],
    ["the same session after a static 403", url, json(basicInfo), true, 403],
    [
      "a different session after a static 403",
      "https://www.eventbrite.com.ar/e/67890",
      json({ ...basicInfo, id: "67890" }),
      false,
      403,
    ],
    ["the same URL without session data", url, "", false],
    ["the same URL as a non-series page", url, singleDateData, false],
    [
      "a different session",
      "https://www.eventbrite.com.ar/e/67890",
      json({ ...basicInfo, id: "67890" }),
      false,
    ],
  ] as const)(
    "rechecks all evidence after rendering %s",
    ([, final, data, accepted, status]) =>
      Effect.gen(function* () {
        yield* now;
        const reasons = yield* verifyOfficialPagesEffect(
          [cite(), cite(["venue"], venue)],
          facts,
          status === 403
            ? (address, sites) =>
                readOfficialPage(
                  address,
                  sites,
                  async () => new Response(null, { status })
                )
            : read(session),
          async (requested, _sites, excerpts) => {
            expect(
              excerpts.map((excerpt) => excerpt.test(venue.toLowerCase()))
            ).toEqual([true]);
            return rendered(
              requested,
              final,
              `${name}\n${venue}${data === singleDateData ? `\n${line}` : ""}`,
              data
            );
          }
        );
        expect(reasons).toEqual(accepted ? [] : [invalidSession]);
      })
  );
});
