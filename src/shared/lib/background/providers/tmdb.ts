import { readAppConfig } from "#shared/lib/effect/config.ts";
/**
 * TMDB (The Movie Database) lookup for film screenings.
 * Resolves Spanish/Argentine release titles into the requested locale
 * and extracts director credits, runtime, original language, genres,
 * YouTube trailer links, and synopsis for disambiguation.
 */

import {
  MAX_SNIPPET_CHARS,
  USER_AGENT,
  cleanText,
  combineSignals,
  normalizeForMatch,
  significantTokens,
} from "../http.ts";
import type {
  BackgroundQueryContext,
  FetchLike,
  ProviderSnippetMatch,
} from "../types.ts";

interface TmdbSearchResult {
  id: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  overview?: string;
  popularity?: number;
}

interface TmdbMovieDetails {
  id: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  overview?: string;
  popularity?: number;
  runtime?: number | null;
  original_language?: string | null;
  genres?: Array<{ name?: string }>;
  production_countries?: Array<{ iso_3166_1?: string; name?: string }>;
  credits?:
    | {
        crew?: Array<{ job?: string; name?: string }>;
      }
    | undefined;
  videos?:
    | {
        results?: Array<{
          site?: string;
          type?: string;
          key?: string;
          official?: boolean;
        }>;
      }
    | undefined;
}

function buildTmdbRequest(
  pathAndQuery: string,
  token: string
): { url: string; headers: Record<string, string> } {
  const isBearer = token.includes(".") && token.length > 60;
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
  };
  if (isBearer) {
    headers.Authorization = `Bearer ${token}`;
    return { url: `https://api.themoviedb.org/3${pathAndQuery}`, headers };
  }
  const sep = pathAndQuery.includes("?") ? "&" : "?";
  return {
    url: `https://api.themoviedb.org/3${pathAndQuery}${sep}api_key=${encodeURIComponent(token)}`,
    headers,
  };
}

