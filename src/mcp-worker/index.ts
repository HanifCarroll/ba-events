import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { Data, Effect } from "effect";

import {
  boundedRead,
  ReadTimeoutError,
} from "#features/chat/api/agent/bounded-read.ts";
import { isDisplayableStatus } from "#features/chat/api/agent/follow-up.ts";
import { searchEventsTool } from "#features/chat/api/tools/search-events.ts";
import { getDisplayableEventById } from "#shared/lib/db/client.server.ts";
import { isReadOnly } from "#shared/lib/db/read-only.ts";
import {
  currentRequestD1,
  withRequestBindings,
} from "#shared/lib/db/request-bindings.server.ts";
import {
  makeRequestLayer,
  type WorkerEnvLike,
} from "#shared/lib/effect/worker-runtime.ts";
import {
  feedbackAlertConfig,
  sendFeedbackAlert,
} from "#shared/lib/feedback/alert.server.ts";
import type { PublicEventRecord } from "#shared/lib/types.ts";

import {
  buildEventNextActions,
  buildSearchNextActions,
  CatalogTimeoutError,
  CatalogUnavailableError,
  EventNotFoundError,
  FeedbackUnavailableError,
  formatMcpFeedbackMessage,
  PUBLIC_MCP_SERVER_NAME,
  PUBLIC_MCP_SERVER_VERSION,
  PUBLIC_MCP_TOOL_BY_NAME,
  publicFeedbackInputToolSchema,
  publicFeedbackOutputToolSchema,
  publicGetEventInputToolSchema,
  publicOutput,
  publicOutputFromMapped,
  publicOutputToolSchema,
  publicSearchInputToolSchema,
  toPublicEvent,
  type PublicFeedbackInput,
  type PublicFeedbackOutput,
  type PublicSearchInput,
} from "./public.ts";

class McpWorkerError extends Data.TaggedError("McpWorkerError")<{
  readonly cause: unknown;
}> {}

const MAX_REQUEST_BYTES = 64 * 1024;
const TOOL_TIMEOUT_MS = 20_000;
const ALLOWED_ORIGIN_HOSTNAMES = [
  "salidasba.com",
  "www.salidasba.com",
  "baeventos.com",
  "www.baeventos.com",
  "chatgpt.com",
  "claude.ai",
  "localhost",
  "127.0.0.1",
];

type SearchExecutor = (
  input: PublicSearchInput,
  signal?: AbortSignal
) => Promise<{
  success: boolean;
  events?: PublicEventRecord[] | undefined;
  note?: string | undefined;
  error?: string | undefined;
}>;
type GetExecutor = (
  id: string,
  signal?: AbortSignal
) => Promise<PublicEventRecord | null>;
type FeedbackExecutor = (
  input: PublicFeedbackInput,
  signal?: AbortSignal
) => Promise<{ readonly id: string }>;
type McpExecutionContext = Parameters<ReturnType<typeof createMcpHandler>>[2];
type McpAudience = "dogfood" | "external";
type McpDeps = {
  search?: SearchExecutor | undefined;
  get?: GetExecutor | undefined;
  submitFeedback?: FeedbackExecutor | undefined;
  env?: WorkerEnvLike | undefined;
  audience?: McpAudience | undefined;
  abortSignal?: AbortSignal | undefined;
  toolTimeoutMs?: number | undefined;
};

function runToolEffect<T>(
  name: string,
  audience: McpAudience,
  execute: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  timeoutMs = TOOL_TIMEOUT_MS
): Effect.Effect<T, CatalogTimeoutError | CatalogUnavailableError> {
  return Effect.tryPromise({
    try: async () => {
      const startedAt = performance.now();
      try {
        const result = await boundedRead(execute, signal, timeoutMs);
        console.log(
          JSON.stringify({
            event: "mcp_tool_call",
            audience,
            tool: name,
            success: true,
            durationMs: Math.round(performance.now() - startedAt),
          })
        );
        return result;
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "mcp_tool_call",
            audience,
            tool: name,
            success: false,
            durationMs: Math.round(performance.now() - startedAt),
            error:
              error instanceof ReadTimeoutError
                ? "tool_timeout"
                : error instanceof Error
                  ? error.message
                  : "unknown_error",
          })
        );
        throw error;
      }
    },
    catch: (error): CatalogTimeoutError | CatalogUnavailableError =>
      error instanceof ReadTimeoutError
        ? new CatalogTimeoutError({ operation: name })
        : new CatalogUnavailableError({ operation: name, cause: error }),
  });
}

