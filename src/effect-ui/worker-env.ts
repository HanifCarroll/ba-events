import * as Context from "effect/Context";

export interface WorkerBindingsEnv {
  readonly DB?: unknown;
  readonly AUTH_SECRET?: string | undefined;
  readonly GOOGLE_CLIENT_ID?: string | undefined;
  readonly GOOGLE_CLIENT_SECRET?: string | undefined;
  readonly EMAIL?: unknown;
  readonly IMAGES?: unknown;
  readonly ARTWORK?: unknown;
  readonly VECTORIZE?: unknown;
  readonly DB_READ_ONLY?: string | undefined;
  readonly CANONICAL_HOST?: string | undefined;
  readonly CHAT_DELIVERY?: unknown;
  readonly CHAT_DELIVERY_SECRET?: string | undefined;
  readonly PUBLIC_CF_BEACON_TOKEN?: string | undefined;
  readonly PUBLIC_POSTHOG_KEY?: string | undefined;
  readonly PUBLIC_POSTHOG_HOST?: string | undefined;
  readonly DEEPSEEK_API_KEY?: string | undefined;
  readonly OPENAI_API_KEY?: string | undefined;
}

export class BaEventosWorkerEnv extends Context.Service<
  BaEventosWorkerEnv,
  WorkerBindingsEnv
>()("@ba-events/WorkerEnv") {}
