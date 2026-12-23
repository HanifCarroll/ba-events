/**
 * Structured facet extraction (Phase 5).
 *
 * Given an event's name + bilingual descriptions + categories, extract the
 * closed-vocabulary faceted attributes via `generateObject` (schema-validated
 * against `eventFacetsSchema`, DeepSeek thinking disabled).
 *
 * Rules:
 *   - Only assign a facet key the source text actually supports. Empty arrays
 *     are the correct answer when there is no evidence.
 *   - Values are stored as canonical ENGLISH keys, even from Spanish text.
 *   - Do NOT infer `romantic` from the word "dinner" alone.
 *   - Both Spanish and English descriptions are passed in.
 *   - On `generateObject` failure we return `{}` and log — extracting one
 *     event must never fail the whole enrichment run.
 */
import { generateObject, type LanguageModel } from "ai";
import { Schema } from "effect";

import { toStandardToolSchema } from "#shared/contracts/primitives.ts";
import { logger } from "#shared/lib/logger.ts";
import {
  EVENT_TYPE_VALUES,
  GENRE_VALUES,
  VIBE_VALUES,
  ACTIVITY_VALUES,
  AUDIENCE_VALUES,
  SETTING_VALUES,
  ENERGY_VALUES,
  SOCIAL_INTERACTION_VALUES,
  type EventFacets,
} from "#shared/lib/search-facets.ts";

import {
  EVENT_CREDIT_RULES,
  eventCreditsModelSchema,
  statedEventCredits,
} from "./event-credits.ts";
import { textModel, NO_THINKING } from "./providers.ts";

export interface ExtractFacetsInput {
  name: string;
  description_es?: string | null | undefined;
  description_en?: string | null | undefined;
  categories?: string[] | null | undefined;
}

// The failure fallback is the LITERAL empty object `{}` — NOT the parsed
// default `eventFacetsSchema.parse({})`, which expands to six empty arrays.
// An empty object is valid jsonb and lets `isEmptyFacets` treat it as empty so
// `getEventsNeedingEnrichment` never sees it as already-done and skips retry.
// The `as EventFacets` cast is runtime-void (the object stays `{}`) and only
// satisfies the TS return type; persistence treats it as the column default.
const EMPTY = Object.freeze({}) as EventFacets;

// JSON models may express an unknown optional scalar as null; persisted facets omit it.
export const eventFacetsModelSchema = Schema.Struct({
  eventType: Schema.optionalKey(
    Schema.Array(Schema.Literals(EVENT_TYPE_VALUES))
  ),
  genres: Schema.optionalKey(Schema.Array(Schema.Literals(GENRE_VALUES))),
  activities: Schema.optionalKey(
    Schema.Array(Schema.Literals(ACTIVITY_VALUES))
  ),
  vibes: Schema.optionalKey(Schema.Array(Schema.Literals(VIBE_VALUES))),
  audience: Schema.optionalKey(Schema.Array(Schema.Literals(AUDIENCE_VALUES))),
  setting: Schema.optionalKey(Schema.Array(Schema.Literals(SETTING_VALUES))),
  energy: Schema.optionalKey(Schema.NullOr(Schema.Literals(ENERGY_VALUES))),
  socialInteraction: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(SOCIAL_INTERACTION_VALUES))
  ),
  ...eventCreditsModelSchema.fields,
});
export type EventFacetExtraction = EventFacets &
  ReturnType<typeof statedEventCredits>;

const FACETS_EXTRACTION_PROMPT = `Classify this event into structured, closed-vocabulary search facets.

Use ONLY the canonical English facet values listed below. Do not invent values.

EVENT TYPE — pick 0+ of these (what the event is):
${EVENT_TYPE_VALUES.join(", ")}
Food events include dinners and tastings, not only activities tagged as dinner.

GENRES — music genres ONLY if clearly present in the text (0+):
${GENRE_VALUES.join(", ")}

VIBES — the atmosphere / feel (0+):
${VIBE_VALUES.join(", ")}

ACTIVITIES — what attendees will DO (0+):
${ACTIVITY_VALUES.join(", ")}

AUDIENCE — who it's ideal for (0+):
${AUDIENCE_VALUES.join(", ")}

SETTING — indoor / outdoor, seated / standing (0+):
${SETTING_VALUES.join(", ")}

ENERGY — 'low' | 'medium' | 'high' (omit if not clear)
SOCIAL INTERACTION — 'low' | 'medium' | 'high' (omit if not clear)

RULES
- Only assign a facet if the source text SUPPORTS it. Empty arrays are correct
  when there is no evidence. Do not guess.
- Arrays are multi-label: retain both a supported format and participant action.
  A class or workshop where participants dance can include both workshop and dancing;
  do not replace the actual activity with the format alone. Use guided-visit for
  a guided tour or recorrido guiado, not a self-guided visit or a talk.
- Do NOT infer "romantic" from "dinner" alone — an event can be a dinner
  without being romantic. Only mark romantic if the text says it is.
- Do NOT infer a music genre from the event category alone; require real genre
  evidence in the name or descriptions.
- Assign energy and socialInteraction only when the source describes their
  intensity or degree of involvement. Do not supply defaults from an event type,
  genre, dinner or class. Missing information is unknown, not "low".
- Translate Spanish words to the English canonical value (e.g. "jazz en vivo"
  → genres: ["jazz"], "Íntimo" → vibes: ["intimate"]).

${EVENT_CREDIT_RULES}

Event name: {name}
Categories: {categories}
Description (ES): {description_es}
Description (EN): {description_en}

Return strictly valid JSON matching the schema.`;

/**
 * Extract structured facets for an event. On failure returns `{}` and logs;
 * never throws.
 */
export async function extractEventFacets(
  input: ExtractFacetsInput
): Promise<EventFacetExtraction> {
  const { name, description_es, description_en, categories } = input;

  // Nothing to base facets on.
  if (!description_es && !description_en) {
    return EMPTY;
  }

  const prompt = FACETS_EXTRACTION_PROMPT.replace("{name}", name || "")
    .replace(
      "{categories}",
      categories?.length ? categories.join(", ") : "none"
    )
    .replace("{description_es}", description_es || "n/a")
    .replace("{description_en}", description_en || "n/a");

  try {
    const { object } = await generateObject({
      model: textModel,
      schema: toStandardToolSchema(eventFacetsModelSchema),
      prompt,
      ...NO_THINKING,
    });
    const { energy, socialInteraction, organizer, performers, ...facets } =
      object;
    return {
      ...(facets as EventFacets),
      ...statedEventCredits({ organizer, performers }, [
        description_es,
        description_en,
      ]),
      ...(energy != null ? { energy } : {}),
      ...(socialInteraction != null ? { socialInteraction } : {}),
    };
  } catch (error) {
    logger.warn(
      `[extract-facets] extraction failed, returning empty facets: ${String(error)}`,
      {
        eventName: name,
      }
    );
    return EMPTY;
  }
}

/** Same credit contract, without paying to extract facets again during the operator backfill. */
export async function requestEventCredits(
  descriptions: readonly (string | null)[],
  model: LanguageModel = textModel
) {
  const { object } = await generateObject({
    model,
    schema: toStandardToolSchema(eventCreditsModelSchema),
    system: EVENT_CREDIT_RULES,
    prompt: JSON.stringify(descriptions),
    ...NO_THINKING,
    maxRetries: 0,
    maxOutputTokens: 1600,
    abortSignal: AbortSignal.timeout(30_000),
  });
  return statedEventCredits(object, descriptions);
}
