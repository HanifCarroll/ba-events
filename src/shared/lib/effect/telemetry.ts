import { Clock, Context, Effect, Layer } from "effect";

import {
  flushLangfuse,
  type ConciergeTraceContext,
} from "#shared/lib/ai/langfuse.server.ts";
import { logger } from "#shared/lib/logger.ts";

export interface TelemetryEvent {
  readonly level: "debug" | "info" | "warn" | "error";
  readonly message: string;
  readonly meta?: Record<string, unknown> | undefined;
}

export interface TelemetryInterface {
  readonly log: (
    level: TelemetryEvent["level"],
    message: string,
    meta?: Record<string, unknown>
  ) => Effect.Effect<void>;
  readonly flush: Effect.Effect<void>;
  readonly traceContext: (
    ctx: ConciergeTraceContext
  ) => Effect.Effect<ConciergeTraceContext>;
}

export class Telemetry extends Context.Service<Telemetry, TelemetryInterface>()(
  "@baeventos/Telemetry"
) {
  static layer: Layer.Layer<Telemetry> = Layer.succeed(
    Telemetry,
    Telemetry.of({
      log: (level, message, meta) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((timestampMs) =>
            Effect.sync(() => {
              logger[level](message, {
                ...meta,
                timestamp: new Date(timestampMs).toISOString(),
              });
            })
          )
        ),
      flush: Effect.promise(() => flushLangfuse()),
      traceContext: (ctx) => Effect.succeed(ctx),
    })
  );

  static testLayer = (events: TelemetryEvent[] = []): Layer.Layer<Telemetry> =>
    Layer.succeed(
      Telemetry,
      Telemetry.of({
        log: (level, message, meta) =>
          Effect.sync(() => {
            events.push({ level, message, meta });
          }),
        flush: Effect.void,
        traceContext: (ctx) => Effect.succeed(ctx),
      })
    );
}
