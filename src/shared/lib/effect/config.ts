/**
 * Schema-validated Effect `Config` layer for BA Eventos runtime environment
 * variables and secrets.
 *
 * Replaces ad-hoc `process.env[...]` reads across server runtime modules with
 * typed, validated configuration sourced from Worker env bindings (falling back
 * to `process.env` in CLI/test contexts).
 */
import { Config, ConfigProvider, Context, Effect, Layer, Schema } from "effect";

export const LogLevelSchema = Schema.Literals([
  "debug",
  "info",
  "warn",
  "error",
]);
export type AppLogLevel = typeof LogLevelSchema.Type;

export interface AppConfigValues {
  readonly appUrl: string;
  readonly logLevel: AppLogLevel;
  readonly dbReadOnly: boolean;
  readonly canonicalHost: string | undefined;
  readonly aiApiKey: string | undefined;
  readonly deepseekApiKey: string | undefined;
  readonly openaiApiKey: string | undefined;
  readonly anthropicApiKey: string | undefined;
  readonly aiModel: string | undefined;
  readonly aiBaseUrl: string | undefined;
  readonly deepseekFlashCanaryPercent: number;
  readonly voyageApiKey: string | undefined;
  readonly voyageRerankModel: string | undefined;
  readonly serperApiKey: string | undefined;
  readonly tmdbApiKey: string | undefined;
  readonly exaApiKey: string | undefined;
  readonly googleBooksApiKey: string | undefined;
  readonly backgroundEnrichmentEnabled: boolean;
  readonly backgroundEnrichmentMaxPerRun: number | undefined;
  readonly backgroundEnrichmentModel: string | undefined;
  readonly langfusePublicKey: string | undefined;
  readonly langfuseSecretKey: string | undefined;
  readonly langfuseBaseUrl: string;
  readonly langfuseTracingEnabled: boolean;
  readonly langfuseTracingEnvironment: string;
  readonly langfuseRelease: string | undefined;
  readonly feedbackAlertTo: string | undefined;
  readonly chatDebugTelemetry: boolean;
  readonly scraperApiKey: string | undefined;
  readonly apifyApiToken: string | undefined;
  readonly publicCfBeaconToken: string | undefined;
  readonly publicPosthogKey: string | undefined;
  readonly publicPosthogHost: string | undefined;
}

const nonEmpty = (raw: string | undefined): string | undefined => {
  const trimmed = raw?.trim();
  return trimmed || undefined;
};

const parseBool = (raw: string | undefined, fallback: boolean): boolean => {
  const v = raw?.trim().toLowerCase();
  if (!v) return fallback;
  if (v === "1" || v === "true" || v === "yes") return true;
  if (v === "0" || v === "false" || v === "no") return false;
  return fallback;
};

const parsePositiveInt = (raw: string | undefined): number | undefined => {
  if (!raw?.trim()) return undefined;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

const optionalString = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map((opt) => (opt._tag === "Some" ? nonEmpty(opt.value) : undefined))
  );

