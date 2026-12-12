import { Effect, Schema, SchemaGetter } from "effect";

import { UrlStringSchema, UuidSchema } from "#shared/lib/effect/schema.ts";

import { CATEGORIES, EVENT_STATUSES, NEIGHBORHOODS } from "./types.ts";

const optionalNullableString = Schema.NullOr(Schema.String).pipe(
  Schema.decodeTo(Schema.NullOr(Schema.String), {
    decode: SchemaGetter.transform((val) => (val === "" ? null : val)),
    encode: SchemaGetter.passthrough(),
  }),
  Schema.withDecodingDefault(Effect.succeed(null))
);

const nullableNumber = Schema.NullOr(
  Schema.Union([Schema.Finite, Schema.String])
).pipe(
  Schema.decodeTo(Schema.NullOr(Schema.Finite), {
    decode: SchemaGetter.transform((val) => {
      if (val === null || val === "") return null;
      const num = typeof val === "number" ? val : Number(val);
      return Number.isFinite(num) ? num : null;
    }),
    encode: SchemaGetter.passthrough(),
  }),
  Schema.withDecodingDefault(Effect.succeed(null))
);

const optionalNullableUrl = Schema.NullOr(
  Schema.Union([Schema.Literal(""), UrlStringSchema])
).pipe(
  Schema.decodeTo(Schema.NullOr(UrlStringSchema), {
    decode: SchemaGetter.transform((val) => (val === "" ? null : val)),
    encode: SchemaGetter.passthrough(),
  }),
  Schema.withDecodingDefault(Effect.succeed(null))
);

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const forgotPasswordSchema = Schema.Struct({
  email: Schema.String.check(
    Schema.isMinLength(1, { message: "Email is required" }),
    Schema.isPattern(emailPattern, { message: "Invalid email address" })
  ),
});

export type ForgotPasswordInput = typeof forgotPasswordSchema.Type;

export const resetPasswordSchema = Schema.Struct({
  password: Schema.String.check(
    Schema.isMinLength(6, { message: "Password must be at least 6 characters" })
  ),
  confirmPassword: Schema.String.check(
    Schema.isMinLength(1, { message: "Please confirm your password" })
  ),
}).check(
  Schema.makeFilter(
    (data) => data.password === data.confirmPassword || "Passwords don't match"
  )
);

export type ResetPasswordInput = typeof resetPasswordSchema.Type;

export const displayNameSchema = Schema.Struct({
  displayName: Schema.String.check(
    Schema.isMinLength(1, { message: "Display name is required" }),
    Schema.isMaxLength(50, { message: "Display name too long" })
  ),
});

export type DisplayNameInput = typeof displayNameSchema.Type;

export const changeEmailSchema = Schema.Struct({
  newEmail: Schema.String.check(
    Schema.isMinLength(1, { message: "Email is required" }),
    Schema.isPattern(emailPattern, { message: "Invalid email address" })
  ),
});

export type ChangeEmailInput = typeof changeEmailSchema.Type;

export const eventFormSchema = Schema.Struct({
  name: Schema.String.check(
    Schema.isMinLength(1, { message: "Name is required" }),
    Schema.isMaxLength(255, { message: "Name too long" })
  ),
  description_es: Schema.String,
  description_en: Schema.String,
  starts_at: Schema.String.check(
    Schema.isMinLength(1, { message: "Start date is required" })
  ),
  ends_at: Schema.String,
  is_all_day: Schema.Boolean,
  venue_id: Schema.String,
  location_tba: Schema.Boolean,
  description_unavailable: Schema.Boolean,
  categories: Schema.mutable(Schema.Array(Schema.Literals(CATEGORIES))).check(
    Schema.isMinLength(1, { message: "At least one category is required" })
  ),
  price: Schema.optionalKey(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
  ),
  is_free: Schema.Boolean,
  link: Schema.String,
  ticket_url: Schema.String,
  status: Schema.Literals(EVENT_STATUSES),
  source: Schema.String,
});

export type EventFormInput = typeof eventFormSchema.Type;

export const eventSchema = Schema.Struct({
  name: Schema.String.check(
    Schema.isMinLength(1, { message: "Name is required" }),
    Schema.isMaxLength(255, { message: "Name too long" })
  ),
  description_es: optionalNullableString,
  description_en: optionalNullableString,
  description_display_es: optionalNullableString,
  description_display_en: optionalNullableString,
  description_summary_es: optionalNullableString,
  description_summary_en: optionalNullableString,
  starts_at: Schema.String.check(
    Schema.isMinLength(1, { message: "Start date is required" })
  ),
  ends_at: optionalNullableString,
  is_all_day: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false))
  ),
  venue_id: optionalNullableString,
  location_tba: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false))
  ),
  description_unavailable: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false))
  ),
  categories: Schema.mutable(Schema.Array(Schema.Literals(CATEGORIES))).pipe(
    Schema.withDecodingDefault(Effect.succeed([]))
  ),
  price: nullableNumber,
  is_free: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false))
  ),
  image_url: optionalNullableUrl,
  link: optionalNullableUrl,
  ticket_url: optionalNullableUrl,
  source: Schema.String.pipe(
    Schema.withDecodingDefault(Effect.succeed("manual"))
  ),
  external_id: optionalNullableString,
  status: Schema.Literals(EVENT_STATUSES).pipe(
    Schema.withDecodingDefault(Effect.succeed("scheduled" as const))
  ),
});