async function fetchTmdbJson<T>(
  pathAndQuery: string,
  token: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<T | null> {
  const { url, headers } = buildTmdbRequest(pathAndQuery, token);
  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers,
      signal: combineSignals(abortSignal, 2_500),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}

function hasTitleTokenOverlap(
  subject: string,
  candidate: { title?: string; original_title?: string }
): boolean {
  const tokens = significantTokens(subject);
  if (tokens.length === 0) return true;
  const hay = normalizeForMatch(
    `${candidate.title ?? ""} ${candidate.original_title ?? ""}`
  );
  return tokens.some((t) => hay.includes(t));
}

function matchesCreator(directors: string[], creator: string | null): boolean {
  if (!creator || directors.length === 0) return false;
  const normCreator = normalizeForMatch(creator);
  const creatorTokens = significantTokens(creator);
  const surname = creatorTokens[creatorTokens.length - 1];
  return directors.some((dir) => {
    const normDir = normalizeForMatch(dir);
    if (!normDir) return false;
    if (normDir.includes(normCreator) || normCreator.includes(normDir))
      return true;
    return Boolean(surname && surname.length >= 4 && normDir.includes(surname));
  });
}

function matchesYearHint(
  year: number | undefined,
  ctx: BackgroundQueryContext
): boolean {
  if (!year) return false;
  const hint = `${ctx.subject} ${ctx.creator ?? ""}`;
  return new RegExp(`\\b${year}\\b`).test(hint);
}

function pickYoutubeTrailerUrl(details: TmdbMovieDetails): string | undefined {
  const videos = details.videos?.results ?? [];
  const yt = videos.filter(
    (v) => v.site === "YouTube" && v.key && /^[a-zA-Z0-9_-]{6,20}$/.test(v.key)
  );
  const preferred =
    yt.find((v) => v.type === "Trailer" && v.official) ??
    yt.find((v) => v.type === "Trailer") ??
    yt.find((v) => v.type === "Teaser");
  return preferred?.key
    ? `https://www.youtube.com/watch?v=${preferred.key}`
    : undefined;
}

export async function fetchTmdbFilmSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = readAppConfig().tmdbApiKey
): Promise<ProviderSnippetMatch | null> {
  if (ctx.kind !== "work" || ctx.workType !== "film") return null;
  const token = apiKey?.trim();
  if (!token) return null;

  const targetLang = ctx.locale === "es" ? "es-AR" : "en-US";
  const query = encodeURIComponent(ctx.subject.trim());

  const primarySearch = await fetchTmdbJson<{ results?: TmdbSearchResult[] }>(
    `/search/movie?query=${query}&language=${targetLang}&include_adult=false`,
    token,
    fetchFn,
    abortSignal
  );

  let results = primarySearch?.results ?? [];
  if (
    targetLang === "en-US" &&
    (results.length === 0 ||
      !results.some((r) => hasTitleTokenOverlap(ctx.subject, r)))
  ) {
    const esSearch = await fetchTmdbJson<{ results?: TmdbSearchResult[] }>(
      `/search/movie?query=${query}&language=es-AR&include_adult=false`,
      token,
      fetchFn,
      abortSignal
    );
    if (esSearch?.results?.length) {
      results = [
        ...results,
        ...esSearch.results.filter(
          (es) => !results.some((r) => r.id === es.id)
        ),
      ];
    }
  }

  if (results.length === 0) return null;

  const candidates = results.slice(0, ctx.creator ? 3 : 2);
  const detailResults = await Promise.all(
    candidates.map((cand) =>
      fetchTmdbJson<TmdbMovieDetails>(
        `/movie/${cand.id}?language=${targetLang}&append_to_response=credits,videos`,
        token,
        fetchFn,
        abortSignal
      )
    )
  );

  let best: {
    details: TmdbMovieDetails;
    directors: string[];
    confirmed: boolean;
    signals: string[];
    score: number;
  } | null = null;
  const normSubject = normalizeForMatch(ctx.subject);

  for (const details of detailResults) {
    if (!details) continue;
    let effective = details;
    if (!effective.overview || effective.overview.trim().length < 30) {
      const altLang = targetLang === "es-AR" ? "en-US" : "es-AR";
      const alt = await fetchTmdbJson<TmdbMovieDetails>(
        `/movie/${details.id}?language=${altLang}&append_to_response=credits,videos`,
        token,
        fetchFn,
        abortSignal
      );
      if (alt?.overview && alt.overview.trim().length >= 30) {
        effective = {
          ...details,
          overview: alt.overview,
          credits: details.credits ?? alt.credits,
          videos: details.videos?.results?.length ? details.videos : alt.videos,
        };
      }
    }

    const overview = effective.overview?.trim() ?? "";
    if (overview.length < 30) continue;

    const directors = (effective.credits?.crew ?? [])
      .filter((member) => member.job === "Director" && member.name)
      .map((member) => member.name!.trim());

    const yearNum =
      effective.release_date && /^\d{4}/.test(effective.release_date)
        ? Number(effective.release_date.slice(0, 4))
        : undefined;

    const creatorMatched = matchesCreator(directors, ctx.creator);
    const yearMatched = matchesYearHint(yearNum, ctx);
    const confirmed = creatorMatched || yearMatched;
    const signals: string[] = [];
    if (creatorMatched) signals.push("tmdb_director_match");
    if (yearMatched) signals.push("tmdb_year_match");

    let score = Math.min(effective.popularity ?? 0, 100);
    if (confirmed) score += 1_000;
    const normTitle = normalizeForMatch(effective.title ?? "");
    const normOrig = normalizeForMatch(effective.original_title ?? "");
    if (normTitle === normSubject || normOrig === normSubject) score += 80;
    else if (hasTitleTokenOverlap(ctx.subject, effective)) score += 30;

    if (!best || score > best.score) {
      best = { details: effective, directors, confirmed, signals, score };
    }
  }

  if (!best) return null;

  const title =
    best.details.title?.trim() ||
    best.details.original_title?.trim() ||
    ctx.subject;
  const yearStr = best.details.release_date?.slice(0, 4);
  const year = yearStr && /^\d{4}$/.test(yearStr) ? Number(yearStr) : undefined;
  const dirLabel = best.directors.slice(0, 2).join(", ");
  const metaParts = [
    year ? String(year) : null,
    dirLabel ? `dir. ${dirLabel}` : null,
  ].filter(Boolean);
  const prefix =
    metaParts.length > 0
      ? `${title} (${metaParts.join(", ")}): `
      : `${title}: `;

  const genres = (best.details.genres ?? [])
    .map((g) => g.name?.trim())
    .filter((name): name is string => Boolean(name));
  const country =
    best.details.production_countries?.[0]?.name?.trim() || undefined;
  const runtimeMinutes =
    typeof best.details.runtime === "number" &&
    best.details.runtime >= 15 &&
    best.details.runtime <= 360
      ? best.details.runtime
      : undefined;
  const originalLanguage = best.details.original_language?.trim() || undefined;
  const youtubeTrailerUrl = pickYoutubeTrailerUrl(best.details);
  const sourceUrl = `https://www.themoviedb.org/movie/${best.details.id}`;

  return {
    snippet: {
      sourceTitle: title,
      sourceDomain: "themoviedb.org",
      sourceUrl,
      excerpt: cleanText(
        `${prefix}${best.details.overview}`,
        MAX_SNIPPET_CHARS
      ),
    },
    confirmed: best.confirmed,
    metadata: {
      canonicalTitle: title,
      ...(best.details.original_title
        ? { originalTitle: best.details.original_title.trim() }
        : {}),
      ...(dirLabel ? { creator: dirLabel } : {}),
      ...(year ? { year } : {}),
      ...(country ? { country } : {}),
      ...(runtimeMinutes ? { runtimeMinutes } : {}),
      ...(originalLanguage ? { originalLanguage } : {}),
      ...(genres.length > 0 ? { genres } : {}),
      ...(youtubeTrailerUrl ? { previewLinks: { youtubeTrailerUrl } } : {}),
      externalUrl: sourceUrl,
      ...(best.signals.length > 0 ? { matchSignals: best.signals } : {}),
    },
  };
}
