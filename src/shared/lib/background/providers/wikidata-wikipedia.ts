/**
 * Wikidata entity-type disambiguation + Wikipedia REST summary lookup.
 * Resolves cross-language titles (e.g., Spanish film release titles -> original Wikipedia page)
 * and prevents homonym misattribution (e.g., "Árbol" rock band vs botanical tree).
 */

import {
  USER_AGENT,
  cleanText,
  combineSignals,
  normalizeForMatch,
  significantTokens,
} from "../http.ts";
import type {
  BackgroundKind,
  BackgroundQueryContext,
  BackgroundSnippet,
  BackgroundWorkType,
  FetchLike,
  ProviderSnippetMatch,
} from "../types.ts";

interface WikidataSearchItem {
  id: string;
  label?: string;
  description?: string;
}

interface WikidataEntity {
  labels?: Record<string, { value?: string }>;
  descriptions?: Record<string, { value?: string }>;
  sitelinks?: Record<string, { title?: string; url?: string }>;
}

const DISAMBIGUATION_RE = /\b(disambiguation|desambiguaci[oó]n|wikimedia)\b/i;

const TYPE_SIGNALS: Record<string, RegExp> = {
  film: /\b(film|movie|pel[ií]cula|documental|documentary|cortometraje|short film|directed by|dirigida por|cinema)\b/i,
  theater:
    /\b(play|obra de teatro|obra teatral|theatrical|drama|comedy|tragedy|dramaturg|playwright|opera|[oó]pera|musical|stage work)\b/i,
  dance: /\b(ballet|dance|danza|choreograph|coreograf)\b/i,
  literature:
    /\b(novel|novela|book|libro|poem|poema|poetry|poes[ií]a|essay|ensayo|written work|cuento|short story)\b/i,
  music:
    /\b(band|banda|musical group|grupo musical|rock|jazz|musician|m[uú]sic|singer|cantante|composer|compositor|orchestra|orquesta|album|[aá]lbum|ep|song|canci[oó]n|ensemble|quartet|cuarteto|trio|tr[ií]o)\b/i,
  artist:
    /\b(band|banda|musical group|grupo musical|musician|m[uú]sic|singer|cantante|composer|compositor|songwriter|cantautor|artist|artista|rapper|dj|orchestra|orquesta|quartet|cuarteto|duo|d[uú]o|trio|tr[ií]o|actor|actriz|director|choreographer|core[oó]graf|painter|pintor|writer|escritor)\b/i,
  venue:
    /\b(theater|theatre|teatro|cinema|cine|museum|museo|cultural center|centro cultural|venue|club|sala|auditorium|auditorio|gallery|galer[ií]a|buenos aires|argentina)\b/i,
  exhibition:
    /\b(exhibition|exposici[oó]n|muestra|installation|instalaci[oó]n|biennale|bienal|museum|museo)\b/i,
};

const HARD_REJECT: Record<string, RegExp> = {
  artist:
    /\b(plant|perennial|woody|species|especie|genus|g[eé]nero|taxon|tax[oó]n|abstract data type|tree\b|municipality|municipio|commune|comuna|town\b|village|river\b|r[ií]o\b)\b/i,
  film: /\b(song\b|canci[oó]n|album\b|[aá]lbum|single\b|sencillo|musician|m[uú]sic|singer|cantante|municipality|municipio|building|edificio|video game|videojuego)\b/i,
  theater:
    /\b(film\b|pel[ií]cula|song\b|canci[oó]n|album\b|[aá]lbum|municipality|municipio|video game|videojuego)\b/i,
  dance:
    /\b(film\b|pel[ií]cula|song\b|canci[oó]n|album\b|[aá]lbum|municipality|municipio|video game)\b/i,
  music:
    /\b(plant|perennial|woody|species|especie|genus|abstract data type|municipality|municipio|river\b)\b/i,
  venue:
    /\b(film\b|pel[ií]cula|song\b|canci[oó]n|album\b|[aá]lbum|politician|pol[ií]tico|species|especie|footballer|futbolista|soccer|athlete|deportista|player\b|jugador|actor\b|actriz|singer|cantante|musician|m[uú]sic|writer|escritor|director\b|painter|pintor)\b/i,
};

