import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";

import { runWindow } from "../formats.ts";
import type { PostEvent } from "../select.ts";
import { REEL_FAILURE, REEL_SIZE, reelProject, reelTiming } from "./project.ts";

const cases = [
  {
    label: "long venue",
    venue: "CLUB DE JAZZ DEL SUR - Hotel Mirador de la Plaza",
    size: "40px",
    lines: 2,
  },
  { label: "short venue", venue: "Sala del Sur", size: "50px", lines: 1 },
  {
    label: "unbroken venue",
    venue: "Mirador".repeat(6),
    size: "40px",
    lines: 2,
  },
  {
    label: "venue that fits after shrinking",
    venue: "Club de Jazz del Mirador de la Plaza",
    size: "48px",
    lines: 1,
  },
];
const events: PostEvent[] = cases.map(({ venue }, i) => ({
  id: `e${i + 1}`,
  date: "2026-11-21",
  startsAt: "",
  title: "Una noche de jazz y nuevas canciones en Buenos Aires",
  time: "21:00",
  description: null,
  venue,
  barrio: "Boedo",
  price: "Gratis",
  handle: null,
  artworkRef: null,
  via: false,
}));
const flyerPath = "assets/art/fixture.svg";
const window = runWindow("reel", "2026-11-20");
const timing = reelTiming(window, events, 120);
const files = reelProject(window, events, timing, {
  e1: { file: flyerPath, backdrop: flyerPath, width: 540, height: 960 },
});
const fonts = fileURLToPath(new URL("../assets/fonts/", import.meta.url));
const logo = fileURLToPath(
  new URL("../../../../static/logo.svg", import.meta.url)
);
const gsap = fileURLToPath(import.meta.resolve("gsap/dist/gsap.min.js"));

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch(
    process.env.PLAYWRIGHT_BROWSERS_PATH ? {} : { channel: "chrome" }
  );
}, 15_000);
afterAll(async () => {
  await browser?.close();
});

it.each(
  cases.map((fixture, i) => ({ ...fixture, card: timing.cards[i + 1]! }))
)(
  "fits a $label on a Reel event card",
  async ({ venue, size, lines, card: { id, start, holdMid } }) => {
    const page = await browser.newPage({
      viewport: REEL_SIZE,
      deviceScaleFactor: 1,
    });
    try {
      const errors: string[] = [];
      page.on("console", (message) => {
        if (message.text().includes(REEL_FAILURE)) errors.push(message.text());
      });
      // Mount the actual composition on the Reel canvas; serve only fixture and vendored assets.
      const scene = files[`compositions/${id}.html`]!.replace(
        /<\/?template>/g,
        ""
      );
      const body = `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style>
        <script src="/assets/gsap.min.js"></script><script>window.__timelines = {};</script>${scene}`;
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== "http://reel.test") return route.abort();
        if (url.pathname === "/")
          return route.fulfill({ contentType: "text/html", body });
        if (url.pathname === "/assets/gsap.min.js")
          return route.fulfill({ path: gsap });
        if (url.pathname === "/assets/logo.svg")
          return route.fulfill({ path: logo });
        if (url.pathname === `/${flyerPath}`)
          return route.fulfill({
            contentType: "image/svg+xml",
            body: `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960" viewBox="0 0 540 960">
            <rect width="540" height="960" fill="#322155"/><circle cx="270" cy="400" r="190" fill="#f08068"/>
            <path d="M0 730L540 505V960H0Z" fill="#19857a"/>
            <path d="M80 820h240m-240 35h175" stroke="#fbf3e6" stroke-width="10"/>
          </svg>`,
          });
        if (url.pathname.startsWith("/assets/fonts/"))
          return route.fulfill({ path: join(fonts, basename(url.pathname)) });
        return route.abort();
      });
      await page.goto("http://reel.test/");
      await page.waitForFunction(
        `Boolean(window.__timelines.${id})`,
        undefined,
        { timeout: 5_000 }
      );
      await page.addScriptTag({
        content: `window.__timelines.${id}.seek(${holdMid - start});`,
      });
      expect(errors).toEqual([]);

      const still = process.env.BA_REEL_LAYOUT_STILL;
      if (id === "e1" && still) await page.screenshot({ path: still });
      const text = page.locator('[data-role="venue"]');
      expect(await text.textContent()).toBe(venue);
      expect(
        await text.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(el);
          const rects = Array.from(range.getClientRects());
          return {
            size: getComputedStyle(el).fontSize,
            lines: new Set(rects.map((rect) => rect.top)).size,
            fits: rects.every(
              (rect) => rect.left >= box.left && rect.right <= box.right
            ),
          };
        })
      ).toEqual({ size, lines, fits: true });

      if (id === "e1") {
        const title = await page.locator('[data-role="title"]').boundingBox();
        const panel = await page.locator("[data-hold]").boundingBox();
        const flyer = page.locator("img[data-flyer]");
        const image = await flyer.boundingBox();
        expect(
          await flyer.evaluate((img: HTMLImageElement) => img.naturalWidth)
        ).toBe(540);
        expect(image!.width / image!.height).toBeCloseTo(540 / 960, 2);
        expect(image!.y + image!.height).toBeLessThan(panel!.y);
        expect(panel!.y).toBeGreaterThanOrEqual(960);
        expect(title!.x).toBeGreaterThanOrEqual(80);
        expect(title!.x + title!.width).toBeLessThanOrEqual(916);
        const meta = await page.locator(`#${id}-meta`).boundingBox();
        expect(meta!.y + meta!.height).toBeLessThanOrEqual(1330);
      }
    } finally {
      await page.close();
    }
  },
  15_000
);
