import type { Browser } from "@cloudflare/playwright";
import { afterAll, beforeAll, expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { chromium, type Browser as LocalBrowser } from "playwright";

import {
  officialSites,
  verifyOfficialPagesEffect,
  type PageFacts,
} from "./official-page.ts";
import { officialPageRenderer } from "./render-official-page.ts";

const url = "https://www.ticketek.com.ar/luna-de-papel/sala-azul";
const first = "Viernes 5 Marzo 19:00";
const excerpt = "Sabado 6 Marzo 21:30";
const facts = {
  name: "Luna de Papel",
  date: "2027-03-06",
  time: "21:30",
  venueName: "Sala Azul",
  sites: officialSites({}),
};
const link = `<a ng-click="openModal()" ui-href="#" title="Ver todas las Fechas y Precios para Luna de Papel en Sala Azul">Ver todas las<br>Fechas y Precios</a>`;
const row = (text: string) =>
  `<div class="panel"><a data-toggle="collapse">${text}</a></div>`;
const html = `<style>.show-ticket-perfs a { display: block }</style>
  <div id="full-show"><h1>LUNA DE PAPEL</h1>
  <div class="tkt-show-ticket">
    <strong class="next-perf">${first}</strong>
    <div class="show-ticket-perfs">${link}</div>
    <button>Comprar</button><button>Aceptar cookies</button>
  </div></div>
  <div class="modal" hidden><div class="modal-content">
    <div class="modal-header"><h4 class="modal-title">Todas las Fechas y Precios<br>Luna de Papel - Sala Azul</h4></div>
    <div id="date-prices" class="modal-body">${row(first)}${row(excerpt)}</div>
  </div></div>
  <script>
    document.addEventListener('click', event => {
      console.log(event.target.innerText);
      if (!event.target.matches('[ng-click="openModal()"]')) return;
      const modal = document.querySelector('.modal');
      modal.classList.add('in');
      modal.hidden = false;
    });
  </script>`;

let browser: LocalBrowser;
beforeAll(async () => {
  browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? {} : { channel: "chrome" }),
    args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
  });
});
afterAll(async () => browser?.close());

type Citation = {
  target?: string;
  quote?: string;
  fields?: Array<"date" | "time" | "venue">;
  candidate?: Partial<PageFacts>;
  staticUrl?: string;
  staticText?: string;
};
const verify = Effect.fnUntraced(function* (
  body: string,
  options: Citation = {}
) {
  const { target = url, quote = excerpt, fields = ["date", "time"] } = options;
  const clicks: string[] = [];
  const render = officialPageRenderer(async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({ contentType: "text/html", body })
    );
    page.on("console", (message) => clicks.push(message.text()));
    // The fixture is synchronous. Don't spend the full render budget on a missing element.
    const wait = page.waitForFunction.bind(page);
    vi.spyOn(page, "waitForFunction").mockImplementation((fn, arg) =>
      wait(fn, arg, { timeout: 500 })
    );
    return {
      browser: { newPage: async () => page } as unknown as Browser,
      close: () => context.close(),
      openedAt: 0,
      pagesUsed: 0,
    };
  });
  yield* TestClock.setTime(Date.parse("2027-03-01T12:00:00Z"));
  const reasons = yield* verifyOfficialPagesEffect(
    [{ kind: "official_page", url: target, excerpt: quote, fields }],
    { ...facts, ...options.candidate },
    async () => ({
      url: options.staticUrl ?? target,
      visible: options.staticText ?? first,
      title: null,
      h1: facts.name,
    }),
    render
  );

  return { reasons, clicks };
});

const disclosure = ["Ver todas las\nFechas y Precios"];
it.effect(
  "discloses the visible schedule once for a later Ticketek performance",
  () =>
    Effect.gen(function* () {
      const result = yield* verify(html, {
        quote: "Sábado 6 Marzo 21:30",
        candidate: { venueName: "Sala de Azul" },
      });
      expect(result).toEqual({ reasons: [], clicks: disclosure });
    })
);

it.effect("reads the visible next performance without opening anything", () =>
  Effect.gen(function* () {
    const result = yield* verify(html, {
      quote: first,
      candidate: { date: "2027-03-05", time: "19:00" },
    });
    expect(result).toEqual({ reasons: [], clicks: [] });
  })
);

