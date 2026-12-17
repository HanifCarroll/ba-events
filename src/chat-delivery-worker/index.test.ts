import { describe, expect, it } from "vitest";

import { adaptStoredMessageToCanonical } from "#features/chat/lib/canonical.ts";
import {
  DELIVERY_OWNER_HEADER,
  DELIVERY_TURN_HEADER,
  EXECUTION_FENCE_HEADER,
  EXECUTION_STAGE_HEADER,
  deliveryHeaders,
  verifyChatExecution,
  workflowRequest,
  type RecoveryCheckpoint,
} from "#features/chat/lib/delivery-protocol.ts";

import {
  ChatDelivery,
  nextDeliveryAlarm,
  type ChatDeliveryEnv,
} from "./index.ts";

const encoder = new TextEncoder();
const frame = (chunk: unknown) =>
  encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`);
const canonical = adaptStoredMessageToCanonical({
  id: "fixed-assistant",
  content: "Canonical",
});
const identity = () => ({
  turnId: crypto.randomUUID(),
  attemptId: crypto.randomUUID(),
  token: "a".repeat(64),
});
const wait = async (predicate: () => boolean) => {
  for (let i = 0; i < 1000 && !predicate(); i++)
    await new Promise((resolve) => setTimeout(resolve, 1));
  expect(predicate()).toBe(true);
};

function fixture(
  options: {
    early?: boolean | "immediate";
    delayedWorkflow?: boolean;
    delayedAdmission?: boolean;
  } = {}
) {
  const values = new Map<string, unknown>();
  let alarm = 0;
  const storage = {
    async get<T>(key: string) {
      return structuredClone(values.get(key)) as T | undefined;
    },
    async put(entries: Record<string, unknown>) {
      for (const [key, value] of Object.entries(entries))
        values.set(key, structuredClone(value));
    },
    async list<T>({ prefix }: { prefix: string }) {
      return new Map(
        [...values]
          .filter(([key]) => key.startsWith(prefix))
          .sort()
          .map(([key, value]) => [key, structuredClone(value) as T])
      );
    },
    async setAlarm(time: number) {
      alarm = time;
    },
    async deleteAll() {
      values.clear();
    },
    async delete(keys: string[]) {
      keys.forEach((key) => values.delete(key));
    },
  };
  const tasks: Promise<unknown>[] = [];
  let executions = 0;
  let commits = 0;
  let cancelled = false;
  let holdCommit = false;
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  let upstreamRequest!: Request;
  let oldRequest!: Request;
  let commitRequest!: Request;
  let commitController!: ReadableStreamDefaultController<Uint8Array>;
  const state = {
    storage,
    waitUntil: (task: Promise<unknown>) => {
      tasks.push(task);
    },
  };
  const id = identity();
  const name = `${id.turnId}:${id.attemptId}`;
  let object: ChatDelivery;
  let dispatchWorkflow: () => Promise<void> = async () => {};
  let releaseAdmission: () => void = () => {};
  const control = async (action: string, stage?: "generate" | "commit") =>
    object.fetch(await workflowRequest("test-secret", name, action, stage));
  const env: ChatDeliveryEnv = {
    ...(options.early
      ? {
          CHAT_EXPERIMENTAL_EARLY_GENERATION:
            options.early === "immediate"
              ? ("immediate" as const)
              : ("after-admission" as const),
        }
      : {}),
    CHAT_DELIVERY_SECRET: "test-secret",
    CHAT_DELIVERY: {
      idFromName: (value) => value,
      get: () => ({ fetch: (request) => object.fetch(request) }),
    },
    CHAT_RESPONSE_WORKFLOW: {
      async create(input) {
        expect(input).toEqual({ id: name.replace(":", "-"), params: { name } });
        dispatchWorkflow = () => {
          const task = (async () => {
            for (const stage of ["generate", "commit"] as const) {
              let result: { phase: string } | null = null;
              for (let retry = 0; retry < 3; retry++) {
                try {
                  result = (await (await control("run", stage)).json()) as {
                    phase: string;
                  };
                  break;
                } catch {
                  /* Model a replay of the incomplete workflow step. */
                }
              }
              if (!result) {
                await control("workflow-fail");
                return;
              }
              if (result.phase !== "running" && result.phase !== "persisting")
                return;
            }
          })();
          tasks.push(task);
          return task;
        };
        if (!options.delayedWorkflow) void dispatchWorkflow();
        if (options.delayedAdmission)
          await new Promise<void>((resolve) => {
            releaseAdmission = resolve;
          });
        return {};
      },
      async get() {
        return { status: async () => ({ status: "running" }) };
      },
    },
    CHAT_EXECUTION: {
      async fetch(request) {
        expect(await verifyChatExecution(request.headers, "test-secret")).toBe(
          true
        );
        const stage = request.headers.get(EXECUTION_STAGE_HEADER);
        if (stage === "fail") return new Response(null, { status: 204 });
        if (stage === "commit") {
          commits++;
          commitRequest = request;
          if (holdCommit)
            return new Response(
              new ReadableStream({
                start(controller) {
                  commitController = controller;
                },
              })
            );
          expect(
            (
              await object.fetch(
                new Request("https://test/commit", {
                  method: "POST",
                  headers: request.headers,
                })
              )
            ).status
          ).toBe(204);
          const checkpoint = values.get("checkpoint") as RecoveryCheckpoint;
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  frame({ type: "start", messageId: "fixed-assistant" })
                );
                controller.enqueue(
                  frame({ type: "data-response", data: checkpoint.canonical })
                );
                controller.enqueue(
                  frame({ type: "finish", finishReason: "stop" })
                );
                controller.close();
              },
            })
          );
        }
        executions++;
        oldRequest = upstreamRequest;
        upstreamRequest = request;
        return new Response(
          new ReadableStream({
            start(controller) {
              upstream = controller;
            },
            cancel() {
              cancelled = true;
            },
          })
        );
      },
    },
  };
  object = new ChatDelivery(state, env);
  const request = (
    action: string,
    options: {
      owner?: string;
      token?: string;
      body?: string;
      after?: number;
      headers?: Headers;
    } = {}
  ) =>
    new Request(
      `https://test/${action}${options.after !== undefined ? `?after=${options.after}` : ""}`,
      {
        method: action === "stream" ? "GET" : "POST",
        headers: options.headers ?? {
          ...deliveryHeaders({ ...id, token: options.token ?? id.token }),
          [DELIVERY_OWNER_HEADER]: options.owner ?? "guest",
          [DELIVERY_TURN_HEADER]: id.turnId,
          [EXECUTION_FENCE_HEADER]:
            upstreamRequest?.headers.get(EXECUTION_FENCE_HEADER) ?? "0",
        },
        ...(["start", "checkpoint"].includes(action)
          ? { body: options.body ?? '{"message":"test"}' }
          : {}),
      }
    );
  const start = async () => {
    const response = await object.fetch(request("start"));
    await wait(() => executions === 1);
    return response;
  };
  const emit = (chunk: unknown) => upstream.enqueue(frame(chunk));
  const checkpoint = () =>
    object.fetch(
      request("checkpoint", {
        body: JSON.stringify({ canonical, executionTrace: [] }),
      })
    );
  const finish = async () => {
    expect((await checkpoint()).status).toBe(204);
    upstream.close();
    await Promise.all(tasks);
  };
  const reload = () => {
    object = new ChatDelivery(state, env);
  };
  const restart = () => {
    const previous = object;
    object = new ChatDelivery(state, env);
    upstream.error(new Error("Runtime reset"));
    return previous;
  };
  return {
    values,
    request,
    start,
    emit,
    finish,
    checkpoint,
    restart,
    reload,
    control,
    tasks,
    state,
    env,
    dispatchWorkflow: () => dispatchWorkflow(),
    releaseAdmission: () => releaseAdmission(),
    get object() {
      return object;
    },
    get executions() {
      return executions;
    },
    get commits() {
      return commits;
    },
    get cancelled() {
      return cancelled;
    },
    get upstreamRequest() {
      return upstreamRequest;
    },
    get oldRequest() {
      return oldRequest;
    },
    get alarm() {
      return alarm;
    },
    closeGeneration: () => upstream.close(),
    restartCommit: () => {
      object = new ChatDelivery(state, env);
      commitController.error(new Error("Runtime reset during commit"));
    },
    holdCommit: () => {
      holdCommit = true;
    },
    get commitRequest() {
      return commitRequest;
    },
    get commitController() {
      return commitController;
    },
  };
}

