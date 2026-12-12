import type { EffectDurableObject } from "@anomaly/tear-cloudflare";
import { Context, Effect, Layer } from "effect";

import {
  ChatDelivery,
  createChatDeliveryLayer,
  type ChatDeliveryEnv,
} from "../../src/chat-delivery-worker/index.ts";
import {
  DELIVERY_ATTEMPT_HEADER,
  DELIVERY_OWNER_HEADER,
  DELIVERY_PATH,
  DELIVERY_RECONNECT_HEADER,
  DELIVERY_RECONNECT_VERSION,
  DELIVERY_TOKEN_HEADER,
  DELIVERY_TURN_HEADER,
  workflowRequest,
} from "../../src/features/chat/lib/delivery-protocol.ts";

export { ChatDelivery };

type ChatDeliveryRuntimeHandle = {
  readonly instance: ChatDelivery;
};

const ChatDeliveryRuntime = Context.Service<ChatDeliveryRuntimeHandle>(
  "@baeventos/tear/ChatDeliveryRuntime"
);

const decoder = new TextDecoder();

/**
 * tear-cloudflare's wire reads DO Response bodies whole (`res.arrayBuffer()`).
 * While a delivery is non-terminal, `subscribe()` keeps an SSE stream open.
 * Draining the already-enqueued prefix up to `event: connected` or `[DONE]`
 * lets the DO return immediately while exercising the real durable replay path.
 */
async function snapshotSseResponse(response: Response): Promise<Response> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.body || !contentType.startsWith("text/event-stream")) {
    return response;
  }
  const reader = response.body.getReader();
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (
        text.includes("event: connected\n\n") ||
        text.includes("data: [DONE]\n\n")
      ) {
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return new Response(text, {
    status: response.status,
    headers: response.headers,
  });
}

export const chatDeliveryDurableObject: EffectDurableObject<
  ChatDeliveryRuntimeHandle,
  never,
  ChatDeliveryEnv
> = {
  layer: (tear, state, env) =>
    Layer.sync(ChatDeliveryRuntime, () => ({
      instance: new ChatDelivery(state as never, env, (s, e) =>
        createChatDeliveryLayer(s, e).pipe(
          Layer.provideMerge(tear.runtime),
          Layer.provideMerge(tear.httpClient)
        )
      ),
    })),
  fetch: (request) =>
    Effect.gen(function* () {
      const { instance } = yield* ChatDeliveryRuntime;
      const url = new URL(request.url);
      const response = yield* Effect.tryPromise(() => instance.fetch(request));
      if (
        url.pathname === DELIVERY_PATH.start ||
        url.pathname === DELIVERY_PATH.stream
      ) {
        return yield* Effect.tryPromise(() => snapshotSseResponse(response));
      }
      return response;
    }),
  alarm: () =>
    Effect.gen(function* () {
      const { instance } = yield* ChatDeliveryRuntime;
      yield* Effect.tryPromise(() => instance.alarm());
    }),
};

type WorkerEnv = ChatDeliveryEnv;

function deliveryStub(env: WorkerEnv, name: string) {
  return env.CHAT_DELIVERY.get(env.CHAT_DELIVERY.idFromName(name));
}

function forwardHeaders(request: Request, turnIdOverride?: string): Headers {
  const headers = new Headers(request.headers);
  for (const key of [
    DELIVERY_ATTEMPT_HEADER,
    DELIVERY_TOKEN_HEADER,
    DELIVERY_OWNER_HEADER,
    DELIVERY_TURN_HEADER,
  ]) {
    const val = request.headers.get(key);
    if (val) headers.set(key, val);
  }
  if (turnIdOverride) headers.set(DELIVERY_TURN_HEADER, turnIdOverride);
  if (!headers.has(DELIVERY_OWNER_HEADER)) {
    headers.set(DELIVERY_OWNER_HEADER, "user-1");
  }
  return headers;
}

