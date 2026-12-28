import {
  DISPLAYABLE_EVENT_STATUSES,
  PUBLIC_EVENT_DETAIL_STATUSES,
  UNKNOWN_END_DURATION_MS,
  type EventStatus,
} from "#shared/domain/event-status.ts";

/**
 * Canonical D1 SQL visibility predicates for `events` queries.
 *
 * Every query answering public visibility, editorial scope, or public location
 * should compose from these helpers so one domain rule change cannot leave
 * parallel queries out of sync.
 */
type EventAlias = "e" | "events" | "";

const col = (alias: EventAlias, name: string) =>
  alias ? `${alias}.${name}` : name;

const statusList = (statuses: readonly EventStatus[]) =>
  statuses.map((status) => `'${status}'`).join(", ");

const DISPLAYABLE_STATUS_SQL = statusList(DISPLAYABLE_EVENT_STATUSES);
const PUBLIC_EVENT_DETAIL_STATUS_SQL = statusList(PUBLIC_EVENT_DETAIL_STATUSES);

export const sqlDisplayableStatus = (alias: EventAlias = "e") =>
  `${col(alias, "status")} IN (${DISPLAYABLE_STATUS_SQL})`;

export const sqlPublicEventDetailStatus = (alias: EventAlias = "e") =>
  `${col(alias, "status")} IN (${PUBLIC_EVENT_DETAIL_STATUS_SQL})`;

export const sqlInScope = (alias: EventAlias = "e") =>
  `${col(alias, "scope")} = 'in'`;

export const sqlScheduledInScope = (alias: EventAlias = "e") =>
  `${col(alias, "status")} = 'scheduled' AND ${sqlInScope(alias)}`;

export const sqlPublicLocation = (alias: EventAlias = "e") =>
  `coalesce(${col(alias, "location_hidden")}, 0) = 0 AND coalesce(${col(alias, "location_tba")}, 0) = 0`;

export const sqlAgendaEligible = (alias: EventAlias = "e") =>
  `${sqlInScope(alias)} AND ${col(alias, "status")} = 'scheduled' AND ${col(alias, "image_url")} IS NOT NULL AND ${col(alias, "image_url")} <> ''`;

export function sqlUnknownEndCutoff(
  asOfIso: string,
  durationMs = UNKNOWN_END_DURATION_MS
): string {
  return new Date(Date.parse(asOfIso) - durationMs).toISOString();
}
