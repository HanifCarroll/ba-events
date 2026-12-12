import type { PinnedEventAction } from "#shared/lib/types.ts";

export type LandingPromptHints = {
  eventId?: string;
  pinnedAction?: PinnedEventAction;
  happeningSoonEventIds: string[];
};

export type LandingPromptHandler = (
  prompt: string,
  options: LandingPromptHints
) => void;
