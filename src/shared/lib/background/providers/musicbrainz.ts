/**
 * MusicBrainz artist metadata lookup for Argentine and touring musicians/bands.
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  normalizeForMatch,
} from "../http.ts";
import type {
  BackgroundQueryContext,
  FetchLike,
  ProviderSnippetMatch,
} from "../types.ts";

interface MusicBrainzArtist {
  id: string;
  name: string;
  score?: number;
  type?: string;
  country?: string;
  disambiguation?: string;
  area?: { name?: string };
  "life-span"?: { begin?: string };
  tags?: Array<{ name: string; count?: number }>;
}

export async function fetchMusicBrainzSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  if (
    ctx.kind !== "artist" &&
    !(ctx.kind === "work" && ctx.workType === "music")
  ) {
    return null;
  }

  const subject = ctx.subject.trim();
  if (!subject) return null;
  const url = `https://musicbrainz.org/ws/2/artist/?query=${encodeURIComponent(`artist:"${subject}"`)}&fmt=json&limit=5`;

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
    const data = (await response.json()) as { artists?: MusicBrainzArtist[] };
    const candidates = data.artists ?? [];
    const normSubject = normalizeForMatch(subject);

    const ranked = candidates
      .filter((artist) => {
        if ((artist.score ?? 0) < 85) return false;
        const normName = normalizeForMatch(artist.name);
        return normName === normSubject || normName.includes(normSubject);
      })
      .map((artist) => {
        let rank = artist.score ?? 0;
        if (normalizeForMatch(artist.name) === normSubject) rank += 30;
        if (
          artist.country === "AR" ||
          /argentina|buenos aires/i.test(artist.area?.name ?? "")
        ) {
          rank += 50;
        }
        if (artist.tags && artist.tags.length > 0) rank += 15;
        if (artist.disambiguation) rank += 10;
        return { artist, rank };
      })
      .sort((a, b) => b.rank - a.rank);

    const best = ranked[0]?.artist;
    if (!best) return null;

    const topTags = [...(best.tags ?? [])]
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      .slice(0, 4)
      .map((t) => t.name);

    // Reject bare stub entries that provide no genre, disambiguation, or origin
    if (
      topTags.length === 0 &&
      !best.disambiguation &&
      !best.area?.name &&
      !best.country
    ) {
      return null;
    }

    const origin = best.area?.name || best.country || null;
    const isEs = ctx.locale === "es";
    const parts: string[] = [];
    const typeLabel = best.type || (isEs ? "Artista" : "Artist");
    parts.push(
      origin
        ? `${best.name} (${typeLabel}, ${origin})`
        : `${best.name} (${typeLabel})`
    );
    if (best.disambiguation) parts.push(best.disambiguation);
    if (topTags.length > 0) {
      parts.push(
        isEs
          ? `Estilos: ${topTags.join(", ")}`
          : `Genres/tags: ${topTags.join(", ")}`
      );
    }
    if (best["life-span"]?.begin) {
      const year = best["life-span"].begin.slice(0, 4);
      if (/^\d{4}$/.test(year)) {
        parts.push(isEs ? `Desde ${year}` : `Active since ${year}`);
      }
    }

    const excerpt = cleanText(`${parts.join(". ")}.`);
    if (excerpt.length < 25) return null;

    const isAr =
      best.country === "AR" ||
      /argentina|buenos aires/i.test(best.area?.name ?? "");
    const confirmed =
      isAr && (topTags.length > 0 || Boolean(best.disambiguation));
    const sourceUrl = `https://musicbrainz.org/artist/${best.id}`;

    return {
      snippet: {
        sourceTitle: best.name,
        sourceDomain: "musicbrainz.org",
        sourceUrl,
        excerpt,
      },
      confirmed,
      metadata: {
        canonicalTitle: best.name,
        ...(origin ? { country: origin } : {}),
        ...(topTags.length > 0 ? { genres: topTags } : {}),
        externalUrl: sourceUrl,
        ...(confirmed ? { matchSignals: ["musicbrainz_ar_match"] } : {}),
      },
    };
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}
