import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import {
  CLOUDFLARE_STAGES,
  JOBS_CRONS,
  TELEGRAM_CRONS,
} from "./src/shared/config/cloudflare-resources.ts";

/**
 * Attach a Cloudflare Worker secret only when the deployment environment
 * explicitly supplies a non-empty value. Omitting unset secrets preserves
 * externally-managed Cloudflare Worker secrets instead of overwriting them
 * with an empty string.
 */
const providedSecrets = <const Names extends ReadonlyArray<string>>(
  names: Names
): Record<string, Config.Config<Redacted.Redacted<string>>> => {
  const entries: Record<string, Config.Config<Redacted.Redacted<string>>> = {};
  for (const name of names) {
    const raw = process.env[name];
    if (typeof raw === "string" && raw.trim().length > 0) {
      entries[name] = Config.Redacted(name);
    }
  }
  return entries;
};

const optionalVar = (name: string): Record<string, string> => {
  const raw = process.env[name];
  return typeof raw === "string" && raw.trim().length > 0
    ? { [name]: raw }
    : {};
};

export const WEB_SECRET_NAMES = [
  "AUTH_SECRET",
  "CHAT_DELIVERY_SECRET",
  "DEEPSEEK_API_KEY",
  "OPENAI_API_KEY",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "ANTHROPIC_API_KEY",
  "AI_API_KEY",
  "VOYAGE_API_KEY",
  "SERPER_API_KEY",
  "TMDB_API_KEY",
  "EXA_API_KEY",
  "GOOGLE_BOOKS_API_KEY",
  "FEEDBACK_ALERT_TO",
  "LANGFUSE_PUBLIC_KEY",
  "LANGFUSE_SECRET_KEY",
  "LANGFUSE_BASE_URL",
  "LANGFUSE_TRACING_ENVIRONMENT",
  "LANGFUSE_RELEASE",
  "RESEND_API_KEY",
  "RESEND_WEBHOOK_SECRET",
  "RESEND_SEGMENT_ES",
  "RESEND_SEGMENT_EN",
  "NEWSLETTER_PUBLISH_TOKEN",
  "DB_READ_ONLY",
] as const;

export const CHAT_DELIVERY_SECRET_NAMES = ["CHAT_DELIVERY_SECRET"] as const;

export const JOBS_SECRET_NAMES = [
  "INTAKE_API_TOKEN",
  "OPENAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "SERPER_API_KEY",
  "EXA_API_KEY",
  "TMDB_API_KEY",
  "GOOGLE_BOOKS_API_KEY",
  "DB_READ_ONLY",
] as const;

export const MCP_SECRET_NAMES = [
  "OPENAI_API_KEY",
  "VOYAGE_API_KEY",
  "FEEDBACK_ALERT_TO",
  "DB_READ_ONLY",
] as const;

export const TELEGRAM_SECRET_NAMES = [
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "TELEGRAM_ID_HASH_SECRET",
  "OPENAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "ANTHROPIC_API_KEY",
  "AI_API_KEY",
  "VOYAGE_API_KEY",
  "SERPER_API_KEY",
  "TMDB_API_KEY",
  "EXA_API_KEY",
  "GOOGLE_BOOKS_API_KEY",
  "DB_READ_ONLY",
] as const;

const stageResourceName = (
  stage: string,
  base: string,
  prodName = base,
  stagingName = `${base}-staging`
): string => {
  if (stage === "production") return prodName;
  if (stage === "staging") return stagingName;
  return `${base}-${stage}`;
};