export const AppConfigDefinition: Config.Config<AppConfigValues> = Config.all({
  appUrl: optionalString("APP_URL").pipe(
    Config.map((v) => v ?? "https://baeventos.com")
  ),
  logLevel: optionalString("LOG_LEVEL").pipe(
    Config.map((v): AppLogLevel => {
      const normalized = v?.toLowerCase();
      if (
        normalized === "debug" ||
        normalized === "info" ||
        normalized === "warn" ||
        normalized === "error"
      ) {
        return normalized;
      }
      return "info";
    })
  ),
  dbReadOnly: optionalString("DB_READ_ONLY").pipe(
    Config.map((v) => parseBool(v, false))
  ),
  canonicalHost: optionalString("CANONICAL_HOST"),
  aiApiKey: optionalString("AI_API_KEY"),
  deepseekApiKey: optionalString("DEEPSEEK_API_KEY"),
  openaiApiKey: optionalString("OPENAI_API_KEY"),
  anthropicApiKey: optionalString("ANTHROPIC_API_KEY"),
  aiModel: optionalString("AI_MODEL"),
  aiBaseUrl: optionalString("AI_BASE_URL"),
  deepseekFlashCanaryPercent: optionalString(
    "DEEPSEEK_FLASH_CANARY_PERCENT"
  ).pipe(
    Config.map((v) => {
      const n = Number(v ?? 0);
      return Number.isFinite(n) ? n : 0;
    })
  ),
  voyageApiKey: optionalString("VOYAGE_API_KEY"),
  voyageRerankModel: optionalString("VOYAGE_RERANK_MODEL"),
  serperApiKey: optionalString("SERPER_API_KEY"),
  tmdbApiKey: optionalString("TMDB_API_KEY"),
  exaApiKey: optionalString("EXA_API_KEY"),
  googleBooksApiKey: optionalString("GOOGLE_BOOKS_API_KEY"),
  backgroundEnrichmentEnabled: optionalString(
    "BACKGROUND_ENRICHMENT_ENABLED"
  ).pipe(Config.map((v) => parseBool(v, true))),
  backgroundEnrichmentMaxPerRun: optionalString(
    "BACKGROUND_ENRICHMENT_MAX_PER_RUN"
  ).pipe(Config.map(parsePositiveInt)),
  backgroundEnrichmentModel: optionalString("BACKGROUND_ENRICHMENT_MODEL"),
  langfusePublicKey: optionalString("LANGFUSE_PUBLIC_KEY"),
  langfuseSecretKey: optionalString("LANGFUSE_SECRET_KEY"),
  langfuseBaseUrl: optionalString("LANGFUSE_BASE_URL").pipe(
    Config.map((v) => v ?? "https://us.cloud.langfuse.com")
  ),
  langfuseTracingEnabled: optionalString("LANGFUSE_TRACING_ENABLED").pipe(
    Config.map((v) => v !== "false")
  ),
  langfuseTracingEnvironment: optionalString(
    "LANGFUSE_TRACING_ENVIRONMENT"
  ).pipe(Config.map((v) => v ?? "development")),
  langfuseRelease: optionalString("LANGFUSE_RELEASE"),
  feedbackAlertTo: optionalString("FEEDBACK_ALERT_TO"),
  chatDebugTelemetry: optionalString("CHAT_DEBUG_TELEMETRY").pipe(
    Config.map((v) => parseBool(v, false))
  ),
  scraperApiKey: optionalString("SCRAPER_API_KEY"),
  apifyApiToken: optionalString("APIFY_API_TOKEN"),
  publicCfBeaconToken: optionalString("PUBLIC_CF_BEACON_TOKEN"),
  publicPosthogKey: optionalString("PUBLIC_POSTHOG_KEY"),
  publicPosthogHost: optionalString("PUBLIC_POSTHOG_HOST"),
});

function collectEnvMap(
  overrideEnv?: Readonly<Record<string, unknown>>
): Record<string, string> {
  const merged: Record<string, string> = {};
  if (typeof process !== "undefined" && process.env) {
    for (const [key, value] of Object.entries(process.env)) {
      if (typeof value === "string") merged[key] = value;
    }
  }
  if (overrideEnv) {
    for (const [key, value] of Object.entries(overrideEnv)) {
      if (typeof value === "string") merged[key] = value;
    }
  }
  return merged;
}

export function makeAppConfigProvider(
  overrideEnv?: Readonly<Record<string, unknown>>
): ConfigProvider.ConfigProvider {
  return ConfigProvider.fromUnknown(collectEnvMap(overrideEnv));
}

/**
 * Synchronous validated config reader backed by the same parsing rules as
 * `AppConfigDefinition`, for call sites outside an Effect fiber.
 */
