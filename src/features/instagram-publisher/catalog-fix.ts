import { Schema } from "effect";

import type { EventColumn } from "#shared/lib/db/event-columns.ts";

import { baLocal } from "./format.ts";

export const eventId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
);
export const lineChecks = (max: number) =>
  [
    Schema.isMinLength(1),
    Schema.isMaxLength(max),
    // oxlint-disable-next-line no-control-regex -- intentional control-character rejection
    Schema.isPattern(/^[^\x00-\x1f\x7f]+$/u),
  ] as const;
export const line = (max: number) => Schema.Trim.check(...lineChecks(max));
export const fixFields = [
  "description_display_es",
  "description_display_en",
  "description_summary_es",
  "description_summary_en",
  "name",
  "starts_at",
  "price",
  "is_free",
  "status",
  "ends_at",
] as const satisfies readonly EventColumn[];
const utcTime = (value: string | null): value is string =>
  Boolean(
    value &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
export const fixInput = Schema.Struct({
  id: eventId,
  field: Schema.Literals(fixFields),
  from: Schema.NullOr(Schema.String.check(Schema.isMaxLength(4000))),
  to: Schema.NullOr(Schema.String.check(Schema.isMaxLength(4000))),
  evidence: line(500),
  allOccurrences: Schema.Boolean,
}).check(
  Schema.makeFilter(({ field, from, to }) => {
    if (field !== "ends_at") return true;
    if (!utcTime(from))
      return "from: Use the current end time as a UTC ISO timestamp with milliseconds.";
    if (to !== null) return "to: An end time can only be cleared to null.";
    return true;
  })
);
export type FixInput = typeof fixInput.Type;
export interface FixReceipt extends FixInput {
  operation: string;
  at: string;
  changes: {
    id: string;
    from: string | number | null;
    to: string | number | null;
  }[];
}
export type CatalogQuery = (
  sql: string,
  params: string[]
) => Promise<unknown[]>;
export class StaleCatalogFix extends Error {}

// Keep the SQL projection order used in the investigator's JSON evidence; event-columns.test.ts checks membership.
const fields = [
  ...fixFields.filter((field) => field !== "ends_at"),
  "description_es",
  "description_en",
  "ends_at",
  "venue_id",
  "time_tba",
  "is_all_day",
  "categories",
  "facets",
  "search_document",
  "embedding_version",
  "updated_at",
] as const satisfies readonly EventColumn[];
const columns = fields.map((field) => `e.${field}`).join(", ");
const fromEvents = "FROM events e LEFT JOIN venues v ON v.id = e.venue_id";
const select = `SELECT e.id, ${columns}, v.name AS venue, v.neighborhood AS barrio, v.website, e.ticket_url ${fromEvents}`;
const eligible = `EXISTS (SELECT 1 FROM event_source_evidence x WHERE x.event_id = e.id)`;
const sameProduction = `e.venue_id = (SELECT venue_id FROM events WHERE id = ?)
  AND e.name = (SELECT name FROM events WHERE id = ?)
  AND EXISTS (SELECT 1 FROM event_source_evidence a JOIN intake_observations ao ON ao.id = a.observation_id
    JOIN intake_observations bo ON bo.post_url = ao.post_url JOIN event_source_evidence b ON b.observation_id = bo.id
    WHERE a.event_id = ? AND b.event_id = e.id AND ao.post_url <> '')`;
const targets = (all: boolean) =>
  `WHERE e.status = 'scheduled' AND ${eligible} AND ${all ? sameProduction : "e.id = ?"}`;

export const catalogRowSql = (id: string, occurrences = false) => {
  const uuid = Schema.decodeSync(eventId)(id);
  return (
    occurrences
      ? `${select} ${targets(true)} ORDER BY e.starts_at LIMIT 41`
      : `${select} WHERE e.id = ? AND ${eligible}`
  ).replaceAll("?", `'${uuid}'`);
};

function value(field: FixInput["field"], raw: string | null) {
  if (field === "price") {
    if (raw === null) return null;
    if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw)))
      throw new Error("Price must be whole nonnegative pesos or null.");
    return Number(raw);
  }
  if (field === "is_free") {
    if (raw === "0" || raw === "1") return Number(raw);
    throw new Error("is_free must be 0 or 1.");
  }
  if (field === "starts_at") {
    if (utcTime(raw)) return raw;
    throw new Error("Use a UTC ISO timestamp with milliseconds for starts_at.");
  }
  return raw;
}