function withReconnectHeader(response: Response): Response {
  const headers = new Headers(response.headers);
  if (response.ok) {
    headers.set(DELIVERY_RECONNECT_HEADER, DELIVERY_RECONNECT_VERSION);
  }
  return new Response(response.body, {
    status: response.status,
    headers,
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    // Web Worker public API routes used by the client (`createDeliveryFetch`)
    if (url.pathname === "/api/chat" && request.method === "POST") {
      const turnId = request.headers.get(DELIVERY_TURN_HEADER) ?? "";
      const attemptId = request.headers.get(DELIVERY_ATTEMPT_HEADER) ?? "";
      if (!turnId || !attemptId) {
        return new Response("Bad Request", { status: 400 });
      }
      try {
        const res = await deliveryStub(env, `${turnId}:${attemptId}`).fetch(
          new Request(`https://chat-delivery${DELIVERY_PATH.start}`, {
            method: "POST",
            headers: forwardHeaders(request, turnId),
            body: await request.text(),
          })
        );
        return withReconnectHeader(res);
      } catch (error) {
        return Response.json(
          { error: error instanceof Error ? error.message : String(error) },
          { status: 503 }
        );
      }
    }

    const streamMatch = /^\/api\/chat\/([^/]+)\/stream$/.exec(url.pathname);
    if (streamMatch && request.method === "GET") {
      const turnId = streamMatch[1]!;
      const attemptId = request.headers.get(DELIVERY_ATTEMPT_HEADER) ?? "";
      if (!attemptId) return new Response("Bad Request", { status: 400 });
      const after = url.searchParams.get("after");
      const query = after === null ? "" : `?after=${encodeURIComponent(after)}`;
      try {
        const res = await deliveryStub(env, `${turnId}:${attemptId}`).fetch(
          new Request(`https://chat-delivery${DELIVERY_PATH.stream}${query}`, {
            method: "GET",
            headers: forwardHeaders(request, turnId),
          })
        );
        return withReconnectHeader(res);
      } catch (error) {
        return Response.json(
          { error: error instanceof Error ? error.message : String(error) },
          { status: 503 }
        );
      }
    }

    const stopMatch = /^\/api\/chat\/([^/]+)\/stop$/.exec(url.pathname);
    if (stopMatch && request.method === "POST") {
      const turnId = stopMatch[1]!;
      const attemptId = request.headers.get(DELIVERY_ATTEMPT_HEADER) ?? "";
      if (!attemptId) return new Response("Bad Request", { status: 400 });
      try {
        return await deliveryStub(env, `${turnId}:${attemptId}`).fetch(
          new Request(`https://chat-delivery${DELIVERY_PATH.stop}`, {
            method: "POST",
            headers: forwardHeaders(request, turnId),
          })
        );
      } catch (error) {
        return Response.json(
          { error: error instanceof Error ? error.message : String(error) },
          { status: 503 }
        );
      }
    }

    const parts = url.pathname.split("/").filter(Boolean);
    const route = parts[0];
    const name = parts[1];
    if (!route || !name) {
      return new Response("Not Found", { status: 404 });
    }

    const stub = deliveryStub(env, name);
    const headers = forwardHeaders(request);

    try {
      if (route === "start") {
        return await stub.fetch(
          new Request(`https://chat-delivery${DELIVERY_PATH.start}`, {
            method: "POST",
            headers,
            body: await request.text(),
          })
        );
      }

      if (route === "stream") {
        const after = url.searchParams.get("after");
        const query =
          after === null ? "" : `?after=${encodeURIComponent(after)}`;
        return await stub.fetch(
          new Request(`https://chat-delivery${DELIVERY_PATH.stream}${query}`, {
            method: "GET",
            headers,
          })
        );
      }

      if (route === "stop") {
        return await stub.fetch(
          new Request(`https://chat-delivery${DELIVERY_PATH.stop}`, {
            method: "POST",
            headers,
          })
        );
      }

      if (route === "checkpoint") {
        return await stub.fetch(
          new Request(`https://chat-delivery${DELIVERY_PATH.checkpoint}`, {
            method: request.method,
            headers,
            ...(request.method === "POST"
              ? { body: await request.text() }
              : {}),
          })
        );
      }

      if (route === "commit") {
        return await stub.fetch(
          new Request(`https://chat-delivery${DELIVERY_PATH.commit}`, {
            method: "POST",
            headers,
          })
        );
      }

      if (route === "run") {
        const stage =
          url.searchParams.get("stage") === "commit" ? "commit" : "generate";
        return await stub.fetch(
          await workflowRequest(env.CHAT_DELIVERY_SECRET, name, "run", stage)
        );
      }

      if (route === "workflow-fail") {
        return await stub.fetch(
          await workflowRequest(env.CHAT_DELIVERY_SECRET, name, "workflow-fail")
        );
      }

      if (route === "inspect") {
        return await stub.fetch(
          await workflowRequest(env.CHAT_DELIVERY_SECRET, name, "inspect")
        );
      }

      return new Response("Not Found", { status: 404 });
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 503 }
      );
    }
  },
};
