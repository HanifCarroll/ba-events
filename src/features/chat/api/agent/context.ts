/**
 * Bounded model-context constants.
 *
 * Natural-language interpretation and response-language selection live in the
 * bounded ToolLoopAgent rather than word-list heuristics.
 */

/** Cap on a single user message's retained text. */
export const MAX_USER_TEXT = 2000;
