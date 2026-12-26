import type { D1Database, Vectorize } from "@cloudflare/workers-types";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

import type { MagicLinkMailer } from "#features/auth/api/magic-link-email.server.ts";
import type {
  ArtworkBucket,
  ArtworkImages,
} from "#features/events/api/artwork.server.ts";

export type WorkerEmailBinding = MagicLinkMailer;

export interface ChatDeliveryNamespaceBinding {
  idFromName(name: string): unknown;
  get(id: unknown): {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  };
}

/**
 * Typed Cloudflare Worker bindings and runtime secrets for the BA Eventos web
 * Worker. Mirrors the resources and secret manifest declared in `alchemy.run.ts`.
 */
export interface WorkerBindingsEnv {
  readonly DB?: D1Database | undefined;
  readonly VECTORIZE?: Vectorize | undefined;
  readonly ARTWORK?: ArtworkBucket | undefined;
  readonly IMAGES?: ArtworkImages | undefined;
  readonly EMAIL?: WorkerEmailBinding | undefined;
  readonly CHAT_DELIVERY?: ChatDeliveryNamespaceBinding | undefined;
  readonly CANONICAL_HOST?: string | undefined;
  readonly APP_URL?: string | undefined;
  readonly LOG_LEVEL?: string | undefined;
  readonly DB_READ_ONLY?: string | undefined;
  readonly PUBLIC_CF_BEACON_TOKEN?: string | undefined;
  readonly PUBLIC_POSTHOG_KEY?: string | undefined;
  readonly PUBLIC_POSTHOG_HOST?: string | undefined;
  readonly AUTH_SECRET?: string | undefined;
  readonly GOOGLE_CLIENT_ID?: string | undefined;
  readonly GOOGLE_CLIENT_SECRET?: string | undefined;
  readonly CHAT_DELIVERY_SECRET?: string | undefined;
  readonly DEEPSEEK_API_KEY?: string | undefined;
  readonly OPENAI_API_KEY?: string | undefined;
  readonly ANTHROPIC_API_KEY?: string | undefined;
  readonly AI_API_KEY?: string | undefined;
  readonly VOYAGE_API_KEY?: string | undefined;
  readonly SERPER_API_KEY?: string | undefined;
  readonly TMDB_API_KEY?: string | undefined;
  readonly EXA_API_KEY?: string | undefined;
  readonly GOOGLE_BOOKS_API_KEY?: string | undefined;
  readonly FEEDBACK_ALERT_TO?: string | undefined;
  readonly LANGFUSE_PUBLIC_KEY?: string | undefined;
  readonly LANGFUSE_SECRET_KEY?: string | undefined;
  readonly LANGFUSE_BASE_URL?: string | undefined;
  readonly LANGFUSE_TRACING_ENVIRONMENT?: string | undefined;
  readonly LANGFUSE_RELEASE?: string | undefined;
  readonly RESEND_API_KEY?: string | undefined;
  readonly RESEND_WEBHOOK_SECRET?: string | undefined;
  readonly RESEND_SEGMENT_ES?: string | undefined;
  readonly RESEND_SEGMENT_EN?: string | undefined;
  readonly NEWSLETTER_PUBLISH_TOKEN?: string | undefined;
}

export class BaEventosWorkerEnv extends Context.Service<
  BaEventosWorkerEnv,
  WorkerBindingsEnv
>()("@ba-events/WorkerEnv") {
  static readonly layer = (
    env: WorkerBindingsEnv
  ): Layer.Layer<BaEventosWorkerEnv> => Layer.succeed(BaEventosWorkerEnv, env);
}
