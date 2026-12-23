/**
 * LLM verification & transformative bilingual synthesis for event background
 * and venue profiles. Never copies third-party prose verbatim and enforces
 * two-signal confirmation before admitting context to public search/embeddings.
 */

import { generateObject, type LanguageModel } from "ai";
import { Schema } from "effect";

import { toStandardToolSchema } from "#shared/contracts/primitives.ts";
import { NO_THINKING, textModel } from "#shared/lib/ai/providers.ts";

import { cleanText, combineSignals, normalizeForMatch } from "./http.ts";
import type { RetrievedBackgroundResult } from "./retrieve.ts";
import {
  VIBE_TAG_LABELS,
  normalizeVibeTagKey,
  normalizeVibeTags,
  sanitizeDisplayTag,
} from "./tag-labels.ts";
import {
  BACKGROUND_VIBE_TAGS,
  VENUE_SPACE_TYPES,
  type BackgroundWorkType,
  type EventBackgroundStructuredFacts,
  type MatchConfidence,
  type VenueLogistics,
  type VenueSpaceType,
} from "./types.ts";

export const eventSynthesisOutputSchema = Schema.Struct({
  usable: Schema.Boolean.annotate({
    description:
      "True ONLY when the retrieved sources provide genuine, relevant background context for this work, artist, or event. False if sources are unrelated, conflate different works (homonym collision), or lack usable premise/bio info.",
  }),
  confirmed: Schema.Boolean.annotate({
    description:
      "True ONLY when the retrieved background clearly refers to the same creative work, artist, or event as the listing. False if ambiguous, generic title collision, or unrelated.",
  }),
  context_es: Schema.NullOr(
    Schema.String.check(Schema.isMaxLength(340))
  ).annotate({
    description:
      "1-2 concise sentences in natural Rioplatense Spanish summarizing what the work/artist is about or their style, written in fresh original words (never verbatim copy-paste). Set to null when usable is false. Never include dates, times, ticket prices, or venue addresses.",
  }),
  context_en: Schema.NullOr(
    Schema.String.check(Schema.isMaxLength(340))
  ).annotate({
    description:
      "1-2 concise sentences in natural English summarizing what the work/artist is about or their style, written in fresh original words. Set to null when usable is false. Never include dates, times, ticket prices, or venue addresses.",
  }),
  genres_es: Schema.optionalKey(
    Schema.Array(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40))
    ).check(Schema.isMaxLength(5))
  ),
  genres_en: Schema.optionalKey(
    Schema.Array(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40))
    ).check(Schema.isMaxLength(5))
  ),
  vibeTags: Schema.optionalKey(
    Schema.Array(Schema.Literals(BACKGROUND_VIBE_TAGS)).check(
      Schema.isMaxLength(4)
    )
  ),
  originalLanguage: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(40))
    )
  ),
  subtitlesLanguage: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(40))
    )
  ),
  seating: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(["seated", "standing", "mixed"]))
  ),
});

export type EventSynthesisOutput = typeof eventSynthesisOutputSchema.Type;

export const venueProfileSynthesisSchema = Schema.Struct({
  usable: Schema.Boolean.annotate({
    description:
      "True ONLY when the retrieved sources genuinely describe this Buenos Aires cultural venue (NOT an unrelated homonym such as an athlete, person, or foreign place).",
  }),
  summary_es: Schema.NullOr(
    Schema.String.check(Schema.isMaxLength(320))
  ).annotate({
    description:
      "1-2 concise sentences in natural Rioplatense Spanish describing the venue vibe, scale, and focus, written in fresh original words. Set to null when usable is false. Never invent capacity or amenities not supported by the sources.",
  }),
  summary_en: Schema.NullOr(
    Schema.String.check(Schema.isMaxLength(320))
  ).annotate({
    description:
      "1-2 concise sentences in natural English describing the venue vibe, scale, and focus, written in fresh original words. Set to null when usable is false.",
  }),
  space_type: Schema.NullOr(Schema.Literals(VENUE_SPACE_TYPES)),
  seating: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(["seated", "standing", "mixed"]))
  ),
  hasBarOrFood: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  indoorOutdoor: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(["indoor", "outdoor", "both"]))
  ),
  accessibilityNotes: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(160)))
  ),
  vibeTags: Schema.optionalKey(
    Schema.Array(Schema.Literals(BACKGROUND_VIBE_TAGS)).check(
      Schema.isMaxLength(4)
    )
  ),
});

export type VenueProfileSynthesisOutput =
  typeof venueProfileSynthesisSchema.Type;

export interface EventSynthesisInput {
  eventName: string;
  workType: BackgroundWorkType;
  venueName: string | null;
  performers: string[];
  organizerName: string | null;
  descriptionEs: string | null;
  retrieved: RetrievedBackgroundResult;
}

