import {
  OpenRouterClient,
  OpenRouterDecisionModel,
  OpenRouterLanguageModel,
} from "@effect/ai-openrouter";
import { Config, Layer } from "effect";
import type { TraitsConfig } from "traits";

// oxlint-disable-next-line effecttsgo/unstable-api-usage -- allowlisted dev-only Traits config
const openRouterClient = OpenRouterClient.layerConfig({
  apiKey: Config.Redacted("OPENROUTER_API_KEY"),
});

export default {
  excludes: [
    "src/lib/paraglide/**",
    "static/**",
    "migrations/**",
    "openspec/**",
    "atlas/**",
    "docs/**",
    "tests/fixtures/**",
  ],
  // oxlint-disable-next-line effecttsgo/unstable-api-usage -- allowlisted dev-only Traits config
  layerDecisionModel: OpenRouterDecisionModel.layer({
    model: "google/gemini-2.5-flash",
  }).pipe(Layer.provide(openRouterClient)),
  // oxlint-disable-next-line effecttsgo/unstable-api-usage -- allowlisted dev-only Traits config
  layerLanguageModel: OpenRouterLanguageModel.layer({
    model: "anthropic/claude-haiku-4.5",
  }).pipe(Layer.provide(openRouterClient)),
} satisfies TraitsConfig;
