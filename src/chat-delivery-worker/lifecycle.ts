export type DeliveryPhase =
  | "running"
  | "persisting"
  | "completed"
  | "failed"
  | "cancelled";

export interface DeliveryFacts {
  phase: DeliveryPhase;
  workflowId?: string;
  hasCheckpoint?: boolean;
  hasCanonical: boolean;
}

type DeliveryEventType =
  | "CHECKPOINT"
  | "COMMIT"
  | "CANONICAL"
  | "COMPLETE"
  | "FAIL"
  | "CANCEL";

const TERMINAL_PHASES = new Set<DeliveryPhase>([
  "completed",
  "failed",
  "cancelled",
]);

export function canTransitionDelivery(
  facts: DeliveryFacts,
  type: DeliveryEventType
): boolean {
  const hasWorkflow = Boolean(facts.workflowId);
  const hasCheckpoint = Boolean(facts.hasCheckpoint);

  switch (facts.phase) {
    case "running":
      switch (type) {
        case "CHECKPOINT":
          return !hasCheckpoint;
        case "COMMIT":
          return !hasWorkflow || hasCheckpoint;
        case "CANCEL":
        case "FAIL":
          return true;
        case "CANONICAL":
        case "COMPLETE":
          return false;
      }
      break;
    case "persisting":
      switch (type) {
        case "COMMIT":
          return !hasWorkflow || hasCheckpoint;
        case "CANONICAL":
          return !facts.hasCanonical;
        case "COMPLETE":
          return facts.hasCanonical;
        case "FAIL":
          return true;
        case "CHECKPOINT":
        case "CANCEL":
          return false;
      }
      break;
    case "completed":
    case "failed":
    case "cancelled":
      return false;
  }
}

/** Updates only the existing fields, inside the caller's serialized storage operation. */
export function transitionDelivery(
  facts: DeliveryFacts,
  type: DeliveryEventType
): void {
  if (!canTransitionDelivery(facts, type)) {
    throw new Error(`Invalid delivery transition: ${facts.phase}/${type}`);
  }
  switch (type) {
    case "CHECKPOINT":
      facts.hasCheckpoint = true;
      break;
    case "COMMIT":
      facts.phase = "persisting";
      break;
    case "CANONICAL":
      facts.hasCanonical = true;
      break;
    case "COMPLETE":
      facts.phase = "completed";
      break;
    case "CANCEL":
      facts.phase = "cancelled";
      break;
    case "FAIL":
      facts.phase = "failed";
      break;
  }
}

export function isDeliveryTerminal(facts: DeliveryFacts): boolean {
  return TERMINAL_PHASES.has(facts.phase);
}
