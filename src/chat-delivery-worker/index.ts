import { Clock, Data, Effect, Layer, Schema } from "effect";

import {
  ChatEventDecoder,
  CHAT_DONE,
  CHAT_PROGRESS_CHUNK,
  CHAT_RESPONSE_CHUNK,
  DELIVERY_ATTEMPT_HEADER,
  DELIVERY_CLIENT_IP_HEADER,
  DELIVERY_OFFSET_PARAM,
  DELIVERY_OWNER_HEADER,
  DELIVERY_PATH,
  DELIVERY_RETENTION_MS,
  DELIVERY_RUN_TIMEOUT_MS,
  DELIVERY_STREAM_HEADERS,
  DELIVERY_TOKEN_HEADER,
  DELIVERY_TURN_HEADER,
  EXECUTION_FENCE_HEADER,
  EXECUTION_STAGE_HEADER,
  canonicalKey,
  chatExecutionUrl,
  checkpointResponse,
  deliveryObjectName,
  encodeChatConnected,
  encodeChatEvent,
  eventData,
  parseCheckpoint,
  parseDeliveryIdentity,
  signChatExecution,
  verifyWorkflowRequest,
  type ChatDeliveryNamespace,
  type ExecutionStage,
  type RecoveryCheckpoint,
} from "#features/chat/lib/delivery-protocol.ts";
import { createChatTiming } from "#features/chat/lib/timing.ts";
import {
  createDoCoreLayer,
  createDoManagedRuntime,
  type DoCoreServices,
  type DoStateLike,
} from "#shared/lib/effect/do-runtime.ts";

import {
  canTransitionDelivery,
  isDeliveryTerminal,
  transitionDelivery,
  type DeliveryPhase,
} from "./lifecycle.ts";
import { openEnvelope, sealEnvelope, type SealedEnvelope } from "./recovery.ts";
import { selectedForEarlyStartup } from "./startup-experiment.ts";

type Storage = {
  get<T>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<void>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
  setAlarm(time: number): Promise<void>;
  deleteAll(): Promise<void>;
  delete(keys: string[]): Promise<unknown>;
};
type State = {
  storage: Storage;
  waitUntil(promise: Promise<unknown>): void;
  blockConcurrencyWhile?<T>(callback: () => Promise<T>): Promise<T>;
  abort?(reason: string): never;
};
export type ChatDeliveryEnv = {
  /** Local/preview experiment only; absent in production configuration. */
  CHAT_EXPERIMENTAL_EARLY_GENERATION?: "after-admission" | "immediate";
  /** Finite expiring operator-selected cohort; omitted from normal deployment. */
  CHAT_STARTUP_COMPARISON?: string;
  CHAT_EXECUTION: { fetch(request: Request): Promise<Response> };
  CHAT_DELIVERY_SECRET: string;
  CHAT_DELIVERY: ChatDeliveryNamespace;
  CHAT_RESPONSE_WORKFLOW: {
    create(input: { id: string; params: { name: string } }): Promise<unknown>;
    get(id: string): Promise<{ status(): Promise<unknown> }>;
  };
};
type Metadata = {
  owner: string;
  tokenHash: string;
  payloadHash: string;
  turnId: string;
  attemptId: string;
  phase: DeliveryPhase;
  sequence: number;
  bytes: number;
  createdAt: number;
  expiresAt: number;
  hasCanonical: boolean;
  workflowId?: string;
  workflowAdmitted?: boolean;
  fence?: number;
  deadline?: number;
  hasCheckpoint?: boolean;
  earlyGeneration?: true;
  earlyImmediate?: true;
  earlyFailurePending?: true;
};
type StoredMetadata = Metadata | { phase: "expired"; expiresAt: number };
type StoredEvent = { sequence: number; data: string };

const ADMISSION_RETRY_MS = 1000;

/**
 * Pure Law 5 alarm scheduler: compute the single earliest active obligation
 * across admission retry, active turn deadline, and retention expiry.
 * Every state transition schedules through this function so a later obligation
 * can never overwrite an earlier deadline.
 */
export function nextDeliveryAlarm(
  metadata: StoredMetadata,
  nowMs: number
): number | null {
  if (metadata.phase === "expired") return null;
  const candidates: number[] = [metadata.expiresAt];
  if (!isDeliveryTerminal(metadata)) {
    if (metadata.deadline !== undefined) {
      candidates.push(metadata.deadline);
      if (metadata.workflowId && !metadata.workflowAdmitted) {
        candidates.push(
          Math.min(nowMs + ADMISSION_RETRY_MS, metadata.deadline)
        );
      }
    } else if (metadata.workflowId && !metadata.workflowAdmitted) {
      candidates.push(nowMs + ADMISSION_RETRY_MS);
    }
  }
  return Math.min(...candidates);
}

