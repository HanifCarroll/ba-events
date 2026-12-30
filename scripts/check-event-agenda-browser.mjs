import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium } from "playwright";

import { ids, posters, withLocalApp } from "../tests/atlas/local-app.mjs";

// The real app and SDK run with a fake public key on a virtual production origin.
// Playwright routes every request to loopback, a synthetic response, or an abort.
const baseline = process.argv.includes("--baseline");
const site = "https://baeventos.com";
const past = `/events/${ids.past}`;
const featured = `/events/${ids.featured}`;
const hidden = `/events/${ids.limited}`;
const barrio = "/agenda/barrio/almagro";
const week = "/agenda/esta-semana";
const link = (p, name) => p.getByRole("link", { name, exact: true });
const card = (p) =>
  p.locator(`[data-section="event-card"] a[href="${featured}"]`);
const scratch = await mkdtemp(join(tmpdir(), "ba-event-funnel-"));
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
      async function run(options, check) {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
          locale: "es-AR",
          ignoreHTTPSErrors: true,
          serviceWorkers: "block",
          userAgent:
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
          ...options,
        });
        try {
          await context.routeWebSocket("**/*", (socket) => socket.close());
          await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            if (url.origin === site && url.pathname.startsWith("/_m/")) {
              return route.fulfill({ json: {} });
            }
            if (url.origin === site) {
              try {
                const response = await route.fetch({
                  url: origin + url.pathname + url.search,
                  maxRedirects: 0,
                });
                try {
                  return await route.fulfill({ response });
                } finally {
                  await response.dispose();
                }
              } catch (error) {
                if (
                  error?.name !== "TargetClosedError" &&
                  !String(error).includes(
                    "Target page, context or browser has been closed"
                  )
                )
                  throw error;
              }
              return;
            }
            if (url.hostname === "analytics.invalid")
              return route.fulfill({ json: {} });
            if (
              ["tickets.example.test", "www.instagram.com"].includes(
                url.hostname
              )
            )
              return route.fulfill({ body: "Local source fixture" });
            return route.abort();
          });
          const p = await context.newPage();
          const events = [];
          await p.exposeFunction("fixtureCapture", (event) => {
            events.push(event);
          });
          await p.addInitScript(() => {
            // Exercise SDK capture for a normal visitor, not its bot-filter branch.
            Object.defineProperty(navigator, "webdriver", { value: false });
            Object.defineProperty(navigator, "userAgentData", {
              value: {
                brands: [{ brand: "Chromium", version: "143" }],
                mobile: true,
                platform: "Android",
              },
            });
            window.fixtureDocument = Math.random();
            Object.defineProperty(window, "posthog", {
              set(client) {
                Object.defineProperty(window, "posthog", { value: client });
                client.on("eventCaptured", ({ event, properties }) => {
                  if (event === "$pageview") window.fixtureInitialView = true;
                  if (
                    [
                      "$pageview",
                      "event:agenda_clicked",
                      "agenda:card_clicked",
                      "event:link_clicked",
                    ].includes(event)
                  ) {
                    void window.fixtureCapture({ event, properties });
                  }
                });
              },
              configurable: true,
            });
          });
          await check(p, events);
        } finally {
          await context.close();
        }
      }

      await run({}, async (p, events) => {
        assert.equal(
          (
            await p.goto(
              site + past + "?token=fixtureQuerySecret#fixtureHashSecret"
            )
          ).status(),
          200
        );
        await p.waitForFunction(() => window.fixtureInitialView);
        const initialDocument = await p.evaluate(() => window.fixtureDocument);
        const paths = () =>
          events
            .filter(({ event }) => event === "$pageview")
            .map(({ properties }) => properties.$pathname);
        if (baseline) {
          await link(p, "BA Eventos").click();
          await p.waitForURL(site + "/");
        } else {
          const onward = link(p, "Ver qué hay en Almagro");
          assert.ok((await onward.boundingBox()).height >= 44);
          await onward.focus();
          await onward.press("Enter");
          await p.waitForURL(site + barrio);
        }
        assert.equal(
          await p.evaluate(() => window.fixtureDocument),
          initialDocument,
          "The first navigation is client-side"
        );
        await card(p).tap();
        await p.waitForURL(site + featured);
        await p
          .getByRole("heading", { name: "Jam de la Esquina", exact: true })
          .waitFor();
        if (!baseline) await p.waitForFunction(() => window.fixtureInitialView);
        await p.evaluate(() => {
          location.hash = "fixtureLaterHash";
        });
        // Effect UI keeps discovery → detail as a client-side transition unless --baseline is requested.
        const sameDocument =
          (await p.evaluate(() => window.fixtureDocument)) === initialDocument;
        assert.equal(sameDocument, true);
        const expectedPaths = [past, baseline ? "/" : barrio, featured];
        assert.deepEqual(paths(), baseline ? [past] : expectedPaths);
        assert.doesNotMatch(
          JSON.stringify(events),
          /fixture(QuerySecret|HashSecret|LaterHash)/
        );
        for (const { properties } of events) {
          for (const key of [
            "$referrer",
            "$initial_referrer",
            "$session_referrer",
            "$session_entry_referrer",
          ]) {
            const val = properties?.[key];
            if (typeof val === "string" && val && val !== "$direct") {
              assert.match(
                val,
                /^https?:\/\/[^/]+\/$/,
                `Referrer ${key} must be origin-only: ${val}`
              );
            }
          }
        }
        console.log(
          `${baseline ? "BASELINE" : "PASS"} PostHog pageviews`,
          JSON.stringify(paths())
        );
        if (baseline) return;
        assert.ok(
          events.every(
            ({ properties }) =>
              !Object.hasOwn(properties, "title") &&
              !Object.hasOwn(properties, "$title")
          )
        );
        for (const property of ["distinct_id", "$session_id"]) {
          const values = events.map(({ properties }) => properties[property]);
          assert.ok(values[0]);
          assert.ok(
            values.every((value) => value === values[0]),
            `The existing ${property} spans the funnel`
          );
        }
        console.log(
          "PASS existing PostHog session and distinct ID span the document navigation"
        );

        const outcome = p.getByRole("button", { name: /Passline/ });
        const popup = p.waitForEvent("popup");
        await outcome.tap();
        await (await popup).close();
        await link(p, "BA Eventos").click();
        await p.waitForURL(site + "/");
        const source = p.getByRole("link", {
          name: "Ver post de Jam de la Esquina",
          exact: true,
        });
        const sourcePopup = p.waitForEvent("popup");
        await source.tap();
        const sourcePage = await sourcePopup;
        await sourcePage.waitForURL(
          "https://www.instagram.com/p/atlas-fixture/"
        );
        await sourcePage.close();
        const actions = events
          .filter(({ event }) => event !== "$pageview")
          .map(({ event, properties: props }) => [
            event,
            props.event_id,
            props.surface ?? null,
            props.link_kind ?? props.link_type,
          ]);
        assert.deepEqual(actions, [
          ["event:agenda_clicked", ids.past, "event_detail", "barrio"],
          ["agenda:card_clicked", ids.featured, "discovery", "event_detail"],
          ["event:link_clicked", ids.featured, "event_detail", "ticket"],
          ["event:link_clicked", ids.featured, "home", "source"],
        ]);
        console.log(
          "PASS exact named action sequence",
          JSON.stringify(actions)
        );
      });

      if (!baseline) {
        await run({}, async (p, events) => {
          await p.goto(site + hidden);
          await p.waitForFunction(() => window.posthog);
          await link(
            p.locator('[data-section="event-explore-links"]'),
            "Ver la agenda de esta semana"
          ).tap();
          await p.waitForURL(site + week);
          await p.getByRole("heading", { level: 1 }).waitFor();
          const actions = events.filter(
            ({ event }) => event === "event:agenda_clicked"
          );
          assert.equal(actions.length, 1);
          assert.equal(actions[0].properties.event_id, ids.limited);
          assert.equal(actions[0].properties.link_kind, "city");
          await p.evaluate(() => window.posthog.opt_out_capturing());
          events.length = 0;
          await card(p).tap();
          await p.waitForURL(site + featured);
          await p.waitForFunction(() =>
            window.posthog?.has_opted_out_capturing()
          );
          assert.deepEqual(events, []);
          console.log(
            "PASS city fallback action and opted-out card navigation"
          );
        });
        await run({}, async (p) => {
          await p
            .context()
            .addCookies([{ name: "PARAGLIDE_LOCALE", value: "en", url: site }]);
          await p.goto(site + past);
          await p.getByText("This event has ended.", { exact: true }).waitFor();
          await link(p, "See events in Almagro").tap();
          await p.waitForURL(site + barrio);
          assert.equal(await p.locator("html").getAttribute("lang"), "es");
          assert.equal(
            (await p.context().cookies(site)).find(
              (cookie) => cookie.name === "PARAGLIDE_LOCALE"
            )?.value,
            "en"
          );
          console.log(
            "PASS English detail links to the Spanish barrio agenda without changing the language preference"
          );
        });
        await run({ javaScriptEnabled: false }, async (p) => {
          await p.goto(site + past);
          await link(p, "Ver qué hay en Almagro").tap();
          await p.waitForURL(site + barrio);
          await card(p).tap();
          await p.waitForURL(site + featured);
          console.log(
            "PASS detail → barrio agenda → another detail without JavaScript"
          );
        });
      }
    },
    { PUBLIC_POSTHOG_KEY: "phc_local_event_funnel" }
  );
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}
