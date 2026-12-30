import { cloudflare } from "@anomaly/tear-cloudflare";
import { effect } from "@anomaly/tear/host/effect";
import { assert, choice, expect, test, type Choice } from "@anomaly/tear/mbt";

import { adaptStoredMessageToCanonical } from "../../src/shared/contracts/canonical-chat.ts";
import {
  CHAT_RESPONSE_CHUNK,
  DELIVERY_ATTEMPT_HEADER,
  DELIVERY_OWNER_HEADER,
  DELIVERY_TOKEN_HEADER,
  DELIVERY_TURN_HEADER,
  EXECUTION_FENCE_HEADER,
  EXECUTION_STAGE_HEADER,
  encodeCheckpoint,
} from "../../src/shared/contracts/chat-delivery.ts";
import { chatDeliveryDurableObject } from "./chat-delivery-host.ts";

const TURN_ID = "11111111-1111-4111-8111-111111111111";
const ATTEMPT_ID = "22222222-2222-4222-8222-222222222222";
const OBJECT_NAME = `${TURN_ID}:${ATTEMPT_ID}`;
const DO_NODE = `do:ChatDelivery/${OBJECT_NAME}`;
const TOKEN = "a".repeat(64);
const WRONG_TOKEN = "b".repeat(64);
const OWNER = "user-1";
const SECRET = "tear-test-delivery-secret-0123456789abcdef";
const PAYLOAD_A = JSON.stringify({
  conversationId: "conv-1",
  messages: [{ id: "m1", role: "user", content: "hola" }],
});
const PAYLOAD_B = JSON.stringify({
  conversationId: "conv-1",
  messages: [{ id: "m1", role: "user", content: "otro" }],
});

const CANONICAL = adaptStoredMessageToCanonical({
  id: "fixed-assistant",
  content: "Evento recomendado",
});

type StoredMeta = {
  phase: string;
  sequence?: number;
  fence?: number;
  hasCheckpoint?: boolean;
  hasCanonical?: boolean;
  payloadHash?: string;
  tokenHash?: string;
  workflowAdmitted?: boolean;
  expiresAt?: number;
};

type ObservedDo = {
  metadata: StoredMeta | null;
  events: { sequence: number; data: string }[];
  alarmNs: string | null;
  asleep: boolean;
  nowMs: number;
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
    const alarm = file.alarm();
    const metadata = (file.get("metadata") as StoredMeta | undefined) ?? null;
    const events: { sequence: number; data: string }[] = [];
    for (const [key, value] of file.list({ prefix: "event:" })) {
      if (key.startsWith("event:")) {
        events.push(value as { sequence: number; data: string });
      }
    }
    events.sort((a, b) => a.sequence - b.sequence);
    return {
      metadata,
      events,
      alarmNs: alarm ? alarm.alarmNs.toString() : null,
      asleep: observer.asleep(node),
      nowMs: observer.nowMs(),
    };
  },
});

type CfOp =
  | { op: "start" }
  | { op: "start-dup" }
  | { op: "start-conflict" }
  | { op: "stop" }
  | { op: "reconnect"; after: number }
  | { op: "checkpoint" }
  | { op: "commit" }
  | { op: "run-generate" }
  | { op: "run-commit" }
  | { op: "workflow-fail" };

type ExecOp =
  | { op: "exec-ok"; callId: string; stage: string }
  | { op: "exec-drop"; callId: string }
  | { op: "exec-error"; callId: string };

type EnvOp = { kind: "advance"; ms: number } | { kind: "evict" };

type Act = { cf: CfOp } | { execution: ExecOp } | { env: EnvOp };

interface State {
  started: boolean;
  conflictAttemptIds: string[];
  payloadHash: string | null;
  tokenHash: string | null;
  terminalPhase: "completed" | "failed" | "cancelled" | null;
  stopMustBeCancelled: boolean;
  maxSequence: number;
  lastFence: number;
  evictions: number;
}

function baseHeaders(token = TOKEN): Record<string, string> {
  return {
    [DELIVERY_ATTEMPT_HEADER]: ATTEMPT_ID,
    [DELIVERY_TOKEN_HEADER]: token,
    [DELIVERY_OWNER_HEADER]: OWNER,
    [DELIVERY_TURN_HEADER]: TURN_ID,
    "content-type": "application/json",
  };
}

function headerValue(
  headers: Readonly<Record<string, string | readonly string[]>>,
  name: string
): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return typeof v === "string" ? v : v[0];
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

function recordSnapshot(w: { state: State; snapshots: unknown }): void {
  const snap = (w.snapshots as Record<string, ObservedDo | undefined>)[DO_NODE];
  const m = snap?.metadata;
  if (!m || m.phase === "expired") return;
  if (m.payloadHash && w.state.payloadHash === null) {
    w.state.payloadHash = m.payloadHash;
    w.state.tokenHash = m.tokenHash ?? null;
  }
  if ((m.sequence ?? 0) > w.state.maxSequence) {
    w.state.maxSequence = m.sequence ?? 0;
  }
  if ((m.fence ?? 0) > w.state.lastFence) {
    w.state.lastFence = m.fence ?? 0;
  }
  if (
    (m.phase === "completed" ||
      m.phase === "failed" ||
      m.phase === "cancelled") &&
    w.state.terminalPhase === null
  ) {
    w.state.terminalPhase = m.phase;
  }
}