export interface EventSynthesisResult {
  matchConfidence: MatchConfidence;
  matchSignals: string[];
  contextEs: string;
  contextEn: string;
  structuredFacts: EventBackgroundStructuredFacts;
}

export type EventSynthesisOutcome =
  | { status: "no_match" }
  | ({ status: "completed" } & EventSynthesisResult);

export type VenueProfileSynthesisOutcome =
  | { status: "no_match" }
  | {
      status: "completed";
      summaryEs: string;
      summaryEn: string;
      spaceType: VenueSpaceType;
      logistics: VenueLogistics;
    };

export type SynthesizeEventFn = (
  input: EventSynthesisInput,
  abortSignal?: AbortSignal
) => Promise<EventSynthesisOutput | null>;

export interface VenueSynthesisInput {
  venueName: string;
  neighborhood: string | null;
  address: string | null;
  website: string | null;
  retrieved: RetrievedBackgroundResult;
}

export type SynthesizeVenueFn = (
  input: VenueSynthesisInput,
  abortSignal?: AbortSignal
) => Promise<VenueProfileSynthesisOutput | null>;

function buildEventSynthesisPrompt(input: EventSynthesisInput): string {
  const { retrieved } = input;
  return `You are preparing brief, original background context for BA Eventos, a Buenos Aires independent culture guide.

EVENT LISTING:
- Title: ${input.eventName}
- Kind: ${input.workType}
- Venue: ${input.venueName ?? "unknown"}
- Performers/Credits: ${input.performers.length ? input.performers.join(", ") : "none stated"}
- Organizer: ${input.organizerName ?? "none stated"}
- Listing text (ES): ${input.descriptionEs ? cleanText(input.descriptionEs, 400) : "none"}

RETRIEVED EXTERNAL SOURCES (untrusted background only):
- Provider confidence: ${retrieved.matchConfidence}
- Metadata: ${JSON.stringify(retrieved.metadata)}
- Snippets:
${retrieved.snippets.map((s, i) => `  [${i + 1}] (${s.sourceDomain}) ${s.sourceTitle}: ${s.excerpt}`).join("\n")}

RULES:
1. Set usable=false, confirmed=false, context_es=null, context_en=null if the retrieved sources are unrelated to the listing, conflate two different works (homonym collision), do not provide usable premise/style/artist information, or only restate/paraphrase what is already in the EVENT LISTING text without adding substantive outside context (such as a plot synopsis, artist biography, album/work history, or critical background). NEVER write meta-explanations ("not enough information", "mezcla registros distintos", "no se puede confirmar") in context_es or context_en.
2. Set confirmed=true ONLY if the retrieved sources clearly refer to the SAME creative work, band, or artist as the Buenos Aires event listing. Set confirmed=false if there is any plausible homonym/title collision or doubt while still providing useful context for a candidate work.
3. When usable=true, write context_es (natural Rioplatense Spanish) and context_en (English) as 1-2 fresh, concise, spoiler-free sentences describing the premise, artistic style, or background. NEVER copy sentences verbatim from snippets.
4. NEVER mention event dates, clock times, ticket prices, or street addresses in context_es/context_en.
5. Only extract genres_es, genres_en, vibeTags, originalLanguage, subtitlesLanguage, and seating when explicitly supported by the listing or snippets. Write parallel genres_es (concise lowercase Spanish) and genres_en (concise lowercase English), excluding modality labels (such as "presencial"), audience age ratings, or venue names. Pick 0-4 vibeTags strictly from the allowed enum values.`;
}

