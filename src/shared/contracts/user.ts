import { Schema } from "effect";

export const SessionUserSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  image: Schema.NullOr(Schema.String),
  locale: Schema.Literals(["en", "es"]),
  isAdmin: Schema.Boolean,
});
export type SessionUser = typeof SessionUserSchema.Type;