export default test<Act, State, { cf: typeof cf }, readonly ["execution"]>({
  id: "chat-delivery-do",
  maxSteps: 16,
  allowPending: true,
  services: ["execution"],
  links: {
    cf: ["do:ChatDelivery/*", "execution"],
    "do:ChatDelivery/*": ["execution"],
  },
  horizonMs: 0,
  hosts: { cf },
  state: () => ({
    started: false,
    conflictAttemptIds: [],
    payloadHash: null,
    tokenHash: null,
    terminalPhase: null,
    stopMustBeCancelled: false,
    maxSequence: 0,
    lastFence: 0,
    evictions: 0,
  }),
  choices(w): Choice<Act>[] {
    const snap = (w.snapshots as Record<string, ObservedDo | undefined>)[
      DO_NODE
    ];
    const meta = snap?.metadata ?? null;
    const list: Choice<Act>[] = [];

    if (!w.state.started) {
      list.push(choice({ cf: { op: "start" } }, 4));
      list.push(choice({ cf: { op: "stop" } }, 1));
      return list;
    }

    list.push(choice({ cf: { op: "start-dup" } }, 2));
    list.push(choice({ cf: { op: "start-conflict" } }, 2));
    list.push(choice({ cf: { op: "stop" } }, 2));
    list.push(choice({ cf: { op: "reconnect", after: -1 } }, 2));
    if (meta && (meta.sequence ?? 0) > 0) {
      list.push(choice({ cf: { op: "reconnect", after: 0 } }, 1));
    }
    list.push(choice({ cf: { op: "run-generate" } }, 2));
    list.push(choice({ cf: { op: "run-commit" } }, 2));
    list.push(choice({ cf: { op: "workflow-fail" } }, 1));

    if (meta && meta.phase === "running" && !meta.hasCheckpoint) {
      list.push(choice({ cf: { op: "checkpoint" } }, 2));
    }
    if (meta && meta.phase === "running" && meta.hasCheckpoint) {
      list.push(choice({ cf: { op: "commit" } }, 2));
    }

    for (const call of w.calls) {
      if (call.service !== "execution") continue;
      const stage =
        headerValue(call.headers, EXECUTION_STAGE_HEADER) ?? "generate";
      list.push(
        choice({ execution: { op: "exec-ok", callId: call.id, stage } }, 3)
      );
      list.push(choice({ execution: { op: "exec-drop", callId: call.id } }, 2));
      list.push(
        choice({ execution: { op: "exec-error", callId: call.id } }, 1)
      );
    }

    list.push(choice({ env: { kind: "advance", ms: 1_000 } }, 2));
    list.push(choice({ env: { kind: "advance", ms: 95_000 } }, 1));
    if (snap && !snap.asleep) {
      list.push(choice({ env: { kind: "evict" } }, 2));
    }
    return list;
  },
  act(w, a) {
    recordSnapshot(w);
    const snap = (w.snapshots as Record<string, ObservedDo | undefined>)[
      DO_NODE
    ];
    const currentFence = snap?.metadata?.fence ?? w.state.lastFence;

    if ("cf" in a) {
      switch (a.cf.op) {
        case "start":
          w.state.started = true;
          w.hosts.cf.send({
            method: "POST",
            path: `/start/${OBJECT_NAME}`,
            headers: baseHeaders(TOKEN),
            body: PAYLOAD_A,
          });
          return;
        case "start-dup":
          w.hosts.cf.send({
            method: "POST",
            path: `/start/${OBJECT_NAME}`,
            headers: baseHeaders(TOKEN),
            body: PAYLOAD_A,
          });
          return;
        case "start-conflict": {
          const sent = w.hosts.cf.send({
            method: "POST",
            path: `/start/${OBJECT_NAME}`,
            headers: baseHeaders(WRONG_TOKEN),
            body: PAYLOAD_B,
          });
          w.state.conflictAttemptIds.push(sent.id);
          return;
        }
        case "stop":
          w.state.started = true;
          w.hosts.cf.send({
            method: "POST",
            path: `/stop/${OBJECT_NAME}`,
            headers: baseHeaders(TOKEN),
          });
          return;
        case "reconnect":
          w.hosts.cf.send({
            method: "GET",
            path: `/stream/${OBJECT_NAME}?after=${a.cf.after}`,
            headers: baseHeaders(TOKEN),
          });
          return;
        case "checkpoint":
          w.hosts.cf.send({
            method: "POST",
            path: `/checkpoint/${OBJECT_NAME}`,
            headers: {
              ...baseHeaders(TOKEN),
              [EXECUTION_FENCE_HEADER]: String(currentFence),
            },
            body: encodeCheckpoint({
              canonical: CANONICAL,
              executionTrace: [],
            }),
          });
          return;
        case "commit":
          w.hosts.cf.send({
            method: "POST",
            path: `/commit/${OBJECT_NAME}`,
            headers: {
              ...baseHeaders(TOKEN),
              [EXECUTION_FENCE_HEADER]: String(currentFence),
            },
          });
          return;
        case "run-generate":
          w.hosts.cf.send({
            method: "POST",
            path: `/run/${OBJECT_NAME}?stage=generate`,
          });
          return;
        case "run-commit":
          w.hosts.cf.send({
            method: "POST",
            path: `/run/${OBJECT_NAME}?stage=commit`,
          });
          return;
        case "workflow-fail":
          w.hosts.cf.send({
            method: "POST",
            path: `/workflow-fail/${OBJECT_NAME}`,
          });
          return;
      }
    }

    if ("execution" in a) {
      const call = w.calls.find((c) => c.id === a.execution.callId);
      if (!call) return;
      switch (a.execution.op) {
        case "exec-ok": {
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
                    { type: "finish", finishReason: "stop" },
                  ]);
          w.services.execution.reply(call.id, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
            text: body,
          });
          return;
        }
        case "exec-drop":
          w.services.execution.reply(call.id, { kind: "cut" });
          return;
        case "exec-error":
          w.services.execution.reply(call.id, {
            status: 500,
            text: "Upstream error",
          });
          return;
      }
    }

    if ("env" in a) {
      if (a.env.kind === "advance") {
        w.env.advance(a.env.ms);
        return;
      }
      w.state.evictions += 1;
      w.env.evict(DO_NODE);
    }
  },
  reply(w, sent, reply) {
    recordSnapshot(w);
    const action = sent.action as { path?: string };
    const res = reply as { status?: number; body?: unknown } | undefined;
    if (!res || typeof res.status !== "number") return;
    const path = action.path ?? "";

    if (w.state.conflictAttemptIds.includes(sent.id)) {
      assert(
        res.status === 409 || res.status === 410 || res.status === 503,
        "no-duplicate-accepted-send",
        `Conflicting /start returned unexpected status ${res.status}`
      );
    }

    if (path.startsWith(`/stop/${OBJECT_NAME}`)) {
      if (res.status === 204) {
        assert(
          w.state.terminalPhase !== "completed",
          "no-stop-after-completed",
          "Stop returned 204 after delivery was already completed"
        );
        if (w.state.terminalPhase !== "failed") {
          w.state.stopMustBeCancelled = true;
        }
      }
    }

    if (path.startsWith(`/stream/${OBJECT_NAME}`) && res.status === 200) {
      const text = typeof res.body === "string" ? res.body : "";
      const ids = [...text.matchAll(/^id:\s*(\d+)$/gm)].map((m) =>
        Number(m[1])
      );
      for (let i = 1; i < ids.length; i++) {
        assert(
          (ids[i] ?? -1) === (ids[i - 1] ?? -1) + 1,
          "stream-contiguous-ids",
          `Non-contiguous stream ids: ${ids.join(",")}`
        );
      }
    }
  },
  check(w) {
    const snap = (w.snapshots as Record<string, ObservedDo | undefined>)[
      DO_NODE
    ];
    if (!snap || !snap.metadata) return;
    const meta = snap.metadata;

    if (meta.phase === "expired") {
      return;
    }

    if (w.state.payloadHash !== null && meta.payloadHash) {
      expect(meta.payloadHash, "immutable-payload-hash").toEqual(
        w.state.payloadHash
      );
      expect(meta.tokenHash ?? null, "immutable-token-hash").toEqual(
        w.state.tokenHash
      );
    }

    const seq = meta.sequence ?? 0;
    assert(
      seq >= w.state.maxSequence,
      "sequence-monotonic",
      `Sequence regressed from ${w.state.maxSequence} to ${seq}`
    );

    expect(snap.events.length, "events-match-sequence").toEqual(seq);
    for (let i = 0; i < snap.events.length; i++) {
      expect(snap.events[i]?.sequence, "event-seq-contiguous").toEqual(i);
    }

    if (w.state.stopMustBeCancelled) {
      assert(
        meta.phase === "cancelled" || meta.phase === "failed",
        "stop-never-completes",
        `Stop was accepted yet phase became ${meta.phase}`
      );
    }

    if (
      meta.phase === "completed" ||
      meta.phase === "failed" ||
      meta.phase === "cancelled"
    ) {
      if (w.state.terminalPhase !== null) {
        assert(
          meta.phase === w.state.terminalPhase,
          "no-stale-terminal-overwrite",
          `Terminal phase changed from ${w.state.terminalPhase} to ${meta.phase}`
        );
      }
    } else if (w.state.terminalPhase !== null) {
      assert(
        false,
        "no-terminal-regression",
        `Terminal phase ${w.state.terminalPhase} regressed to ${meta.phase}`
      );
    }
  },
});
