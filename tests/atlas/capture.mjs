import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { captureStates, imagesOf, requestedStates } from "./plan.mjs";
import { scenarios } from "./screens.mjs";
import { PresentationError, screenshot, viewports } from "./screenshot.mjs";

const manifest = JSON.parse(
  await readFile(new URL("../../atlas/atlas.json", import.meta.url), "utf8")
);
const { states, unknown } = requestedStates(manifest, process.env.ATLAS_ONLY);
const out = resolve(process.env.ATLAS_OUT);
const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
if (
  out === root ||
  (out.startsWith(root + sep) &&
    spawnSync("git", ["check-ignore", "-q", "--", out], { cwd: root })
      .status !== 0)
) {
  console.error(
    "Atlas: write outside the checkout or to an ignored directory such as tmp/."
  );
  process.exit(1);
}
const fonts = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);
const ios =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1";

async function result(captured, failed) {
  await mkdir(out, { recursive: true });
  await writeFile(
    join(out, "result.json"),
    JSON.stringify({ commit: process.env.ATLAS_COMMIT, captured, failed }) +
      "\n"
  );
  return failed.length ? 2 : 0;
}

async function closeContexts(contexts) {
  const closed = await Promise.allSettled(
    contexts.map((context) => context.close())
  );
  const failure = closed.find((outcome) => outcome.status === "rejected");
  if (failure) throw failure.reason;
}

async function withPages(browser, origin, viewport, scenario, run) {
  const contexts = [];
  async function newPage(context) {
    if (!context) {
      context = await browser.newContext({
        ...viewports[viewport],
        locale: "es-AR",
        reducedMotion: "reduce",
        ignoreHTTPSErrors: true,
        serviceWorkers: "block",
        ...(scenario.ios ? { userAgent: ios } : {}),
      });
      contexts.push(context);
      await context.addInitScript(() =>
        Object.defineProperty(navigator, "share", { value: undefined })
      );
      await context.routeWebSocket("**/*", (socket) => socket.close());
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return route.continue();
        if (
          request.method() === "GET" &&
          url.origin === "https://baeventos.com" &&
          url.pathname.startsWith("/api/event-artwork/")
        ) {
          // The catalog's public artwork URL is canonical even on loopback.
          const response = await context.request
            .get(origin + url.pathname + url.search, {
              maxRedirects: 0,
              timeout: 6000,
            })
            .catch(() => null);
          if (!response) return route.abort();
          try {
            return await route.fulfill({ response });
          } finally {
            await response.dispose();
          }
        }
        if (
          request.method() === "GET" &&
          url.protocol === "https:" &&
          fonts.has(url.hostname) &&
          ["font", "stylesheet"].includes(request.resourceType())
        ) {
          const response = await route
            .fetch({ maxRedirects: 0, timeout: 3000 })
            .catch(() => null);
          try {
            if (response?.ok()) return await route.fulfill({ response });
          } finally {
            await response?.dispose();
          }
        }
        return route.abort();
      });
    }
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    return page;
  }

  try {
    return await run(await newPage(), newPage);
  } finally {
    await closeContexts(contexts);
  }
}

