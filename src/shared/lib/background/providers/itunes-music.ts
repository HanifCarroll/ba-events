/**
 * Apple Music / iTunes Search API lookup for music artists & acts.
 * Free, keyless endpoint returning genres and 30-second AAC preview URLs.
 * Never confirms identity on its own (requires corroboration from
 * MusicBrainz, Wikipedia, band/venue pages, or listing context).
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  domainOf,
  normalizeForMatch,
  parseSafePublicHttpsUrl,
} from "../http.ts";
import type {
  BackgroundQueryContext,
  FetchLike,
  ProviderSnippetMatch,
} from "../types.ts";

function sanitizeAllowedHttpsUrl(
  raw: string | undefined,
  allowedDomains: readonly string[]
): string | undefined {
  const parsed = parseSafePublicHttpsUrl(raw);
  if (!parsed) return undefined;
  const domain = domainOf(parsed);
  return allowedDomains.some(
    (allowed) => domain === allowed || domain.endsWith(`.${allowed}`)
  )
    ? parsed.toString()
    : undefined;
}

interface ItunesTrack {
  artistName?: string;
  trackName?: string;
  collectionName?: string;
  primaryGenreName?: string;
  previewUrl?: string;
  artistViewUrl?: string;
  trackViewUrl?: string;
}

export async function fetchItunesMusicSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  if (
    ctx.kind !== "artist" &&
    !(
      ctx.kind === "work" &&
      (ctx.workType === "music" || ctx.workType === "festival")
    )
  ) {
    return null;
  }

  const subject = ctx.subject.trim();
  if (!subject) return null;
  const normSubject = normalizeForMatch(subject);
  if (!normSubject) return null;

  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(subject)}&country=AR&media=music&entity=song&limit=8`;
  try {
    const response = await fetchFn(url, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      signal: combineSignals(abortSignal, 2_500),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { results?: ItunesTrack[] };
    const tracks = (payload.results ?? []).filter(
      (t) => t.artistName && normalizeForMatch(t.artistName) === normSubject
    );
    if (tracks.length === 0) return null;

    const preferred =
      tracks.find(
        (t) => parseSafePublicHttpsUrl(t.previewUrl) && t.primaryGenreName
      ) ??
      tracks.find((t) => parseSafePublicHttpsUrl(t.previewUrl)) ??
      tracks[0];

    const appleAudioDomains = ["mzstatic.com", "itunes.apple.com", "apple.com"];
    const previewUrl = sanitizeAllowedHttpsUrl(
      preferred.previewUrl,
      appleAudioDomains
    );
    const appleMusicUrl = sanitizeAllowedHttpsUrl(
      preferred.artistViewUrl ?? preferred.trackViewUrl,
      ["music.apple.com"]
    );
    if (!previewUrl && !appleMusicUrl) return null;

    const genres = [
      ...new Set(
        tracks
          .map((t) => t.primaryGenreName?.trim())
          .filter((g): g is string => Boolean(g))
      ),
    ].slice(0, 3);
    const artistName = preferred.artistName!.trim();
    const isEs = ctx.locale === "es";
    const parts = [
      genres.length > 0 ? `${artistName} (${genres.join(", ")})` : artistName,
    ];
    if (preferred.trackName) {
      parts.push(
        isEs
          ? `Tema de referencia: "${preferred.trackName.trim()}"`
          : `Sample track: "${preferred.trackName.trim()}"`
      );
    }
    const excerpt = cleanText(`${parts.join(". ")}.`);

    return {
      snippet: {
        sourceTitle: artistName,
        sourceDomain: "music.apple.com",
        sourceUrl: appleMusicUrl ?? "https://music.apple.com/",
        excerpt,
      },
      confirmed: false,
      metadata: {
        canonicalTitle: artistName,
        ...(genres.length > 0 ? { genres } : {}),
        previewLinks: {
          ...(previewUrl ? { audioPreviewUrl: previewUrl } : {}),
          ...(appleMusicUrl ? { appleMusicUrl } : {}),
        },
        ...(appleMusicUrl ? { externalUrl: appleMusicUrl } : {}),
        matchSignals: ["itunes_artist_match"],
      },
    };
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}