it.effect.each([
  ["unauthorized lookalike", url.replace(".ar/", ".ar.example/")],
  ["other seller subdomain", url.replace("www.", "pay.")],
  ["other page shape", `${url}/checkout`],
  ["other show URL", url.replace("luna-de-papel", "otra-obra")],
  ["selected purchase URL", `${url}?buy=1`],
  ["insecure URL", url.replace("https:", "http:")],
])(
  "does not interact with a Ticketek imitation or a different route: %s",
  ([, target]) =>
    Effect.gen(function* () {
      const result = yield* verify(html, { target });
      expect(result.clicks).toEqual([]);
      expect(result.reasons).toHaveLength(1);
    })
);

it.effect.each([
  ["wrong heading", html.replace("LUNA DE PAPEL", "OTRA OBRA")],
  [
    "wrong disclosure title",
    html.replace("para Luna de Papel", "para Otra Obra"),
  ],
  ["wrong venue", html.replace("en Sala Azul", "en Sala Roja")],
  [
    "hidden disclosure",
    html.replace(link, `<div aria-hidden="true">${link}</div>`),
  ],
  ["duplicate disclosure", html.replace(link, link + link)],
  [
    "purchase destination",
    html.replace("<a ng-click", '<a href="/comprar" ng-click'),
  ],
  [
    "purchase label",
    html.replace("Ver todas las<br>Fechas y Precios", "Comprar"),
  ],
  ["buyer action", html.replace('ui-href="#"', 'ui-href="/comprar"')],
  [
    "covered by a prompt",
    `${html}<button style="position:fixed;inset:0">Aceptar cookies</button>`,
  ],
  ["unrelated action", html.replace("openModal()", "pay()")],
  [
    "unrelated container",
    html.replace('class="show-ticket-perfs"', 'class="consent"'),
  ],
])("never clicks an unrelated or ambiguous control: %s", ([, body]) =>
  Effect.gen(function* () {
    const result = yield* verify(body);
    expect(result.clicks).toEqual([]);
    expect(result.reasons).toHaveLength(1);
  })
);

it.effect.each([
  [
    "modal stays hidden",
    html.replace("modal.hidden = false", "modal.hidden = true"),
  ],
  ["no modal", html.replace("modal.classList.add('in');", "modal.remove();")],
  ["wrong show", html.replace("Luna de Papel -", "Otra Obra -")],
  ["wrong modal", html.replace("date-prices", "recommendations")],
  [
    "transparent row",
    html.replace(
      row(excerpt),
      row(excerpt).replace("<a ", '<a style="opacity:0" ')
    ),
  ],
  ["different time", html.replace(excerpt, "Sabado 6 Marzo 19:00")],
  ["swapped dates", html.replace(excerpt, "Domingo 7 Marzo 21:30")],
  [
    "split across rows",
    html.replace(row(excerpt), row("Sabado 6 Marzo") + row("21:30")),
  ],
  [
    "conflicting rows",
    html.replace(row(excerpt), row(excerpt) + row("Sabado 6 Marzo 20:30")),
  ],
  ["duplicate rows", html.replace(row(excerpt), row(excerpt) + row(excerpt))],
  ["canceled", html.replace(excerpt, `${excerpt} - Cancelada`)],
  ["rescheduled", `${html}<p>Función reprogramada</p>`],
  [
    "different URL after opening",
    html.replace(
      "modal.hidden = false",
      "history.pushState({}, '', '/otra/sala-azul'); modal.hidden = false"
    ),
  ],
])(
  "rejects invalid Ticketek rows even with the quote elsewhere: %s",
  ([, body]) =>
    Effect.gen(function* () {
      const result = yield* verify(`${body}<aside>${excerpt}</aside>`, {
        staticText: excerpt,
      });
      expect(result.clicks).toEqual(disclosure);
      expect(result.reasons).toHaveLength(1);
    })
);

it.effect(
  "holds partial, conflicting, expired, or ambiguous yearless citations",
  () =>
    Effect.gen(function* () {
      const invalid: Citation[] = [
        { candidate: { time: null } },
        { candidate: { time: "19:00" }, fields: ["date"] },
        { candidate: { venueName: "Sala Roja" } },
        { candidate: { name: "Otra Obra" } },
        { staticUrl: "https://www.ticketek.com.ar/otra/sala-azul" },
        { candidate: { date: "2027-03-07" } },
        { candidate: { date: "2021-03-06" } },
        { candidate: { date: "2038-03-06" } },
        { quote: "Viernes 6 Marzo 21:30" },
        { quote: "Sabado 6 Marzo" },
        { quote: "21:30", fields: ["time"] },
        { fields: ["date", "time", "venue"] },
        { fields: ["venue"] },
      ];
      for (const options of invalid) {
        const result = yield* verify(html, options);
        expect(result.clicks).toEqual([]);
        expect(result.reasons).toHaveLength(1);
      }
    })
);