async function capture() {
  const known = new Set(scenarios.flatMap(({ steps }) => Object.keys(steps)));
  for (const state of states) {
    assert.ok(known.has(state.id));
    assert.match(state.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    for (const [viewport, image] of imagesOf(state)) {
      assert.ok(Object.hasOwn(viewports, viewport));
      assert.equal(image, `shots/${viewport}/${state.id}.png`);
    }
  }
  const { chromium } = await import("playwright");
  const { ids, mockChat, posters, withLocalApp } =
    await import("./local-app.mjs");
  console.error("Atlas: starting Chromium");
  // Trust this run's self-signed certificate in Chromium's verifier. With only
  // ignoreHTTPSErrors, every new connection reports a certificate error and
  // restarts its request, and a busy page can lose its stylesheet that way.
  const spki = new X509Certificate(
    await readFile(process.env.ATLAS_CERT)
  ).publicKey.export({ type: "spki", format: "der" });
  const pin = createHash("sha256").update(spki).digest("base64");
  const browser = await chromium.launch({
    headless: true,
    args: [`--ignore-certificate-errors-spki-list=${pin}`],
    ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? {} : { channel: "chrome" }),
  });
  let failures;
  try {
    const flyers = await posters(browser);
    await mkdir(out, { recursive: true });
    for (const state of states) {
      for (const [, image] of imagesOf(state))
        await rm(join(out, image), { force: true });
    }
    await rm(join(out, "result.json"), { force: true });
    failures = await captureStates(
      states,
      scenarios,
      async (scenario, viewport, wanted) => {
        const failed = new Map();
        await withLocalApp(
          flyers,
          scenario.fixture,
          async ({ origin, mail, db }) => {
            await withPages(
              browser,
              origin,
              viewport,
              scenario,
              async (p, newPage) => {
                const finishChat = scenario.chat
                  ? await mockChat(p.context(), db, origin)
                  : undefined;
                const env = {
                  p,
                  newPage,
                  mobile: viewport === "phone",
                  origin,
                  mail,
                  finishChat,
                  go: (path) =>
                    p.goto(origin + path, { waitUntil: "domcontentloaded" }),
                  event: (kind = "featured") => `/events/${ids[kind]}`,
                };
                try {
                  for (const [id, step] of Object.entries(scenario.steps)) {
                    if (!wanted.size) break;
                    let reached = false;
                    let stage = "interaction";
                    try {
                      const reachedState = await step(env);
                      const checkpoint = reachedState.proof
                        ? reachedState
                        : { proof: reachedState };
                      await checkpoint.proof.waitFor({ state: "visible" });
                      reached = true;
                      if (wanted.has(id)) {
                        stage = "screenshot";
                        const png = await screenshot(
                          checkpoint.page ?? env.p,
                          viewport,
                          checkpoint.viewportOnly
                        );
                        if (checkpoint.transient)
                          assert.ok(
                            await checkpoint.proof.isVisible(),
                            "Checkpoint expired during screenshot"
                          );
                        const path = join(out, wanted.get(id));
                        await mkdir(dirname(path), { recursive: true });
                        await writeFile(path, png);
                        wanted.delete(id);
                        console.error(`Atlas: captured ${viewport}/${id}`);
                      }
                    } catch (error) {
                      // Never put a raw Playwright error (with URLs or form values) in a receipt or log.
                      const outcome =
                        error instanceof PresentationError
                          ? error.message
                          : error?.name === "TimeoutError"
                            ? "timed out"
                            : error?.message ===
                                "Visible artwork failed to decode"
                              ? "failed to decode artwork"
                              : "failed";
                      const reason = `${stage} at ${id} ${outcome}`;
                      console.error(`Atlas: ${viewport} ${reason}`);
                      if (reached) {
                        failed.set(id, reason);
                        wanted.delete(id);
                      } else {
                        for (const pending of wanted.keys())
                          failed.set(pending, reason);
                        break;
                      }
                    }
                  }
                } finally {
                  finishChat?.();
                }
              }
            );
          }
        );
        return failed;
      }
    );
  } finally {
    await browser.close();
  }
  for (const state of states) {
    if (failures.has(state.id)) {
      for (const [, image] of imagesOf(state))
        await rm(join(out, image), { force: true });
    }
  }
  return result(
    states.filter(({ id }) => !failures.has(id)).map(({ id }) => id),
    [...unknown, ...[...failures].map(([id, reason]) => ({ id, reason }))]
  );
}

async function main() {
  if (process.argv.includes("--preflight") && states.length) return 3; // Install/build before the browser phase.
  return states.length ? capture() : result([], unknown);
}

process.exitCode = await main().catch(() => {
  console.error("Atlas: local browser/server setup or output failed");
  return 1;
});
