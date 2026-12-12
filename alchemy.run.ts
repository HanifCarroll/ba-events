import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

const secret = (name: string) =>
  Config.Redacted(name).pipe(Config.withDefault(Redacted.make("")));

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
    const adoptProduction = Alchemy.AdoptPolicy.adopt(isProduction);

    const db = yield* Cloudflare.D1.Database("DB", {
      name: stageResourceName(
        stage,
        "baeventos",
        "baeventos-production",
        "baeventos-staging"
      ),
      migrations: "./migrations",
    }).pipe(adoptProduction);

    const artworkBucket = yield* Cloudflare.R2.Bucket("ARTWORK", {
      name: stageResourceName(stage, "baeventos-artwork"),
    }).pipe(adoptProduction);

    const intakeEvidenceBucket = yield* Cloudflare.R2.Bucket(
      "INTAKE_EVIDENCE",
      {
        name: stageResourceName(stage, "baeventos-intake-evidence"),
      }
    ).pipe(adoptProduction);

    const vectorizeIndex = yield* Cloudflare.Vectorize.Index("VECTORIZE", {
      name: stageResourceName(stage, "baeventos-events"),
      dimensions: 1536,
      metric: "cosine",
    }).pipe(adoptProduction);

    const browser = Cloudflare.Browser("BROWSER");
    const images = Cloudflare.Images.Images("IMAGES");
    const email = yield* Cloudflare.Email.SendEmail("EMAIL", {
      allowedSenderAddresses: isProduction
        ? ["alerts@baeventos.com", "accounts@baeventos.com"]
        : ["accounts@baeventos.com"],
    });

    const mcpRateLimit = Cloudflare.RateLimit("MCP_RATE_LIMIT", {
      namespaceId: isProduction ? "26082602" : "26111603",
      simple: { limit: 10, period: 60 },
    });

    const webWorkerName = stageResourceName(stage, "baeventos");
    const chatDeliveryWorkerName = stageResourceName(
      stage,
      "baeventos-chat-delivery"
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
        date: "2026-08-25",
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
        CANONICAL_HOST: isProduction
          ? "baeventos.com"
          : isStaging
            ? "baeventos-staging.paseaban-decorosa0m.workers.dev"
            : "",
        PUBLIC_POSTHOG_KEY: isProduction
          ? (process.env.PUBLIC_POSTHOG_KEY ?? "")
          : "",
        PUBLIC_POSTHOG_HOST: isProduction
          ? (process.env.PUBLIC_POSTHOG_HOST ?? "")
          : "",
        PUBLIC_CF_BEACON_TOKEN: isProduction
          ? (process.env.PUBLIC_CF_BEACON_TOKEN ?? "")
          : "",
        AUTH_SECRET: secret("AUTH_SECRET"),
        CHAT_DELIVERY_SECRET: secret("CHAT_DELIVERY_SECRET"),
        DEEPSEEK_API_KEY: secret("DEEPSEEK_API_KEY"),
        OPENAI_API_KEY: secret("OPENAI_API_KEY"),
        GOOGLE_CLIENT_ID: secret("GOOGLE_CLIENT_ID"),
        GOOGLE_CLIENT_SECRET: secret("GOOGLE_CLIENT_SECRET"),
        ANTHROPIC_API_KEY: secret("ANTHROPIC_API_KEY"),
        AI_API_KEY: secret("AI_API_KEY"),
        VOYAGE_API_KEY: secret("VOYAGE_API_KEY"),
        FEEDBACK_ALERT_TO: secret("FEEDBACK_ALERT_TO"),
        LANGFUSE_PUBLIC_KEY: secret("LANGFUSE_PUBLIC_KEY"),
        LANGFUSE_SECRET_KEY: secret("LANGFUSE_SECRET_KEY"),
        LANGFUSE_BASE_URL: secret("LANGFUSE_BASE_URL"),
        DB_READ_ONLY: secret("DB_READ_ONLY"),
      },
    }).pipe(adoptProduction);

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
          workflowName: stageResourceName(stage, "baeventos-chat-response"),
          className: "ChatResponseWorkflow",
        }),
        CHAT_DELIVERY_SECRET: secret("CHAT_DELIVERY_SECRET"),
        ...(isProduction
          ? { CHAT_EXPERIMENTAL_EARLY_GENERATION: "immediate" }
          : {}),
      },
    }).pipe(adoptProduction);

    const jobs = yield* Cloudflare.Worker("JobsWorker", {
      name: stageResourceName(stage, "baeventos-jobs"),
      main: "src/jobs-worker/index.ts",
      compatibility: {
        date: "2026-09-01",
        flags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
      },
      workersDev: { enabled: isProduction, previewsEnabled: false },
      limits: { cpuMs: 300000, subrequests: 50000 },
      crons: isProduction
        ? ["0 9 * * *", "0 10 * * *", "0 13 * * *", "0 * * * *", "0 6 * * *"]
        : ["0 * * * *", "0 6 * * *"],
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
          workflowName: stageResourceName(stage, "baeventos-daily-scrape"),
          className: "DailyScrapeWorkflow",
        }),
        GUEST_RETENTION: Cloudflare.Workflow("GUEST_RETENTION", {
          workflowName: stageResourceName(stage, "baeventos-guest-retention"),
          className: "GuestRetentionWorkflow",
        }),
        ENRICHMENT_CATCHUP: Cloudflare.Workflow("ENRICHMENT_CATCHUP", {
          workflowName: stageResourceName(
            stage,
            "baeventos-enrichment-catchup"
          ),
          className: "EnrichmentCatchupWorkflow",
        }),
        SOURCE_CHECK: Cloudflare.Workflow("SOURCE_CHECK", {
          workflowName: stageResourceName(stage, "baeventos-source-check"),
          className: "SourceCheckWorkflow",
        }),
        CATALOG_TASK: Cloudflare.Workflow("CATALOG_TASK", {
          workflowName: stageResourceName(stage, "baeventos-catalog-task"),
          className: "CatalogTaskWorkflow",
        }),
        INTAKE_API_TOKEN: secret("INTAKE_API_TOKEN"),
        OPENAI_API_KEY: secret("OPENAI_API_KEY"),
        DEEPSEEK_API_KEY: secret("DEEPSEEK_API_KEY"),
        SERPER_API_KEY: secret("SERPER_API_KEY"),
        EXA_API_KEY: secret("EXA_API_KEY"),
        TMDB_API_KEY: secret("TMDB_API_KEY"),
        GOOGLE_BOOKS_API_KEY: secret("GOOGLE_BOOKS_API_KEY"),
        DB_READ_ONLY: secret("DB_READ_ONLY"),
      },
    }).pipe(adoptProduction);

    const mcp = yield* Cloudflare.Worker("McpWorker", {
      name: stageResourceName(stage, "baeventos-mcp"),
      main: "src/mcp-worker/index.ts",
      compatibility: {
        date: "2026-08-26",
        flags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
      },
      workersDev: { enabled: true, previewsEnabled: false },
      observability,
      env: {
        DB: db,
        VECTORIZE: vectorizeIndex,
        MCP_RATE_LIMIT: mcpRateLimit,
        OPENAI_API_KEY: secret("OPENAI_API_KEY"),
        VOYAGE_API_KEY: secret("VOYAGE_API_KEY"),
      },
    }).pipe(adoptProduction);

    const telegram = yield* Cloudflare.Worker("TelegramWorker", {
      name: stageResourceName(stage, "baeventos-telegram"),
      main: "src/telegram-worker/index.ts",
      compatibility: {
        date: "2026-08-25",
        flags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
      },
      workersDev: { enabled: true, previewsEnabled: false },
      crons: isProduction ? ["0 * * * *", "30 10 * * *"] : [],
      observability,
      env: {
        DB: db,
        VECTORIZE: vectorizeIndex,
        TELEGRAM_INBOX: Cloudflare.DurableObject("TELEGRAM_INBOX", {
          className: "TelegramInbox",
          storage: "sqlite",
        }),
        TELEGRAM_BOT_TOKEN: secret("TELEGRAM_BOT_TOKEN"),
        TELEGRAM_WEBHOOK_SECRET: secret("TELEGRAM_WEBHOOK_SECRET"),
        TELEGRAM_ID_HASH_SECRET: secret("TELEGRAM_ID_HASH_SECRET"),
        OPENAI_API_KEY: secret("OPENAI_API_KEY"),
        DEEPSEEK_API_KEY: secret("DEEPSEEK_API_KEY"),
        DB_READ_ONLY: secret("DB_READ_ONLY"),
      },
    }).pipe(adoptProduction);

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
