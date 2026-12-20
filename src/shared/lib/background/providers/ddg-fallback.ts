/**
 * Bounded DuckDuckGo Lite last-resort fallback with work-type-aware qualifiers.
 * Gracefully returns empty results on HTTP 202 anti-bot challenges.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  domainOf,
  isBoilerplateDescription,
  parseSafePublicHttpsUrl,
  readBoundedText,
  stripHtml,
  decodeHtmlEntities,
} from "../http.ts";
import type {
  BackgroundQueryContext,
  BackgroundSnippet,
  FetchLike,
} from "../types.ts";

const MAX_DDG_SNIPPETS = 2;

export function unwrapDdgUrl(rawHref: string): URL | null {
  const decoded = decodeHtmlEntities(rawHref).trim();
  const full = decoded.startsWith("//") ? `https:${decoded}` : decoded;
  try {
    const parsed = new URL(full);
    if (parsed.hostname.endsWith("duckduckgo.com")) {
      const target = parsed.searchParams.get("uddg");
      return target ? parseSafePublicHttpsUrl(target) : null;
    }
    return parseSafePublicHttpsUrl(full);
  } catch {
    return null;
  }
}

export function buildDdgQuery(ctx: BackgroundQueryContext): string {
  const subject = ctx.subject.trim();
  const creator = ctx.creator ? ` ${ctx.creator.trim()}` : "";
  const isEs = ctx.locale === "es";

  if (ctx.kind === "venue") {
    return `${subject} Buenos Aires`;
  }

  if (ctx.kind === "work") {
    if (ctx.workType === "guided_visit")
      return isEs
        ? `${subject} visita guiada Buenos Aires`
        : `${subject} guided tour Buenos Aires`;
    switch (ctx.workType) {
      case "film":
        return isEs
          ? `${subject}${creator} película sinopsis`
          : `${subject}${creator} film synopsis`;
      case "theater":
      case "dance":
        return isEs
          ? `${subject}${creator} obra teatro Buenos Aires`
          : `${subject}${creator} theater play Buenos Aires`;
      case "literature":
        return isEs
          ? `${subject}${creator} libro sinopsis`
          : `${subject}${creator} book synopsis`;
      case "exhibition":
        return isEs
          ? `${subject}${creator} muestra exposición Buenos Aires`
          : `${subject}${creator} exhibition Buenos Aires`;
      case "fair":
      case "festival":
      case "music":
      case "other":
      case "talk":
      case "workshop":
      case undefined:
        return isEs
          ? `${subject}${creator} Argentina cultura OR música OR teatro`
          : `${subject}${creator} Buenos Aires culture OR music OR theater`;
    }
  }

  return isEs
    ? `${subject} música OR banda OR artista Argentina`
    : `${subject} music OR artist OR band Argentina`;
}

export async function fetchDdgFallbackSnippets(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<BackgroundSnippet[]> {
  const query = buildDdgQuery(ctx);
  try {
    const response = await fetchFn("https://html.duckduckgo.com/html/", {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/html",
      },
      body: new URLSearchParams({ q: query }).toString(),
      signal: combineSignals(abortSignal, 3_000),
    });
    // HTTP 202 is DuckDuckGo's anti-bot challenge; treat cleanly as empty.
    if (response.status !== 200) return [];

    const html = await readBoundedText(response);
    const snippets: BackgroundSnippet[] = [];
    const linkRe =
      /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snippetRe =
      /<(?:a|div)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi;
    const links = [...html.matchAll(linkRe)];
    const excerpts = [...html.matchAll(snippetRe)];
    const count = Math.min(links.length, excerpts.length);

    for (let i = 0; i < count && snippets.length < MAX_DDG_SNIPPETS; i++) {
      const targetUrl = unwrapDdgUrl(links[i][1]);
      if (!targetUrl) continue;
      const title = cleanText(stripHtml(links[i][2]), 120);
      const excerpt = cleanText(stripHtml(excerpts[i][1]));
      if (!title || excerpt.length < 25 || isBoilerplateDescription(excerpt))
        continue;
      const domain = domainOf(targetUrl);
      if (snippets.some((s) => s.sourceDomain === domain)) continue;
      snippets.push({
        sourceTitle: title,
        sourceDomain: domain,
        sourceUrl: targetUrl.toString(),
        excerpt,
      });
    }
    return snippets;
  } catch {
    abortSignal?.throwIfAborted();
    return [];
  }
}