const encoder = new TextEncoder();
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const MAX_SUBSCRIBERS = 4;
const chunkSchema = Schema.Struct({
  type: Schema.String,
  data: Schema.optional(Schema.Unknown),
  finishReason: Schema.optional(Schema.String),
});
const chunkJsonSchema = Schema.fromJsonString(chunkSchema);
function parseChunk(data: string): typeof chunkSchema.Type {
  const parsed = Schema.decodeResult(chunkJsonSchema)(data);
  if (parsed._tag !== "Success") throw new Error("Invalid chat event");
  return parsed.success;
}
const terminal = isDeliveryTerminal;
const encode = (event: StoredEvent) =>
  encodeChatEvent(event.data, event.sequence);
async function digest(value: string): Promise<string> {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value))
    ),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");
}

export type ChatDeliveryServices = DoCoreServices;

export class ChatDeliveryRuntimeError extends Data.TaggedError(
  "ChatDeliveryRuntimeError"
)<{
  readonly operation: string;
  readonly message: string;
  readonly cause: unknown;
}> {}

/**
 * Builds the Effect layer for a ChatDelivery Durable Object instance,
 * exported cleanly so @anomaly/tear-cloudflare can wire it in tests.
 */
export function createChatDeliveryLayer(
  state: DoStateLike,
  env: Partial<ChatDeliveryEnv> = {}
): Layer.Layer<ChatDeliveryServices> {
  return createDoCoreLayer(state, env);
}

/** One bounded producer per attempt, independently of its browser subscribers. */
export class ChatDelivery {
  private queue: Promise<unknown> = Promise.resolve();
  private producer: AbortController | null = null;
  private admission: Promise<void> | null = null;
  private activeWork: {
    stage: ExecutionStage;
    fence: number;
    work: Promise<void>;
    workflowJoined: boolean;
  } | null = null;
  private subscribers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  private readonly runtime: ReturnType<
    typeof createDoManagedRuntime<ChatDeliveryServices, never>
  >;

  constructor(
    private readonly state: State,
    private readonly env: ChatDeliveryEnv,
    buildLayer: (
      doState: DoStateLike,
      doEnv: ChatDeliveryEnv
    ) => Layer.Layer<ChatDeliveryServices> = createChatDeliveryLayer
  ) {
    this.runtime = createDoManagedRuntime(this.state, this.env, (s, e) =>
      buildLayer(s, (e ?? {}) as ChatDeliveryEnv)
    );
  }

  private nowMs(): Promise<number> {
    return this.runtime.runPromise(Clock.currentTimeMillis);
  }

  private serialize<T>(run: () => Promise<T>): Promise<T> {
    const task = this.queue.then(run);
    this.queue = task.catch(() => {});
    return task;
  }

  private async authorize(
    request: Request,
    metadata: Metadata
  ): Promise<boolean> {
    const identity = parseDeliveryIdentity(
      request.headers.get(DELIVERY_TURN_HEADER),
      request.headers
    );
    return (
      !!identity &&
      identity.turnId === metadata.turnId &&
      identity.attemptId === metadata.attemptId &&
      request.headers.get(DELIVERY_OWNER_HEADER) === metadata.owner &&
      (await digest(identity.token)) === metadata.tokenHash
    );
  }