export default Alchemy.Stack(
  "ba-events",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    const isProduction = stage === "production";
    const isStaging = stage === "staging";
    const adoptExisting = Alchemy.AdoptPolicy.adopt(isProduction || isStaging);
    const knownStage = isProduction
      ? CLOUDFLARE_STAGES.production
      : isStaging
        ? CLOUDFLARE_STAGES.staging
        : undefined;

    // Wrangler applies D1 migrations before Alchemy deploys the Workers.
    const db = yield* Cloudflare.D1.Database("DB", {
      name:
        knownStage?.d1.name ??
        stageResourceName(
          stage,
          "baeventos",
          CLOUDFLARE_STAGES.production.d1.name,
          CLOUDFLARE_STAGES.staging.d1.name
        ),
    }).pipe(adoptExisting);

    const artworkBucket = yield* Cloudflare.R2.Bucket("ARTWORK", {
      name:
        knownStage?.r2.artwork ??
        stageResourceName(stage, CLOUDFLARE_STAGES.production.r2.artwork),
    }).pipe(adoptExisting);

    const intakeEvidenceBucket = yield* Cloudflare.R2.Bucket(
      "INTAKE_EVIDENCE",
      {
        name:
          knownStage?.r2.intakeEvidence ??
          stageResourceName(
            stage,
            CLOUDFLARE_STAGES.production.r2.intakeEvidence
          ),
      }
    ).pipe(adoptExisting);

    const vectorizeIndex = yield* Cloudflare.Vectorize.Index("VECTORIZE", {
      name:
        knownStage?.vectorize.indexName ??
        stageResourceName(
          stage,
          CLOUDFLARE_STAGES.production.vectorize.indexName
        ),
      dimensions: 1536,
      metric: "cosine",
    }).pipe(adoptExisting);

    const browser = Cloudflare.Browser("BROWSER");
    const images = Cloudflare.Images.Images("IMAGES");
    const email = yield* Cloudflare.Email.SendEmail("EMAIL", {
      allowedSenderAddresses: isProduction
        ? ["alerts@baeventos.com", "accounts@baeventos.com"]
        : ["accounts@baeventos.com"],
    });

    const mcpRateLimit = Cloudflare.RateLimit("MCP_RATE_LIMIT", {
      namespaceId:
        knownStage?.rateLimits.mcpNamespaceId ??
        CLOUDFLARE_STAGES.staging.rateLimits.mcpNamespaceId,
      simple: { limit: 10, period: 60 },
    });

    const webWorkerName =
      knownStage?.workers.web ??
      stageResourceName(stage, CLOUDFLARE_STAGES.production.workers.web);
    const chatDeliveryWorkerName =
      knownStage?.workers.chatDelivery ??
      stageResourceName(
        stage,
        CLOUDFLARE_STAGES.production.workers.chatDelivery
      );

    const observability = {
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: true },
      traces: { enabled: true, headSamplingRate: 1 },
    };

    const webRoutes = isProduction
      ? [
          { pattern: "baeventos.com/*", zoneName: "baeventos.com" },
          { pattern: "www.baeventos.com/*", zoneName: "baeventos.com" },
          { pattern: "salidasba.com/*", zoneName: "salidasba.com" },
          { pattern: "www.salidasba.com/*", zoneName: "salidasba.com" },
          { pattern: "baeventos.app/*", zoneName: "baeventos.app" },
          { pattern: "www.baeventos.app/*", zoneName: "baeventos.app" },
        ]
      : undefined;

    const web = yield* Cloudflare.Website.EffectUI("Web", {
      name: webWorkerName,
      compatibility: {
        date: CLOUDFLARE_STAGES.production.compatibilityDate,
        flags: [
          "nodejs_compat",
          "nodejs_compat_populate_process_env",
          "enable_request_signal",
        ],
      },
      workersDev: { enabled: true, previewsEnabled: false },
      observability,
      ...(webRoutes !== undefined ? { routes: webRoutes } : {}),
      env: {
        DB: db,
        VECTORIZE: vectorizeIndex,
        ARTWORK: artworkBucket,
        IMAGES: images,
        EMAIL: email,
        CHAT_DELIVERY: Cloudflare.DurableObject("CHAT_DELIVERY", {
          className: "ChatDelivery",
          scriptName: chatDeliveryWorkerName,
        }),
        CANONICAL_HOST: knownStage?.canonicalHost ?? "",
        ...(isProduction
          ? {
              ...optionalVar("PUBLIC_POSTHOG_KEY"),
              ...optionalVar("PUBLIC_POSTHOG_HOST"),
              ...optionalVar("PUBLIC_CF_BEACON_TOKEN"),
            }
          : {
              PUBLIC_POSTHOG_KEY: "",
              PUBLIC_POSTHOG_HOST: "",
              PUBLIC_CF_BEACON_TOKEN: "",
            }),
        ...providedSecrets(WEB_SECRET_NAMES),
      },
    }).pipe(adoptExisting);

    const chatDelivery = yield* Cloudflare.Worker("ChatDeliveryWorker", {
      name: chatDeliveryWorkerName,
      main: "src/chat-delivery-worker/worker.ts",
      compatibility: {
        date: "2026-10-01",
        flags: ["nodejs_compat"],
      },
      workersDev: { enabled: false, previewsEnabled: false },
      observability,
      env: {
        CHAT_EXECUTION: web,
        CHAT_DELIVERY: Cloudflare.DurableObject("CHAT_DELIVERY", {
          className: "ChatDelivery",
          storage: "sqlite",
        }),
        CHAT_RESPONSE_WORKFLOW: Cloudflare.Workflow("CHAT_RESPONSE_WORKFLOW", {
          workflowName:
            knownStage?.workflows.chatResponse ??
            stageResourceName(
              stage,
              CLOUDFLARE_STAGES.production.workflows.chatResponse
            ),
          className: "ChatResponseWorkflow",
        }),
        ...providedSecrets(CHAT_DELIVERY_SECRET_NAMES),
        ...(isProduction
          ? { CHAT_EXPERIMENTAL_EARLY_GENERATION: "immediate" }
          : {}),
      },
    }).pipe(adoptExisting);

    const jobs = yield* Cloudflare.Worker("JobsWorker", {
      name:
        knownStage?.workers.jobs ??
        stageResourceName(stage, CLOUDFLARE_STAGES.production.workers.jobs),
      main: "src/jobs-worker/index.ts",
      compatibility: {
        date: "2026-09-01",
        flags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
      },
      workersDev: { enabled: isProduction, previewsEnabled: false },
      limits: { cpuMs: 300000, subrequests: 50000 },
      crons: isProduction
        ? [...JOBS_CRONS.production]
        : [...JOBS_CRONS.staging],
      observability: {
        logs: { enabled: true, headSamplingRate: 1, invocationLogs: true },
      },
      env: {
        DB: db,
        VECTORIZE: vectorizeIndex,
        INTAKE_EVIDENCE: intakeEvidenceBucket,
        INTAKE_ARTWORK: artworkBucket,
        BROWSER: browser,
        DAILY_SCRAPE: Cloudflare.Workflow("DAILY_SCRAPE", {
          workflowName:
            knownStage?.workflows.dailyScrape ??
            stageResourceName(
              stage,
              CLOUDFLARE_STAGES.production.workflows.dailyScrape
            ),
          className: "DailyScrapeWorkflow",
        }),
        GUEST_RETENTION: Cloudflare.Workflow("GUEST_RETENTION", {
          workflowName:
            knownStage?.workflows.guestRetention ??
            stageResourceName(
              stage,
              CLOUDFLARE_STAGES.production.workflows.guestRetention
            ),
          className: "GuestRetentionWorkflow",
        }),
        ENRICHMENT_CATCHUP: Cloudflare.Workflow("ENRICHMENT_CATCHUP", {
          workflowName:
            knownStage?.workflows.enrichmentCatchup ??
            stageResourceName(
              stage,
              CLOUDFLARE_STAGES.production.workflows.enrichmentCatchup
            ),
          className: "EnrichmentCatchupWorkflow",
        }),
        SOURCE_CHECK: Cloudflare.Workflow("SOURCE_CHECK", {
          workflowName:
            knownStage?.workflows.sourceCheck ??
            stageResourceName(
              stage,
              CLOUDFLARE_STAGES.production.workflows.sourceCheck
            ),
          className: "SourceCheckWorkflow",
        }),
        CATALOG_TASK: Cloudflare.Workflow("CATALOG_TASK", {
          workflowName:
            knownStage?.workflows.catalogTask ??
            stageResourceName(
              stage,
              CLOUDFLARE_STAGES.production.workflows.catalogTask
            ),
          className: "CatalogTaskWorkflow",
        }),
        ...providedSecrets(JOBS_SECRET_NAMES),
      },
    }).pipe(adoptExisting);

    const mcp = yield* Cloudflare.Worker("McpWorker", {
      name:
        knownStage?.workers.mcp ??
        stageResourceName(stage, CLOUDFLARE_STAGES.production.workers.mcp),
      main: "src/mcp-worker/index.ts",
      compatibility: {
        date: "2026-08-26",
        flags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
      },
      ...(isProduction
        ? {
            domain: { name: "mcp.baeventos.com", zoneName: "baeventos.com" },
          }
        : {}),
      workersDev: { enabled: true, previewsEnabled: false },
      observability,
      env: {
        DB: db,
        VECTORIZE: vectorizeIndex,
        MCP_RATE_LIMIT: mcpRateLimit,
        ...providedSecrets(MCP_SECRET_NAMES),
      },
    }).pipe(adoptExisting);

    const telegram = yield* Cloudflare.Worker("TelegramWorker", {
      name:
        knownStage?.workers.telegram ??
        stageResourceName(stage, CLOUDFLARE_STAGES.production.workers.telegram),
      main: "src/telegram-worker/index.ts",
      compatibility: {
        date: CLOUDFLARE_STAGES.production.compatibilityDate,
        flags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
      },
      workersDev: { enabled: true, previewsEnabled: false },
      crons: isProduction
        ? [...TELEGRAM_CRONS.production]
        : [...TELEGRAM_CRONS.staging],
      observability,
      env: {
        DB: db,
        VECTORIZE: vectorizeIndex,
        TELEGRAM_INBOX: Cloudflare.DurableObject("TELEGRAM_INBOX", {
          className: "TelegramInbox",
          storage: "sqlite",
        }),
        ...providedSecrets(TELEGRAM_SECRET_NAMES),
      },
    }).pipe(adoptExisting);

    return {
      stage,
      webUrl: web.url,
      chatDeliveryWorker: chatDelivery.workerName,
      jobsWorker: jobs.workerName,
      mcpUrl: mcp.url,
      telegramUrl: telegram.url,
    };
  })
);