const rowSchema = Schema.Struct({
  id: eventId,
  name: Schema.String,
  starts_at: Schema.String,
  ends_at: Schema.NullOr(Schema.String),
  price: Schema.NullOr(Schema.Finite),
  is_free: Schema.Finite,
  status: Schema.String,
  time_tba: Schema.Finite,
  is_all_day: Schema.Finite,
  description_es: Schema.NullOr(Schema.String),
  description_en: Schema.NullOr(Schema.String),
  description_display_es: Schema.NullOr(Schema.String),
  description_display_en: Schema.NullOr(Schema.String),
  description_summary_es: Schema.NullOr(Schema.String),
  description_summary_en: Schema.NullOr(Schema.String),
  venue_id: Schema.NullOr(Schema.String),
  venue: Schema.NullOr(Schema.String),
  barrio: Schema.NullOr(Schema.String),
  categories: Schema.String,
  facets: Schema.String,
  search_document: Schema.NullOr(Schema.String),
  embedding_version: Schema.Finite,
  updated_at: Schema.String,
});

/** Compare the full occurrence set and its search inputs inside the single statement that authorizes the fix. */
export async function applyCatalogFix(
  query: CatalogQuery,
  input: FixInput,
  beforeCommit: (changes: FixReceipt["changes"]) => string | Promise<string>
) {
  const { field, id, from, to, allOccurrences } = Schema.decodeSync(fixInput)(
    input,
    { onExcessProperty: "error" }
  );
  const old = value(field, from);
  const next = value(field, to);
  if (
    old === next ||
    (field === "name" &&
      Schema.decodeUnknownExit(line(300))(next)._tag !== "Success") ||
    (field === "status" && (old !== "scheduled" || next !== "canceled"))
  ) {
    throw new Error("Invalid catalog correction.");
  }
  const filter = targets(allOccurrences);
  const ids = allOccurrences ? [id, id, id] : [id];
  const rows = Schema.decodeUnknownSync(
    Schema.mutable(Schema.Array(rowSchema))
  )(await query(`${select} ${filter} ORDER BY e.id LIMIT 41`, ids));
  const anchor = rows.find((row) => row.id === id);
  if (!anchor || rows.length > 40 || anchor[field] !== old)
    throw new Error(
      "Catalog correction refused: stale --from or unsupported occurrence set."
    );
  // The investigator also imports this module for validation and reads. Load the write gateway only for a correction.
  const { writePublisherCorrection } =
    await import("#shared/lib/db/event-write.ts");
  const changes: FixReceipt["changes"] = [];
  const endDayOffset = (start: string, end: string) =>
    Date.parse(baLocal(end).date) - Date.parse(baLocal(start).date);
  const updates = rows.map((row) => {
    let replacement = next;
    if (
      field === "starts_at" &&
      typeof old === "string" &&
      typeof next === "string"
    ) {
      if (
        row.time_tba ||
        row.is_all_day ||
        row.starts_at.slice(11) !== old.slice(11) ||
        baLocal(old).date !== baLocal(next).date
      ) {
        throw new Error(
          "Correct only verified start times on the original local date, with the same old clock on every occurrence."
        );
      }
      replacement = new Date(
        Date.parse(row.starts_at) + Date.parse(next) - Date.parse(old)
      ).toISOString();
      if (
        baLocal(row.starts_at).date !== baLocal(replacement).date ||
        (row.ends_at && replacement >= row.ends_at)
      ) {
        throw new Error(
          "The corrected start would change the event day or reach its end time."
        );
      }
    } else if (field === "ends_at" && typeof old === "string" && utcTime(old)) {
      if (
        !utcTime(row.ends_at) ||
        row.ends_at.slice(11) !== old.slice(11) ||
        endDayOffset(row.starts_at, row.ends_at) !==
          endDayOffset(anchor.starts_at, old)
      ) {
        throw new Error(
          "Catalog correction refused: every occurrence must have the same old end clock and local day offset."
        );
      }
    } else if (row[field] !== old)
      throw new Error(
        "Catalog correction refused: stale --from on an occurrence."
      );
    const updated = Schema.decodeSync(rowSchema)({
      ...row,
      [field]: replacement,
    });
    if (
      (field === "price" || field === "is_free") &&
      updated.is_free &&
      (updated.price ?? 0) > 0
    )
      throw new Error("A free event cannot have a positive price.");
    changes.push({ id: row.id, from: row[field], to: replacement });
    return {
      id: row.id,
      to: replacement,
      before: row,
      after: {
        ...updated,
        venue_name: row.venue,
        venue_neighborhood: row.barrio,
      },
    };
  });
  const { operation, applied, acknowledgement } =
    await writePublisherCorrection(query, {
      candidatesSql: `${select} ${filter}`,
      params: ids,
      snapshot: rows,
      compare: [...fields, "venue", "barrio"],
      beforeCommit: () => beforeCommit(changes),
      field,
      patch: updates,
    });
  if (!applied.length)
    throw new StaleCatalogFix(
      "Catalog correction refused: the catalog changed before the write."
    );
  if (
    Schema.decodeUnknownSync(
      Schema.Array(Schema.Struct({ operation: eventId }))
    )(acknowledgement)[0]?.operation !== operation
  )
    throw new Error("Unexpected catalog correction acknowledgement.");
  return changes;
}