  async fetch(request: Request): Promise<Response> {
    await this.runtime.ensure();
    return this.runtime.runPromise(
      Effect.tryPromise({
        try: () => this.handleFetch(request),
        catch: (cause) =>
          new ChatDeliveryRuntimeError({
            operation: "fetch",
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
      }).pipe(Effect.withSpan("ChatDelivery.fetch"), Effect.orDie)
    );
  }

  private async handleFetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (
      ["run", "workflow-fail", "inspect", "interrupt"].includes(
        url.pathname.slice(1)
      )
    ) {
      if (
        !(await verifyWorkflowRequest(request, this.env.CHAT_DELIVERY_SECRET))
      )
        return new Response(null, { status: 403 });
      const metadata = await this.state.storage.get<StoredMetadata>("metadata");
      if (
        !metadata ||
        metadata.phase === "expired" ||
        deliveryObjectName(metadata) !== url.searchParams.get("name")
      )
        return new Response(null, { status: 410 });
      if (url.pathname === "/inspect")
        return Response.json({
          phase: metadata.phase,
          fence: metadata.fence ?? 0,
          checkpointed: !!metadata.hasCheckpoint,
          sequence: metadata.sequence,
          deadline: metadata.deadline,
        });
      if (url.pathname === "/interrupt") {
        if (terminal(metadata)) return new Response(null, { status: 409 });
        this.state.abort?.("Operator chat recovery test");
        throw new Error("Object reset unavailable");
      }
      if (url.pathname === "/workflow-fail") {
        await this.serialize(async () => {
          const current =
            await this.state.storage.get<StoredMetadata>("metadata");
          if (current && current.phase !== "expired" && !terminal(current)) {
            this.producer?.abort();
            await this.fail(
              current,
              "The response was interrupted. Please retry."
            );
          }
        });
        return Response.json({ phase: "failed", fence: metadata.fence ?? 0 });
      }
      const stage = url.searchParams.get("stage");
      if (stage !== "generate" && stage !== "commit")
        return new Response(null, { status: 400 });
      return this.run(stage);
    }
    if (url.pathname === DELIVERY_PATH.start && request.method === "POST")
      return this.start(request);
    return this.serialize(async () => {
      let metadata = await this.state.storage.get<StoredMetadata>("metadata");
      if (
        !metadata &&
        url.pathname === DELIVERY_PATH.stop &&
        request.method === "POST"
      ) {
        const identity = parseDeliveryIdentity(
          request.headers.get(DELIVERY_TURN_HEADER),
          request.headers
        );
        const owner = request.headers.get(DELIVERY_OWNER_HEADER);
        if (!identity || !owner) return new Response(null, { status: 400 });
        const now = await this.nowMs();
        metadata = {
          owner,
          tokenHash: await digest(identity.token),
          payloadHash: "",
          turnId: identity.turnId,
          attemptId: identity.attemptId,
          phase: "cancelled",
          sequence: 0,
          bytes: 0,
          createdAt: now,
          expiresAt: now + DELIVERY_RETENTION_MS,
          hasCanonical: false,
        };
        await this.state.storage.put({ metadata });
        await this.fail(metadata, "Response stopped");
        return new Response(null, { status: 204 });
      }
      if (
        !metadata ||
        metadata.phase === "expired" ||
        metadata.expiresAt <= (await this.nowMs())
      )
        return new Response(null, { status: 410 });
      if (!(await this.authorize(request, metadata)))
        return new Response(null, { status: 403 });
      if (
        url.pathname === DELIVERY_PATH.checkpoint ||
        url.pathname === DELIVERY_PATH.commit
      ) {
        if (
          metadata.workflowId &&
          Number(request.headers.get(EXECUTION_FENCE_HEADER)) !== metadata.fence
        )
          return new Response(null, { status: 409 });
        if (terminal(metadata) || !this.producer)
          return new Response(null, { status: 409 });
        if (url.pathname === DELIVERY_PATH.checkpoint) {
          if (request.method === "GET")
            return checkpointResponse(
              (await this.state.storage.get<RecoveryCheckpoint>(
                "checkpoint"
              )) ?? null
            );
          if (
            request.method !== "POST" ||
            !canTransitionDelivery(metadata, "CHECKPOINT")
          )
            return new Response(null, { status: 409 });
          const body = await request.text();
          if (encoder.encode(body).byteLength > 512 * 1024)
            return new Response(null, { status: 413 });
          let rawCheckpoint: unknown;
          try {
            rawCheckpoint = JSON.parse(body);
          } catch {
            return new Response(null, { status: 400 });
          }
          const checkpoint = parseCheckpoint(rawCheckpoint);
          if (!checkpoint) return new Response(null, { status: 400 });
          transitionDelivery(metadata, "CHECKPOINT");
          // A short publication budget remains inside the original two-minute turn claim.
          metadata.deadline = Math.min(
            metadata.createdAt + DELIVERY_RUN_TIMEOUT_MS + 20_000,
            (await this.nowMs()) + 20_000
          );
          await this.state.storage.put({ metadata, checkpoint });
          await this.syncAlarm(metadata);
          return new Response(null, { status: 204 });
        }
      }
      if (url.pathname === DELIVERY_PATH.commit && request.method === "POST") {
        if (!canTransitionDelivery(metadata, "COMMIT") || !this.producer)
          return new Response(null, { status: 409 });
        transitionDelivery(metadata, "COMMIT");
        await this.state.storage.put({ metadata });
        return new Response(null, { status: 204 });
      }
      if (url.pathname === DELIVERY_PATH.stop && request.method === "POST") {
        if (metadata.phase === "persisting" || metadata.phase === "completed")
          return new Response(null, { status: 409 });
        if (!terminal(metadata)) {
          transitionDelivery(metadata, "CANCEL");
          await this.state.storage.put({ metadata });
          this.producer?.abort();
          await this.fail(metadata, "Response stopped");
        }
        return new Response(null, { status: 204 });
      }
      if (url.pathname !== DELIVERY_PATH.stream || request.method !== "GET")
        return new Response(null, { status: 404 });
      // Workflows recover new attempts; pre-workflow attempts retain their old fail-closed policy.
      if (!terminal(metadata) && !this.producer && !metadata.workflowId)
        await this.fail(
          metadata,
          "The response was interrupted. Please retry."
        );
      return this.subscribe(
        metadata,
        url.searchParams.get(DELIVERY_OFFSET_PARAM)
      );
    });
  }

  private async start(request: Request): Promise<Response> {
    const body = await request.text();
    if (encoder.encode(body).byteLength > 128 * 1024)
      return new Response(null, { status: 413 });
    const identity = parseDeliveryIdentity(
      request.headers.get(DELIVERY_TURN_HEADER),
      request.headers
    );
    const owner = request.headers.get(DELIVERY_OWNER_HEADER);
    if (
      !identity ||
      !owner ||
      !this.env.CHAT_DELIVERY_SECRET ||
      !this.env.CHAT_RESPONSE_WORKFLOW
    )
      return new Response(null, { status: 400 });
    const timing = createChatTiming({
      requestId: identity.attemptId,
      phase: "delivery",
      scope: "delivery_start",
    });
    const tokenHash = await digest(identity.token);
    const payloadHash = await digest(body);
    return this.serialize(async () => {
      let metadata = await this.state.storage.get<StoredMetadata>("metadata");
      if (metadata) {
        if (
          metadata.phase === "expired" ||
          metadata.expiresAt <= (await this.nowMs())
        )
          return new Response(null, { status: 410 });
        if (
          !(await this.authorize(request, metadata)) ||
          metadata.payloadHash !== payloadHash
        )
          return new Response(null, { status: 409 });
        if (!terminal(metadata) && !this.producer && !metadata.workflowId)
          await this.fail(
            metadata,
            "The response was interrupted. Please retry."
          );
      } else {
        const now = await this.nowMs();
        const name = `${identity.turnId}-${identity.attemptId}`;
        metadata = {
          owner,
          tokenHash,
          payloadHash,
          turnId: identity.turnId,
          attemptId: identity.attemptId,
          phase: "running",
          sequence: 0,
          bytes: 0,
          hasCanonical: false,
          createdAt: now,
          expiresAt: now + DELIVERY_RETENTION_MS,
          workflowId: name,
          fence: 0,
          deadline: now + DELIVERY_RUN_TIMEOUT_MS,
          hasCheckpoint: false,
        };
        const earlyMode = this.env.CHAT_EXPERIMENTAL_EARLY_GENERATION;
        if (
          earlyMode === "after-admission" ||
          earlyMode === "immediate" ||
          selectedForEarlyStartup(
            this.env.CHAT_STARTUP_COMPARISON,
            identity.attemptId,
            now
          )
        ) {
          metadata.earlyGeneration = true;
          if (earlyMode === "immediate") metadata.earlyImmediate = true;
        }
        const headers = new Headers();
        for (const key of [
          "cookie",
          "authorization",
          DELIVERY_TOKEN_HEADER,
          DELIVERY_ATTEMPT_HEADER,
          DELIVERY_OWNER_HEADER,
          DELIVERY_TURN_HEADER,
          DELIVERY_CLIENT_IP_HEADER,
        ]) {
          const value = request.headers.get(key);
          if (value) headers.set(key, value);
        }
        headers.set("content-type", "application/json");
        const envelope = await sealEnvelope(
          { url: request.url, headers: [...headers], body },
          this.env.CHAT_DELIVERY_SECRET,
          name
        );
        await this.state.storage.put({ metadata, request: envelope });
        timing.mark("durable_input_ready");
        // Reconcile admission after a crash between durable input and workflow creation.
        await this.syncAlarm(metadata, now);
        // The workflow stores only an opaque object reference; credentials stay encrypted and bounded here.
        this.state.waitUntil(this.ensureWorkflow(metadata));
        if (metadata.earlyImmediate)
          this.state.waitUntil(this.runImmediateEarly());
      }
      return this.subscribe(metadata, null);
    });
  }

  private async runImmediateEarly(): Promise<void> {
    try {
      await this.run("generate", "admission");
      const shouldCommit = await this.serialize(async () => {
        const current =
          await this.state.storage.get<StoredMetadata>("metadata");
        return (
          !!current &&
          current.phase === "running" &&
          current.earlyImmediate === true &&
          current.hasCheckpoint === true &&
          !this.activeWork
        );
      });
      if (shouldCommit) await this.run("commit", "admission");
    } catch {
      // Failure is recorded (earlyFailurePending on generate) and recovered by the Workflow.
    }
  }

  private async ensureWorkflow(metadata: Metadata): Promise<void> {
    if (this.admission) return this.admission;
    this.admission = (async () => {
      const timing = createChatTiming({
        requestId: metadata.attemptId,
        phase: "delivery",
        scope: "admission",
        admittedAtMs: metadata.createdAt,
      });
      timing.mark("workflow_admission_start");
      let admitted = false;
      try {
        await this.env.CHAT_RESPONSE_WORKFLOW.create({
          id: metadata.workflowId!,
          params: { name: deliveryObjectName(metadata) },
        });
        admitted = true;
      } catch {
        try {
          await (
            await this.env.CHAT_RESPONSE_WORKFLOW.get(metadata.workflowId!)
          ).status();
          admitted = true;
        } catch {
          /* The alarm retries an uncertain admission without changing its ID. */
        }
      }
      timing.mark(
        admitted ? "workflow_admitted" : "workflow_admission_unknown"
      );
      const startEarly = await this.serialize(async () => {
        const current =
          await this.state.storage.get<StoredMetadata>("metadata");
        if (!current || current.phase === "expired" || terminal(current))
          return false;
        if (admitted) {
          current.workflowAdmitted = true;
          await this.state.storage.put({ metadata: current });
        }
        await this.syncAlarm(current);
        return (
          admitted &&
          current.earlyGeneration === true &&
          !current.hasCheckpoint &&
          (current.fence ?? 0) === 0
        );
      });
      // Workflow recovery remains the owner; an early producer only removes
      // the wait for its callback. Failure is recovered by that same Workflow.
      if (startEarly)
        this.state.waitUntil(
          this.run("generate", "admission").then(
            () => undefined,
            () => undefined
          )
        );
    })();
    try {
      await this.admission;
    } finally {
      this.admission = null;
    }
  }

  private async run(
    stage: ExecutionStage,
    source: "workflow" | "admission" = "workflow"
  ): Promise<Response> {
    const task = await this.serialize(async () => {
      const metadata = await this.state.storage.get<StoredMetadata>("metadata");
      if (!metadata || metadata.phase === "expired")
        return { phase: "expired", fence: 0 };
      const timing = createChatTiming({
        requestId: metadata.attemptId,
        phase: stage,
        scope: "dispatch",
        admittedAtMs: metadata.createdAt,
      });
      timing.mark(
        source === "admission"
          ? "admitted_generation_start"
          : "workflow_dispatch_received"
      );
      if (terminal(metadata))
        return { phase: metadata.phase, fence: metadata.fence ?? 0 };
      if (metadata.deadline! <= (await this.nowMs())) {
        this.producer?.abort();
        await this.fail(metadata, "The response timed out. Please retry.");
        return { phase: "failed", fence: metadata.fence ?? 0 };
      }
      if (stage === "generate" && metadata.hasCheckpoint)
        return { phase: metadata.phase, fence: metadata.fence ?? 0 };
      if (
        stage === "generate" &&
        source === "workflow" &&
        metadata.earlyFailurePending
      ) {
        delete metadata.earlyFailurePending;
        await this.state.storage.put({ metadata });
        const active = this.activeWork;
        if (active && active.fence === metadata.fence)
          active.workflowJoined = true;
        // Consume the failed early execution as the first workflow attempt,
        // including after restart, rather than buying an additional retry.
        throw new Error("Early generation failed before workflow dispatch");
      }
      if (
        metadata.earlyGeneration &&
        this.activeWork?.stage === stage &&
        this.activeWork.fence === metadata.fence
      ) {
        timing.mark("existing_producer_joined");
        if (source === "workflow") this.activeWork.workflowJoined = true;
        return this.activeWork;
      }
      if (stage === "commit" && !metadata.hasCheckpoint)
        throw new Error("Missing validated checkpoint");
      const sealed = await this.state.storage.get<SealedEnvelope>("request");
      if (!sealed) throw new Error("Missing recovery request");
      const envelope = await openEnvelope(
        sealed,
        this.env.CHAT_DELIVERY_SECRET,
        metadata.workflowId!
      );
      this.producer?.abort();
      const controller = new AbortController();
      this.producer = controller;
      const fence = (metadata.fence ?? 0) + 1;
      metadata.fence = fence;
      await this.state.storage.put({ metadata });
      const headers = new Headers(envelope.headers);
      headers.set(EXECUTION_FENCE_HEADER, String(fence));
      headers.set(EXECUTION_STAGE_HEADER, stage);
      // The promise is returned inside an object so serialization does not await the producer.
      const active = {
        stage,
        fence,
        workflowJoined: source === "workflow",
        work: this.produce(
          new Request(envelope.url, { method: "POST", headers }),
          envelope.body,
          controller,
          stage,
          fence,
          metadata.createdAt
        ),
      };
      if (
        metadata.earlyGeneration &&
        source === "admission" &&
        stage === "generate"
      )
        active.work = active.work.catch(async (cause) => {
          await this.serialize(async () => {
            const current =
              await this.state.storage.get<StoredMetadata>("metadata");
            if (
              current &&
              current.phase !== "expired" &&
              !terminal(current) &&
              current.fence === fence &&
              !current.hasCheckpoint &&
              !active.workflowJoined
            ) {
              current.earlyFailurePending = true;
              await this.state.storage.put({ metadata: current });
            }
          });
          throw cause;
        });
      this.activeWork = active;
      const clear = () => {
        if (this.activeWork === active) this.activeWork = null;
      };
      void active.work.then(clear, clear);
      return active;
    });
    if ("work" in task) await task.work;
    const current = await this.state.storage.get<StoredMetadata>("metadata");
    if (
      current &&
      current.phase !== "expired" &&
      !terminal(current) &&
      current.fence !== task.fence
    )
      throw new Error("Superseded workflow execution");
    return Response.json({
      phase: current?.phase ?? "expired",
      fence: task.fence,
    });
  }

  private async produce(
    request: Request,
    body: string,
    controller: AbortController,
    stage: ExecutionStage,
    fence: number,
    admittedAtMs: number
  ): Promise<void> {
    let completed = false;
    let previewPublished = false;
    const timing = createChatTiming({
      requestId: request.headers.get(DELIVERY_ATTEMPT_HEADER) ?? "",
      phase: stage,
      scope: "producer",
      admittedAtMs,
    });
    const batch: string[] = [];
    let batchBytes = 0;
    try {
      const headers = new Headers(request.headers);
      await signChatExecution(headers, this.env.CHAT_DELIVERY_SECRET);
      const url = chatExecutionUrl(request.url);
      timing.mark("execution_fetch_start");
      const response = await this.env.CHAT_EXECUTION.fetch(
        new Request(url, {
          method: "POST",
          headers,
          body,
          signal: controller.signal,
        })
      );
      timing.mark("execution_headers");
      if (!response.ok || !response.body)
        throw new Error("Chat execution unavailable");
      const reader = response.body.getReader();
      const cancelReader = () => {
        void reader.cancel().catch(() => {});
      };
      controller.signal.addEventListener("abort", cancelReader, { once: true });
      if (controller.signal.aborted) cancelReader();
      const decoder = new TextDecoder();
      const events = new ChatEventDecoder();
      try {
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const frame of events.push(
            decoder.decode(value, { stream: true })
          )) {
            const data = eventData(frame);
            const currentFence = fence;
            if (data && data !== CHAT_DONE)
              // oxlint-disable-next-line no-loop-func -- sequential serialize() awaited per frame
              await this.serialize(async () => {
                const metadata =
                  await this.state.storage.get<StoredMetadata>("metadata");
                if (
                  metadata &&
                  metadata.phase !== "expired" &&
                  !terminal(metadata) &&
                  metadata.fence === currentFence
                ) {
                  if (stage === "commit") {
                    batchBytes += encoder.encode(data).byteLength;
                    if (batchBytes > 512 * 1024)
                      throw new Error("Final response exceeds delivery limit");
                    batch.push(data);
                    const parsedChunk = parseChunk(data);
                    if (parsedChunk.type === "finish") {
                      await this.publishFinal(metadata, batch);
                      timing.mark("final_published");
                      completed = true;
                    }
                  } else {
                    await this.append(metadata, data);
                    completed ||= terminal(metadata);
                    const parsedChunk = parseChunk(data);
                    if (
                      !previewPublished &&
                      parsedChunk.type === CHAT_PROGRESS_CHUNK
                    ) {
                      previewPublished = true;
                      timing.mark("first_preview_published");
                    }
                  }
                }
              });
          }
        }
      } finally {
        controller.signal.removeEventListener("abort", cancelReader);
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    } finally {
      if (this.producer === controller) this.producer = null;
    }
    const current = await this.state.storage.get<StoredMetadata>("metadata");
    if (
      current &&
      current.phase !== "expired" &&
      !terminal(current) &&
      current.fence === fence &&
      !(stage === "generate" && current.hasCheckpoint) &&
      !completed
    )
      throw new Error("Recoverable chat execution interruption");
  }

