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

const DRAFT_STATE_TO_PHASE: Readonly<Record<DraftState, () => DraftPhase>> = {
  previewing: () => DraftPhase.Previewing(),
  previewed: () => DraftPhase.Previewed(),
  publishing: () => DraftPhase.Publishing(),
  published: () => DraftPhase.Published(),
  skipped: () => DraftPhase.Skipped(),
  failed: () => DraftPhase.Failed(),
  held: () => DraftPhase.Held(),
  rebuilding: () => DraftPhase.Rebuilding(),
};

/** Convert a persisted JSON `DraftState` string losslessly into its `DraftPhase` tagged variant. */
export function toDraftPhase(state: DraftState): DraftPhase {
  return DRAFT_STATE_TO_PHASE[state]();
}

/** Convert a `DraftPhase` tagged variant back to its exact persisted JSON `DraftState` string. */
export function fromDraftPhase(phase: DraftPhase): DraftState {
  return DraftPhase.$match(phase, {
    Previewing: (): DraftState => "previewing",
    Previewed: (): DraftState => "previewed",
    Publishing: (): DraftState => "publishing",
    Published: (): DraftState => "published",
    Skipped: (): DraftState => "skipped",
    Failed: (): DraftState => "failed",
    Held: (): DraftState => "held",
    Rebuilding: (): DraftState => "rebuilding",
  });
}

/** States a tick no longer advances (a pending notification is still delivered). */
export const SETTLED_DRAFT_STATES: readonly DraftState[] = [
  "published",
  "skipped",
  "failed",
  "held",
];

export function isSettledDraftState(state: DraftState): boolean {
  return DraftPhase.$match(toDraftPhase(state), {
    Published: () => true,
    Skipped: () => true,
    Failed: () => true,
    Held: () => true,
    Previewing: () => false,
    Previewed: () => false,
    Publishing: () => false,
    Rebuilding: () => false,
  });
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
  held: ["held", "rebuilding"],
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