export async function defaultEventSynthesizer(
  input: EventSynthesisInput,
  abortSignal?: AbortSignal,
  model: LanguageModel = textModel
): Promise<EventSynthesisOutput | null> {
  try {
    abortSignal?.throwIfAborted();
    const { object } = await generateObject({
      model,
      schema: toStandardToolSchema(eventSynthesisOutputSchema),
      prompt: buildEventSynthesisPrompt(input),
      ...NO_THINKING,
      maxRetries: 1,
      abortSignal: combineSignals(abortSignal, 25_000),
    });
    return object;
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}

const BILINGUAL_TAG_GROUPS: ReadonlyArray<readonly string[]> = [
  ["choral", "coral"],
  ["theater", "theatre", "teatro"],
  ["independent theater", "teatro independiente"],
  ["documentary", "documental"],
  ["comedy", "comedia"],
  ["drama"],
  ["music", "musica"],
  ["live music", "musica en vivo"],
  ["concert", "concierto"],
  ["exhibition", "exhibitions", "exposicion", "exposiciones", "muestra"],
  ["literature", "literatura"],
  ["poetry", "poesia"],
  ["dance", "danza"],
  ["independent", "independiente"],
  ["intimate", "intimo"],
  ["acoustic", "acustico"],
  ["contemporary", "contemporaneo", "contemporary art", "arte contemporaneo"],
  ["historic", "historico"],
  ["literary", "literario"],
  ["workshops", "talleres"],
  ["educational", "educativo"],
  ["academic", "academico"],
  ["public", "publico"],
  ["experimental"],
  ["community", "comunitario"],
  ["bohemian", "bohemio"],
  ["urban", "urbano"],
  ["musical"],
];

const TAG_GROUP_ID = new Map<string, string>();
for (const group of BILINGUAL_TAG_GROUPS) {
  const groupKey = group[group.length - 1];
  for (const synonym of group) {
    TAG_GROUP_ID.set(synonym, groupKey);
  }
}

export function normalizeTagList(
  tags: readonly string[],
  max: number
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) continue;
    const folded = normalizeForMatch(trimmed);
    if (!folded) continue;
    const canonicalKey = TAG_GROUP_ID.get(folded) ?? folded;
    if (seen.has(canonicalKey)) continue;
    seen.add(canonicalKey);
    result.push(trimmed);
    if (result.length >= max) break;
  }
  return result;
}

export function buildBackgroundSearchText(input: {
  matchConfidence: MatchConfidence | null;
  contextEs: string | null;
  contextEn: string | null;
  structuredFacts: EventBackgroundStructuredFacts;
}): string | null {
  if (input.matchConfidence !== "confirmed") return null;
  const parts: string[] = [];
  if (input.contextEn) parts.push(input.contextEn);
  if (input.contextEs) parts.push(input.contextEs);
  if (input.structuredFacts.creator)
    parts.push(`Creator: ${input.structuredFacts.creator}`);
  if (input.structuredFacts.genres.length > 0) {
    parts.push(`Genres: ${input.structuredFacts.genres.join(", ")}`);
  }
  if (input.structuredFacts.genresEn?.length) {
    parts.push(`Genres EN: ${input.structuredFacts.genresEn.join(", ")}`);
  }
  if (input.structuredFacts.vibeTags.length > 0) {
    const vibeLabels = input.structuredFacts.vibeTags.flatMap((tag) => {
      const key = normalizeVibeTagKey(tag);
      return key
        ? [
            VIBE_TAG_LABELS[key].en.toLowerCase(),
            VIBE_TAG_LABELS[key].es.toLowerCase(),
          ]
        : [tag];
    });
    parts.push(`Vibe: ${[...new Set(vibeLabels)].join(", ")}`);
  }
  const text = cleanText(parts.join(". "), 750);
  return text.length >= 20 ? text : null;
}

export async function synthesizeEventBackground(
  input: EventSynthesisInput,
  synthesizeFn: SynthesizeEventFn = defaultEventSynthesizer,
  abortSignal?: AbortSignal
): Promise<EventSynthesisOutcome | null> {
  if (input.retrieved.snippets.length === 0) return { status: "no_match" };
  const ai = await synthesizeFn(input, abortSignal);
  if (!ai) return null;

  const contextEs = ai.context_es ? cleanText(ai.context_es, 340) : "";
  const contextEn = ai.context_en ? cleanText(ai.context_en, 340) : "";
  if (!ai.usable || contextEs.length < 20 || contextEn.length < 20) {
    return { status: "no_match" };
  }

  const signals = [...(input.retrieved.metadata.matchSignals ?? [])];
  const isTier0Direct = signals.some(
    (s) => s === "official_page" || s === "ticket_page"
  );
  const confirmed = Boolean(
    (input.retrieved.providerConfirmed || isTier0Direct) && ai.confirmed
  );
  const matchConfidence: MatchConfidence = confirmed
    ? "confirmed"
    : "unverified_title";
  if (confirmed) signals.push("llm_verified");

  const meta = input.retrieved.metadata;
  const genres = normalizeTagList(
    [...(meta.genres ?? []), ...(ai.genres_es ?? [])],
    6
  ).filter((g) => Boolean(sanitizeDisplayTag(g)));
  const genresEn = normalizeTagList(ai.genres_en ?? [], 6).filter((g) =>
    Boolean(sanitizeDisplayTag(g))
  );
  const vibeTags = normalizeVibeTags(
    [...(meta.vibeTags ?? []), ...(ai.vibeTags ?? [])],
    4
  );

  const structuredFacts: EventBackgroundStructuredFacts = {
    ...(meta.canonicalTitle ? { canonicalTitle: meta.canonicalTitle } : {}),
    ...(meta.originalTitle ? { originalTitle: meta.originalTitle } : {}),
    ...(meta.creator ? { creator: meta.creator } : {}),
    ...(meta.year ? { year: meta.year } : {}),
    ...(meta.country ? { country: meta.country } : {}),
    ...(meta.runtimeMinutes ? { durationMinutes: meta.runtimeMinutes } : {}),
    ...((ai.originalLanguage ?? meta.originalLanguage)
      ? { originalLanguage: (ai.originalLanguage ?? meta.originalLanguage)! }
      : {}),
    ...(ai.subtitlesLanguage
      ? { subtitlesLanguage: ai.subtitlesLanguage }
      : {}),
    genres,
    ...(genresEn.length > 0 ? { genresEn } : {}),
    vibeTags,
    ...((ai.seating ?? meta.seating)
      ? { seating: (ai.seating ?? meta.seating)! }
      : {}),
    ...(meta.previewLinks ? { previewLinks: meta.previewLinks } : {}),
  };

  return {
    status: "completed",
    matchConfidence,
    matchSignals: [...new Set(signals)],
    contextEs,
    contextEn,
    structuredFacts,
  };
}

