import { describe, expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";

import {
  officialSites,
  readOfficialPage,
  verifyOfficialPagesEffect,
  type PageFacts,
} from "./official-page.ts";
import type { OfficialPageEvidence } from "./schema.ts";

const host = "entradas.cckonex.org";
const url = `https://${host}/event/obra-de-prueba`;
const excerpt = "Sábado 6 de marzo - Puerta 17 hs | Show 18 hs";
const title = "Obra de Prueba";
const facts = {
  name: title,
  date: "2027-03-06",
  doorsTime: "17:00",
  time: "18:00",
  sites: officialSites({ website: "https://www.cckonex.org" }),
};
const row = {
  id: 456,
  name: excerpt,
  doorTime: "2027-03-06T20:00:00Z",
  startDate: "2027-03-06T21:00:00Z",
  startDateFormat: "06/03/2027 18:00",
  available: true,
};
const model = {
  summary: { model: "event", id: 123 },
  data: {
    id: 123,
    name: title,
    url: host,
    link: "obra-de-prueba",
    salesStatus: "IN_SALE",
    hasShows: true,
    onSale: true,
    eventType: "SIMPLE",
    selectionType: { type: "MultiProductSelection" },
    shows: [row],
  },
};
const bootstrap = (payload: object) => `<script>
  (function() {
    var App = window.App = new (require('app/app'))(${JSON.stringify({ hostname: host })});
    App.bootstrapData(${JSON.stringify(payload)});
    App.start();
  })();
</script>`;
const page = (script = bootstrap({ model }), heading = title) =>
  `<html><head><title>${title}</title></head><body id="Event"><h1>${heading}</h1><div id="picker" tabindex="-1"></div>${script}</body></html>`;

const verify = (
  html: string,
  candidate: PageFacts = facts,
  address = url,
  quote = excerpt,
  fields: OfficialPageEvidence["fields"] = ["date", "time", "doors_time"],
  fetcher: typeof fetch = async () =>
    new Response(html, { headers: { "content-type": "text/html" } })
) =>
  verifyOfficialPagesEffect(
    [{ kind: "official_page", url: address, fields, excerpt: quote }],
    candidate,
    (target, sites) => readOfficialPage(target, sites, fetcher)
  );

describe("Konex ticket picker evidence", () => {
  it.effect(
    "verifies the full picker line from one GET without browser rendering",
    () =>
      Effect.gen(function* () {
        const fetcher = vi.fn(
          async () =>
            new Response(page(), { headers: { "content-type": "text/html" } })
        );
        const render = vi.fn(async () => {
          throw new Error("Unexpected browser fallback");
        });
        const result = yield* verifyOfficialPagesEffect(
          [
            {
              kind: "official_page",
              url,
              excerpt,
              fields: ["date", "time", "doors_time"],
            },
          ],
          facts,
          (target, sites) => readOfficialPage(target, sites, fetcher),
          render
        );
        expect(result).toEqual([]);
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(render).not.toHaveBeenCalled();
      })
  );

  it.effect(
    "does not substitute the picker for page identity, exact quotes, or the cited performance",
    () =>
      Effect.gen(function* () {
        for (const [check, reason] of [
          [verify(page(undefined, "Un espectáculo distinto")), "does not name"],
          [verify(page(), { ...facts, date: "2027-03-13" }), "date"],
          [verify(page(), { ...facts, date: "2021-03-06" }), "date"],
          [
            verify(page(), { ...facts, time: "19:00" }, url, excerpt, ["date"]),
            "time",
          ],
          [
            verify(page(), { ...facts, time: "17:00", doorsTime: "18:00" }),
            "time",
          ],
          [verify(page(), { ...facts, doorsDate: "2027-03-05" }), "door"],
          [verify(page(), facts, url, "Puerta 17 hs | Show 18 hs"), "complete"],
          [verify(page(), facts, url, excerpt, ["price"]), "only support"],
          [
            verify(
              page(
                bootstrap({
                  model: {
                    ...model,
                    data: {
                      ...model.data,
                      shows: [
                        { ...row, name: excerpt.replace("Sábado", "Domingo") },
                      ],
                    },
                  },
                })
              ),
              facts,
              url,
              excerpt.replace("Sábado", "Domingo"),
              ["time"]
            ),
            "weekday",
          ],
        ] as const) {
          expect((yield* check)[0]).toContain(reason);
        }
      })
  );

  it.effect(
    "ignores scripts, fields, and rows that are not the validated picker model",
    () =>
      Effect.gen(function* () {
        for (const script of [
          `<script type="application/ld+json">${JSON.stringify({ model })}</script>`,
          `<script>const copy = ${JSON.stringify({ model })};</script>`,
          bootstrap({ other: model }),
          `<template>${bootstrap({ model })}</template>`,
          bootstrap({ model }).replace("<script>", "<script nomodule>"),
          bootstrap({
            model: { ...model, data: { ...model.data, queueEnabled: true } },
          }),
          bootstrap({
            model: { ...model, summary: { model: "event", id: 345 } },
          }),
          bootstrap({
            model: {
              ...model,
              data: { ...model.data, shows: [], description: excerpt },
            },
          }),
          bootstrap({
            model: {
              ...model,
              data: {
                ...model.data,
                shows: [{ ...row, name: "18 hs", description: excerpt }],
              },
            },
          }),
          bootstrap({
            model: {
              ...model,
              data: {
                ...model.data,
                shows: [{ ...row, doorTime: "2027-03-06T19:00:00Z" }],
              },
            },
          }),
          bootstrap({
            model: {
              ...model,
              data: {
                ...model.data,
                shows: [{ ...row, startDateFormat: "07/03/2027 18:00" }],
              },
            },
          }),
          bootstrap({
            model: {
              ...model,
              data: { ...model.data, shows: [{ ...row, available: false }] },
            },
          }),
          bootstrap({
            model: {
              ...model,
              data: { ...model.data, shows: [row, { ...row, id: 789 }] },
            },
          }),
          bootstrap({ model }).replace(
            "App.start();",
            "App.start(); otherCode();"
          ),
          bootstrap({ model }).repeat(2),
        ]) {
          expect((yield* verify(page(script)))[0]).toContain("visible text");
        }
      })
  );

  it.effect(
    "requires the exact final Konex event route even for otherwise allowed hosts",
    () =>
      Effect.gen(function* () {
        const sites = new Set([...facts.sites, "example.org"]);
        for (const address of [
          `https://${host}.example.org/event/obra-de-prueba`,
          "https://www.cckonex.org/event/obra-de-prueba",
          `https://${host}/event/otro-espectaculo`,
          `https://${host}/preview/obra-de-prueba`,
        ]) {
          expect(
            (yield* verify(page(), { ...facts, sites }, address))[0]
          ).toContain("visible text");
        }
        const fetcher = vi.fn(async (input: RequestInfo | URL) =>
          input === url
            ? new Response(null, {
                status: 302,
                headers: { location: "/event/otro-espectaculo" },
              })
            : new Response(page(), { headers: { "content-type": "text/html" } })
        );
        const result = yield* verify(
          page(),
          facts,
          url,
          excerpt,
          undefined,
          fetcher
        );
        expect(result[0]).toContain("visible text");
        expect(fetcher).toHaveBeenCalledTimes(2);
      })
  );
});
