export const CLOUDFLARE_ACCOUNT_ID = "38d9d25d890a220fb7cf6dd92f8a322a";
export const PLACEHOLDER_D1_ID = "REPLACE_WITH_BAEVENTOS_PRODUCTION_D1_ID";

export const JOBS_CRONS = {
  production: [
    "0 9 * * *",
    "0 10 * * *",
    "0 13 * * *",
    "0 * * * *",
    "0 6 * * *",
  ],
  staging: ["0 * * * *", "0 6 * * *"],
} as const;

export const TELEGRAM_CRONS = {
  production: ["0 * * * *", "30 10 * * *"],
  staging: [] as readonly string[],
} as const;

export interface CloudflareStageResources {
  readonly stage: "production" | "staging";
  readonly accountId: string;
  readonly compatibilityDate: string;
  readonly canonicalHost: string;
  readonly d1: {
    readonly binding: "DB";
    readonly name: string;
    readonly id: string;
    readonly migrationsDir: string;
  };
  readonly vectorize: {
    readonly binding: "VECTORIZE";
    readonly indexName: string;
  };
  readonly r2: {
    readonly artwork: string;
    readonly intakeEvidence: string;
  };
  readonly rateLimits: {
    readonly mcpNamespaceId: string;
  };
  readonly workers: {
    readonly web: string;
    readonly chatDelivery: string;
    readonly jobs: string;
    readonly mcp: string;
    readonly telegram: string;
  };
  readonly workflows: {
    readonly chatResponse: string;
    readonly dailyScrape: string;
    readonly guestRetention: string;
    readonly enrichmentCatchup: string;
    readonly sourceCheck: string;
    readonly catalogTask: string;
  };
}

export const CLOUDFLARE_STAGES: Readonly<{
  production: CloudflareStageResources;
  staging: CloudflareStageResources;
}> = {
  production: {
    stage: "production",
    accountId: CLOUDFLARE_ACCOUNT_ID,
    compatibilityDate: "2026-08-25",
    canonicalHost: "baeventos.com",
    d1: {
      binding: "DB",
      name: "baeventos-production",
      id: "bda62412-f0b7-40f1-b12a-1fe2aa4c787f",
      migrationsDir: "migrations",
    },
    vectorize: {
      binding: "VECTORIZE",
      indexName: "baeventos-events",
    },
    r2: {
      artwork: "baeventos-artwork",
      intakeEvidence: "baeventos-intake-evidence",
    },
    rateLimits: {
      mcpNamespaceId: "26082602",
    },
    workers: {
      web: "baeventos",
      chatDelivery: "baeventos-chat-delivery",
      jobs: "baeventos-jobs",
      mcp: "baeventos-mcp",
      telegram: "baeventos-telegram",
    },
    workflows: {
      chatResponse: "baeventos-chat-response",
      dailyScrape: "baeventos-daily-scrape",
      guestRetention: "baeventos-guest-retention",
      enrichmentCatchup: "baeventos-enrichment-catchup",
      sourceCheck: "baeventos-source-check",
      catalogTask: "baeventos-catalog-task",
    },
  },
  staging: {
    stage: "staging",
    accountId: CLOUDFLARE_ACCOUNT_ID,
    compatibilityDate: "2026-08-25",
    canonicalHost: "baeventos-staging.paseaban-decorosa0m.workers.dev",
    d1: {
      binding: "DB",
      name: "baeventos-staging",
      id: "136c27ff-1093-4519-825a-7ec4e17b1ff7",
      migrationsDir: "migrations",
    },
    vectorize: {
      binding: "VECTORIZE",
      indexName: "baeventos-events-staging",
    },
    r2: {
      artwork: "baeventos-artwork-staging",
      intakeEvidence: "baeventos-intake-evidence-staging",
    },
    rateLimits: {
      mcpNamespaceId: "26111603",
    },
    workers: {
      web: "baeventos-staging",
      chatDelivery: "baeventos-chat-delivery-staging",
      jobs: "baeventos-jobs-staging",
      mcp: "baeventos-mcp-staging",
      telegram: "baeventos-telegram-staging",
    },
    workflows: {
      chatResponse: "baeventos-chat-response-staging",
      dailyScrape: "baeventos-daily-scrape-staging",
      guestRetention: "baeventos-guest-retention-staging",
      enrichmentCatchup: "baeventos-enrichment-catchup-staging",
      sourceCheck: "baeventos-source-check-staging",
      catalogTask: "baeventos-catalog-task-staging",
    },
  },
};

export function stageResources(stage: "production" | "staging") {
  return CLOUDFLARE_STAGES[stage];
}
