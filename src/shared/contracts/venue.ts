import { Effect, Schema, SchemaGetter } from "effect";

import { UrlStringSchema, UuidSchema } from "#shared/lib/effect/schema.ts";
import { NEIGHBORHOODS } from "#shared/lib/types.ts";
import { normalizeInstagramHandle } from "#shared/lib/utils/instagram.ts";

const optionalNullableString = Schema.NullOr(Schema.String).pipe(
  Schema.decodeTo(Schema.NullOr(Schema.String), {
    decode: SchemaGetter.transform((val) => (val === "" ? null : val)),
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
      decode: SchemaGetter.transform((val) =>
        val ? normalizeInstagramHandle(val) : null
      ),
      encode: SchemaGetter.passthrough(),
    }),
    Schema.withDecodingDefault(Effect.succeed(null))
  ),
  parent_id: Schema.optional(Schema.NullOr(UuidSchema)),
});

export type VenueInput = typeof venueSchema.Type;
export const createVenueSchema = venueSchema;
export type CreateVenueInput = typeof createVenueSchema.Type;
