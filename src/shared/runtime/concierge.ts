import { Context, Effect, Layer, Schema } from "effect";

import {
  CHAT_THINKING,
  NO_THINKING,
  textModelForRequest,
  embeddingModel,
} from "#shared/lib/ai/providers.ts";
import { readAppConfig } from "#shared/lib/effect/config.ts";

export class ConciergeModelError extends Schema.TaggedError<
  ConciergeModelError,
  { readonly brand: unique symbol }
>()("ConciergeModelError", {
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface ConciergeModelInterface {
  readonly textModelForRequest: (
    requestId: string
  ) => ReturnType<typeof textModelForRequest>;
  readonly embeddingModel: typeof embeddingModel;
  readonly thinkingOptions: typeof CHAT_THINKING;
  readonly noThinkingOptions: typeof NO_THINKING;
  readonly hasApiKey: Effect.Effect<boolean>;
}

export class ConciergeModel extends Context.Service<
  ConciergeModel,
  ConciergeModelInterface
>()("@baeventos/ConciergeModel") {
  static layer = (env?: {
    AI_API_KEY?: string;
    DEEPSEEK_API_KEY?: string;
    ANTHROPIC_API_KEY?: string;
  }): Layer.Layer<ConciergeModel> =>
    Layer.succeed(
      ConciergeModel,
      ConciergeModel.of({
        textModelForRequest,
        embeddingModel,
        thinkingOptions: CHAT_THINKING,
        noThinkingOptions: NO_THINKING,
        hasApiKey: Effect.sync(() => {
          const cfg = readAppConfig(env as Record<string, unknown> | undefined);
          return Boolean(
            cfg.aiApiKey ?? cfg.deepseekApiKey ?? cfg.anthropicApiKey
          );
        }),
      })
    );

  static testLayer = (
    overrides?: Partial<ConciergeModelInterface>
  ): Layer.Layer<ConciergeModel> =>
    Layer.succeed(
      ConciergeModel,
      ConciergeModel.of({
        textModelForRequest,
        embeddingModel,
        thinkingOptions: CHAT_THINKING,
        noThinkingOptions: NO_THINKING,
        hasApiKey: Effect.succeed(false),
        ...overrides,
      })
    );
}
