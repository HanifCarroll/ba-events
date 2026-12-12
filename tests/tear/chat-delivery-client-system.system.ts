import { cloudflare } from "@anomaly/tear-cloudflare";
import { effect, effectHost } from "@anomaly/tear/host/effect";
import { assert, choice, expect, test, type Choice } from "@anomaly/tear/mbt";
import { Context, Effect, Layer } from "effect";

import { adaptStoredMessageToCanonical } from "../../src/features/chat/lib/canonical.ts";
import {
  ChatEventDecoder,
  CHAT_DONE,
  CHAT_RESPONSE_CHUNK,
  DELIVERY_ATTEMPT_HEADER,
  DELIVERY_OWNER_HEADER,
  DELIVERY_TOKEN_HEADER,
  DELIVERY_TURN_HEADER,
  EXECUTION_FENCE_HEADER,
  EXECUTION_STAGE_HEADER,
  deliveryHeaders,
  encodeCheckpoint,
  eventData,
} from "../../src/features/chat/lib/delivery-protocol.ts";
import { createDeliveryFetch } from "../../src/features/chat/lib/delivery.ts";
import { chatDeliveryDurableObject } from "./chat-delivery-host.ts";

const TURN_ID = "11111111-1111-4111-8111-111111111111";
const ATTEMPT_ID = "22222222-2222-4222-8222-222222222222";
const OBJECT_NAME = `${TURN_ID}:${ATTEMPT_ID}`;
const DO_NODE = `do:ChatDelivery/${OBJECT_NAME}`;
const TOKEN = "a".repeat(64);
const OWNER = "user-1";
const SECRET = "tear-test-delivery-secret-0123456789abcdef";
const PAYLOAD = JSON.stringify({
  conversationId: "conv-1",
  messages: [{ id: "m1", role: "user", content: "hola" }],
});

const CANONICAL = adaptStoredMessageToCanonical({
  id: "fixed-assistant",
  content: "Evento recomendado",
});

type ClientAction =
  | { op: "start-stream" }
  | { op: "abort-local" }
  | { op: "stop-remote" };

interface ClientSnapshot {
  status: "idle" | "streaming" | "completed" | "failed" | "cancelled";
  receivedTypes: string[];
  hasCanonical: boolean;
  error: string | null;
  stopStatus: number | null;
}

class ClientDriver extends Context.Service<
  ClientDriver,
  {
    readonly act: (a: ClientAction) => Effect.Effect<unknown>;
    readonly snapshot: Effect.Effect<ClientSnapshot>;
  }