export function readAppConfig(
  overrideEnv?: Readonly<Record<string, unknown>>
): AppConfigValues {
  const raw = collectEnvMap(overrideEnv);
  const logLevelRaw = nonEmpty(raw.LOG_LEVEL)?.toLowerCase();
  const logLevel: AppLogLevel =
    logLevelRaw === "debug" ||
    logLevelRaw === "info" ||
    logLevelRaw === "warn" ||
    logLevelRaw === "error"
      ? logLevelRaw
      : "info";

  return {
    appUrl: nonEmpty(raw.APP_URL) ?? "https://baeventos.com",
    logLevel,
    dbReadOnly: parseBool(raw.DB_READ_ONLY, false),
    canonicalHost: nonEmpty(raw.CANONICAL_HOST),
    aiApiKey: nonEmpty(raw.AI_API_KEY),
    deepseekApiKey: nonEmpty(raw.DEEPSEEK_API_KEY),
    openaiApiKey: nonEmpty(raw.OPENAI_API_KEY),
    anthropicApiKey: nonEmpty(raw.ANTHROPIC_API_KEY),
    aiModel: nonEmpty(raw.AI_MODEL),
    aiBaseUrl: nonEmpty(raw.AI_BASE_URL),
    deepseekFlashCanaryPercent: Number.isFinite(
      Number(raw.DEEPSEEK_FLASH_CANARY_PERCENT ?? 0)
    )
      ? Number(raw.DEEPSEEK_FLASH_CANARY_PERCENT ?? 0)
      : 0,
    voyageApiKey: nonEmpty(raw.VOYAGE_API_KEY),
    voyageRerankModel: nonEmpty(raw.VOYAGE_RERANK_MODEL),
    serperApiKey: nonEmpty(raw.SERPER_API_KEY),
    tmdbApiKey: nonEmpty(raw.TMDB_API_KEY),
    exaApiKey: nonEmpty(raw.EXA_API_KEY),
    googleBooksApiKey: nonEmpty(raw.GOOGLE_BOOKS_API_KEY),
    backgroundEnrichmentEnabled: parseBool(
      raw.BACKGROUND_ENRICHMENT_ENABLED,
      true
    ),
    backgroundEnrichmentMaxPerRun: parsePositiveInt(
      raw.BACKGROUND_ENRICHMENT_MAX_PER_RUN
    ),
    backgroundEnrichmentModel: nonEmpty(raw.BACKGROUND_ENRICHMENT_MODEL),
    langfusePublicKey: nonEmpty(raw.LANGFUSE_PUBLIC_KEY),
    langfuseSecretKey: nonEmpty(raw.LANGFUSE_SECRET_KEY),
    langfuseBaseUrl:
      nonEmpty(raw.LANGFUSE_BASE_URL) ?? "https://us.cloud.langfuse.com",
    langfuseTracingEnabled: nonEmpty(raw.LANGFUSE_TRACING_ENABLED) !== "false",
    langfuseTracingEnvironment:
      nonEmpty(raw.LANGFUSE_TRACING_ENVIRONMENT) ?? "development",
    langfuseRelease: nonEmpty(raw.LANGFUSE_RELEASE),
    feedbackAlertTo: nonEmpty(raw.FEEDBACK_ALERT_TO),
    chatDebugTelemetry: parseBool(raw.CHAT_DEBUG_TELEMETRY, false),
    scraperApiKey: nonEmpty(raw.SCRAPER_API_KEY),
    apifyApiToken: nonEmpty(raw.APIFY_API_TOKEN),
    publicCfBeaconToken: nonEmpty(raw.PUBLIC_CF_BEACON_TOKEN),
    publicPosthogKey: nonEmpty(raw.PUBLIC_POSTHOG_KEY),
    publicPosthogHost: nonEmpty(raw.PUBLIC_POSTHOG_HOST),
  };
}

/** Read a single typed string env key through the unified config helper. */
export function readEnvString(
  key: string,
  overrideEnv?: Readonly<Record<string, unknown>>
): string | undefined {
  const fromOverride = overrideEnv?.[key];
  if (typeof fromOverride === "string") return nonEmpty(fromOverride);
  if (
    typeof process !== "undefined" &&
    typeof process.env?.[key] === "string"
  ) {
    return nonEmpty(process.env[key]);
  }
  return undefined;
}

export class AppConfig extends Context.Service<AppConfig, AppConfigValues>()(
  "@baeventos/AppConfig"
) {
  static readonly layer = (
    overrideEnv?: Readonly<Record<string, unknown>>
  ): Layer.Layer<AppConfig> =>
    Layer.effect(
      AppConfig,
      AppConfigDefinition.parse(makeAppConfigProvider(overrideEnv)).pipe(
        Effect.orDie
      )
    );
}
