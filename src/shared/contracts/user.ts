import { Schema } from "effect";

export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 80;

export const DisplayNameSchema = Schema.String.check(
  Schema.isMinLength(DISPLAY_NAME_MIN_LENGTH, {
    message: "Display name is required",
  }),
  Schema.isMaxLength(DISPLAY_NAME_MAX_LENGTH, {
    message: "Display name too long",
  })
);
export type DisplayName = typeof DisplayNameSchema.Type;

export const DisplayNameFormSchema = Schema.Struct({
  displayName: DisplayNameSchema,
});
export type DisplayNameFormInput = typeof DisplayNameFormSchema.Type;

export const SessionUserSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  image: Schema.NullOr(Schema.String),
  locale: Schema.Literals(["en", "es"]),
  isAdmin: Schema.Boolean,
});
export type SessionUser = typeof SessionUserSchema.Type;