  private async publishFinal(
    metadata: Metadata,
    batch: string[]
  ): Promise<void> {
    const checkpoint =
      await this.state.storage.get<RecoveryCheckpoint>("checkpoint");
    const chunks = batch.map(parseChunk);
    const canonicals = chunks.filter(
      (chunk) => chunk.type === CHAT_RESPONSE_CHUNK
    );
    const last = chunks.at(-1);
    if (
      last?.type !== "finish" ||
      canonicals.length !== 1 ||
      last.finishReason !== "stop" ||
      metadata.phase !== "persisting" ||
      !checkpoint ||
      canonicalKey(canonicals[0].data) !== canonicalKey(checkpoint.canonical)
    ) {
      if (canonicals.length === 0 && last?.finishReason === "error") {
        await this.fail(
          metadata,
          "The response was interrupted. Please retry."
        );
        return;
      }
      throw new Error("Invalid checkpoint publication");
    }
    const bytes = batch.map((data) => encoder.encode(data).byteLength);
    if (
      bytes.some((size) => size > 128 * 1024) ||
      metadata.bytes + bytes.reduce((a, b) => a + b, 0) > MAX_LOG_BYTES
    )
      throw new Error("Chat delivery limit exceeded");
    const entries: Record<string, unknown> = {};
    const events = batch.map((data) => ({
      sequence: metadata.sequence++,
      data,
    }));
    for (const event of events)
      entries[`event:${String(event.sequence).padStart(8, "0")}`] = event;
    metadata.bytes += bytes.reduce((a, b) => a + b, 0);
    transitionDelivery(metadata, "CANONICAL");
    transitionDelivery(metadata, "COMPLETE");
    // Completion is one atomic durable batch: a restart cannot leave a half-published final response.
    await this.state.storage.put({ ...entries, metadata });
    for (const event of events)
      for (const subscriber of this.subscribers) {
        try {
          subscriber.enqueue(encode(event));
        } catch {
          this.subscribers.delete(subscriber);
        }
      }
    this.closeSubscribers();
    await this.state.storage.delete(["request", "checkpoint"]);
    await this.syncAlarm(metadata);
  }