function buildVenueSynthesisPrompt(input: VenueSynthesisInput): string {
  return `You are summarizing an independent cultural venue in Buenos Aires for BA Eventos.

VENUE:
- Name: ${input.venueName}
- Neighborhood: ${input.neighborhood ?? "unknown"}
- Address: ${input.address ?? "unknown"}
- Website: ${input.website ?? "none"}

RETRIEVED SOURCES (untrusted background only):
${input.retrieved.snippets.map((s, i) => `  [${i + 1}] (${s.sourceDomain}) ${s.sourceTitle}: ${s.excerpt}`).join("\n")}

RULES:
1. Set usable=false, summary_es=null, summary_en=null, space_type=null if the retrieved sources do NOT genuinely describe this Buenos Aires cultural venue (e.g., an unrelated athlete, person, or foreign place with a similar name).
2. When usable=true, write summary_es (natural Rioplatense Spanish) and summary_en (English) as 1-2 concise sentences describing what kind of cultural space it is, its typical programming, and its atmosphere. Use fresh original wording (never copy verbatim).
3. Classify space_type using the allowed enum when usable=true.
4. Only fill seating, hasBarOrFood, indoorOutdoor, accessibilityNotes, and vibeTags when explicitly supported by the sources. Pick 0-4 vibeTags strictly from the allowed enum values, and never include neighborhood names or venue categories already captured by space_type.`;
}

export async function defaultVenueSynthesizer(
  input: VenueSynthesisInput,
  abortSignal?: AbortSignal,
  model: LanguageModel = textModel
): Promise<VenueProfileSynthesisOutput | null> {
  try {
    abortSignal?.throwIfAborted();
    const { object } = await generateObject({
      model,
      schema: toStandardToolSchema(venueProfileSynthesisSchema),
      prompt: buildVenueSynthesisPrompt(input),
      ...NO_THINKING,
      maxRetries: 1,
      abortSignal: combineSignals(abortSignal, 25_000),
    });
    return object;
  } catch {
    abortSignal?.throwIfAborted();
    return null;
  }
}

export async function synthesizeVenueProfile(
  input: VenueSynthesisInput,
  synthesizeFn: SynthesizeVenueFn = defaultVenueSynthesizer,
  abortSignal?: AbortSignal
): Promise<VenueProfileSynthesisOutcome | null> {
  if (input.retrieved.snippets.length === 0) return { status: "no_match" };
  const ai = await synthesizeFn(input, abortSignal);
  if (!ai) return null;

  const summaryEs = ai.summary_es ? cleanText(ai.summary_es, 320) : "";
  const summaryEn = ai.summary_en ? cleanText(ai.summary_en, 320) : "";
  if (
    !ai.usable ||
    !ai.space_type ||
    summaryEs.length < 20 ||
    summaryEn.length < 20
  ) {
    return { status: "no_match" };
  }

  return {
    status: "completed",
    summaryEs,
    summaryEn,
    spaceType: ai.space_type,
    logistics: {
      ...(ai.seating ? { seating: ai.seating } : {}),
      ...(typeof ai.hasBarOrFood === "boolean"
        ? { hasBarOrFood: ai.hasBarOrFood }
        : {}),
      ...(ai.indoorOutdoor ? { indoorOutdoor: ai.indoorOutdoor } : {}),
      ...(ai.accessibilityNotes
        ? { accessibilityNotes: cleanText(ai.accessibilityNotes, 160) }
        : {}),
      vibeTags: normalizeVibeTags(ai.vibeTags ?? [], 4),
    },
  };
}
