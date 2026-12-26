/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Schema } from "effect";

import { EVENT_KINDS } from "#shared/lib/event-kind.ts";
import { NEIGHBORHOODS } from "#shared/lib/types.ts";

export const NEWSLETTER_LOCALES = ["es", "en"] as const;
export const NewsletterLocaleSchema = Schema.Literals(NEWSLETTER_LOCALES);
export type NewsletterLocale = typeof NewsletterLocaleSchema.Type;

export const MAX_NEWSLETTER_PREFERRED_BARRIOS = 3;
export const MAX_NEWSLETTER_PREFERRED_KINDS = 5;

export const NewsletterBarrioSchema = Schema.Literals(NEIGHBORHOODS);
export type NewsletterBarrio = typeof NewsletterBarrioSchema.Type;

export const NewsletterEventKindSchema = Schema.Literals(EVENT_KINDS);
export type NewsletterEventKind = typeof NewsletterEventKindSchema.Type;

export const NewsletterSubscribeBodySchema = Schema.Struct({
  email: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(254)),
  locale: NewsletterLocaleSchema,
  signupPath: Schema.optional(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(240)))
  ),
  signupBarrio: Schema.optional(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(80)))
  ),
  website: Schema.optional(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(200)))
  ),
});
export type NewsletterSubscribeBody = typeof NewsletterSubscribeBodySchema.Type;

export const NewsletterSubscribeResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
});
export type NewsletterSubscribeResponse =
  typeof NewsletterSubscribeResponseSchema.Type;

export const NewsletterPreferencesSchema = Schema.Struct({
  barrios: Schema.Array(NewsletterBarrioSchema),
  kinds: Schema.Array(NewsletterEventKindSchema),
  preferFree: Schema.Boolean,
});
export type NewsletterPreferences = typeof NewsletterPreferencesSchema.Type;

export const NewsletterConfirmResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  locale: NewsletterLocaleSchema,
  prefsToken: Schema.String,
  preferences: NewsletterPreferencesSchema,
});
export type NewsletterConfirmResponse =
  typeof NewsletterConfirmResponseSchema.Type;

export const NewsletterPreferencesBodySchema = Schema.Struct({
  prefsToken: Schema.String.check(
    Schema.isMinLength(16),
    Schema.isMaxLength(160)
  ),
  barrios: Schema.Array(NewsletterBarrioSchema).check(
    Schema.isMaxLength(MAX_NEWSLETTER_PREFERRED_BARRIOS)
  ),
  kinds: Schema.Array(NewsletterEventKindSchema).check(
    Schema.isMaxLength(MAX_NEWSLETTER_PREFERRED_KINDS)
  ),
  preferFree: Schema.Boolean,
});
export type NewsletterPreferencesBody =
  typeof NewsletterPreferencesBodySchema.Type;

export const NewsletterPreferencesResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  preferences: NewsletterPreferencesSchema,
});
export type NewsletterPreferencesResponse =
  typeof NewsletterPreferencesResponseSchema.Type;

export const NewsletterPublishBodySchema = Schema.Struct({
  weekFriday: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  eventIds: Schema.Array(
    Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(64))
  ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  dryRun: Schema.optional(Schema.Boolean),
  locales: Schema.optional(
    Schema.Array(NewsletterLocaleSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(2)
    )
  ),
});
export type NewsletterPublishBody = typeof NewsletterPublishBodySchema.Type;

export const NewsletterLocalePublishOutcomeSchema = Schema.Struct({
  locale: NewsletterLocaleSchema,
  status: Schema.Literals([
    "sent",
    "already_sent",
    "sending",
    "skipped",
    "dry_run",
    "failed",
  ]),
  recipientCount: Schema.Finite,
  broadcastId: Schema.NullOr(Schema.String),
  subject: Schema.String,
  reason: Schema.NullOr(Schema.String),
});
export type NewsletterLocalePublishOutcome =
  typeof NewsletterLocalePublishOutcomeSchema.Type;

export const NewsletterPublishResponseSchema = Schema.Struct({
  ok: Schema.Boolean,
  status: Schema.Literals(["completed", "held", "syncing", "error"]),
  weekFriday: Schema.String,
  validEventIds: Schema.Array(Schema.String),
  droppedEventIds: Schema.Array(Schema.String),
  reason: Schema.NullOr(Schema.String),
  editions: Schema.Array(NewsletterLocalePublishOutcomeSchema),
});
export type NewsletterPublishResponse =
  typeof NewsletterPublishResponseSchema.Type;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeNewsletterEmail(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  if (cleaned.length < 3 || cleaned.length > 254) return null;
  return EMAIL_RE.test(cleaned) ? cleaned : null;
}
