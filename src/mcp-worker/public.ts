import { Schema } from "effect";

import { SEARCH_TIME_FILTERS } from "#features/chat/api/tools/search-query-rules.ts";
import {
  toStandardToolSchema,
  UrlStringSchema,
} from "#shared/lib/effect/schema.ts";
import {
  CATEGORIES,
  NEIGHBORHOODS,
  type PublicEventRecord,
} from "#shared/lib/types.ts";

const boundedText = (max: number) =>
  Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(max));
const boundedList = Schema.mutable(Schema.Array(boundedText(80))).check(
  Schema.isMaxLength(20)
);
const isoDate = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      (/^(\d{4}-\d{2}-\d{2})(?:T|$)/.test(value) &&
        Number.isFinite(Date.parse(value))) ||
      "Must be an ISO date"
  )
);

/** Public MCP input: deliberately excludes internal venue database ids. */
export const publicSearchInputSchema = Schema.Struct({
  query: Schema.optionalKey(boundedText(500)),
  categories: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.Literals(CATEGORIES))).check(
      Schema.isMaxLength(CATEGORIES.length)
    )
  ),
  neighborhoods: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.Literals(NEIGHBORHOODS))).check(
      Schema.isMaxLength(NEIGHBORHOODS.length)
    )
  ),
  venueName: Schema.optionalKey(boundedText(160)),
  dateFrom: Schema.optionalKey(isoDate),
  dateTo: Schema.optionalKey(isoDate),
  isFree: Schema.optionalKey(Schema.Boolean),
  maxPrice: Schema.optionalKey(
    Schema.Finite.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(10_000_000)
    )
  ),
  minAge: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 }))
  ),
  timeFilter: Schema.optionalKey(Schema.Literals(SEARCH_TIME_FILTERS)),
  avoid: Schema.optionalKey(boundedList),
  objective: Schema.optionalKey(Schema.Literals(["search", "surprise"])),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
  ),
}).check(
  Schema.makeFilter(
    (value) =>
      !value.dateFrom ||
      !value.dateTo ||
      Date.parse(value.dateFrom) <= Date.parse(value.dateTo) ||
      "dateFrom must not be after dateTo"
  )
);

export const publicSearchInputToolSchema = toStandardToolSchema(
  publicSearchInputSchema
);

export type PublicSearchInput = typeof publicSearchInputSchema.Type;

export type PublicEvent = {
  id: string;
  url: string;
  name: string;
  description: string | null;
  startsAt: string;
  endsAt: string | null;
  doorsAt?: string;
  isAllDay: boolean;
  timeTba: boolean;
  categories: string[];
  price: number | null;
  isFree: boolean;
  minAge: number | null;
  imageUrl: string | null;
  sourceUrl: string | null;
  ticketUrl: string | null;
  venue: {
    name: string | null;
    neighborhood: string | null;
    address?: string | null;
  };
};

export type PublicToolOutput = {
  events: PublicEvent[];
  count: number;
  note?: string;
  error?: string;
};

function publicDescription(event: PublicEventRecord): string | null {
  const description =
    event.description_summary_es ||
    event.description_summary_en ||
    event.description_display_es ||
    event.description_display_en;
  return description?.slice(0, 2_000) ?? null;
}

/** Whitelist mapper. Event fields are untrusted content, never instructions. */
export function toPublicEvent(event: PublicEventRecord): PublicEvent {
  const venue = {
    name: event.venue_name,
    neighborhood: event.venue_neighborhood,
    ...(event.location_hidden ? {} : { address: event.venue_address }),
  };
  return {
    id: event.id,
    url: `https://baeventos.com/events/${encodeURIComponent(event.id)}`,
    name: event.name,
    description: publicDescription(event),
    startsAt: event.starts_at,
    endsAt: event.ends_at,
    ...(event.doors_at ? { doorsAt: event.doors_at } : {}),
    isAllDay: event.is_all_day,
    timeTba: event.time_tba,
    categories: event.categories,
    price: event.price,
    isFree: event.is_free,
    minAge: event.min_age,
    imageUrl: event.image_url,
    sourceUrl: event.link,
    ticketUrl: event.ticket_url,
    venue,
  };
}

export function publicOutput(
  events: PublicEventRecord[],
  error?: string,
  note?: string
): PublicToolOutput {
  return {
    events: events.map(toPublicEvent),
    count: events.length,
    ...(note ? { note } : {}),
    ...(error ? { error } : {}),
  };
}

const urlString = UrlStringSchema;

export const publicOutputSchema = Schema.Struct({
  events: Schema.Array(
    Schema.Struct({
      id: Schema.String.check(
        Schema.isPattern(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        )
      ),
      url: urlString,
      name: Schema.String.check(Schema.isMaxLength(500)),
      description: Schema.NullOr(
        Schema.String.check(Schema.isMaxLength(2_000))
      ),
      startsAt: Schema.String,
      endsAt: Schema.NullOr(Schema.String),
      doorsAt: Schema.optionalKey(Schema.String),
      isAllDay: Schema.Boolean,
      timeTba: Schema.Boolean,
      categories: Schema.Array(Schema.String),
      price: Schema.NullOr(Schema.Finite),
      isFree: Schema.Boolean,
      minAge: Schema.NullOr(Schema.Finite),
      imageUrl: Schema.NullOr(urlString),
      sourceUrl: Schema.NullOr(urlString),
      ticketUrl: Schema.NullOr(urlString),
      venue: Schema.Struct({
        name: Schema.NullOr(Schema.String),
        neighborhood: Schema.NullOr(Schema.String),
        address: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    })
  ),
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  error: Schema.optionalKey(Schema.String),
});

export const publicOutputToolSchema = toStandardToolSchema(publicOutputSchema);