function defaultFeedbackExecutor(env?: WorkerEnvLike): FeedbackExecutor {
  return async (input) => {
    if (isReadOnly(env)) {
      throw new FeedbackUnavailableError({ reason: "read_only" });
    }
    const db = currentRequestD1();
    if (!db) {
      throw new FeedbackUnavailableError({ reason: "unavailable" });
    }
    const id = crypto.randomUUID();
    const formatted = formatMcpFeedbackMessage(input);
    await db
      .prepare(
        "INSERT INTO product_feedback (id, user_id, message) VALUES (?, ?, ?)"
      )
      .bind(id, null, formatted)
      .run();
    await sendFeedbackAlert(
      formatted,
      feedbackAlertConfig(env as Parameters<typeof feedbackAlertConfig>[0])
    ).catch(() => undefined);
    return { id };
  };
}

export function createMcpServer(deps: McpDeps = {}) {
  const search =
    deps.search ??
    (async (input, abortSignal) => {
      const result = await searchEventsTool.execute(input, {
        locale: "en",
        userContext: { userId: null, isAuthenticated: false },
        ...(abortSignal !== undefined ? { abortSignal } : {}),
      });
      const formatted = JSON.parse(result.formatted) as { note?: unknown };
      return {
        success: result.success,
        events: result.events,
        note: typeof formatted.note === "string" ? formatted.note : undefined,
        error: result.error,
      };
    });
  const get = deps.get ?? getDisplayableEventById;
  const submitFeedback =
    deps.submitFeedback ?? defaultFeedbackExecutor(deps.env);
  const audience = deps.audience ?? "external";
  const server = new McpServer({
    name: PUBLIC_MCP_SERVER_NAME,
    version: PUBLIC_MCP_SERVER_VERSION,
  });

  server.registerTool(
    PUBLIC_MCP_TOOL_BY_NAME.search_events.name,
    {
      title: PUBLIC_MCP_TOOL_BY_NAME.search_events.title,
      description: PUBLIC_MCP_TOOL_BY_NAME.search_events.description,
      inputSchema: publicSearchInputToolSchema,
      outputSchema: publicOutputToolSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (input, context) => {
      const signal = deps.abortSignal
        ? AbortSignal.any([deps.abortSignal, context.mcpReq.signal])
        : context.mcpReq.signal;
      return Effect.runPromise(
        runToolEffect(
          "search_events",
          audience,
          (readSignal) => search(input, readSignal),
          signal,
          deps.toolTimeoutMs
        ).pipe(
          Effect.filterOrFail(
            (result) => result.success,
            (result) =>
              new CatalogUnavailableError({
                operation: "search_events",
                cause: result.error,
              })
          ),
          Effect.map((result) => {
            const rawEvents = result.events ?? [];
            const mapped = rawEvents.map(toPublicEvent);
            const output = publicOutputFromMapped(mapped, {
              note: result.note,
              nextActions: buildSearchNextActions(input, mapped),
            });
            return {
              content: [
                { type: "text" as const, text: JSON.stringify(output) },
              ],
              structuredContent: output,
            };
          }),
          Effect.catchTags({
            CatalogTimeoutError: () => {
              const output = publicOutput([], {
                error: "Search timed out; please try again.",
                errorCode: "timeout",
                nextActions: [
                  {
                    tool: "search_events",
                    label: "Retry search with a narrower query or limit",
                    arguments: {
                      ...input,
                      limit: Math.min(input.limit ?? 3, 3),
                    },
                  },
                ],
              });
              return Effect.succeed({
                content: [
                  { type: "text" as const, text: JSON.stringify(output) },
                ],
                structuredContent: output,
                isError: true,
              });
            },
            CatalogUnavailableError: () => {
              const output = publicOutput([], {
                error: "Search temporarily unavailable; please try again.",
                errorCode: "unavailable",
              });
              return Effect.succeed({
                content: [
                  { type: "text" as const, text: JSON.stringify(output) },
                ],
                structuredContent: output,
                isError: true,
              });
            },
          })
        )
      );
    }
  );

  server.registerTool(
    PUBLIC_MCP_TOOL_BY_NAME.get_event.name,
    {
      title: PUBLIC_MCP_TOOL_BY_NAME.get_event.title,
      description: PUBLIC_MCP_TOOL_BY_NAME.get_event.description,
      inputSchema: publicGetEventInputToolSchema,
      outputSchema: publicOutputToolSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    ({ eventId }, context) => {
      const signal = deps.abortSignal
        ? AbortSignal.any([deps.abortSignal, context.mcpReq.signal])
        : context.mcpReq.signal;
      return Effect.runPromise(
        runToolEffect(
          "get_event",
          audience,
          (readSignal) => get(eventId, readSignal),
          signal,
          deps.toolTimeoutMs
        ).pipe(
          Effect.flatMap((event) => {
            const displayable =
              event && isDisplayableStatus(event.status) ? event : null;
            return displayable
              ? Effect.succeed(displayable)
              : Effect.fail(new EventNotFoundError({ eventId }));
          }),
          Effect.map((displayable) => {
            const mapped = toPublicEvent(displayable);
            const output = publicOutputFromMapped([mapped], {
              nextActions: buildEventNextActions(mapped),
            });
            return {
              content: [
                { type: "text" as const, text: JSON.stringify(output) },
              ],
              structuredContent: output,
            };
          }),
          Effect.catchTags({
            EventNotFoundError: () => {
              const output = publicOutput([], {
                error: "Event not found or not publicly available.",
                errorCode: "not_found",
                nextActions: buildEventNextActions(null),
              });
              return Effect.succeed({
                content: [
                  { type: "text" as const, text: JSON.stringify(output) },
                ],
                structuredContent: output,
                isError: true,
              });
            },
            CatalogTimeoutError: () => {
              const output = publicOutput([], {
                error: "Event lookup timed out; please retry.",
                errorCode: "timeout",
                nextActions: [
                  {
                    tool: "get_event",
                    label: "Retry fetching this event",
                    arguments: { eventId },
                  },
                ],
              });
              return Effect.succeed({
                content: [
                  { type: "text" as const, text: JSON.stringify(output) },
                ],
                structuredContent: output,
                isError: true,
              });
            },
            CatalogUnavailableError: () => {
              const output = publicOutput([], {
                error: "Catalog temporarily unavailable; please retry.",
                errorCode: "unavailable",
              });
              return Effect.succeed({
                content: [
                  { type: "text" as const, text: JSON.stringify(output) },
                ],
                structuredContent: output,
                isError: true,
              });
            },
          })
        )
      );
    }
  );

  server.registerTool(
    PUBLIC_MCP_TOOL_BY_NAME.send_feedback.name,
    {
      title: PUBLIC_MCP_TOOL_BY_NAME.send_feedback.title,
      description: PUBLIC_MCP_TOOL_BY_NAME.send_feedback.description,
      inputSchema: publicFeedbackInputToolSchema,
      outputSchema: publicFeedbackOutputToolSchema,
      annotations: {
        readOnlyHint: false,
        idempotentHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (input, context) => {
      const signal = deps.abortSignal
        ? AbortSignal.any([deps.abortSignal, context.mcpReq.signal])
        : context.mcpReq.signal;
      return Effect.runPromise(
        runToolEffect(
          "send_feedback",
          audience,
          (readSignal) => submitFeedback(input, readSignal),
          signal,
          deps.toolTimeoutMs
        ).pipe(
          Effect.map(({ id }) => {
            const output: PublicFeedbackOutput = {
              ok: true,
              id,
              message: "Feedback recorded. Thank you.",
              nextActions: [
                {
                  tool: "search_events",
                  label: "Continue searching Buenos Aires events",
                  arguments: { timeFilter: "this_weekend", limit: 5 },
                },
              ],
            };
            return {
              content: [
                { type: "text" as const, text: JSON.stringify(output) },
              ],
              structuredContent: output,
            };
          }),
          Effect.catchTags({
            CatalogTimeoutError: () => {
              const output: PublicFeedbackOutput = {
                ok: false,
                error: "Feedback submission timed out; please retry.",
                errorCode: "timeout",
              };
              return Effect.succeed({
                content: [
                  { type: "text" as const, text: JSON.stringify(output) },
                ],
                structuredContent: output,
                isError: true,
              });
            },
            CatalogUnavailableError: (err) => {
              const isReadOnlyErr =
                err.cause instanceof FeedbackUnavailableError &&
                err.cause.reason === "read_only";
              const output: PublicFeedbackOutput = {
                ok: false,
                error: isReadOnlyErr
                  ? "Feedback is temporarily unavailable while the catalog is in read-only mode."
                  : "Feedback service temporarily unavailable; please retry.",
                errorCode: "unavailable",
              };
              return Effect.succeed({
                content: [
                  { type: "text" as const, text: JSON.stringify(output) },
                ],
                structuredContent: output,
                isError: true,
              });
            },
          })
        )
      );
    }
  );

  return server;
}

function callerKey(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "anonymous"
  );
}

async function isToolCall(request: Request): Promise<boolean> {
  if (request.method !== "POST") return false;
  const payload = (await request
    .clone()
    .json()
    .catch(() => null)) as unknown;
  return (
    !!payload &&
    typeof payload === "object" &&
    "method" in payload &&
    (payload as { method?: unknown }).method === "tools/call"
  );
}

export interface McpWorkerEnv extends WorkerEnvLike {
  readonly MCP_RATE_LIMIT: {
    limit(opts: { key: string }): Promise<{ success: boolean }>;
  };
}

export function createWorkerHandler(
  deps?: Pick<McpDeps, "search" | "get" | "submitFeedback" | "toolTimeoutMs">
) {
  return async (
    request: Request,
    env: McpWorkerEnv,
    ctx: McpExecutionContext
  ): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname === "/health")
      return Response.json(
        { status: "ok" },
        { headers: { "Cache-Control": "no-store" } }
      );
    if (url.pathname !== "/mcp")
      return new Response("Not Found", { status: 404 });
    const length = Number(request.headers.get("Content-Length") ?? 0);
    if (length > MAX_REQUEST_BYTES)
      return new Response("Request too large", { status: 413 });
    if (await isToolCall(request)) {
      try {
        const limited = await env.MCP_RATE_LIMIT.limit({
          key: callerKey(request),
        });
        if (!limited.success)
          return new Response("Too Many Requests", {
            status: 429,
            headers: { "Retry-After": "60" },
          });
      } catch {
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "Retry-After": "60" },
        });
      }
    }
    const mcp = createMcpHandler(
      ({ requestInfo }) =>
        createMcpServer({
          ...deps,
          env,
          abortSignal: requestInfo?.signal,
          audience:
            requestInfo?.headers.get("X-BA-Eventos-Source") === "dogfood"
              ? "dogfood"
              : "external",
        }),
      {
        route: "/mcp",
        corsOptions: { origin: "*" },
        allowedOriginHostnames: ALLOWED_ORIGIN_HOSTNAMES,
        responseMode: "json",
      }
    );
    return withRequestBindings(env, () =>
      Effect.runPromise(
        Effect.tryPromise({
          try: () => mcp(request, env, ctx),
          catch: (cause) => new McpWorkerError({ cause }),
        }).pipe(Effect.provide(makeRequestLayer(env as WorkerEnvLike)))
      )
    );
  };
}

export default { fetch: createWorkerHandler() };
