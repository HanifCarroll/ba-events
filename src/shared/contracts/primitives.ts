import { Effect, Schema } from "effect";

import {
  isUuid,
  isUuidV1To5,
  isUuidV4,
  UUID_RE,
  UUID_V1_TO_5_RE,
  UUID_V4_RE,
} from "#shared/domain/ids.ts";

export class SchemaJsonParseError extends Schema.TaggedError<
  SchemaJsonParseError,
  { readonly brand: unique symbol }
>()("SchemaJsonParseError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * Combines Effect Schema's Standard Schema V1 (runtime validation) and
 * Standard JSON Schema V1 (JSON Schema derivation) into a single object
 * compatible with Vercel AI SDK v7 and MCP Server v2.
 */
export function toStandardToolSchema<
  S extends Schema.Top & Schema.Decoder<unknown>,
>(schema: S) {
  return Schema.toStandardSchemaV1(Schema.toStandardJSONSchemaV1(schema));
}

export { isUuid, isUuidV1To5, isUuidV4, UUID_RE, UUID_V1_TO_5_RE, UUID_V4_RE };

export const UuidSchema = Schema.String.check(Schema.isPattern(UUID_RE));

export const UuidV4Schema = Schema.String.check(Schema.isPattern(UUID_V4_RE));

export const UuidV1To5Schema = Schema.String.check(
  Schema.isPattern(UUID_V1_TO_5_RE)
);

export const NonEmptyTrimmedString = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isNonEmpty()
);

export const decodeUnknownWith =
  <S extends Schema.Top & Schema.Decoder<unknown>>(schema: S) =>
  (input: unknown) =>
    Schema.decodeUnknownEffect(schema)(input);

export const formatSchemaIssues = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const parseJsonWith =
  <S extends Schema.Top & Schema.Decoder<unknown>>(schema: S) =>
  (raw: string) =>
    Effect.try({
      try: () => JSON.parse(raw) as unknown,
      catch: (cause) =>
        new SchemaJsonParseError({
          message: cause instanceof Error ? cause.message : String(cause),
          cause,
        }),
    }).pipe(
      Effect.flatMap((parsed) => Schema.decodeUnknownEffect(schema)(parsed))
    );

export const UrlStringSchema = Schema.String.check(
  Schema.makeFilter((value) => URL.canParse(value) || "Must be a valid URL")
);

function makeStrictObjectSchemas(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(makeStrictObjectSchemas);
  if (!node || typeof node !== "object") return node;
  const record = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "$schema") continue;
    out[key] = makeStrictObjectSchemas(value);
  }
  if (out.type === "object" && "properties" in out) {
    out.additionalProperties = false;
  }
  return out;
}

/**
 * Generates an OpenAI Responses API strict JSON Schema (`additionalProperties: false`,
 * without root `$schema`) from an Effect Schema.
 */
export function toStrictJsonSchema<
  S extends Schema.Top & Schema.Decoder<unknown>,
>(schema: S): Record<string, unknown> {
  const std = Schema.toStandardJSONSchemaV1(schema);
  const raw = std["~standard"].jsonSchema.output({ target: "draft-2020-12" });
  return makeStrictObjectSchemas(raw) as Record<string, unknown>;
}
