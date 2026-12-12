import { runInNewContext } from "node:vm";

import type {
  Browser,
  BrowserContext,
  Request,
  Route,
} from "@cloudflare/playwright";
import { load } from "cheerio/slim";
import { expect, it, vi } from "vitest";

import { officialPageRenderer } from "./render-official-page.ts";

it("isolates site cookies between renders and blocks unauthorized requests", async () => {
  const start = "https://tickets.example.org/event";
  const blocked = "https://example.queue-it.net/?event=synthetic";
  const actions: [string, { requestId?: string } | undefined][] = [];
  type Pause = (event: {
    requestId: string;
    request: { url: string; method: string };
    resourceType: string;
    frameId: string;
  }) => void;
  const sentCookies: Array<[string | undefined, string | undefined]> = [];
  let closed = 0;
  const newPage = async (options: unknown) => {
    // No storageState, HTTP credentials, or extra headers are imported into Browser.newPage's new context.
    expect(options).toEqual({
      locale: "es-AR",
      timezoneId: "America/Argentina/Buenos_Aires",
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    let pause!: Pause;
    let cookie: string | undefined;
    const cdp = {
      on: (event: string, callback: Pause) => {
        if (event === "Fetch.requestPaused") pause = callback;
      },
      send: async (method: string, params?: { requestId?: string }) => {
        actions.push([method, params]);
        if (method === "Network.clearBrowserCookies") cookie = undefined;
        if (method === "Fetch.continueRequest")
          sentCookies.push([params?.requestId, cookie]);
        return method === "Page.getFrameTree"
          ? { frameTree: { frame: { id: "main" } } }
          : undefined;
      },
    };
    let guard!: Parameters<BrowserContext["route"]>[1];
    const page = {
      context: () => ({
        newCDPSession: async () => cdp,
        route: async (_pattern: string, handler: typeof guard) => {
          guard = handler;
        },
      }),
      goto: async () => {
        const probe = {
          continue: async () => "continued",
          abort: async (reason: string) => reason,
        } as unknown as Route;
        const request = {
          frame: () => ({ page: () => page }),
        } as unknown as Request;
        const popup = {
          frame: () => {
            throw new Error("Frame not created yet");
          },
        } as unknown as Request;
        expect(await guard(probe, request)).toBe("continued");
        expect(await guard(probe, popup)).toBe("blockedbyclient");
        pause({
          requestId: "first",
          request: { url: start, method: "GET" },
          resourceType: "Document",
          frameId: "main",
        });
        await Promise.resolve();
        cookie = "synthetic=1"; // The first response sets a cookie before the allowed redirect.
        pause({
          requestId: "allowed-hop",
          request: { url: `${start}/detail`, method: "GET" },
          resourceType: "Document",
          frameId: "main",
        });
        pause({
          requestId: "preflight",
          request: {
            url: "https://assets.example.net/data",
            method: "OPTIONS",
          },
          resourceType: "XHR",
          frameId: "main",
        });
        pause({
          requestId: "write",
          request: { url: start, method: "POST" },
          resourceType: "XHR",
          frameId: "main",
        });
        pause({
          requestId: "iframe",
          request: { url: start, method: "GET" },
          resourceType: "Document",
          frameId: "child",
        });
        await Promise.resolve();
        pause({
          requestId: "redirect",
          request: { url: blocked, method: "GET" },
          resourceType: "Document",
          frameId: "main",
        });
        throw new Error("Navigation blocked");
      },
    };
    return page;
  };
  const render = officialPageRenderer(async () => ({
    browser: { newPage } as unknown as Browser,
    close: async () => {
      closed++;
    },
    openedAt: 0,
    pagesUsed: 0,
  }));
  for (let verification = 0; verification < 2; verification++) {
    await expect(
      render(start, new Set(["example.org"]), [/fecha sintetica/u])
    ).rejects.toThrow("waiting room");
  }
  // Each first request starts clean; a site cookie can accompany the next request in that context.
  expect(sentCookies.filter(([id]) => id !== "preflight")).toEqual([
    ["first", undefined],
    ["allowed-hop", "synthetic=1"],
    ["first", undefined],
    ["allowed-hop", "synthetic=1"],
  ]);
  expect([...new Set(actions.map(([method]) => method))]).toEqual([
    "Page.getFrameTree",
    "Fetch.enable",
    "Fetch.continueRequest",
    "Fetch.failRequest",
  ]);
  const continued = ["first", "allowed-hop", "preflight"];
  expect(
    actions.filter(([method]) => method === "Fetch.continueRequest")
  ).toEqual(
    [...continued, ...continued].map((requestId) => [
      "Fetch.continueRequest",
      { requestId },
    ])
  ); // No injected credentials or other header overrides.
  for (const requestId of ["write", "iframe", "redirect"]) {
    expect(actions).toContainEqual([
      "Fetch.failRequest",
      { requestId, errorReason: "BlockedByClient" },
    ]);
  }
  expect(closed).toBe(2);
});

it("extracts only a unique visible product name from the rendered La Tangente detail header", async () => {
  const url = "https://tickets.latangente.com.ar/musica/jazz-de-papel";
  const product = '<p class="th-event-name">Jazz de papel</p>';
  const detail = (
    name: string
  ) => `<div class="th-main-content event-detail-content"><div class="th-event-details-top">
    <div class="th-event-content-left">${name}<div class="th-event-date">Sábado 12 de diciembre 20:30</div></div>
    </div></div>`;
  const recommendation =
    '<aside><p class="th-event-name">Otro concierto</p></aside>';
  const verify = async (html: string) => {
    const $ = load(`<body>${html}</body>`);
    // Run the production snapshot script with selector results from the synthetic detail DOM.
    const document = {
      title: "Compra entradas para La Tangente",
      body: {
        innerText: $("body").text(),
        checkVisibility: () => true,
        closest: () => null,
      },
      createTreeWalker: () => ({ nextNode: () => null }),
      querySelector: () => null,
      querySelectorAll: (selector: string) =>
        $(selector)
          .toArray()
          .map((element) => ({
            innerText: $(element).text(),
            checkVisibility: () => !$(element).is("[hidden]"),
          })),
    };
    const page = {
      context: () => ({
        route: async () => {},
        newCDPSession: async () => ({
          on: () => {},
          send: async () => ({ frameTree: { frame: { id: "main" } } }),
        }),
      }),
      goto: async () => ({
        ok: () => true,
        request: () => ({ url: () => url, redirectedFrom: () => null }),
      }),
      waitForFunction: async () => {},
      evaluate: (expression: string) =>
        Promise.resolve(
          runInNewContext(expression, {
            document,
            location: { href: url },
            NodeFilter: {},
          })
        ),
    };
    const render = officialPageRenderer(async () => ({
      browser: { newPage: async () => page } as unknown as Browser,
      close: async () => {},
      openedAt: 0,
      pagesUsed: 0,
    }));
    return (await render(url, new Set(["latangente.com.ar"]), [])).productName;
  };
  expect(await verify(detail(product) + recommendation)).toBe("Jazz de papel");
  expect(await verify(detail("") + recommendation)).toBeUndefined();
  expect(
    await verify(detail(product.replace("<p ", "<p hidden ")) + recommendation)
  ).toBeUndefined();
  expect(await verify(detail(product + product))).toBeUndefined();
});

it.each([
  [
    "https://cineartecacodelphia.com.ar/pelicula/86/abc123",
    "Película Sintética",
  ],
  ["https://cineartecacodelphia.com.ar/cartelera", undefined],
])(
  "gives hydrated film details time to appear and scopes their title to the film route: %s",
  async (url, expected) => {
    let hydrated = false;
    const excerpt = /viernes 11 2d subtitulado 17:00/u;
    const $ = load(
      '<section class="movie"><p id="movieTitle">Película Sintética</p></section>'
    );
    const document = {
      title: "",
      body: {
        get innerText() {
          return hydrated
            ? "Película Sintética\nViernes 11\n2D SUBTITULADO\n17:00"
            : "Roque Saenz Peña";
        },
        checkVisibility: () => true,
        closest: () => null,
      },
      createTreeWalker: () => ({ nextNode: () => null }),
      querySelector: () => null,
      querySelectorAll: (selector: string) =>
        hydrated
          ? $(selector)
              .toArray()
              .map((element) => ({
                innerText: $(element).text(),
                checkVisibility: () => true,
              }))
          : [],
    };
    const run = (expression: string) =>
      runInNewContext(expression, {
        document,
        location: { href: url },
        NodeFilter: {},
      });
    const page = {
      context: () => ({
        route: async () => {},
        newCDPSession: async () => ({
          on: () => {},
          send: async () => ({ frameTree: { frame: { id: "main" } } }),
        }),
      }),
      goto: async () => ({
        ok: () => true,
        request: () => ({ url: () => url, redirectedFrom: () => null }),
      }),
      waitForFunction: async (
        expression: string,
        _: unknown,
        { timeout }: { timeout: number }
      ) => {
        expect(run(expression)).toBe(false);
        if (timeout < 4_000) throw new Error("Excerpt not yet hydrated");
        hydrated = true;
        expect(run(expression)).toBe(true);
      },
      evaluate: async (expression: string) => run(expression),
    };
    const render = officialPageRenderer(async () => ({
      browser: { newPage: async () => page } as unknown as Browser,
      close: async () => {},
      openedAt: 0,
      pagesUsed: 0,
    }));
    const read = await render(url, new Set(["cineartecacodelphia.com.ar"]), [
      excerpt,
    ]);
    expect(read.visible).toContain("17:00");
    expect(read.productName).toBe(expected);
  }
);

it("reports the upstream refusal rather than rejecting Chromium’s internal error URL as a redirect", async () => {
  const url = "https://tickets.example.org/event";
  const evaluate = vi.fn(async () => ({
    url: "chrome-error://chromewebdata/",
    challenge: true,
  }));
  const page = {
    context: () => ({
      route: async () => {},
      newCDPSession: async () => ({
        on: () => {},
        send: async () => ({ frameTree: { frame: { id: "main" } } }),
      }),
    }),
    goto: async () => ({
      ok: () => false,
      status: () => 403,
      request: () => ({ url: () => url, redirectedFrom: () => null }),
    }),
    evaluate,
  };
  const close = vi.fn(async () => {});
  const render = officialPageRenderer(async () => ({
    browser: { newPage: async () => page } as unknown as Browser,
    close,
    openedAt: 0,
    pagesUsed: 0,
  }));
  await expect(
    render(url, new Set(["example.org"]), [/fecha sintetica/u])
  ).rejects.toThrow("browser received HTTP 403; cite another official page");
  expect(evaluate).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});
