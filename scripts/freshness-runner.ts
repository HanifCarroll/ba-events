/**
 * Pro residential Tier 1 freshness runner for BA Eventos.
 *
 * Claims pending `needs_tier1 = 1` items from `baeventos-jobs` (`/intake/freshness/pending`),
 * renders each page in an isolated cookie-free Chromium context on the Pro residential IP,
 * extracts visible text and HTTP status, and submits the snapshot to `/intake/freshness/verify`.
 */

import { chromium, type BrowserContext } from "playwright";

import { parseSafePublicHttpsUrl } from "../src/shared/lib/background/http.ts";

const MAX_VISIBLE_TEXT_CHARS = 16_000;
const NAV_TIMEOUT_MS = 12_000;
const SETTLE_MS = 1_500;

interface PendingCheck {
  eventId: string;
  name: string;
  startsAt: string;
  venueName: string | null;
  priority: string;
  reason: string;
  checkUrl: string;
  checkKind: string;
  priorContentHash: string | null;
}

function parseArgs(argv: string[]): { limit: number; dryRun: boolean } {
  let limit = 15;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--limit" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 30) {
        limit = parsed;
      }
    }
  }
  return { limit, dryRun };
}

async function postIntakeJson<T>(
  baseUrl: string,
  token: string,
  path: string,
  body: unknown
): Promise<T> {
  const url = `${baseUrl.replace(/\/$/, "")}/intake/${path}`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `Intake API ${path} failed (${response.status}): ${text.slice(0, 300)}`
    );
  }
  return JSON.parse(text) as T;
}

const READ_VISIBLE_SCRIPT = `(() => {
  const shown = el => el?.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? true;
  const body = document.body;
  if (!body || !shown(body) || body.closest('[hidden], [aria-hidden="true"]')) return '';
  const hidden = [];
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT, el => {
    const style = getComputedStyle(el);
    if (style.display === 'none') return NodeFilter.FILTER_REJECT;
    if (!el.matches('[hidden], [aria-hidden="true"]') && Number(style.opacity) !== 0) return NodeFilter.FILTER_ACCEPT;
    hidden.push([el, el.getAttribute('style')]);
    return NodeFilter.FILTER_REJECT;
  });
  while (walker.nextNode()) {}
  for (const [el] of hidden) el.style.setProperty('display', 'none', 'important');
  try {
    return (body.innerText || '').slice(0, ${MAX_VISIBLE_TEXT_CHARS});
  } finally {
    for (const [el, style] of hidden) {
      if (style === null) el.removeAttribute('style');
      else el.setAttribute('style', style);
    }
  }
})()`;

async function capturePageSnapshot(
  context: BrowserContext,
  url: string
): Promise<{
  finalUrl: string | null;
  httpStatus: number | null;
  pageTitle: string | null;
  visibleText: string;
}> {
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
  await page.route("**/*", async (route) => {
    const req = route.request();
    const type = req.resourceType();
    const method = req.method().toUpperCase();
    if (
      type === "image" ||
      type === "media" ||
      type === "font" ||
      !["GET", "HEAD", "OPTIONS"].includes(method) ||
      !parseSafePublicHttpsUrl(req.url())
    ) {
      await route.abort();
      return;
    }
    await route.continue();
  });

  const response = await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: NAV_TIMEOUT_MS,
  });
  await page.waitForTimeout(SETTLE_MS);
  const pageTitle = await page.title().catch(() => null);
  const visibleText = await page.evaluate(READ_VISIBLE_SCRIPT).catch(() => "");
  const finalUrl = page.url() || null;
  const httpStatus = response ? response.status() : null;

  return {
    finalUrl,
    httpStatus,
    pageTitle: typeof pageTitle === "string" ? pageTitle.slice(0, 500) : null,
    visibleText:
      typeof visibleText === "string"
        ? visibleText.slice(0, MAX_VISIBLE_TEXT_CHARS)
        : "",
  };
}

async function main(): Promise<void> {
  const { limit, dryRun } = parseArgs(process.argv.slice(2));
  const apiUrl = process.env.INTAKE_API_URL?.trim();
  const apiToken = process.env.INTAKE_API_TOKEN?.trim();

  if (!apiUrl || !apiToken) {
    throw new Error("INTAKE_API_URL and INTAKE_API_TOKEN must be set");
  }

  const pending = await postIntakeJson<PendingCheck[]>(
    apiUrl,
    apiToken,
    "freshness/pending",
    {
      limit,
    }
  );

  const summary = {
    claimed: pending.length,
    verified: 0,
    skippedByDiffGate: 0,
    canceled: 0,
    postponed: 0,
    soldOut: 0,
    blocked: 0,
    errors: 0,
    dryRun,
  };

  if (pending.length === 0) {
    console.log(JSON.stringify(summary));
    return;
  }

  const browser = await chromium.launch({ headless: true });
  try {
    for (const item of pending) {
      if (!parseSafePublicHttpsUrl(item.checkUrl)) {
        summary.errors++;
        continue;
      }

      const context = await browser.newContext();
      try {
        const snapshot = await capturePageSnapshot(context, item.checkUrl);
        if (dryRun) {
          summary.verified++;
          continue;
        }

        const result = await postIntakeJson<{
          outcome: string;
          skippedByDiffGate: boolean;
        }>(apiUrl, apiToken, "freshness/verify", {
          event_id: item.eventId,
          checked_url: item.checkUrl,
          final_url: snapshot.finalUrl,
          http_status: snapshot.httpStatus,
          page_title: snapshot.pageTitle,
          visible_text: snapshot.visibleText,
        });
        summary.verified++;
        if (result.skippedByDiffGate) summary.skippedByDiffGate++;
        if (result.outcome === "canceled") summary.canceled++;
        else if (result.outcome === "postponed") summary.postponed++;
        else if (result.outcome === "sold_out") summary.soldOut++;
        else if (result.outcome === "blocked") summary.blocked++;
      } catch (error) {
        summary.errors++;
        console.error(
          `[freshness-runner] failed for ${item.eventId} (${item.checkUrl}):`,
          error instanceof Error ? error.message : String(error)
        );
      } finally {
        await context.close().catch(() => {});
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  console.log(JSON.stringify(summary));
}

await main();
