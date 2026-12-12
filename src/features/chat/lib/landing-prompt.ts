import type { PinnedEventAction } from "#shared/lib/types.ts";

export type LandingPromptHints = {
  eventId?: string | undefined;
  pinnedAction?: PinnedEventAction | undefined;
  happeningSoonEventIds: string[];
};

export type LandingPromptHandler = (
  prompt: string,
  options: LandingPromptHints
) => void;