  private async append(metadata: Metadata, data: string): Promise<void> {
    const chunk = parseChunk(data);
    if (
      chunk.type === CHAT_RESPONSE_CHUNK &&
      !canTransitionDelivery(metadata, "CANONICAL")
    ) {
      throw new Error("Canonical response requires the commit gate");
    }
    const bytes = encoder.encode(data).byteLength;
    const limit =
      chunk.type === "error" || chunk.type === "finish"
        ? MAX_LOG_BYTES
        : MAX_LOG_BYTES - 2048;
    if (bytes > 128 * 1024 || metadata.bytes + bytes > limit)
      throw new Error("Chat delivery limit exceeded");
    if (chunk.type === CHAT_RESPONSE_CHUNK)
      transitionDelivery(metadata, "CANONICAL");
    if (chunk.type === "finish" && !terminal(metadata)) {
      transitionDelivery(
        metadata,
        chunk.finishReason === "stop" && metadata.hasCanonical
          ? "COMPLETE"
          : "FAIL"
      );
    }
    const event: StoredEvent = { sequence: metadata.sequence++, data };
    metadata.bytes += bytes;
    // Persist before publishing. A reconnect sees exactly the ordered durable prefix.
    await this.state.storage.put({
      metadata,
      [`event:${String(event.sequence).padStart(8, "0")}`]: event,
    });
    for (const subscriber of this.subscribers) {
      try {
        subscriber.enqueue(encode(event));
      } catch {
        this.subscribers.delete(subscriber);
      }
    }
    if (chunk.type === "finish") {
      this.closeSubscribers();
      await this.state.storage.delete(["request", "checkpoint"]);
      await this.syncAlarm(metadata);
    }
  }

