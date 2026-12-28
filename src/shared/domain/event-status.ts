export const EVENT_STATUSES = [
  "scheduled",
  "canceled",
  "postponed",
  "past",
  "pending_review",
] as const;

export type EventStatus = (typeof EVENT_STATUSES)[number];

/**
 * Canonical public event status, Schema.org status normalization, and default
 * unknown-end duration (3 hours) shared across Agenda, Search, Sitemap, and Liveness.
 */
export const DISPLAYABLE_EVENT_STATUSES = [
  "scheduled",
  "past",
] as const satisfies readonly EventStatus[];

/** Existing public links stay readable after an event is canceled or postponed. */
export const PUBLIC_EVENT_DETAIL_STATUSES = [
  "scheduled",
  "past",
  "canceled",
  "postponed",
] as const satisfies readonly EventStatus[];

export type DisplayableEventStatus =
  (typeof DISPLAYABLE_EVENT_STATUSES)[number];

export function isDisplayableStatus(
  status: string | null | undefined
): status is DisplayableEventStatus {
  return (
    typeof status === "string" &&
    (DISPLAYABLE_EVENT_STATUSES as readonly string[]).includes(status)
  );
}

/**
 * Default assumed duration for a timed event with no explicit `ends_at`,
 * used consistently across Agenda `occurrenceEnd`, Search `ongoingAsOf` / `today` / `now`,
 * and Sitemap `POSSIBLY_ONGOING`.
 */
export const UNKNOWN_END_DURATION_MS = 3 * 60 * 60 * 1000;

export function normalizeSchemaOrgToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const tail =
    value
      .toLowerCase()
      .split(/[/#]/)
      .pop()
      ?.replace(/[^a-z]/g, "") ?? "";
  return tail || null;
}

export function isSchemaOrgSoldOut(value: unknown): boolean {
  return normalizeSchemaOrgToken(value) === "soldout";
}

export function normalizeSchemaOrgEventStatus(
  value: unknown
): EventStatus | null {
  const tail = normalizeSchemaOrgToken(value);
  if (!tail) return null;
  const normalized = tail.startsWith("event")
    ? tail.slice("event".length)
    : tail;
  if (normalized === "cancelled" || normalized === "canceled") {
    return "canceled";
  }
  if (normalized === "postponed") {
    return "postponed";
  }
  if (normalized === "past") {
    return "past";
  }
  if (
    normalized === "scheduled" ||
    normalized === "active" ||
    normalized === "confirmed"
  ) {
    return "scheduled";
  }
  return null;
}
