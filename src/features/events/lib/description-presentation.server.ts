import {
  formatDescriptionParagraphs,
  generateDescriptionSummary,
  translateText,
} from "#shared/lib/ai/enrichment.ts";

import {
  buildDisplayDescription,
  formatParagraphsDeterministic,
  needsParagraphFormatting,
  preserveExactTextGuard,
} from "./description-presentation.ts";

export interface DescriptionPresentationFields {
  description_display_es: string | null;
  description_display_en: string | null;
  description_summary_es: string | null;
  description_summary_en: string | null;
}

async function formatDisplayParagraphs(
  text: string | null,
  language: "spanish" | "english",
  formatParagraphs: typeof formatDescriptionParagraphs
): Promise<string | null> {
  if (!text) return null;
  if (!needsParagraphFormatting(text)) return text;
  try {
    const formatted = await formatParagraphs(text, language);
    if (formatted) {
      const guarded = preserveExactTextGuard(text, formatted);
      if (guarded) return guarded;
    }
  } catch {
    // Fall back to deterministic paragraph breaks.
  }
  return formatParagraphsDeterministic(text);
}

async function safeTranslate(
  translate: typeof translateText,
  text: string,
  direction: "es-to-en" | "en-to-es"
): Promise<string | null> {
  try {
    return await translate(text, direction);
  } catch {
    return null;
  }
}

async function safeGenerateSummary(
  generateSummary: typeof generateDescriptionSummary,
  text: string,
  language: "spanish" | "english"
): Promise<string | null> {
  try {
    return await generateSummary(text, language);
  } catch {
    return null;
  }
}

/**
 * Build all structured description fields from source-language descriptions.
 * Formats dense single blocks into paragraphs, translates missing full-language
 * display text, and generates concise card summaries (failing open on AI errors).
 */
export async function buildDescriptionPresentationFields(
  input: {
    description_es?: string | null | undefined;
    description_en?: string | null | undefined;
  },
  dependencies: {
    generateSummary?: typeof generateDescriptionSummary | undefined;
    translate?: typeof translateText | undefined;
    formatParagraphs?: typeof formatDescriptionParagraphs | undefined;
  } = {}
): Promise<DescriptionPresentationFields> {
  const generateSummary =
    dependencies.generateSummary ?? generateDescriptionSummary;
  const translate = dependencies.translate ?? translateText;
  const formatParagraphs =
    dependencies.formatParagraphs ?? formatDescriptionParagraphs;

  const rawDisplayEs = buildDisplayDescription(input.description_es);
  const rawDisplayEn = buildDisplayDescription(input.description_en);

  const [formattedEs, formattedEn] = await Promise.all([
    formatDisplayParagraphs(rawDisplayEs, "spanish", formatParagraphs),
    formatDisplayParagraphs(rawDisplayEn, "english", formatParagraphs),
  ]);

  const [
    translatedDisplayEn,
    translatedDisplayEs,
    generatedSummaryEs,
    generatedSummaryEn,
  ] = await Promise.all([
    formattedEs && !formattedEn
      ? safeTranslate(translate, formattedEs, "es-to-en").then((text) =>
          buildDisplayDescription(text)
        )
      : Promise.resolve(null),
    formattedEn && !formattedEs
      ? safeTranslate(translate, formattedEn, "en-to-es").then((text) =>
          buildDisplayDescription(text)
        )
      : Promise.resolve(null),
    formattedEs
      ? safeGenerateSummary(generateSummary, formattedEs, "spanish")
      : Promise.resolve(null),
    formattedEn
      ? safeGenerateSummary(generateSummary, formattedEn, "english")
      : Promise.resolve(null),
  ]);

  const descriptionDisplayEs = formattedEs ?? translatedDisplayEs;
  const descriptionDisplayEn = formattedEn ?? translatedDisplayEn;

  const [translatedSummaryEn, translatedSummaryEs] = await Promise.all([
    !formattedEn && generatedSummaryEs
      ? safeTranslate(translate, generatedSummaryEs, "es-to-en")
      : Promise.resolve(null),
    !formattedEs && generatedSummaryEn
      ? safeTranslate(translate, generatedSummaryEn, "en-to-es")
      : Promise.resolve(null),
  ]);

  return {
    description_display_es: descriptionDisplayEs,
    description_display_en: descriptionDisplayEn,
    description_summary_es: generatedSummaryEs ?? translatedSummaryEs,
    description_summary_en: generatedSummaryEn ?? translatedSummaryEn,
  };
}
