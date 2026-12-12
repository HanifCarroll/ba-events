type InboxProgress = { attempts: number; phase?: "pending" | "acknowledging" };

type InboxState =
  | "processing"
  | "acknowledging"
  | "retry_wait"
  | "completed"
  | "exhausted";

export interface InboxSnapshot {
  readonly value: InboxState;
  readonly context: InboxProgress;
  readonly matches: (state: InboxState) => boolean;
}

function makeSnapshot(
  value: InboxState,
  context: InboxProgress
): InboxSnapshot {
  return {
    value,
    context,
    matches: (state) => value === state,
  };
}

/** Processing retries and acknowledgement retries have different side effects. */
export function createInboxLifecycle(input: InboxProgress) {
  let state: InboxState =
    input.phase === "acknowledging" ? "acknowledging" : "processing";
  let context: InboxProgress = { ...input };

  return {
    getSnapshot: () => makeSnapshot(state, context),
    send(type: "PROCESSED" | "FAILED" | "ACKNOWLEDGED"): InboxSnapshot {
      if (state === "processing") {
        if (type === "PROCESSED") {
          state = "acknowledging";
          context = { ...context, phase: "acknowledging" };
        } else if (type === "FAILED") {
          if (context.attempts >= 2) {
            state = "exhausted";
          } else {
            state = "retry_wait";
            context = { ...context, attempts: context.attempts + 1 };
          }
        }
      } else if (state === "acknowledging" && type === "ACKNOWLEDGED") {
        state = "completed";
      }
      return makeSnapshot(state, context);
    },
  };
}