describe("workflow-backed chat delivery", () => {
  it("persists selection only for the operator-configured comparison attempt", async () => {
    const f = fixture({ delayedWorkflow: true }),
      request = f.request("start");
    f.env.CHAT_STARTUP_COMPARISON = JSON.stringify({
      expiresAt: Date.now() + 60_000,
      attemptIds: [request.headers.get("x-chat-attempt")],
    });
    const response = await f.object.fetch(request);
    await response.body!.cancel();
    await wait(() => f.executions === 1);
    expect(
      (f.values.get("metadata") as { earlyGeneration?: true }).earlyGeneration
    ).toBe(true);
    delete f.env.CHAT_STARTUP_COMPARISON;
    const workflow = f.dispatchWorkflow();
    await f.finish();
    await workflow;
    expect(f.executions).toBe(1);
    expect(f.commits).toBe(1);
  });
  for (const early of [false, true]) {
    it(`keeps recovery, checkpoint fencing and final publication with early startup ${early}`, async () => {
      const f = fixture({ early });
      const response = await f.start();
      await response.body!.cancel();
      const old = f.upstreamRequest;
      f.restart();
      await wait(() => f.executions === 2);
      expect(
        (
          await f.object.fetch(
            f.request("checkpoint", {
              headers: old.headers,
              body: JSON.stringify({ canonical, executionTrace: [] }),
            })
          )
        ).status
      ).toBe(409);
      await f.finish();
      const replay = await (await f.object.fetch(f.request("stream"))).text();
      expect((replay.match(/"type":"data-response"/g) ?? []).length).toBe(1);
      expect(f.commits).toBe(1);
    });
  }
  it("starts the experiment only after confirmed admission and joins delayed or duplicate callbacks", async () => {
    const f = fixture({
      early: true,
      delayedWorkflow: true,
      delayedAdmission: true,
    });
    const response = await f.object.fetch(f.request("start"));
    await response.body!.cancel();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(f.executions).toBe(0);
    delete f.env.CHAT_EXPERIMENTAL_EARLY_GENERATION;
    f.releaseAdmission();
    await wait(() => f.executions === 1);
    const original = f.upstreamRequest;
    const workflow = f.dispatchWorkflow(),
      duplicate = f.control("run", "generate");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(f.executions).toBe(1);
    expect(original.signal.aborted).toBe(false);
    await f.finish();
    await workflow;
    await duplicate;
    expect(f.executions).toBe(1);
    expect(f.commits).toBe(1);
  });
  it("keeps the default waiting for dispatch and persists experiment policy per attempt", async () => {
    const f = fixture({ delayedWorkflow: true });
    const response = await f.object.fetch(f.request("start"));
    await response.body!.cancel();
    await Promise.all(f.tasks);
    expect(f.executions).toBe(0);
    f.env.CHAT_EXPERIMENTAL_EARLY_GENERATION = "after-admission";
    const duplicate = await f.object.fetch(f.request("start"));
    await duplicate.body!.cancel();
    expect(f.executions).toBe(0);
    expect(
      (f.values.get("metadata") as { earlyGeneration?: true }).earlyGeneration
    ).toBeUndefined();
    const workflow = f.dispatchWorkflow();
    await wait(() => f.executions === 1);
    await f.finish();
    await workflow;
  });
  it("does not start early work on uncertain admission or after Stop wins admission", async () => {
    const uncertain = fixture({ early: true, delayedWorkflow: true });
    uncertain.env.CHAT_RESPONSE_WORKFLOW.create = async () => {
      throw new Error("Unknown admission");
    };
    uncertain.env.CHAT_RESPONSE_WORKFLOW.get = async () => {
      throw new Error("Not admitted");
    };
    const pending = await uncertain.object.fetch(uncertain.request("start"));
    await pending.body!.cancel();
    await Promise.all(uncertain.tasks);
    expect(uncertain.executions).toBe(0);
    const f = fixture({
      early: true,
      delayedWorkflow: true,
      delayedAdmission: true,
    });
    const response = await f.object.fetch(f.request("start"));
    await response.body!.cancel();
    expect((await f.object.fetch(f.request("stop"))).status).toBe(204);
    f.releaseAdmission();
    await Promise.all(f.tasks);
    expect(f.executions).toBe(0);
  });
  it("counts an early failure against the existing recovery budget even after owner restart", async () => {
    const f = fixture({ early: true, delayedWorkflow: true });
    let generationAttempts = 0;
    const execute = f.env.CHAT_EXECUTION.fetch;
    f.env.CHAT_EXECUTION.fetch = async (request) => {
      if (request.headers.get(EXECUTION_STAGE_HEADER) === "generate") {
        generationAttempts++;
        throw new Error("Read-only generation unavailable");
      }
      return execute(request);
    };
    const response = await f.object.fetch(f.request("start"));
    await response.body!.cancel();
    await wait(
      () =>
        (f.values.get("metadata") as { earlyFailurePending?: boolean })
          .earlyFailurePending === true
    );
    f.reload();
    await f.dispatchWorkflow();
    await Promise.all(f.tasks);
    expect(generationAttempts).toBe(3);
    expect((f.values.get("metadata") as { phase: string }).phase).toBe(
      "failed"
    );
  });
  it("reconciles a crash or uncertain admission using the original workflow ID", async () => {
    const f = fixture();
    const create = f.env.CHAT_RESPONSE_WORKFLOW.create;
    let attempts = 0;
    f.env.CHAT_RESPONSE_WORKFLOW.create = async (input) => {
      if (++attempts === 1) throw new Error("Admission response lost");
      return create(input);
    };
    f.env.CHAT_RESPONSE_WORKFLOW.get = async () => {
      throw new Error("Not created yet");
    };
    const response = await f.object.fetch(f.request("start"));
    await response.body!.cancel();
    await Promise.all(f.tasks);
    expect(f.executions).toBe(0);
    f.reload();
    await f.object.alarm();
    await wait(() => f.executions === 1);
    await f.finish();
    expect(attempts).toBe(2);
    expect((f.values.get("metadata") as { phase: string }).phase).toBe(
      "completed"
    );
  });
  it("persists previews before delivery, deduplicates POST and reconnects without another generation", async () => {
    const f = fixture();
    const response = await f.start();
    await response.body!.cancel();
    f.emit({ type: "start", messageId: "fixed-assistant" });
    f.emit({ type: "data-progress", transient: true, data: canonical });
    await wait(() => f.values.has("event:00000001"));
    const duplicate = await f.object.fetch(f.request("start"));
    await duplicate.body!.cancel();
    expect(f.executions).toBe(1);
    expect(
      (await f.object.fetch(f.request("start", { body: "changed" }))).status
    ).toBe(409);
    expect(
      (await f.object.fetch(f.request("stream", { owner: "another-user" })))
        .status
    ).toBe(403);
    expect(
      (await f.object.fetch(f.request("stream", { token: "b".repeat(64) })))
        .status
    ).toBe(403);
    expect(JSON.stringify([...f.values.values()])).not.toContain("test-secret");
    expect(JSON.stringify([...f.values.values()])).not.toContain(
      "a".repeat(64)
    );
    await f.finish();
    const replay = await (
      await f.object.fetch(f.request("stream", { after: 1 }))
    ).text();
    expect(replay).not.toContain("data-progress");
    expect(replay).toContain("Canonical");
    expect((replay.match(/"type":"data-response"/g) ?? []).length).toBe(1);
    expect(f.executions).toBe(1);
    expect(f.commits).toBe(1);
    expect(f.values.has("request")).toBe(false);
    expect(f.values.has("checkpoint")).toBe(false);
  });
  it("recovers an interrupted generation under the same attempt and rejects stale execution writes", async () => {
    const f = fixture();
    const response = await f.start();
    await response.body!.cancel();
    const old = f.upstreamRequest;
    f.emit({ type: "start", messageId: "fixed-assistant" });
    await wait(() => f.values.has("event:00000000"));
    f.restart();
    const attached = await f.object.fetch(f.request("stream"));
    await attached.body!.cancel();
    await wait(() => f.executions === 2);
    expect(
      (
        await f.object.fetch(
          f.request("checkpoint", {
            headers: old.headers,
            body: JSON.stringify({ canonical, executionTrace: [] }),
          })
        )
      ).status
    ).toBe(409);
    expect(
      (await f.object.fetch(f.request("commit", { headers: old.headers })))
        .status
    ).toBe(409);
    await f.finish();
    const result = await (await f.object.fetch(f.request("stream"))).text();
    expect(result).not.toContain("interrupted");
    expect((result.match(/"type":"data-response"/g) ?? []).length).toBe(1);
    expect((f.values.get("metadata") as { fence: number }).fence).toBe(3);
  });
  it("reuses the checkpoint after a commit-stage restart and publishes the final batch atomically", async () => {
    const f = fixture();
    f.holdCommit();
    const response = await f.start();
    await response.body!.cancel();
    expect((await f.checkpoint()).status).toBe(204);
    const stageOne = f.upstreamRequest;
    f.closeGeneration();
    await wait(() => f.commits === 1);
    const headers = f.commitRequest.headers;
    expect(
      (await f.object.fetch(f.request("commit", { headers }))).status
    ).toBe(204);
    f.commitController.enqueue(frame({ type: "text-start", id: "final" }));
    f.commitController.enqueue(
      frame({
        type: "text-delta",
        id: "final",
        delta: "Unpublished partial final",
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(JSON.stringify([...f.values.values()])).not.toContain(
      "Unpublished partial final"
    );
    // A failed commit stream is retried; the model stage remains checkpointed.
    f.restartCommit();
    await wait(() => f.commits === 2);
    expect(
      (
        await f.object.fetch(
          f.request("commit", { headers: f.commitRequest.headers })
        )
      ).status
    ).toBe(204);
    f.commitController.enqueue(
      frame({ type: "data-response", data: canonical })
    );
    f.commitController.enqueue(frame({ type: "finish", finishReason: "stop" }));
    f.commitController.close();
    await Promise.all(f.tasks);
    expect(f.executions).toBe(1);
    expect(stageOne.headers.get(EXECUTION_STAGE_HEADER)).toBe("generate");
    const replay = await (await f.object.fetch(f.request("stream"))).text();
    expect(replay).not.toContain("Unpublished partial final");
    expect((replay.match(/"type":"data-response"/g) ?? []).length).toBe(1);
  });
  it("Stop wins before the commit gate, survives a restart and prevents any recovery from publishing", async () => {
    const f = fixture();
    const response = await f.start();
    expect((await f.object.fetch(f.request("stop"))).status).toBe(204);
    await Promise.all(f.tasks);
    expect(f.cancelled).toBe(true);
    expect(f.upstreamRequest.signal.aborted).toBe(true);
    expect((await f.control("run", "generate")).status).toBe(200);
    expect(f.executions).toBe(1);
    expect(await response.text()).not.toContain("data-response");
    expect(f.values.has("request")).toBe(false);
    const early = fixture();
    expect((await early.object.fetch(early.request("stop"))).status).toBe(204);
    expect((await early.object.fetch(early.request("start"))).status).toBe(409);
    expect(early.executions).toBe(0);
  });
  it("bounds runtime and expiry, refuses unsigned workflow control and retains only the deduplication tombstone", async () => {
    const f = fixture();
    const response = await f.start();
    await response.body!.cancel();
    expect(
      (
        await f.object.fetch(
          new Request("https://test/run", { method: "POST" })
        )
      ).status
    ).toBe(403);
    const metadata = f.values.get("metadata") as Record<string, unknown>;
    await f.state.storage.put({
      metadata: { ...metadata, deadline: Date.now() - 1 },
    });
    expect((await (await f.control("run", "generate")).json()).phase).toBe(
      "failed"
    );
    const expiresAt = Date.now() - 1;
    await f.state.storage.put({
      metadata: {
        ...(f.values.get("metadata") as Record<string, unknown>),
        expiresAt,
      },
    });
    await f.object.alarm();
    expect([...f.values.keys()]).toEqual(["metadata"]);
    expect(f.values.get("metadata")).toEqual({ phase: "expired", expiresAt });
    expect((await f.object.fetch(f.request("start"))).status).toBe(410);
  });

  it("immediate early mode starts generation before workflow admission, commits without waiting for workflow dispatch, and ignores late workflow dispatch", async () => {
    const f = fixture({
      early: "immediate",
      delayedWorkflow: true,
      delayedAdmission: true,
    });
    const response = await f.object.fetch(f.request("start"));
    await wait(() => f.executions === 1);
    expect(f.executions).toBe(1);
    expect((await f.checkpoint()).status).toBe(204);
    f.closeGeneration();
    await wait(() => f.commits === 1);
    expect(f.commits).toBe(1);
    f.releaseAdmission();
    const workflow = f.dispatchWorkflow();
    await workflow;
    await Promise.all(f.tasks);
    expect(f.executions).toBe(1);
    expect(f.commits).toBe(1);
    const text = await response.text();
    expect((text.match(/"type":"data-response"/g) ?? []).length).toBe(1);
  });

  it("immediate early mode recovers an interrupted early commit via workflow step 2 without re-running generation", async () => {
    const f = fixture({ early: "immediate", delayedWorkflow: true });
    f.holdCommit();
    const response = await f.object.fetch(f.request("start"));
    await response.body!.cancel();
    await wait(() => f.executions === 1);
    expect((await f.checkpoint()).status).toBe(204);
    f.closeGeneration();
    await wait(() => f.commits === 1);
    expect(
      (
        await f.object.fetch(
          f.request("commit", { headers: f.commitRequest.headers })
        )
      ).status
    ).toBe(204);
    f.commitController.enqueue(
      frame({ type: "text-delta", id: "p", delta: "partial" })
    );
    f.restartCommit();
    const workflow = f.dispatchWorkflow();
    await wait(() => f.commits === 2);
    expect(
      (
        await f.object.fetch(
          f.request("commit", { headers: f.commitRequest.headers })
        )
      ).status
    ).toBe(204);
    f.commitController.enqueue(
      frame({ type: "data-response", data: canonical })
    );
    f.commitController.enqueue(frame({ type: "finish", finishReason: "stop" }));
    f.commitController.close();
    await workflow;
    await Promise.all(f.tasks);
    expect(f.executions).toBe(1);
    expect(f.commits).toBe(2);
    const replay = await (await f.object.fetch(f.request("stream"))).text();
    expect((replay.match(/"type":"data-response"/g) ?? []).length).toBe(1);
  });

  it("immediate early mode honors Stop while admission is pending and counts generate failures against recovery budget", async () => {
    const stopped = fixture({
      early: "immediate",
      delayedWorkflow: true,
      delayedAdmission: true,
    });
    const response = await stopped.object.fetch(stopped.request("start"));
    await wait(() => stopped.executions === 1);
    expect((await stopped.object.fetch(stopped.request("stop"))).status).toBe(
      204
    );
    stopped.releaseAdmission();
    await Promise.all(stopped.tasks);
    expect(stopped.commits).toBe(0);
    expect(await response.text()).not.toContain("data-response");

    const failed = fixture({ early: "immediate", delayedWorkflow: true });
    let attempts = 0;
    const baseFetch = failed.env.CHAT_EXECUTION.fetch;
    failed.env.CHAT_EXECUTION.fetch = async (req) => {
      if (req.headers.get(EXECUTION_STAGE_HEADER) === "generate") {
        attempts++;
        throw new Error("Read-only generation unavailable");
      }
      return baseFetch(req);
    };
    const r2 = await failed.object.fetch(failed.request("start"));
    await r2.body!.cancel();
    await wait(
      () =>
        (failed.values.get("metadata") as { earlyFailurePending?: boolean })
          .earlyFailurePending === true
    );
    failed.reload();
    await failed.dispatchWorkflow();
    await Promise.all(failed.tasks);
    expect(attempts).toBe(3);
    expect((failed.values.get("metadata") as { phase: string }).phase).toBe(
      "failed"
    );
  });

  it("Law 5: nextDeliveryAlarm always picks the single earliest active obligation", () => {
    const base = {
      owner: "guest",
      tokenHash: "h",
      payloadHash: "p",
      turnId: "t1",
      attemptId: "a1",
      phase: "running" as const,
      sequence: 0,
      bytes: 0,
      createdAt: 1000,
      expiresAt: 100_000,
      hasCanonical: false,
      workflowId: "wf-1",
      workflowAdmitted: false,
      deadline: 60_000,
    };

    // Unadmitted workflow schedules the earliest admission retry (now + 1000).
    expect(nextDeliveryAlarm(base, 5_000)).toBe(6_000);
    // If deadline is sooner than now + 1000, deadline wins.
    expect(nextDeliveryAlarm(base, 59_500)).toBe(60_000);
    // Once admitted, active turn deadline wins over retention expiry.
    expect(nextDeliveryAlarm({ ...base, workflowAdmitted: true }, 5_000)).toBe(
      60_000
    );
    // If retention expiry is earlier than deadline, expiry wins.
    expect(
      nextDeliveryAlarm(
        { ...base, workflowAdmitted: true, expiresAt: 50_000 },
        5_000
      )
    ).toBe(50_000);
    // Terminal deliveries schedule only retention expiry.
    expect(nextDeliveryAlarm({ ...base, phase: "completed" }, 5_000)).toBe(
      100_000
    );
    // Expired markers schedule no further alarm.
    expect(
      nextDeliveryAlarm({ phase: "expired", expiresAt: 100_000 }, 200_000)
    ).toBeNull();
  });
});