function targetCategoryKey(
  kind: BackgroundKind,
  workType?: BackgroundWorkType
): string {
  if (kind === "venue") return "venue";
  if (kind === "artist") return "artist";
  return workType && workType in TYPE_SIGNALS ? workType : "other";
}

function matchesCreatorHint(haystack: string, creator: string | null): boolean {
  if (!creator) return false;
  const normHaystack = normalizeForMatch(haystack);
  const normCreator = normalizeForMatch(creator);
  if (!normCreator) return false;
  if (normHaystack.includes(normCreator)) return true;
  const tokens = significantTokens(creator);
  const surname = tokens[tokens.length - 1];
  return Boolean(
    surname && surname.length >= 4 && normHaystack.includes(surname)
  );
}

function scoreWikidataCandidate(
  item: WikidataSearchItem,
  ctx: BackgroundQueryContext
): { score: number; matchedCreator: boolean; hasTypeSignal: boolean } {
  const label = item.label ?? "";
  const desc = item.description ?? "";
  const combined = `${label} ${desc}`;

  if (DISAMBIGUATION_RE.test(combined)) {
    return { score: -100, matchedCreator: false, hasTypeSignal: false };
  }

  const key = targetCategoryKey(ctx.kind, ctx.workType);
  const rejectRe = HARD_REJECT[key];
  if (rejectRe && rejectRe.test(desc)) {
    return { score: -100, matchedCreator: false, hasTypeSignal: false };
  }

  let score = 0;
  const matchedCreator = matchesCreatorHint(desc, ctx.creator);
  if (matchedCreator) score += 80;

  const signalRe = TYPE_SIGNALS[key];
  const hasTypeSignal = Boolean(signalRe && signalRe.test(desc));
  if (ctx.kind === "venue" && !hasTypeSignal) {
    return { score: -100, matchedCreator, hasTypeSignal };
  }
  if (hasTypeSignal) score += 45;

  if (/\b(argentin|buenos aires|porteñ|caba)\b/i.test(desc)) {
    score += ctx.kind === "artist" || ctx.kind === "venue" ? 25 : 15;
  }

  const normSubject = normalizeForMatch(ctx.subject);
  const normLabel = normalizeForMatch(label);
  if (normSubject && normLabel === normSubject) {
    score += 20;
  } else if (normSubject && normLabel.includes(normSubject)) {
    score += 10;
  }

  if (
    ctx.kind === "work" &&
    ["film", "theater", "dance", "literature", "exhibition"].includes(key) &&
    !hasTypeSignal &&
    !matchedCreator
  ) {
    score -= 40;
  }

  if (ctx.kind === "artist" && !desc.trim() && normLabel !== normSubject) {
    score -= 20;
  }

  return { score, matchedCreator, hasTypeSignal };
}

function isSpanishLikeTitle(text: string): boolean {
  if (/[áéíóúüñ¿¡]/i.test(text)) return true;
  return (
    /^(el|la|los|las|un|una|unos|unas|lo)\s+/i.test(text.trim()) ||
    /\s+(de|del|en|por|para|con|sin|sobre|y)\s+/i.test(text)
  );
}

