import {
  CHAT_EXECUTION_PATH,
  DELIVERY_ATTEMPT_HEADER,
  EXECUTION_STAGE_HEADER,
} from "#shared/contracts/chat-delivery.ts";
import type {
  ChatTiming,
  ChatTimingPhase,
  ChatTimingStage,
} from "#shared/contracts/chat-timing.ts";
import { UUID_RE } from "#shared/contracts/primitives.ts";
import { logger } from "#shared/lib/logger.ts";
export type { ChatTiming, ChatTimingPhase, ChatTimingStage };
export interface ChatTimingSample {
  version: "chat-timing-v1";
  requestId: string;
  phase: ChatTimingPhase;
  stage: ChatTimingStage;
  scope:
    | "request"
    | "delivery_start"
    | "admission"
    | "dispatch"
    | "producer"
    | "workflow";
  elapsedMs: number;
  durationMs: number;
  sinceAdmissionMs?: number | null;
}
const uuid = UUID_RE;
const NO_TIMING: ChatTiming = { mark: () => {} };

/** Server logs only. Durations share a local monotonic clock; wall timestamps
 * correlate workers, and persisted admission time explicitly measures that gap.
 * The allowlisted payload contains no headers, capabilities, text or user IDs.
 */
export function createChatTiming(
  identity: {
    requestId: string;
    phase: ChatTimingPhase;
    admittedAtMs?: number;
    scope?: ChatTimingSample["scope"];
  },
  dependencies: {
    now?: () => number;
    wallNow?: () => number;
    emit?: (sample: ChatTimingSample) => void;
  } = {}
): ChatTiming {
  if (!uuid.test(identity.requestId)) return NO_TIMING;
  const now = dependencies.now ?? (() => performance.now());
  const wallNow = dependencies.wallNow ?? Date.now;
  const emit =
    dependencies.emit ??
    ((sample) => logger.info("[chat] timing", { ...sample }));
  const started = now();
  let previous = started;
  return {
    mark(stage) {
      try {
        const current = now();
        if (!Number.isFinite(current)) return;
        const admission = identity.admittedAtMs;
        const sinceAdmissionMs =
          admission === undefined ? undefined : wallNow() - admission;
        emit({
          version: "chat-timing-v1",
          requestId: identity.requestId,
          phase: identity.phase,
          stage,
          scope: identity.scope ?? "request",
          elapsedMs: Math.max(0, Math.round(current - started)),
          durationMs: Math.max(0, Math.round(current - previous)),
          ...(sinceAdmissionMs === undefined
            ? {}
            : {
                sinceAdmissionMs:
                  Number.isFinite(sinceAdmissionMs) && sinceAdmissionMs >= 0
                    ? Math.round(sinceAdmissionMs)
                    : null,
              }),
        });
        previous = current;
      } catch {
        /* Observability must never change admission, execution or publication. */
      }
    },
  };
}

export function requestChatTiming(event: {
  request: Request;
  locals: { chatTiming?: ChatTiming | undefined };
}): ChatTiming {
  const path = new URL(event.request.url).pathname;
  if (path !== "/api/chat" && path !== CHAT_EXECUTION_PATH) return NO_TIMING;
  const requestId = event.request.headers.get(DELIVERY_ATTEMPT_HEADER) ?? "";
  // Missing/invalid correlation must not access downstream request context.
  if (!uuid.test(requestId)) return NO_TIMING;
  if (event.locals.chatTiming) return event.locals.chatTiming;
  const stage = event.request.headers.get(EXECUTION_STAGE_HEADER);
  const phase =
    path === "/api/chat"
      ? "ingress"
      : stage === "commit" || stage === "fail"
        ? stage
        : "generate";
  const timing = createChatTiming({ requestId, phase });
  event.locals.chatTiming = timing;
  return timing;
}
