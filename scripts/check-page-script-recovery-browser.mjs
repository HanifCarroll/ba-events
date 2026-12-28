import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium } from "playwright";

import { ids, posters, withLocalApp } from "../tests/atlas/local-app.mjs";

const site = "https://baeventos.com";
const eventPath = `/events/${ids.featured}`;
const barrioPath = "/agenda/barrio/almagro";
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
        });
      }

      // 1. Direct visit + transient chunk failure (fails once, succeeds on single reload).
      await withContext({}, async (context) => {
        let docRequests = 0;
        let chunkFails = 0;
        await routeLocal(context, async (route, reqUrl) => {
          if (
            route.request().resourceType() === "document" &&
            reqUrl.pathname === eventPath
          ) {
            docRequests += 1;
          }
          if (reqUrl.pathname === eventChunk && chunkFails === 0) {
            chunkFails += 1;
            await route.fulfill({ status: 404, body: "missing chunk" });
            return true;
          }
          return false;
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(site + eventPath);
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
        await routeLocal(context, async (route, reqUrl) => {
          if (
            route.request().resourceType() === "document" &&
            reqUrl.pathname === eventPath
          ) {
            docRequests += 1;
          }
          if (reqUrl.pathname === eventChunk) {
            await route.fulfill({ status: 404, body: "missing chunk" });
            return true;
          }
          return false;
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(site + eventPath);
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

      // 3. In-app navigation (transient recovery, then persistent fallback + Back without loop).
      await withContext(
        {
          viewport: { width: 1280, height: 800 },
          isMobile: false,
          hasTouch: false,
        },
        async (context) => {
          const docCounts = new Map();
          let failEventChunkOnce = true;
          let alwaysFailAgendaChunk = false;
          await routeLocal(context, async (route, reqUrl) => {
            if (route.request().resourceType() === "document") {
              docCounts.set(
                reqUrl.pathname,
                (docCounts.get(reqUrl.pathname) ?? 0) + 1
              );
            }
            if (reqUrl.pathname === eventChunk && failEventChunkOnce) {
              failEventChunkOnce = false;
              await route.fulfill({ status: 404, body: "transient chunk 404" });
              return true;
            }
            if (reqUrl.pathname === agendaChunk && alwaysFailAgendaChunk) {
              await route.fulfill({
                status: 404,
                body: "persistent agenda 404",
              });
              return true;
            }
            return false;
          });
          const page = await context.newPage();
          page.setDefaultTimeout(8000);
          await page.goto(site + "/");
          await page.locator(`a[href="${eventPath}"]`).first().waitFor();
          await page.locator(`a[href="${eventPath}"]`).first().click();
          await page.waitForURL((u) => u.pathname === eventPath);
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

          // Persistent Agenda chunk failure on a second route (via in-app navigation if link exists, else pushState + popstate/reload path).
          alwaysFailAgendaChunk = true;
          const agendaLink = page
            .locator(
              `a[href="${barrioPath}"]:visible, a[href="${gratisPath}"]:visible`
            )
            .first();
          const targetPath =
            (await agendaLink.count()) > 0
              ? await agendaLink.getAttribute("href")
              : barrioPath;
          if ((await agendaLink.count()) > 0) {
            await agendaLink.click();
          } else {
            await page.goto(site + targetPath);
          }
          await page.waitForFunction(
            (key) => sessionStorage.getItem(key) === "1",
            `ba-preload-reload:${targetPath}`
          );
          await page.waitForTimeout(500);
          const targetDocs = docCounts.get(targetPath) ?? 0;
          assert.ok(
            targetDocs <= 2,
            `expected at most 2 document requests on ${targetPath}, got ${targetDocs}`
          );
          const targetHeading = (
            await page.locator("h1").first().textContent()
          )?.trim();
          assert.ok(
            targetHeading,
            "expected SSR h1 intact on persistent failure target route"
          );

          await page.goBack();
          await page.waitForTimeout(500);
          assert.equal(
            docCounts.get(eventPath) ?? 0,
            1,
            "expected Back navigation not to trigger a reload loop"
          );
          console.log(
            "PASS in-app navigation transient recovery, persistent guard, and Back"
          );
        }
      );

      // 4. Throwing sessionStorage + chunk failure (0 reloads, SSR + canonical survive).
      await withContext({}, async (context) => {
        let docRequests = 0;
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
            await route.fulfill({ status: 404, body: "missing chunk" });
            return true;
          }
          return false;
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(site + eventPath);
        await page.waitForTimeout(600);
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
