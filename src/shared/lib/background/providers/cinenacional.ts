/**
 * Cinenacional.com direct film lookup for Argentine cinema (INCAA / Cine Gaumont / indie screenings).
 */

import {
  USER_AGENT,
  combineSignals,
  extractMetaContent,
  extractTitle,
  isBoilerplateDescription,
  normalizeForMatch,
  readBoundedText,
  significantTokens,
  slugifyAscii,
} from "../http.ts";
import type {
  BackgroundQueryContext,
  FetchLike,
  ProviderSnippetMatch,
} from "../types.ts";

export async function fetchCinenacionalSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  if (ctx.kind !== "work" || ctx.workType !== "film") return null;
  const slug = slugifyAscii(ctx.subject);
  if (!slug || slug.length < 2) return null;

  const url = `https://cinenacional.com/pelicula/${slug}`;
  try {
    const response = await fetchFn(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml",
      },
      signal: combineSignals(abortSignal, 2_500),
    });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html")) return null;

    const html = await readBoundedText(response);
    const title = extractTitle(html);
    if (!title) return null;

    // Confirm page title reflects the searched film rather than a generic redirect/not-found page
    const normTitle = normalizeForMatch(title);
    const tokens = significantTokens(ctx.subject);
    if (tokens.length > 0 && !tokens.some((t) => normTitle.includes(t))) {
      return null;
    }

    const rawDesc =
      extractMetaContent(html, "description") ??
      extractMetaContent(html, "og:description");
    if (!rawDesc || rawDesc.length < 30 || isBoilerplateDescription(rawDesc)) {
      return null;
    }

    const normBody = normalizeForMatch(
      `${title} ${rawDesc} ${html.slice(0, 12_000)}`
    );
    const creatorMatched = Boolean(
      ctx.creator &&
      significantTokens(ctx.creator).some(
        (token) => token.length >= 4 && normBody.includes(token)
      )
    );

    const cleanTitle = title
      .replace(/\s+[—–-]\s+cinenacional\.com$/i, "")
      .trim();
    const yearMatch = /\((\d{4})\)/.exec(cleanTitle);
    const year = yearMatch ? Number(yearMatch[1]) : undefined;

    return {
      snippet: {
        sourceTitle: cleanTitle,
        sourceDomain: "cinenacional.com",
        sourceUrl: url,
        excerpt: rawDesc,
      },
      confirmed: creatorMatched,
      metadata: {
        canonicalTitle: cleanTitle.replace(/\s*\(\d{4}\)\s*$/, "").trim(),
        ...(year ? { year } : {}),
        country: "Argentina",
        externalUrl: url,
        ...(creatorMatched
          ? { matchSignals: ["cinenacional_creator_match"] }
          : {}),
      },
    };
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}