>()("@baeventos/tear/ClientDriver") {
  static layer = (cfBaseUrl: string) =>
    Layer.sync(ClientDriver, () => {
      let status: ClientSnapshot["status"] = "idle";
      const receivedTypes: string[] = [];
      let hasCanonical = false;
      let error: string | null = null;
      let stopStatus: number | null = null;
      let abortController: AbortController | null = null;

      const identity = {
        turnId: TURN_ID,
        attemptId: ATTEMPT_ID,
        token: TOKEN,
      };

      const fetchClient = createDeliveryFetch(identity, (input, init) => {
        const rawUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const target = rawUrl.startsWith("http")
          ? rawUrl
          : new URL(rawUrl, cfBaseUrl).href;
        return globalThis.fetch(target, init);
      });

      const runStream = async () => {
        abortController = new AbortController();
        status = "streaming";
        try {
          const response = await fetchClient(
            new URL("/api/chat", cfBaseUrl).href,
            {
              method: "POST",
              headers: {
                [DELIVERY_OWNER_HEADER]: OWNER,
                [DELIVERY_TURN_HEADER]: TURN_ID,
                "content-type": "application/json",
              },
              body: PAYLOAD,
              signal: abortController.signal,
            }
          );
          if (!response.ok || !response.body) {
            status = "failed";
            error = `status-${response.status}`;
            return;
          }
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          const events = new ChatEventDecoder();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            for (const frame of events.push(
              decoder.decode(value, { stream: true })
            )) {
              const data = eventData(frame);
              if (!data || data === CHAT_DONE) continue;
              const parsed = JSON.parse(data) as {
                type?: string;
                finishReason?: string;
              };
              if (parsed.type) {
                receivedTypes.push(parsed.type);
                if (parsed.type === CHAT_RESPONSE_CHUNK) {
                  hasCanonical = true;
                }
              }
            }
          }
          if (receivedTypes.includes("error")) {
            status = "failed";
          } else {
            status = "completed";
          }
        } catch (err) {
          if (abortController?.signal.aborted) {
            status = "cancelled";
          } else {
            status = "failed";
            error = err instanceof Error ? err.message : String(err);
          }
        }
      };

      return ClientDriver.of({
        act: (action) =>
          Effect.gen(function* () {
            if (action.op === "start-stream") {
              if (status !== "idle") return { ignored: true };
              void runStream();
              return { started: true };
            }
            if (action.op === "abort-local") {
              abortController?.abort();
              return { aborted: true };
            }
            return yield* Effect.tryPromise(async () => {
              try {
                const res = await globalThis.fetch(
                  new URL(`/api/chat/${TURN_ID}/stop`, cfBaseUrl).href,
                  {
                    method: "POST",
                    headers: {
                      ...deliveryHeaders(identity),
                      [DELIVERY_OWNER_HEADER]: OWNER,
                    },
                  }
                );
                stopStatus = res.status;
                return { stopStatus: res.status };
              } catch (err) {
                return {
                  stopStatus: 0,
                  error: err instanceof Error ? err.message : String(err),
                };
              }
            });
          }),
        snapshot: Effect.sync(() => ({
          status,
          receivedTypes: [...receivedTypes],
          hasCanonical,
          error,
          stopStatus,
        })),
      });
    });
}

const client = effectHost<
  ClientDriver,
  never,
  ClientSnapshot,
  ClientAction,
  unknown
>({
  runtime: effect({ patchBuiltins: true }),
  layer: (tear) =>
    ClientDriver.layer(tear.urls.cf ?? "http://cf.tear.test").pipe(
      Layer.provideMerge(tear.httpClient),
      Layer.provideMerge(tear.runtime)
    ),
  act: (action) =>
    Effect.gen(function* () {
      const d = yield* ClientDriver;
      return yield* d.act(action);
    }),
  observe: () =>
    Effect.gen(function* () {
      const d = yield* ClientDriver;
      return yield* d.snapshot;
    }),
});

type StoredMeta = {
  phase: string;
  sequence?: number;
  fence?: number;
  hasCheckpoint?: boolean;
  hasCanonical?: boolean;
};

type ObservedDo = {
  metadata: StoredMeta | null;
  events: { sequence: number; data: string }[];
  asleep: boolean;
};

const cf = cloudflare({
  worker: "cf",
  wrangler: new URL("./wrangler.chat-delivery.toml", import.meta.url),
  runtime: effect({ patchBuiltins: true }),
  durableObjects: { ChatDelivery: chatDeliveryDurableObject },
  env: ({ urls }) => {
    const workflows = new Set<string>();
    return {
      CHAT_DELIVERY_SECRET: SECRET,
      CHAT_EXECUTION: {
        fetch(request: Request) {
          return globalThis.fetch(
            new URL("/api/chat/execute", urls.execution).href,
            {
              method: request.method,
              headers: request.headers,
              body: request.body,
              signal: request.signal,
            }
          );
        },
      },
      CHAT_RESPONSE_WORKFLOW: {
        async create(input: { id: string; params: { name: string } }) {
          workflows.add(input.id);
          return { id: input.id };
        },
        async get(id: string) {
          return {
            async status() {
              if (!workflows.has(id)) throw new Error("Not found");
              return { status: "running" };
            },
          };
        },
      },
    };
  },
  observe: (node, observer): ObservedDo | Record<string, never> => {
    if (!node.startsWith("do:")) return {};
    const file = observer.storageFile(node);
    const metadata = (file.get("metadata") as StoredMeta | undefined) ?? null;
    const events: { sequence: number; data: string }[] = [];
    for (const [key, value] of file.list("event:")) {
      if (key.startsWith("event:")) {
        events.push(value as { sequence: number; data: string });
      }
    }
    events.sort((a, b) => a.sequence - b.sequence);
    return {
      metadata,
      events,
      asleep: observer.asleep(node),
    };
  },
});

