import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium } from "playwright";

import { ids, posters, withLocalApp } from "../tests/atlas/local-app.mjs";

const site = "https://baeventos.com";
const eventPath = `/events/${ids.featured}`;
const gratisPath = "/agenda/gratis";

const assetsDir = join(process.cwd(), "dist", "client", "assets");
const assetFiles = await readdir(assetsDir);
const findChunk = (prefix) => {
  const match = assetFiles.find(
    (name) => name.startsWith(`${prefix}-`) && name.endsWith(".js")
  );
  assert.ok(
    match,
    `expected built chunk starting with ${prefix}- in ${assetsDir}`
  );
  return `/assets/${match}`;
};

const eventChunk = findChunk("EventDetailPage");
const agendaChunk = findChunk("AgendaPage");

function isClosedTargetError(error) {
  return (
    error?.name === "TargetClosedError" ||
    String(error).includes("Target page, context or browser has been closed")
  );
}

const scratch = await mkdtemp(join(tmpdir(), "ba-script-recovery-"));
let browser;

try {
  process.env.ATLAS_CERT = join(scratch, "cert.pem");
  process.env.ATLAS_KEY = join(scratch, "key.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-keyout",
      process.env.ATLAS_KEY,
      "-out",
      process.env.ATLAS_CERT,
    ],
    { stdio: "ignore" }
  );

  browser = await chromium.launch({ headless: true });

  await withLocalApp(
    await posters(browser),
    "event-funnel",
    async ({ origin }) => {
      async function withContext(options, check) {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
          locale: "es-AR",
          ignoreHTTPSErrors: true,
          serviceWorkers: "block",
          ...options,
        });
        try {
          await context.routeWebSocket("**/*", (socket) => socket.close());
          await check(context);
        } finally {
          await context.unrouteAll({ behavior: "ignoreErrors" });
          await context.close();
        }
      }

      async function routeLocal(context, intercept) {
        await context.route("**/*", async (route) => {
          const reqUrl = new URL(route.request().url());
          if (reqUrl.origin !== site) return route.abort();
          if (reqUrl.pathname.startsWith("/_m/")) {
            return route.fulfill({ json: {} });
          }
          try {
            const handled = await intercept(route, reqUrl);
            if (handled) return;
            const response = await route.fetch({
              url: origin + reqUrl.pathname + reqUrl.search,
              maxRedirects: 0,
            });
            try {
              return await route.fulfill({ response });
            } finally {
              await response.dispose();
            }
          } catch (error) {
            if (!isClosedTargetError(error)) throw error;
          }
        });
      }

      async function waitForCondition(predicate, timeoutMs, message) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (predicate()) return;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.fail(message);
      }

      // 1. Direct visit + transient chunk failure (fails once, succeeds on single reload, clears retry flag).
      await withContext({}, async (context) => {
        let docRequests = 0;
        let chunkRequests = 0;
        let chunkFails = 0;
        await routeLocal(context, async (route, reqUrl) => {
          if (
            route.request().resourceType() === "document" &&
            reqUrl.pathname === eventPath
          ) {
            docRequests += 1;
          }
          if (reqUrl.pathname === eventChunk) {
            chunkRequests += 1;
            if (chunkFails === 0) {
              chunkFails += 1;
              await route.fulfill({ status: 404, body: "missing chunk" });
              return true;
            }
          }
          return false;
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(site + eventPath);
        await waitForCondition(
          () => docRequests >= 2 && chunkRequests >= 2,
          8000,
          "expected reload document and second chunk fetch after transient 404"
        );
        await page.waitForLoadState("load");
        await page.waitForFunction(
          (key) =>
            sessionStorage.getItem(key) === null &&
            document.querySelectorAll("h1").length >= 1,
          `ba-preload-reload:${eventPath}`
        );
        await page.waitForTimeout(300);
        assert.equal(
          chunkFails,
          1,
          "expected EventDetailPage chunk to fail once"
        );
        assert.equal(
          docRequests,
          2,
          "expected exactly one reload after transient chunk failure"
        );
        const heading = (
          await page.locator("h1").first().textContent()
        )?.trim();
        assert.ok(heading, "expected SSR h1 content after recovery");
        const canonical = await page
          .locator('link[rel="canonical"]')
          .getAttribute("href");
        assert.ok(
          canonical?.includes(eventPath),
          `expected canonical for ${eventPath}, got ${canonical}`
        );
        console.log("PASS direct-visit transient chunk recovery");
      });

      // 2. Direct visit + persistent chunk failure (stops at 1 reload, preserves SSR + canonical).
      await withContext({}, async (context) => {
        let docRequests = 0;
        let chunkRequests = 0;
        await routeLocal(context, async (route, reqUrl) => {
          if (
            route.request().resourceType() === "document" &&
            reqUrl.pathname === eventPath
          ) {
            docRequests += 1;
          }
          if (reqUrl.pathname === eventChunk) {
            chunkRequests += 1;
            await route.fulfill({ status: 404, body: "missing chunk" });
            return true;
          }
          return false;
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(site + eventPath);
        await waitForCondition(
          () => docRequests >= 2 && chunkRequests >= 2,
          8000,
          "expected one reload and second chunk attempt on persistent failure"
        );
        await page.waitForLoadState("load");
        await page.waitForFunction(
          (key) => sessionStorage.getItem(key) === "1",
          `ba-preload-reload:${eventPath}`
        );
        await page.waitForTimeout(500);
        assert.equal(
          docRequests,
          2,
          "expected reload guard to stop after 1 reload on persistent failure"
        );
        const heading = (
          await page.locator("h1").first().textContent()
        )?.trim();
        assert.ok(heading, "expected SSR h1 content to stay intact");
        const canonical = await page
          .locator('link[rel="canonical"]')
          .getAttribute("href");
        assert.ok(
          canonical?.includes(eventPath),
          `expected canonical to stay intact, got ${canonical}`
        );
        console.log(
          "PASS direct-visit persistent chunk failure stops without loop"
        );
      });

      // 3. In-app navigation (transient recovery, hydrated Back/Forward verification, then persistent guard).
      await withContext(
        {
          viewport: { width: 1280, height: 800 },
          isMobile: false,
          hasTouch: false,
        },
        async (context) => {
          const docCounts = new Map();
          let eventChunkRequests = 0;
          let agendaChunkRequests = 0;
          let failEventChunkOnce = true;
          let alwaysFailAgendaChunk = false;
          await routeLocal(context, async (route, reqUrl) => {
            if (route.request().resourceType() === "document") {
              docCounts.set(
                reqUrl.pathname,
                (docCounts.get(reqUrl.pathname) ?? 0) + 1
              );
            }
            if (reqUrl.pathname === eventChunk) {
              eventChunkRequests += 1;
              if (failEventChunkOnce) {
                failEventChunkOnce = false;
                await route.fulfill({
                  status: 404,
                  body: "transient chunk 404",
                });
                return true;
              }
            }
            if (reqUrl.pathname === agendaChunk) {
              agendaChunkRequests += 1;
              if (alwaysFailAgendaChunk) {
                await route.fulfill({
                  status: 404,
                  body: "persistent agenda 404",
                });
                return true;
              }
            }
            return false;
          });
          const page = await context.newPage();
          page.setDefaultTimeout(8000);

          await page.goto(site + "/");
          const homeHeading = (
            await page.locator("h1").first().textContent()
          )?.trim();
          assert.ok(homeHeading, "expected non-empty home heading");
          await page.locator(`a[href="${eventPath}"]`).first().waitFor();
          await page.locator(`a[href="${eventPath}"]`).first().click();

          await waitForCondition(
            () =>
              (docCounts.get(eventPath) ?? 0) >= 1 && eventChunkRequests >= 2,
            8000,
            "expected reload and second event chunk load after in-app transient 404"
          );
          await page.waitForURL((u) => u.pathname === eventPath);
          await page.waitForLoadState("load");
          await page.waitForFunction(
            (key) =>
              sessionStorage.getItem(key) === null &&
              document.querySelectorAll("h1").length >= 1,
            `ba-preload-reload:${eventPath}`
          );
          await page.waitForTimeout(300);
          assert.equal(
            docCounts.get(eventPath) ?? 0,
            1,
            "expected single reload on in-app nav transient failure"
          );
          const eventHeading = (
            await page.locator("h1").first().textContent()
          )?.trim();
          assert.ok(
            eventHeading && eventHeading !== homeHeading,
            `expected event heading distinct from home heading, got ${eventHeading}`
          );
          const eventCanonical = await page
            .locator('link[rel="canonical"]')
            .getAttribute("href");
          assert.ok(
            eventCanonical?.includes(eventPath),
            `expected event canonical for ${eventPath}, got ${eventCanonical}`
          );

          // Back from recovered event page to home restores home URL, heading, and canonical without looping.
          await page.goBack();
          await page.waitForURL((u) => u.pathname === "/");
          await page.waitForFunction(
            (expected) =>
              document.querySelector("h1")?.textContent?.trim() === expected,
            homeHeading
          );
          const backCanonical = await page
            .locator('link[rel="canonical"]')
            .getAttribute("href");
          assert.equal(
            new URL(backCanonical ?? "").pathname,
            "/",
            `expected home canonical after Back, got ${backCanonical}`
          );

          // Forward back to the event page restores event URL, heading, and canonical cleanly.
          await page.goForward();
          await page.waitForURL((u) => u.pathname === eventPath);
          await page.waitForFunction(
            (expected) =>
              document.querySelector("h1")?.textContent?.trim() === expected,
            eventHeading
          );
          const forwardCanonical = await page
            .locator('link[rel="canonical"]')
            .getAttribute("href");
          assert.ok(
            forwardCanonical?.includes(eventPath),
            `expected event canonical after Forward, got ${forwardCanonical}`
          );

          // Persistent Agenda chunk failure on a real visible in-app link triggers exactly 1 reload and stops.
          alwaysFailAgendaChunk = true;
          const agendaLink = page
            .locator(`a[href="${gratisPath}"]:visible`)
            .first();
          assert.equal(
            await agendaLink.count(),
            1,
            `expected visible link to ${gratisPath} on event page`
          );
          await agendaLink.click();
          await waitForCondition(
            () =>
              (docCounts.get(gratisPath) ?? 0) >= 1 && agendaChunkRequests >= 2,
            8000,
            "expected single reload and second agenda chunk attempt on persistent failure"
          );
          await page.waitForLoadState("load");
          await page.waitForFunction(
            (key) => sessionStorage.getItem(key) === "1",
            `ba-preload-reload:${gratisPath}`
          );
          await page.waitForTimeout(500);
          assert.equal(
            docCounts.get(gratisPath) ?? 0,
            1,
            `expected exactly 1 reload document request on ${gratisPath}`
          );
          const agendaHeading = (
            await page.locator("h1").first().textContent()
          )?.trim();
          assert.ok(
            agendaHeading && agendaHeading !== eventHeading,
            `expected SSR agenda h1 intact on persistent failure, got ${agendaHeading}`
          );
          const agendaCanonical = await page
            .locator('link[rel="canonical"]')
            .getAttribute("href");
          assert.ok(
            agendaCanonical?.includes(gratisPath),
            `expected canonical for ${gratisPath}, got ${agendaCanonical}`
          );
          // Back from the unhydrated /agenda/gratis document reloads and restores the event URL, heading, and canonical.
          await page.goBack();
          await page.waitForURL((u) => u.pathname === eventPath);
          await page.waitForFunction(
            (expected) =>
              document.querySelector("h1")?.textContent?.trim() === expected,
            eventHeading
          );
          const unhydratedBackCanonical = await page
            .locator('link[rel="canonical"]')
            .getAttribute("href");
          assert.equal(
            new URL(unhydratedBackCanonical ?? "").pathname,
            eventPath,
            `expected event canonical after unhydrated Back, got ${unhydratedBackCanonical}`
          );
          console.log(
            "PASS in-app navigation transient recovery, Back/Forward, and persistent guard"
          );
        }
      );

      // 4. Throwing sessionStorage + chunk failure (0 reloads, SSR + canonical survive).
      await withContext({}, async (context) => {
        let docRequests = 0;
        let chunkRequests = 0;
        await context.addInitScript(() => {
          Object.defineProperty(window, "sessionStorage", {
            configurable: true,
            get() {
              throw new DOMException("Storage blocked", "SecurityError");
            },
          });
        });
        await routeLocal(context, async (route, reqUrl) => {
          if (
            route.request().resourceType() === "document" &&
            reqUrl.pathname === eventPath
          ) {
            docRequests += 1;
          }
          if (reqUrl.pathname === eventChunk) {
            chunkRequests += 1;
            await route.fulfill({ status: 404, body: "missing chunk" });
            return true;
          }
          return false;
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(site + eventPath);
        await waitForCondition(
          () => chunkRequests >= 1,
          8000,
          "expected initial chunk request when sessionStorage throws"
        );
        await page.waitForTimeout(500);
        assert.equal(
          docRequests,
          1,
          "expected 0 reloads when sessionStorage throws"
        );
        const heading = (
          await page.locator("h1").first().textContent()
        )?.trim();
        assert.ok(
          heading,
          "expected SSR h1 to remain intact when storage throws"
        );
        const canonical = await page
          .locator('link[rel="canonical"]')
          .getAttribute("href");
        assert.ok(
          canonical?.includes(eventPath),
          `expected canonical intact when storage throws, got ${canonical}`
        );
        console.log(
          "PASS throwing sessionStorage skips reload and preserves SSR"
        );
      });
    }
  );
} finally {
  if (browser) await browser.close();
  await rm(scratch, { recursive: true, force: true });
}
