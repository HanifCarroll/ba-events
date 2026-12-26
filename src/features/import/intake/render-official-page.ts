import { buildVisibleTextHelperSource } from "#shared/lib/browser/visible-text-script.ts";

import type { OpenBrowser, OwnedBrowser } from "../scrapers/acquisition/run.ts";
import {
  FANZ_SINGLE_DATE,
  OFFICIAL_NEXT_DATA,
  publicPageUrl,
  renderedPageRead,
  renderedProductSelector,
  requireOfficialPageUrl,
  type RenderPage,
} from "./official-page.ts";

const RENDER_MS = 10_000;
const READ_LIMIT = 2_097_153; // One extra character lets the reader distinguish a too-large result from a complete one.

// Chromium's innerText includes transparent text and aria-hidden slides. Exclude their entire subtrees for this read.
const visibleBody = buildVisibleTextHelperSource(READ_LIMIT);

/** A fresh context starts without credentials; site cookies stay inside this render. */
export function officialPageRenderer(open: OpenBrowser): RenderPage {
  return async (url, sites, excerpts) => {
    requireOfficialPageUrl(url, sites, false);
    let owned: OwnedBrowser | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    const deadline = Date.now() + RENDER_MS;
    const remaining = () => Math.max(1, deadline - Date.now());
    const work = async () => {
      owned = await open();
      try {
        if (expired) throw new Error("browser rendering timed out");
        const page = await owned.browser.newPage({
          locale: "es-AR",
          timezoneId: "America/Argentina/Buenos_Aires",
          serviceWorkers: "block",
          acceptDownloads: false,
        });
        const context = page.context();
        // Only the original page has the per-hop CDP guard. Reject popup traffic before its first request.
        await context.route("**/*", (route, request) => {
          try {
            if (request.frame().page() === page) return route.continue();
          } catch {
            /* The first popup request can precede its frame. */
          }
          return route.abort("blockedbyclient");
        });
        const cdp = await context.newCDPSession(page);
        const { frameTree } = await cdp.send("Page.getFrameTree");
        let blocked: Error | undefined;
        // Playwright routes see only the first hop. Pause every Chromium request before it can follow a redirect.
        cdp.on(
          "Fetch.requestPaused",
          ({ requestId, request, resourceType, frameId }) => {
            const mainNavigation =
              resourceType === "Document" && frameId === frameTree.frame.id;
            // Anonymous GETs can need a CORS preflight; never send a write from an evidence page.
            let allow =
              ["GET", "HEAD", "OPTIONS"].includes(request.method) &&
              publicPageUrl(request.url) &&
              !["Image", "Media", "Font"].includes(resourceType);
            if (resourceType === "Document") {
              if (!mainNavigation) allow = false;
              else {
                try {
                  requireOfficialPageUrl(
                    request.url,
                    sites,
                    request.url !== url
                  );
                } catch (error) {
                  blocked = error as Error;
                  allow = false;
                }
              }
            }
            const release =
              allow && !blocked
                ? cdp.send("Fetch.continueRequest", { requestId })
                : cdp.send("Fetch.failRequest", {
                    requestId,
                    errorReason: "BlockedByClient",
                  });
            void release.catch(() => {}); // A request can disappear when the browser closes.
          }
        );
        await cdp.send("Fetch.enable", {
          patterns: [{ urlPattern: "*", requestStage: "Request" }],
        });
        const response = await page
          .goto(url, {
            waitUntil: "domcontentloaded",
            timeout: Math.min(6_000, remaining()),
          })
          .catch(() => {
            throw (
              blocked ?? new Error("browser could not load the official page")
            );
          });
        if (blocked) {
          throw new Error(String(blocked));
        }
        for (
          let request = response?.request();
          request;
          request = request.redirectedFrom() ?? undefined
        ) {
          requireOfficialPageUrl(request.url(), sites, request.url() !== url);
        }
        if (!response)
          throw new Error(
            "browser did not receive an HTTP response; cite another official page"
          );
        // Chromium can replace a failed navigation with chrome-error://chromewebdata/. Report the upstream response instead.
        if (!response.ok())
          throw new Error(
            `browser received HTTP ${response.status()}; cite another official page`
          );
        // Let sequential data requests finish within the render budget, leaving time to snapshot and close.
        const productSelector = renderedProductSelector(
          response.request().url()
        );
        await page
          .waitForFunction(
            `(() => {
          ${visibleBody}
          return readVisible(visible => {
            const text = visible.normalize('NFD').replace(/\\p{M}/gu, '').toLowerCase().replace(/\\s+/g, ' ').trim();
            return ${JSON.stringify(excerpts.map((excerpt) => excerpt.source))}.every(source => new RegExp(source, 'u').test(text));
          });
        })()`,
            undefined,
            { polling: 150, timeout: Math.max(1, remaining() - 750) }
          )
          .catch(() => {});
        // Pass a string: the Worker bundler's function-name helpers do not exist in the browser.
        const snapshot = await page.evaluate<
          Parameters<typeof renderedPageRead>[1]
        >(`(() => {
          ${visibleBody}
          return readVisible(visible => {
            const cards = [...document.querySelectorAll(${JSON.stringify(FANZ_SINGLE_DATE)})].filter(shown);
            const h1s = [...document.querySelectorAll('h1')];
            const dataScripts = document.querySelectorAll(${JSON.stringify(OFFICIAL_NEXT_DATA)});
            const productNames = ${productSelector ? `[...document.querySelectorAll(${JSON.stringify(productSelector)})].filter(shown)` : "[]"};
            return {
              url: location.href,
              baseUrl: document.baseURI,
              visible,
              title: document.title.trim(),
              headings: h1s.filter(shown).map(el => {
                const nodes = [...el.childNodes].filter(node =>
                  node.nodeType !== 8 && (node.nodeType !== 3 || node.textContent.trim())
                );
                const [link] = nodes;
                return {
                  text: el.innerText.trim(),
                  soleLink: nodes.length === 1 && link.localName === 'a'
                    ? link.getAttribute('href') ?? undefined : undefined,
                };
              }),
              hasH1: h1s.length > 0,
              productName: productNames.length === 1 ? productNames[0].innerText.trim() : undefined,
              ogTitle: document.querySelector('meta[property="og:title"]')?.content ?? null,
              siteName: document.querySelector('meta[property="og:site_name"]')?.content ?? null,
              fanzLinks: [...document.querySelectorAll('a[href*="fanz.com.ar"]')].map(el => el.getAttribute('href')),
              nextData: dataScripts[0]?.textContent?.slice(0, ${READ_LIMIT}) ?? '',
              duplicateNextData: dataScripts.length > 1,
              singleDate: cards.length === 1 ? cards[0].innerText : '',
              challenge: [...document.querySelectorAll('#challenge-form, iframe[src*="_Incapsula_Resource"]')].some(shown) ||
                (visible.length < 500 && /incapsula incident id|please enable javascript and cookies to continue/i.test(visible)),
            };
          });
        })()`);
        if (blocked) {
          throw new Error(String(blocked));
        }
        requireOfficialPageUrl(snapshot.url, sites, snapshot.url !== url);
        return renderedPageRead(url, snapshot);
      } finally {
        await owned.close();
      }
    };
    try {
      return await Promise.race([
        work(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            expired = true;
            if (owned) void owned.close().catch(() => {});
            reject(new Error("browser rendering timed out"));
          }, RENDER_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}
