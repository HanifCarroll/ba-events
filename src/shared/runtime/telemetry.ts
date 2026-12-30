import { Clock, Context, Effect, Layer } from "effect";

import type { ConciergeTraceContext } from "#shared/lib/ai/langfuse.server.ts";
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
      log: Effect.fn("Telemetry.log")(function* (level, message, meta) {
        const timestampMs = yield* Clock.currentTimeMillis;
        logger[level](message, {
          ...meta,
          timestamp: new Date(timestampMs).toISOString(),
        });
      }),
      flush: Effect.promise(() =>
        import("#shared/lib/ai/langfuse.server.ts").then((mod) =>
          mod.flushLangfuse()
        )
      ),
      traceContext: Effect.fn("Telemetry.traceContext")(
        (ctx: ConciergeTraceContext) => Effect.succeed(ctx)
      ),
    })
  );

  static testLayer = (events: TelemetryEvent[] = []): Layer.Layer<Telemetry> =>
    Layer.succeed(
      Telemetry,
      Telemetry.of({
        log: Effect.fn("Telemetry.log")(
          (
            level: TelemetryEvent["level"],
            message: string,
            meta?: Record<string, unknown>
          ) =>
            Effect.sync(() => {
              events.push({ level, message, meta });
            })
        ),
        flush: Effect.void,
        traceContext: Effect.fn("Telemetry.traceContext")(
          (ctx: ConciergeTraceContext) => Effect.succeed(ctx)
        ),
      })
    );
}
