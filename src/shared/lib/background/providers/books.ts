import { readAppConfig } from "#shared/lib/effect/config.ts";
/**
 * Literature lookup via Google Books API (optional key) and Open Library API (free, keyless).
 * Confirms via title + author (creator) match.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  normalizeForMatch,
  parseSafePublicHttpsUrl,
  significantTokens,
  stripHtml,
} from "../http.ts";
import type {
  BackgroundQueryContext,
  FetchLike,
  ProviderSnippetMatch,
} from "../types.ts";

interface GoogleBooksResponse {
  items?: Array<{
    id?: string;
    volumeInfo?: {
      title?: string;
      authors?: string[];
      publishedDate?: string;
      description?: string;
      categories?: string[];
      language?: string;
      infoLink?: string;
      canonicalVolumeLink?: string;
    };
  }>;
}

interface OpenLibrarySearchResponse {
  docs?: Array<{
    key?: string;
    title?: string;
    author_name?: string[];
    first_publish_year?: number;
    subject?: string[];
    language?: string[];
    first_sentence?: string[];
  }>;
}

interface OpenLibraryWorkResponse {
  description?: string | { value?: string };
  subjects?: string[];
}

function matchesAuthor(
  authors: readonly string[] | undefined,
  creator: string | null
): boolean {
  if (!creator || !authors?.length) return false;
  const normCreator = normalizeForMatch(creator);
  const tokens = significantTokens(creator);
  const surname = tokens[tokens.length - 1];
  return authors.some((author) => {
    const normAuthor = normalizeForMatch(author);
    if (!normAuthor) return false;
    if (normAuthor.includes(normCreator) || normCreator.includes(normAuthor))
      return true;
    return Boolean(
      surname && surname.length >= 4 && normAuthor.includes(surname)
    );
  });
}

function hasTitleOverlap(subject: string, title: string | undefined): boolean {
  if (!title) return false;
  const tokens = significantTokens(subject);
  if (tokens.length === 0) return true;
  const normTitle = normalizeForMatch(title);
  return tokens.some((t) => normTitle.includes(t));
}

async function fetchGoogleBooksMatch(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey?: string
): Promise<ProviderSnippetMatch | null> {
  const queryParts = [`intitle:${ctx.subject.trim()}`];
  if (ctx.creator) queryParts.push(`inauthor:${ctx.creator.trim()}`);
  const keyParam = apiKey?.trim()
    ? `&key=${encodeURIComponent(apiKey.trim())}`
    : "";
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(queryParts.join(" "))}&maxResults=4&printType=books${keyParam}`;

  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: combineSignals(abortSignal, 2_500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as GoogleBooksResponse;
    const items = data.items ?? [];
    for (const item of items) {
      const info = item.volumeInfo;
      if (!info?.title || !info.description) continue;
      if (!hasTitleOverlap(ctx.subject, info.title)) continue;
      const excerpt = cleanText(stripHtml(info.description));
      if (excerpt.length < 30) continue;

      const authorMatched = matchesAuthor(info.authors, ctx.creator);
      const authorText = info.authors?.slice(0, 2).join(", ");
      const yearMatch = info.publishedDate?.match(/\d{4}/);
      const year = yearMatch ? Number(yearMatch[0]) : undefined;
      const sourceUrl =
        parseSafePublicHttpsUrl(
          info.canonicalVolumeLink ?? info.infoLink
        )?.toString() ?? "https://books.google.com/";

      return {
        snippet: {
          sourceTitle: info.title.trim(),
          sourceDomain: "books.google.com",
          sourceUrl,
          excerpt,
        },
        confirmed: authorMatched,
        metadata: {
          canonicalTitle: info.title.trim(),
          ...(authorText ? { creator: authorText } : {}),
          ...(year ? { year } : {}),
          ...(info.language ? { originalLanguage: info.language } : {}),
          ...(info.categories?.length
            ? { genres: info.categories.slice(0, 3) }
            : {}),
          externalUrl: sourceUrl,
          ...(authorMatched
            ? { matchSignals: ["google_books_author_match"] }
            : {}),
        },
      };
    }
    return null;
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}

const OPEN_LIBRARY_WORK_KEY_RE = /^\/works\/OL[A-Z0-9]+$/i;

async function fetchOpenLibraryMatch(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  const params = new URLSearchParams({
    title: ctx.subject.trim(),
    limit: "4",
  });
  if (ctx.creator) params.set("author", ctx.creator.trim());
  const searchUrl = `https://openlibrary.org/search.json?${params.toString()}`;

  try {
    const res = await fetchFn(searchUrl, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: combineSignals(abortSignal, 2_500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as OpenLibrarySearchResponse;
    const candidate = (data.docs ?? []).find(
      (doc) =>
        doc.key &&
        OPEN_LIBRARY_WORK_KEY_RE.test(doc.key) &&
        doc.title &&
        hasTitleOverlap(ctx.subject, doc.title)
    );
    if (!candidate?.key || !candidate.title) return null;

    const workUrl = `https://openlibrary.org${candidate.key}.json`;
    const workRes = await fetchFn(workUrl, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: combineSignals(abortSignal, 2_200),
    });
    let description = "";
    let subjects = candidate.subject?.slice(0, 4) ?? [];
    if (workRes.ok) {
      const work = (await workRes.json()) as OpenLibraryWorkResponse;
      const rawDesc =
        typeof work.description === "string"
          ? work.description
          : work.description?.value;
      if (rawDesc) description = cleanText(stripHtml(rawDesc));
      if (work.subjects?.length) subjects = work.subjects.slice(0, 4);
    }
    if (description.length < 30 && candidate.first_sentence?.[0]) {
      description = cleanText(candidate.first_sentence[0]);
    }
    if (description.length < 25) return null;

    const authorMatched = matchesAuthor(candidate.author_name, ctx.creator);
    const authorText = candidate.author_name?.slice(0, 2).join(", ");
    const sourceUrl = `https://openlibrary.org${candidate.key}`;

    return {
      snippet: {
        sourceTitle: candidate.title.trim(),
        sourceDomain: "openlibrary.org",
        sourceUrl,
        excerpt: description,
      },
      confirmed: authorMatched,
      metadata: {
        canonicalTitle: candidate.title.trim(),
        ...(authorText ? { creator: authorText } : {}),
        ...(candidate.first_publish_year
          ? { year: candidate.first_publish_year }
          : {}),
        ...(candidate.language?.[0]
          ? { originalLanguage: candidate.language[0] }
          : {}),
        ...(subjects.length > 0 ? { genres: subjects } : {}),
        externalUrl: sourceUrl,
        ...(authorMatched
          ? { matchSignals: ["openlibrary_author_match"] }
          : {}),
      },
    };
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}

export async function fetchBooksSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  googleBooksApiKey = readAppConfig().googleBooksApiKey
): Promise<ProviderSnippetMatch | null> {
  if (ctx.kind !== "work" || ctx.workType !== "literature") return null;
  const [googleMatch, openLibraryMatch] = await Promise.all([
    googleBooksApiKey?.trim()
      ? fetchGoogleBooksMatch(ctx, fetchFn, abortSignal, googleBooksApiKey)
      : Promise.resolve(null),
    fetchOpenLibraryMatch(ctx, fetchFn, abortSignal),
  ]);
  if (googleMatch?.confirmed) return googleMatch;
  if (openLibraryMatch?.confirmed) return openLibraryMatch;
  return googleMatch ?? openLibraryMatch;
}
