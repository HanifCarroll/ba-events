import { Data } from "effect";

export type DraftState =
  | "previewing"
  | "previewed"
  | "publishing"
  | "published"
  | "skipped"
  | "failed"
  | "held"
  | "rebuilding";

/** Effect tagged enum representing the persisted state machine phase of a publisher draft. */
export type DraftPhase = Data.TaggedEnum<{
  readonly Previewing: {};
  readonly Previewed: {};
  readonly Publishing: {};
  readonly Published: {};
  readonly Skipped: {};
  readonly Failed: {};
  readonly Held: {};
  readonly Rebuilding: {};
}>;

export const DraftPhase = Data.taggedEnum<DraftPhase>();

/** Convert a persisted JSON `DraftState` string losslessly into its `DraftPhase` tagged variant. */
export function toDraftPhase(state: DraftState): DraftPhase {
  switch (state) {
    case "previewing":
      return DraftPhase.Previewing();
    case "previewed":
      return DraftPhase.Previewed();
    case "publishing":
      return DraftPhase.Publishing();
    case "published":
      return DraftPhase.Published();
    case "skipped":
      return DraftPhase.Skipped();
    case "failed":
      return DraftPhase.Failed();
    case "held":
      return DraftPhase.Held();
    case "rebuilding":
      return DraftPhase.Rebuilding();
  }
}

/** Convert a `DraftPhase` tagged variant back to its exact persisted JSON `DraftState` string. */
export function fromDraftPhase(phase: DraftPhase): DraftState {
  switch (phase._tag) {
    case "Previewing":
      return "previewing";
    case "Previewed":
      return "previewed";
    case "Publishing":
      return "publishing";
    case "Published":
      return "published";
    case "Skipped":
      return "skipped";
    case "Failed":
      return "failed";
    case "Held":
      return "held";
    case "Rebuilding":
      return "rebuilding";
  }
}

/** States a tick no longer advances (a pending notification is still delivered). */
export const SETTLED_DRAFT_STATES: readonly DraftState[] = [
  "published",
  "skipped",
  "failed",
  "held",
];

export function isSettledDraftState(state: DraftState): boolean {
  const phase = toDraftPhase(state);
  switch (phase._tag) {
    case "Published":
    case "Skipped":
    case "Failed":
    case "Held":
      return true;
    case "Previewing":
    case "Previewed":
    case "Publishing":
    case "Rebuilding":
      return false;
  }
}

/**
 * Allowed persisted state transitions across the publisher lifecycle.
 * Self-transitions remain legal for idempotent retries; `published` is strictly terminal.
 * `skipped`, `failed`, and `held` may enter `rebuilding` only via explicit pre-publish `regenerate`.
 */
export const ALLOWED_DRAFT_TRANSITIONS: Readonly<
  Record<DraftState, readonly DraftState[]>
> = {
  previewing: [
    "previewing",
    "previewed",
    "publishing",
    "published",
    "skipped",
    "failed",
    "held",
    "rebuilding",
  ],
  previewed: [
    "previewed",
    "publishing",
    "published",
    "skipped",
    "failed",
    "held",
    "rebuilding",
  ],
  publishing: ["publishing", "published", "skipped", "failed", "held"],
  rebuilding: ["rebuilding", "previewing", "skipped", "failed"],
  skipped: ["skipped", "rebuilding"],
  failed: ["failed", "rebuilding"],
  held: ["held", "skipped", "rebuilding"],
  published: ["published"],
};

export function canTransitionDraftState(
  from: DraftState,
  to: DraftState
): boolean {
  return ALLOWED_DRAFT_TRANSITIONS[from].includes(to);
}

export class InvalidDraftTransitionError extends Error {
  readonly from: DraftState;
  readonly to: DraftState;

  constructor(id: string, from: DraftState, to: DraftState) {
    super(`${id}: invalid draft state transition ${from} -> ${to}`);
    this.name = "InvalidDraftTransitionError";
    this.from = from;
    this.to = to;
  }
}

/** Guard and apply a persisted `draft.state` transition without changing the JSON wire value. */
export function transitionDraftState(
  draft: { id: string; state: DraftState },
  nextState: DraftState
): DraftState {
  if (!canTransitionDraftState(draft.state, nextState)) {
    throw new InvalidDraftTransitionError(draft.id, draft.state, nextState);
  }
  draft.state = fromDraftPhase(toDraftPhase(nextState));
  return draft.state;
}
