import { Schema } from "effect";

import { LIVENESS_CHECK_KINDS } from "#shared/domain/source-domains.ts";

import { UuidSchema } from "./primitives.ts";

export const MAX_INTAKE_TRIAGE_LIMIT = 100;
export const MAX_INTAKE_TIER1_CLAIM_LIMIT = 30;

export const INTAKE_LIVENESS_CHECK_KINDS = LIVENESS_CHECK_KINDS;

export const INTAKE_LIVENESS_OUTCOMES = [
  "ok",
  "canceled",
  "postponed",
  "sold_out",
  "not_found",
  "blocked",
  "error",
] as const;

export const IntakeIsoSchema = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/
    )
  )
);

// Run the range checks first to keep the API's lower/upper-bound messages for overflowed JSON numbers.
export const IntakeUsdSchema = Schema.NullOr(
  Schema.Number.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(100),
    Schema.isFinite()
  )
);

const boundedText = (max: number) =>
  Schema.String.pipe(Schema.check(Schema.isMaxLength(max)));

export const IntakeUsernameSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9_.]{1,30}$/))
);

export const IntakePostUrlSchema = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(
      /^https:\/\/www\.instagram\.com\/p\/[A-Za-z0-9_-]{1,64}\/$/
    )
  )
);

export const IntakeSha256Schema = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/))
);

// An empty Struct ignores excess keys even with onExcessProperty: 'error'; a record of Never refuses any key.
export const IntakeEmptyBodySchema = Schema.Record(Schema.String, Schema.Never);

export const IntakeByIdSchema = Schema.Struct({ id: UuidSchema });

export const IntakeMediaPositionSchema = Schema.Struct({
  observation_id: UuidSchema,
  position: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThan(30))
  ),
});

export const IntakeRunPatchBodySchema = Schema.Struct({
  id: UuidSchema,
  patch: Schema.Union([
    Schema.Struct({
      state: Schema.Literal("started"),
      apify_run_id: boundedText(100),
      dataset_id: boundedText(100),
    }),
    Schema.Struct({
      state: Schema.Literal("failed"),
      charged_usd: IntakeUsdSchema,
    }),
    Schema.Struct({
      state: Schema.Literal("succeeded"),
      charged_usd: IntakeUsdSchema,
      completed_at: IntakeIsoSchema,
    }),
  ]),
});

export const IntakeObservationBodySchema = Schema.Struct({
  run_id: UuidSchema,
  post_id: boundedText(100).pipe(Schema.check(Schema.isMinLength(1))),
  source_username: IntakeUsernameSchema,
  post_url: IntakePostUrlSchema,
  caption: boundedText(20000),
  published_at: Schema.NullOr(IntakeIsoSchema),
  content_hash: IntakeSha256Schema,
  media_urls: Schema.Array(boundedText(4096)).pipe(
    Schema.check(Schema.isMaxLength(30))
  ),
});

export const IntakeSourcePollUpdateSchema = Schema.Struct({
  username: IntakeUsernameSchema,
  poll_interval_days: Schema.Int.pipe(
    Schema.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(14)
    )
  ),
  last_polled_at: IntakeIsoSchema,
  last_post_at: Schema.NullOr(IntakeIsoSchema),
  next_poll_at: IntakeIsoSchema,
  consecutive_empty_polls: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0))
  ),
});

export const IntakeSourcePollsBodySchema = Schema.Struct({
  updates: Schema.Array(IntakeSourcePollUpdateSchema).pipe(
    Schema.check(Schema.isMaxLength(1000))
  ),
});

export const IntakeTriageBodySchema = Schema.Struct({
  limit: Schema.optional(
    Schema.Int.pipe(
      Schema.check(
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(MAX_INTAKE_TRIAGE_LIMIT)
      )
    )
  ),
  after: Schema.optional(
    Schema.Struct({ observed_at: IntakeIsoSchema, id: UuidSchema })
  ),
});

export const IntakeFreshnessPendingBodySchema = Schema.Struct({
  limit: Schema.optional(
    Schema.Int.pipe(
      Schema.check(
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(MAX_INTAKE_TIER1_CLAIM_LIMIT)
      )
    )
  ),
});

export const IntakeFreshnessVerifyBodySchema = Schema.Struct({
  event_id: UuidSchema,
  checked_url: boundedText(2048).pipe(Schema.check(Schema.isMinLength(8))),
  final_url: Schema.optional(Schema.NullOr(boundedText(2048))),
  http_status: Schema.NullOr(
    Schema.Int.pipe(
      Schema.check(
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(599)
      )
    )
  ),
  page_title: Schema.optional(Schema.NullOr(boundedText(500))),
  visible_text: boundedText(65_536),
  force_verify: Schema.optional(Schema.Boolean),
});

export const IntakeSourceImportBodySchema = Schema.Struct({
  sources: Schema.Array(
    Schema.Struct({
      username: IntakeUsernameSchema,
      authority: Schema.Literals(["organizer", "venue", "curator"]),
      qualification: Schema.String.pipe(
        Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2000))
      ),
    })
  ).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(1000))),
});

export const IntakeFreshnessPendingItemSchema = Schema.Struct({
  eventId: Schema.String,
  name: Schema.String,
  startsAt: Schema.String,
  venueName: Schema.NullOr(Schema.String),
  priority: Schema.String,
  reason: Schema.String,
  checkUrl: Schema.String,
  checkKind: Schema.Literals(INTAKE_LIVENESS_CHECK_KINDS),
  priorContentHash: Schema.NullOr(Schema.String),
});
export type IntakeFreshnessPendingItem =
  typeof IntakeFreshnessPendingItemSchema.Type;

export const IntakeFreshnessPendingResponseSchema = Schema.Array(
  IntakeFreshnessPendingItemSchema
);

export const IntakeFreshnessVerifyResponseSchema = Schema.Struct({
  outcome: Schema.Literals(INTAKE_LIVENESS_OUTCOMES),
  skippedByDiffGate: Schema.Boolean,
});
export type IntakeFreshnessVerifyResponse =
  typeof IntakeFreshnessVerifyResponseSchema.Type;

export const IntakeStoredMediaResponseSchema = Schema.Struct({
  object_key: Schema.String,
});

export const IntakeIdResponseSchema = Schema.Struct({
  id: Schema.String,
});

export const IntakeLatestObservationResponseSchema = Schema.NullOr(
  Schema.Struct({
    id: Schema.String,
    content_hash: Schema.String,
  })
);