async function fetchJson<T>(
  url: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal,
  timeoutMs = 2_800
): Promise<T | null> {
  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: combineSignals(abortSignal, timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}

async function fetchWikipediaSummaryByTitle(
  lang: "es" | "en",
  title: string,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<BackgroundSnippet | null> {
  const summaryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`;
  const summary = await fetchJson<{
    type?: string;
    title?: string;
    extract?: string;
    content_urls?: { desktop?: { page?: string } };
  }>(summaryUrl, fetchFn, abortSignal);
  if (!summary || summary.type === "disambiguation" || !summary.extract)
    return null;
  const excerpt = cleanText(summary.extract);
  if (excerpt.length < 25) return null;
  const pageUrl =
    summary.content_urls?.desktop?.page ??
    `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
  return {
    sourceTitle: summary.title ?? title,
    sourceDomain: `${lang}.wikipedia.org`,
    sourceUrl: pageUrl,
    excerpt,
  };
}

async function searchWikidata(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  const searchLangs: Array<"es" | "en"> =
    ctx.locale === "en" && !isSpanishLikeTitle(ctx.subject)
      ? ["en", "es"]
      : ["es", "en"];

  const collected = new Map<string, WikidataSearchItem>();
  for (const lang of searchLangs) {
    const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(ctx.subject)}&language=${lang}&limit=6&format=json`;
    const data = await fetchJson<{ search?: WikidataSearchItem[] }>(
      url,
      fetchFn,
      abortSignal
    );
    for (const item of data?.search ?? []) {
      if (item.id && !collected.has(item.id)) {
        collected.set(item.id, item);
      }
    }
    const topSoFar = [...collected.values()]
      .map((item) => ({ item, ...scoreWikidataCandidate(item, ctx) }))
      .sort((a, b) => b.score - a.score)[0];
    if (topSoFar && topSoFar.score >= 55) break;
  }

  const ranked = [...collected.values()]
    .map((item) => ({ item, ...scoreWikidataCandidate(item, ctx) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  if (!best) return null;

  const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(best.item.id)}&props=sitelinks|descriptions|labels&languages=en|es&sitefilter=enwiki|eswiki&format=json`;
  const entityPayload = await fetchJson<{
    entities?: Record<string, WikidataEntity>;
  }>(entityUrl, fetchFn, abortSignal);
  const entity = entityPayload?.entities?.[best.item.id];
  if (!entity) return null;

  const wikiOrder: Array<{ site: "enwiki" | "eswiki"; lang: "en" | "es" }> =
    ctx.locale === "en"
      ? [
          { site: "enwiki", lang: "en" },
          { site: "eswiki", lang: "es" },
        ]
      : [
          { site: "eswiki", lang: "es" },
          { site: "enwiki", lang: "en" },
        ];

  for (const { site, lang } of wikiOrder) {
    const siteTitle = entity.sitelinks?.[site]?.title;
    if (!siteTitle) continue;
    const snippet = await fetchWikipediaSummaryByTitle(
      lang,
      siteTitle,
      fetchFn,
      abortSignal
    );
    if (snippet && passesWikidataSummaryValidation(snippet, ctx)) {
      const confirmed =
        best.matchedCreator ||
        matchesCreatorHint(snippet.excerpt, ctx.creator) ||
        ctx.kind === "venue";
      return {
        snippet,
        confirmed,
        metadata: {
          canonicalTitle: snippet.sourceTitle,
          externalUrl: snippet.sourceUrl,
          ...(confirmed ? { matchSignals: ["wikidata_wikipedia_match"] } : {}),
        },
      };
    }
  }

  const desc =
    entity.descriptions?.[ctx.locale]?.value ??
    entity.descriptions?.es?.value ??
    entity.descriptions?.en?.value;
  const label =
    entity.labels?.[ctx.locale]?.value ??
    entity.labels?.es?.value ??
    entity.labels?.en?.value ??
    ctx.subject;
  if (desc && desc.length >= 20) {
    const confirmed = best.matchedCreator || ctx.kind === "venue";
    return {
      snippet: {
        sourceTitle: label,
        sourceDomain: "wikidata.org",
        sourceUrl: `https://www.wikidata.org/wiki/${best.item.id}`,
        excerpt: cleanText(`${label}: ${desc}`),
      },
      confirmed,
      metadata: {
        canonicalTitle: label,
        externalUrl: `https://www.wikidata.org/wiki/${best.item.id}`,
        ...(confirmed ? { matchSignals: ["wikidata_description_match"] } : {}),
      },
    };
  }

  return null;
}

function buildDirectWikiQuery(
  ctx: BackgroundQueryContext,
  lang: "es" | "en"
): string {
  const clean = ctx.subject.trim();
  const creatorPart = ctx.creator ? ` ${ctx.creator.trim()}` : "";
  if (ctx.kind === "venue") {
    return /buenos aires/i.test(clean) ? clean : `${clean} Buenos Aires`;
  }
  if (ctx.kind === "work") {
    if (ctx.workType === "film") {
      return `${clean}${creatorPart} ${lang === "es" ? "película" : "film"}`;
    }
    if (ctx.workType === "theater") {
      return `${clean}${creatorPart} ${lang === "es" ? "obra de teatro" : "play"}`;
    }
    if (ctx.workType === "dance") {
      return `${clean}${creatorPart} ${lang === "es" ? "danza" : "dance"}`;
    }
    if (ctx.workType === "literature") {
      return `${clean}${creatorPart} ${lang === "es" ? "libro" : "book"}`;
    }
  }
  return `${clean}${creatorPart}`;
}

const BA_VENUE_EXTRACT_RE =
  /\b(theater|theatre|teatro|cinema|cine|museum|museo|cultural center|centro cultural|espacio cultural|club|sala|auditorium|auditorio|gallery|galer[ií]a|bar|buenos aires|argentin|palermo|villa crespo|almagro|san telmo|recoleta|chacarita|colegiales|caballito|boedo|abasto|barracas|belgrano|monserrat|retiro|balvanera|puerto madero)\b/i;

function passesWikidataSummaryValidation(
  snippet: BackgroundSnippet,
  ctx: BackgroundQueryContext
): boolean {
  const key = targetCategoryKey(ctx.kind, ctx.workType);
  const rejectRe = HARD_REJECT[key];
  if (rejectRe && rejectRe.test(snippet.excerpt.slice(0, 220))) {
    return false;
  }
  if (ctx.kind === "venue") {
    return BA_VENUE_EXTRACT_RE.test(snippet.excerpt);
  }
  return true;
}

function passesDirectSummaryValidation(
  snippet: BackgroundSnippet,
  ctx: BackgroundQueryContext
): boolean {
  if (!passesWikidataSummaryValidation(snippet, ctx)) {
    return false;
  }
  if (ctx.creator && matchesCreatorHint(snippet.excerpt, ctx.creator)) {
    return true;
  }
  const tokens = significantTokens(ctx.subject);
  if (tokens.length === 0) return true;
  const normTitle = normalizeForMatch(snippet.sourceTitle);
  const normExcerpt = normalizeForMatch(snippet.excerpt);
  if (tokens.length === 1) {
    return new RegExp(`\\b${tokens[0]}\\b`).test(normTitle);
  }
  const titleHits = tokens.filter((t) => normTitle.includes(t)).length;
  if (tokens.length === 2) {
    return titleHits === 2;
  }
  const allCombinedHits = tokens.filter(
    (t) => normTitle.includes(t) || normExcerpt.includes(t)
  ).length;
  return titleHits >= 2 && allCombinedHits >= Math.min(3, tokens.length);
}

async function searchWikipediaDirect(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  const langOrder: Array<"es" | "en"> =
    ctx.locale === "es" || isSpanishLikeTitle(ctx.subject)
      ? ["es", "en"]
      : ["en", "es"];

  for (const lang of langOrder) {
    const query = buildDirectWikiQuery(ctx, lang);
    const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json`;
    const searchJson = await fetchJson<{
      query?: { search?: Array<{ title?: string }> };
    }>(searchUrl, fetchFn, abortSignal);
    const candidates = searchJson?.query?.search ?? [];
    for (const candidate of candidates) {
      if (!candidate.title) continue;
      const snippet = await fetchWikipediaSummaryByTitle(
        lang,
        candidate.title,
        fetchFn,
        abortSignal
      );
      if (!snippet) continue;
      if (!passesDirectSummaryValidation(snippet, ctx)) continue;
      const confirmed =
        ctx.kind === "venue" ||
        matchesCreatorHint(snippet.excerpt, ctx.creator);
      return {
        snippet,
        confirmed,
        metadata: {
          canonicalTitle: snippet.sourceTitle,
          externalUrl: snippet.sourceUrl,
          ...(confirmed ? { matchSignals: ["wikipedia_direct_match"] } : {}),
        },
      };
    }
  }
  return null;
}

export async function fetchWikidataWikipediaSnippet(
  ctx: BackgroundQueryContext,
  fetchFn: FetchLike,
  abortSignal?: AbortSignal
): Promise<ProviderSnippetMatch | null> {
  const fromWikidata = await searchWikidata(ctx, fetchFn, abortSignal);
  if (fromWikidata) return fromWikidata;
  return searchWikipediaDirect(ctx, fetchFn, abortSignal);
}