export type EventInput = typeof eventSchema.Type;

export const createEventSchema = eventSchema;
export const updateEventSchema = Schema.Struct({
  name: Schema.optionalKey(eventSchema.fields.name),
  description_es: Schema.optionalKey(optionalNullableString),
  description_en: Schema.optionalKey(optionalNullableString),
  description_display_es: Schema.optionalKey(optionalNullableString),
  description_display_en: Schema.optionalKey(optionalNullableString),
  description_summary_es: Schema.optionalKey(optionalNullableString),
  description_summary_en: Schema.optionalKey(optionalNullableString),
  starts_at: Schema.optionalKey(eventSchema.fields.starts_at),
  ends_at: Schema.optionalKey(optionalNullableString),
  is_all_day: Schema.optionalKey(Schema.Boolean),
  venue_id: Schema.optionalKey(optionalNullableString),
  location_tba: Schema.optionalKey(Schema.Boolean),
  description_unavailable: Schema.optionalKey(Schema.Boolean),
  categories: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.Literals(CATEGORIES)))
  ),
  price: Schema.optionalKey(nullableNumber),
  is_free: Schema.optionalKey(Schema.Boolean),
  image_url: Schema.optionalKey(optionalNullableUrl),
  link: Schema.optionalKey(optionalNullableUrl),
  ticket_url: Schema.optionalKey(optionalNullableUrl),
  source: Schema.optionalKey(Schema.String),
  external_id: Schema.optionalKey(optionalNullableString),
  status: Schema.optionalKey(Schema.Literals(EVENT_STATUSES)),
});

export type CreateEventInput = typeof createEventSchema.Type;
export type UpdateEventInput = typeof updateEventSchema.Type;

export const venueFormSchema = Schema.Struct({
  name: Schema.String.check(
    Schema.isMinLength(1, { message: "Name is required" }),
    Schema.isMaxLength(255, { message: "Name too long" })
  ),
  neighborhood: Schema.Literals(NEIGHBORHOODS),
  address: Schema.String,
  website: Schema.String,
  instagram_handle: Schema.String,
  parent_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export type VenueFormInput = typeof venueFormSchema.Type;

export const venueSchema = Schema.Struct({
  name: Schema.String.check(
    Schema.isMinLength(1, { message: "Name is required" }),
    Schema.isMaxLength(255, { message: "Name too long" })
  ),
  neighborhood: Schema.optional(Schema.NullOr(Schema.Literals(NEIGHBORHOODS))),
  address: optionalNullableString,
  website: optionalNullableUrl,
  instagram_handle: Schema.NullOr(Schema.String).pipe(
    Schema.decodeTo(Schema.NullOr(Schema.String), {
      decode: SchemaGetter.transform((val) => {
        if (!val || val === "") return null;
        return val.startsWith("@") ? val.slice(1) : val;
      }),
      encode: SchemaGetter.passthrough(),
    }),
    Schema.withDecodingDefault(Effect.succeed(null))
  ),
  parent_id: Schema.optional(Schema.NullOr(UuidSchema)),
});

export type VenueInput = typeof venueSchema.Type;
export const createVenueSchema = venueSchema;
export const updateVenueSchema = Schema.Struct({
  name: Schema.optionalKey(venueSchema.fields.name),
  neighborhood: Schema.optionalKey(venueSchema.fields.neighborhood),
  address: Schema.optionalKey(optionalNullableString),
  website: Schema.optionalKey(optionalNullableUrl),
  instagram_handle: Schema.optionalKey(venueSchema.fields.instagram_handle),
  parent_id: Schema.optionalKey(venueSchema.fields.parent_id),
});

export type CreateVenueInput = typeof createVenueSchema.Type;
export type UpdateVenueInput = typeof updateVenueSchema.Type;

export const eventFiltersSchema = Schema.Struct({
  startsAfter: Schema.optionalKey(Schema.String),
  startsBefore: Schema.optionalKey(Schema.String),
  neighborhood: Schema.optionalKey(Schema.Literals(NEIGHBORHOODS)),
  venueId: Schema.optionalKey(UuidSchema),
  categories: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.Literals(CATEGORIES)))
  ),
  isFree: Schema.optionalKey(Schema.Boolean),
  maxPrice: Schema.optionalKey(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
  ),
  minAge: Schema.optionalKey(
    Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 99 }))
  ),
  status: Schema.optionalKey(Schema.Literals(EVENT_STATUSES)),
});

export type EventFiltersInput = typeof eventFiltersSchema.Type;
