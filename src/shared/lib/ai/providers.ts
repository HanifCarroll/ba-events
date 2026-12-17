import { createDeepSeek } from "@ai-sdk/deepseek";
import { createOpenAI } from "@ai-sdk/openai";

import { readAppConfig } from "#shared/lib/effect/config.ts";

import { AI_BASE_URL, AI_MODEL, EMBEDDING_MODEL } from "./constants.ts";

/**
 * AI SDK providers.
 *
 * Text generation runs on DeepSeek V4.1 Flash through its OpenAI-compatible
 * endpoint (@ai-sdk/deepseek). Embeddings stay on OpenAI (@ai-sdk/openai) —
 * DeepSeek has no embeddings API.
 */
const startupConfig = readAppConfig();
const deepseekApiKey =
  startupConfig.aiApiKey ??
  startupConfig.deepseekApiKey ??
  startupConfig.anthropicApiKey;

export const deepseek = createDeepSeek({
  ...(deepseekApiKey !== undefined ? { apiKey: deepseekApiKey } : {}),
  ...(AI_BASE_URL ? { baseURL: AI_BASE_URL } : {}),
});

export const textModel = deepseek(AI_MODEL);

const DEEPSEEK_FLASH_MODEL = "deepseek-flash";

export function shouldUseDeepSeekFlashCanary(
  requestId: string,
  percentage = readAppConfig().deepseekFlashCanaryPercent
): boolean {
  if (!Number.isFinite(percentage) || percentage <= 0) return false;
  if (percentage >= 100) return true;
  let hash = 0;
  for (const character of requestId)
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  return hash % 100 < percentage;
}

export function textModelForRequest(requestId: string) {
  return shouldUseDeepSeekFlashCanary(requestId)
    ? deepseek(DEEPSEEK_FLASH_MODEL)
    : textModel;
}

export const openai = createOpenAI(
  startupConfig.openaiApiKey !== undefined
    ? { apiKey: startupConfig.openaiApiKey }
    : {}
);
export const embeddingModel = openai.textEmbeddingModel(EMBEDDING_MODEL);

/**
 * Spread into generateText/generateObject to disable DeepSeek's thinking
 * mode for small-budget structured calls and concierge alternatives replays
 * that force a search. Ordinary concierge turns use CHAT_THINKING.
 */
export const NO_THINKING = {
  providerOptions: { deepseek: { thinking: { type: "disabled" } } },
} as const;

/**
 * Default for ordinary concierge turns. The installed SDK maps the legacy
 * adaptive alias to enabled thinking. Reasoning effort stays at the provider
 * default unless explicitly evaluated.
 */
export const CHAT_THINKING = {
  providerOptions: { deepseek: { thinking: { type: "adaptive" } } },
} as const;
