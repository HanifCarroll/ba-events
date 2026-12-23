/** Canonical relative time filters shared across chat search tools and public catalog contracts. */
export const SEARCH_TIME_FILTERS = [
  "now",
  "today",
  "tonight",
  "tomorrow",
  "weekend",
  "week",
  "future",
] as const;

export type SearchTimeFilter = (typeof SEARCH_TIME_FILTERS)[number];

export interface EventSearchPrefer {
  genres?: string[];
  vibes?: string[];
  activities?: string[];
  audience?: string[];
  setting?: string[];
}
