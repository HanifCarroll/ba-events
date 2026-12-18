import {
  WorkflowEntrypoint,
  WorkerEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { Schema } from "effect";

import {
  workflowRequest,
  type ExecutionStage,
} from "#features/chat/lib/delivery-protocol.ts";
import { createChatTiming } from "#features/chat/lib/timing.ts";

import type { ChatDeliveryEnv } from "./index.ts";

export type ChatWorkflowParams = { name: string };
const generationPolicy = {
  retries: { limit: 2, delay: "1 second", backoff: "constant" as const },
  timeout: "95 seconds",
};
const commitPolicy = {
  retries: { limit: 3, delay: "1 second", backoff: "constant" as const },
  timeout: "20 seconds",
};
const WorkflowCallResponseSchema = Schema.Struct({
  phase: Schema.String,
  fence: Schema.Finite,
});

const WorkflowInspectResponseSchema = Schema.Struct({
  phase: Schema.String,
  fence: Schema.Finite,
  checkpointed: Schema.Boolean,
  sequence: Schema.Finite,
  deadline: Schema.optional(Schema.Finite),
});

async function call<A>(
  env: ChatDeliveryEnv,
  name: string,
  action: string,
  schema: Schema.Decoder<A>,
  stage?: ExecutionStage
): Promise<A> {
  const stub = env.CHAT_DELIVERY.get(env.CHAT_DELIVERY.idFromName(name));
  const response = await stub.fetch(
    await workflowRequest(env.CHAT_DELIVERY_SECRET, name, action, stage)
  );
  if (!response.ok) throw new Error("Chat workflow delivery unavailable");
  return Schema.decodeUnknownSync(schema)(await response.json());
}
/** Generation and authoritative publication are separately checkpointed, idempotent stages. */
export class ChatResponseWorkflow extends WorkflowEntrypoint<
  ChatDeliveryEnv,
  ChatWorkflowParams
> {
  async run(event: WorkflowEvent<ChatWorkflowParams>, step: WorkflowStep) {
    const name = event.payload.name;
    createChatTiming({
      requestId: name.split(":").at(-1) ?? "",
      phase: "workflow",
      scope: "workflow",
    }).mark("workflow_started");
    try {
      const generated = await step.do(
        "generate validated response",
        generationPolicy,
        () =>
          call(this.env, name, "run", WorkflowCallResponseSchema, "generate")
      );
      if (generated.phase !== "running" && generated.phase !== "persisting")
        return generated;
      return await step.do(
        "commit and publish validated response",
        commitPolicy,
        () => call(this.env, name, "run", WorkflowCallResponseSchema, "commit")
      );
    } catch {
      return await step.do("close exhausted recovery", commitPolicy, () =>
        call(this.env, name, "workflow-fail", WorkflowCallResponseSchema)
      );
    }
  }
}
/** Operator access is binding-only. Live dogfood can reset its own object without a public chaos endpoint. */
export class ChatRecoveryAdmin extends WorkerEntrypoint<ChatDeliveryEnv> {
  async inspect(name: string) {
    return call(this.env, name, "inspect", WorkflowInspectResponseSchema);
  }
  async interrupt(name: string) {
    return call(this.env, name, "interrupt", WorkflowCallResponseSchema);
  }
}
