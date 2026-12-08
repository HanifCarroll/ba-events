/**
 * TMDB (The Movie Database) lookup for film screenings.
 * Resolves Spanish/Argentine release titles into the requested locale
 * and extracts director credits + synopsis for disambiguation.
 */

import {
  MAX_SNIPPET_CHARS,
  USER_AGENT,
  cleanText,
  combineSignals,
  normalizeForMatch,
  significantTokens,
} from '../http.ts'
import type { BackgroundQueryContext, FetchLike, ProviderSnippetMatch } from '../types.ts'

interface TmdbSearchResult {
  id: number
  title?: string
  original_title?: string
  release_date?: string
  overview?: string
  popularity?: number
}

interface TmdbMovieDetails {
  id: number
  title?: string
  original_title?: string
  release_date?: string
  overview?: string
  popularity?: number
  credits?: {
    crew?: Array<{ job?: string; name?: string }>
  }
}

function buildTmdbRequest(
  pathAndQuery: string,
  token: string
): { url: string; headers: Record<string, string> } {
  const isBearer = token.includes('.') && token.length > 60
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
  }
  if (isBearer) {
    headers.Authorization = `Bearer ${token}`
    return { url: `https://api.themoviedb.org/3${pathAndQuery}`, headers }
  }
  const sep = pathAndQuery.includes('?') ? '&' : '?'
  return {
    url: `https://api.themoviedb.org/3${pathAndQuery}${sep}api_key=${encodeURIComponent(token)}`,
    headers,
  }
}

async function fetchTmdbJson<T>(
  pathAndQuery: string,
  token: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<T | null> {
  const { url, headers } = buildTmdbRequest(pathAndQuery, token)
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers,
      signal: combineSignals(abortSignal, 2_500),
    })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    abortSignal?.throwIfAborted()
    return null
  }
}

function hasTitleTokenOverlap(subject: string, candidate: { title?: string; original_title?: string }): boolean {
  const tokens = significantTokens(subject)
  if (tokens.length === 0) return true
  const hay = normalizeForMatch(`${candidate.title ?? ''} ${candidate.original_title ?? ''}`)
  return tokens.some((t) => hay.includes(t))
}

function matchesCreator(directors: string[], creator: string | null): boolean {
  if (!creator || directors.length === 0) return false
  const normCreator = normalizeForMatch(creator)
  const creatorTokens = significantTokens(creator)
  const surname = creatorTokens[creatorTokens.length - 1]
  return directors.some((dir) => {
    const normDir = normalizeForMatch(dir)
    if (!normDir) return false
    if (normDir.includes(normCreator) || normCreator.includes(normDir)) return true
    return Boolean(surname && surname.length >= 4 && normDir.includes(surname))
  })
}

export async function fetchTmdbFilmSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  apiKey = process.env.TMDB_API_KEY
): Promise<ProviderSnippetMatch | null> {
  if (ctx.kind !== 'work' || ctx.workType !== 'film') return null
  const token = apiKey?.trim()
  if (!token) return null

  const targetLang = ctx.locale === 'es' ? 'es-AR' : 'en-US'
  const query = encodeURIComponent(ctx.subject.trim())

  const primarySearch = await fetchTmdbJson<{ results?: TmdbSearchResult[] }>(
    `/search/movie?query=${query}&language=${targetLang}&include_adult=false`,
    token,
    fetchFn,
    abortSignal
  )

  let results = primarySearch?.results ?? []
  if (
    targetLang === 'en-US' &&
    (results.length === 0 || !results.some((r) => hasTitleTokenOverlap(ctx.subject, r)))
  ) {
    const esSearch = await fetchTmdbJson<{ results?: TmdbSearchResult[] }>(
      `/search/movie?query=${query}&language=es-AR&include_adult=false`,
      token,
      fetchFn,
      abortSignal
    )
    if (esSearch?.results?.length) {
      results = [...results, ...esSearch.results.filter((es) => !results.some((r) => r.id === es.id))]
    }
  }

  if (results.length === 0) return null

  const candidates = results.slice(0, ctx.creator ? 3 : 2)
  const detailResults = await Promise.all(
    candidates.map((cand) =>
      fetchTmdbJson<TmdbMovieDetails>(
        `/movie/${cand.id}?language=${targetLang}&append_to_response=credits`,
        token,
        fetchFn,
        abortSignal
      )
    )
  )

  let best: { details: TmdbMovieDetails; directors: string[]; confirmed: boolean; score: number } | null = null
  const normSubject = normalizeForMatch(ctx.subject)

  for (const details of detailResults) {
    if (!details) continue
    let effective = details
    if (!effective.overview || effective.overview.trim().length < 30) {
      const altLang = targetLang === 'es-AR' ? 'en-US' : 'es-AR'
      const alt = await fetchTmdbJson<TmdbMovieDetails>(
        `/movie/${details.id}?language=${altLang}&append_to_response=credits`,
        token,
        fetchFn,
        abortSignal
      )
      if (alt?.overview && alt.overview.trim().length >= 30) {
        effective = { ...details, overview: alt.overview, credits: details.credits ?? alt.credits }
      }
    }

    const overview = effective.overview?.trim() ?? ''
    if (overview.length < 30) continue

    const directors = (effective.credits?.crew ?? [])
      .filter((member) => member.job === 'Director' && member.name)
      .map((member) => member.name!.trim())

    const confirmed = matchesCreator(directors, ctx.creator)
    let score = Math.min(effective.popularity ?? 0, 100)
    if (confirmed) score += 1_000
    const normTitle = normalizeForMatch(effective.title ?? '')
    const normOrig = normalizeForMatch(effective.original_title ?? '')
    if (normTitle === normSubject || normOrig === normSubject) score += 80
    else if (hasTitleTokenOverlap(ctx.subject, effective)) score += 30

    if (!best || score > best.score) {
      best = { details: effective, directors, confirmed, score }
    }
  }

  if (!best) return null

  const title = best.details.title?.trim() || best.details.original_title?.trim() || ctx.subject
  const year = best.details.release_date?.slice(0, 4)
  const dirLabel = best.directors.slice(0, 2).join(', ')
  const metaParts = [
    year && /^\d{4}$/.test(year) ? year : null,
    dirLabel ? `dir. ${dirLabel}` : null,
  ].filter(Boolean)
  const prefix = metaParts.length > 0 ? `${title} (${metaParts.join(', ')}): ` : `${title}: `

  return {
    snippet: {
      sourceTitle: title,
      sourceDomain: 'themoviedb.org',
      sourceUrl: `https://www.themoviedb.org/movie/${best.details.id}`,
      excerpt: cleanText(`${prefix}${best.details.overview}`, MAX_SNIPPET_CHARS),
    },
    confirmed: best.confirmed,
  }
}
