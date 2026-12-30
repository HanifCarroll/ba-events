import assert from "node:assert/strict";

import { ids } from "../tests/atlas/local-app.mjs";
import { launchChromium, withLoopbackApp } from "./lib/browser-harness.mjs";

const args = process.argv.slice(2);
assert.ok(
  args.length === 0 || args.length === 3,
  "Usage: node scripts/check-agenda-start-date-browser.mjs [<local-url> <ongoing-event-id> <start-iso>]"
);

async function runChecks(browser, localUrl, eventId, startsAt) {
  const url = new URL(localUrl);
  assert.ok(
    ["127.0.0.1", "localhost"].includes(url.hostname),
    "use an isolated localhost fixture"
  );
  const dateLabel = new Intl.DateTimeFormat("es", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date(startsAt));

  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      locale: "es-AR",
      ignoreHTTPSErrors: true,
      serviceWorkers: "block",
      javaScriptEnabled: false,
    });
    try {
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === url.origin
          ? route.continue()
          : route.abort()
      );
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(120_000);
      for (const path of ["/agenda/gratis", "/"]) {
        assert.equal(
          (
            await page.goto(new URL(path, url).href, {
              waitUntil: "domcontentloaded",
            })
          )?.status(),
          200,
          path
        );
        const card = page.locator('[data-section="event-card"]').filter({
          has: page.locator(`a[href="/events/${encodeURIComponent(eventId)}"]`),
        });
        assert.equal(
          await card.count(),
          1,
          `${path}: the ongoing fixture should appear once`
        );
        const day = card.locator(
          'xpath=preceding-sibling::h2[@data-section="day"][1]'
        );
        assert.equal(
          await day.textContent(),
          "Hoy",
          `${path}: the ongoing fixture belongs under Hoy`
        );
        assert.equal(
          await day.isVisible(),
          width === 390,
          `${path}: the day heading is visible only on mobile`
        );
        const ongoing = card.getByText("En curso", { exact: true });
        const date = card.getByText(dateLabel, { exact: true });
        assert.ok(
          await ongoing.isVisible(),
          `${path}: En curso is visible at ${width} px`
        );
        assert.ok(
          await date.isVisible(),
          `${path}: ${dateLabel} is visible at ${width} px`
        );
        assert.equal(await date.getAttribute("datetime"), startsAt);
        console.log(
          `PASS ${path}: En curso · ${dateLabel} at ${width} px without JavaScript`
        );
      }
    } finally {
      await context.close();
    }
  }
}

if (args.length === 3) {
  const [localUrl, eventId, startsAt] = args;
  const browser = await launchChromium();
  try {
    await runChecks(browser, localUrl, eventId, startsAt);
  } finally {
    await browser.close();
  }
} else {
  await withLoopbackApp(
    { fixture: "default", prefix: "ba-agenda-start-" },
    async ({ browser, origin, db }) => {
      const nowMs = Date.now();
      const baOffsetMs = 3 * 60 * 60 * 1000;
      const baNow = new Date(nowMs - baOffsetMs);
      const baYesterdayStartMs =
        Date.UTC(
          baNow.getUTCFullYear(),
          baNow.getUTCMonth(),
          baNow.getUTCDate() - 1,
          23,
          0,
          0
        ) + baOffsetMs;
      const startsAt = new Date(baYesterdayStartMs).toISOString();
      const endsAt = new Date(nowMs + 4 * 60 * 60 * 1000).toISOString();
      const ongoingId = "00000000-0000-4000-8000-000000000090";
      const sample = await db
        .prepare(
          "SELECT image_url, image_width, image_height FROM events WHERE id = ?"
        )
        .bind(ids.featured)
        .first();
      await db
        .prepare(`INSERT INTO events (id, name, starts_at, ends_at, venue_id, description_es, description_display_es, description_en, description_display_en,
          price, is_free, image_url, image_width, image_height, source, scope, event_kind, extended_event_kind, status, facets, categories, location_hidden, time_tba, ticket_url, search_document)
          VALUES (?, ?, ?, ?, 'capture-venue-0', ?, ?, ?, ?, 0, 1, ?, ?, ?, 'ba_tourism', 'in', 'music', NULL, 'scheduled', '{}', '["music"]', 0, 0, NULL, ?)`)
        .bind(
          ongoingId,
          "Muestra nocturna en curso",
          startsAt,
          endsAt,
          "Un evento gratuito iniciado el día anterior y todavía en curso.",
          "Un evento gratuito iniciado el día anterior y todavía en curso.",
          "A free event that started yesterday and is still running.",
          "A free event that started yesterday and is still running.",
          sample?.image_url ?? null,
          sample?.image_width ?? null,
          sample?.image_height ?? null,
          "muestra nocturna en curso gratis"
        )
        .run();
      await runChecks(browser, origin, ongoingId, startsAt);
    }
  );
}