type CfOp = { op: "checkpoint" } | { op: "commit" } | { op: "run-commit" };

type ExecOp =
  | { op: "exec-ok"; callId: string; stage: string }
  | { op: "exec-drop"; callId: string };

type EnvOp =
  | { kind: "advance"; ms: number }
  | { kind: "evict" }
  | { kind: "cut-client" };

type Act =
  | { client: ClientAction }
  | { cf: CfOp }
  | { execution: ExecOp }
  | { env: EnvOp };

interface State {
  streamStarted: boolean;
  locallyAborted: boolean;
  remoteStopped: boolean;
  lastFence: number;
}

function headerValue(
  headers: Record<string, string | string[]>,
  name: string
): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function sseBody(chunks: unknown[]): string {
  return (
    chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") +
    "data: [DONE]\n\n"
  );
}

export default test<
  Act,
  State,
  { client: typeof client; cf: typeof cf },
  readonly ["execution"]
>({
  id: "chat-delivery-client-system",
  maxSteps: 16,
  allowPending: true,
  services: ["execution"],
  links: {
    client: ["cf"],
    cf: ["do:ChatDelivery/*", "execution"],
    "do:ChatDelivery/*": ["execution"],
  },
  horizonMs: 0,
  hosts: { client, cf },
  state: () => ({
    streamStarted: false,
    locallyAborted: false,
    remoteStopped: false,
    lastFence: 0,
  }),
  choices(w): Choice<Act>[] {
    const snapshots = w.snapshots as Record<string, unknown>;
    const clientSnap = snapshots.client as ClientSnapshot | undefined;
    const doSnap = snapshots[DO_NODE] as ObservedDo | undefined;
    const meta = doSnap?.metadata ?? null;
    const list: Choice<Act>[] = [];

    if (!w.state.streamStarted) {
      list.push(choice({ client: { op: "start-stream" } }, 4));
      return list;
    }

    if (clientSnap?.status === "streaming") {
      list.push(choice({ client: { op: "abort-local" } }, 1));
      list.push(choice({ client: { op: "stop-remote" } }, 1));
      list.push(choice({ env: { kind: "cut-client" } }, 1));
    }

    if (meta && meta.phase === "running" && !meta.hasCheckpoint) {
      list.push(choice({ cf: { op: "checkpoint" } }, 2));
    }
    if (meta && meta.phase === "running" && meta.hasCheckpoint) {
      list.push(choice({ cf: { op: "commit" } }, 2));
    }
    if (meta && meta.phase === "running" && meta.hasCheckpoint) {
      list.push(choice({ cf: { op: "run-commit" } }, 2));
    }

    for (const call of w.calls) {
      if (call.service !== "execution") continue;
      const stage =
        headerValue(call.headers, EXECUTION_STAGE_HEADER) ?? "generate";
      list.push(
        choice({ execution: { op: "exec-ok", callId: call.id, stage } }, 6)
      );
      list.push(choice({ execution: { op: "exec-drop", callId: call.id } }, 1));
    }

    list.push(choice({ env: { kind: "advance", ms: 500 } }, 2));
    list.push(choice({ env: { kind: "advance", ms: 2_000 } }, 5));
    if (doSnap && !doSnap.asleep) {
      list.push(choice({ env: { kind: "evict" } }, 2));
    }

    return list;
  },
  act(w, a) {
    const snapshots = w.snapshots as Record<string, unknown>;
    const doSnap = snapshots[DO_NODE] as ObservedDo | undefined;
    const currentFence = doSnap?.metadata?.fence ?? w.state.lastFence;
    if ((doSnap?.metadata?.fence ?? 0) > w.state.lastFence) {
      w.state.lastFence = doSnap!.metadata!.fence!;
    }

    if ("client" in a) {
      if (a.client.op === "start-stream") {
        w.state.streamStarted = true;
      } else if (a.client.op === "abort-local") {
        w.state.locallyAborted = true;
      }
      w.hosts.client.send(a.client);
      return;
    }

    if ("cf" in a) {
      const headers = {
        [DELIVERY_ATTEMPT_HEADER]: ATTEMPT_ID,
        [DELIVERY_TOKEN_HEADER]: TOKEN,
        [DELIVERY_OWNER_HEADER]: OWNER,
        [DELIVERY_TURN_HEADER]: TURN_ID,
        [EXECUTION_FENCE_HEADER]: String(currentFence),
        "content-type": "application/json",
      };
      if (a.cf.op === "checkpoint") {
        w.hosts.cf.send({
          method: "POST",
          path: `/checkpoint/${OBJECT_NAME}`,
          headers,
          body: encodeCheckpoint({ canonical: CANONICAL, executionTrace: [] }),
        });
      } else if (a.cf.op === "commit") {
        w.hosts.cf.send({
          method: "POST",
          path: `/commit/${OBJECT_NAME}`,
          headers,
        });
      } else {
        w.hosts.cf.send({
          method: "POST",
          path: `/run/${OBJECT_NAME}?stage=commit`,
        });
      }
      return;
    }

    if ("execution" in a) {
      const call = w.calls.find((c) => c.id === a.execution.callId);
      if (!call) return;
      if (a.execution.op === "exec-drop") {
        w.services.execution.reply(call.id, { kind: "cut" });
        return;
      }
      const body =
        a.execution.stage === "commit"
          ? sseBody([
              { type: "start", messageId: TURN_ID },
              { type: CHAT_RESPONSE_CHUNK, data: CANONICAL },
              { type: "finish", finishReason: "stop" },
            ])
          : a.execution.stage === "fail"
            ? sseBody([{ type: "finish", finishReason: "stop" }])
            : sseBody([
                { type: "start", messageId: TURN_ID },
                { type: "text-delta", id: "t1", delta: "Buscando..." },
              ]);
      w.services.execution.reply(call.id, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        text: body,
      });
      return;
    }

    if ("env" in a) {
      if (a.env.kind === "advance") {
        w.env.advance(a.env.ms);
        return;
      }
      if (a.env.kind === "cut-client") {
        w.env.cut("client>cf");
        return;
      }
      w.env.evict(DO_NODE);
    }
  },
  reply(w, sent, reply) {
    if (sent.host === "client") {
      const action = sent.action as ClientAction;
      const res = reply as { stopStatus?: number } | undefined;
      if (action.op === "stop-remote" && res?.stopStatus === 204) {
        w.state.remoteStopped = true;
      }
    }
  },
  check(w) {
    const snapshots = w.snapshots as Record<string, unknown>;
    const clientSnap = snapshots.client as ClientSnapshot | undefined;
    const doSnap = snapshots[DO_NODE] as ObservedDo | undefined;
    if (!clientSnap) return;

    if (w.state.locallyAborted) {
      assert(
        clientSnap.status !== "completed",
        "client-cancel-never-completes",
        `Client locally aborted yet reached status ${clientSnap.status}`
      );
    }

    if (
      doSnap &&
      doSnap.events.length > 0 &&
      clientSnap.receivedTypes.length > 0
    ) {
      const serverTypes = doSnap.events.map(
        (e) => (JSON.parse(e.data) as { type?: string }).type ?? ""
      );
      expect(
        clientSnap.receivedTypes.length <= serverTypes.length,
        "client-no-duplicate-frames"
      ).toEqual(true);
      for (let i = 0; i < clientSnap.receivedTypes.length; i++) {
        expect(
          clientSnap.receivedTypes[i],
          "client-frame-order-matches-do"
        ).toEqual(serverTypes[i]);
      }
    }

    if (clientSnap.status === "completed") {
      assert(
        clientSnap.hasCanonical,
        "completed-client-has-canonical",
        "Client reached completed without receiving canonical response"
      );
      assert(
        !w.state.remoteStopped,
        "stopped-client-never-completes",
        "Client completed after stop succeeded"
      );
    }
  },
});