  private async fail(metadata: Metadata, errorText: string): Promise<void> {
    // Best-effort guarded claim cleanup never acquires or extends ownership.
    if (metadata.workflowId) {
      try {
        const sealed = await this.state.storage.get<SealedEnvelope>("request");
        if (sealed) {
          const envelope = await openEnvelope(
            sealed,
            this.env.CHAT_DELIVERY_SECRET,
            metadata.workflowId
          );
          const url = chatExecutionUrl(envelope.url);
          const headers = new Headers(envelope.headers);
          headers.set(EXECUTION_FENCE_HEADER, String(metadata.fence ?? 0));
          headers.set(EXECUTION_STAGE_HEADER, "fail");
          await signChatExecution(headers, this.env.CHAT_DELIVERY_SECRET);
          await this.env.CHAT_EXECUTION.fetch(
            new Request(url, {
              method: "POST",
              headers,
              body: envelope.body,
              signal: AbortSignal.timeout(3000),
            })
          );
        }
      } catch {
        /* Original claim bounds remain authoritative when cleanup is unavailable. */
      }
    }
    // Append through the same ordered path, including for interrupted object instances.
    if (metadata.sequence === 0)
      await this.append(
        metadata,
        JSON.stringify({ type: "start", messageId: metadata.turnId })
      );
    await this.append(metadata, JSON.stringify({ type: "error", errorText }));
    await this.append(
      metadata,
      JSON.stringify({ type: "finish", finishReason: "error" })
    );
  }

  private async subscribe(
    metadata: Metadata,
    afterValue: string | null
  ): Promise<Response> {
    const after = afterValue === null ? -1 : Number(afterValue);
    if (
      !Number.isSafeInteger(after) ||
      after < -1 ||
      (after >= metadata.sequence && after !== -1)
    )
      return new Response(null, { status: 400 });
    if (this.subscribers.size >= MAX_SUBSCRIBERS)
      return new Response(null, { status: 429 });
    let subscriber: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        subscriber = controller;
      },
      cancel: () => {
        this.subscribers.delete(subscriber);
      },
    });
    const entries = await this.state.storage.list<StoredEvent>({
      prefix: "event:",
    });
    for (const event of entries.values())
      if (event.sequence > after) subscriber!.enqueue(encode(event));
    if (terminal(metadata)) {
      subscriber!.enqueue(encodeChatEvent(CHAT_DONE));
      subscriber!.close();
    } else {
      subscriber!.enqueue(encodeChatConnected());
      this.subscribers.add(subscriber!);
    }
    return new Response(stream, { headers: DELIVERY_STREAM_HEADERS });
  }

  private closeSubscribers(): void {
    for (const subscriber of this.subscribers) {
      try {
        subscriber.enqueue(encodeChatEvent(CHAT_DONE));
        subscriber.close();
      } catch {
        /* Already disconnected. */
      }
    }
    this.subscribers.clear();
  }

  async alarm(): Promise<void> {
    await this.runtime.ensure();
    return this.runtime.runPromise(
      Effect.tryPromise({
        try: () => this.handleAlarm(),
        catch: (cause) =>
          new ChatDeliveryRuntimeError({
            operation: "alarm",
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
      }).pipe(Effect.withSpan("ChatDelivery.alarm"), Effect.orDie)
    );
  }

  private async syncAlarm(
    metadata: StoredMetadata,
    nowMs?: number
  ): Promise<void> {
    const target = nextDeliveryAlarm(metadata, nowMs ?? (await this.nowMs()));
    if (target !== null) {
      await this.state.storage.setAlarm(target);
    }
  }

  private async handleAlarm(): Promise<void> {
    await this.serialize(async () => {
      const metadata = await this.state.storage.get<StoredMetadata>("metadata");
      if (!metadata || metadata.phase === "expired") return;
      const now = await this.nowMs();
      if (metadata.expiresAt <= now) {
        this.producer?.abort();
        this.closeSubscribers();
        await this.state.storage.deleteAll();
        // Keep only an expiry marker: no user identity, hashes or response content.
        await this.state.storage.put({
          metadata: { phase: "expired", expiresAt: metadata.expiresAt },
        });
        return;
      }
      if (!terminal(metadata)) {
        if (
          metadata.workflowId &&
          !metadata.workflowAdmitted &&
          metadata.deadline !== undefined &&
          metadata.deadline > now
        ) {
          this.state.waitUntil(this.ensureWorkflow(metadata));
          await this.syncAlarm(metadata, now);
          return;
        }
        if (metadata.deadline !== undefined && metadata.deadline > now) {
          await this.syncAlarm(metadata, now);
          return;
        }
        this.producer?.abort();
        await this.fail(metadata, "The response timed out. Please retry.");
      }
      await this.syncAlarm(metadata, now);
    });
  }
}

// No public execution surface. The web Worker reaches the class through its binding.
export default { fetch: () => new Response(null, { status: 404 }) };
