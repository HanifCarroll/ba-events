/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import type { D1Database } from "@cloudflare/workers-types";
import { Context, Data, Effect, Layer, Option, Schema } from "effect";

import {
  NewsletterBarrioSchema,
  NewsletterEventKindSchema,
  NewsletterLocaleSchema,
  type NewsletterBarrio,
  type NewsletterEventKind,
  type NewsletterLocale,
  type NewsletterPreferences,
} from "#shared/contracts/newsletter.ts";
import { isPayWhatYouCan } from "#shared/domain/admission.ts";
import { baDayStartIso } from "#shared/domain/ba-time.ts";
import {
  sqlPublicLocation,
  sqlScheduledInScope,
} from "#shared/lib/db/event-visibility.ts";
import { intakePriceNote } from "#shared/lib/db/intake-admission.ts";

import type { NewsletterDigestEvent } from "../lib/email-template.ts";

const CONFIRM_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
const CONFIRM_RESEND_COOLDOWN_MS = 5 * 60 * 1000;
const PREFS_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class NewsletterStoreError extends Data.TaggedError(
  "NewsletterStoreError"
)<{
  readonly message: string;
}> {}

const SubscriberStatusSchema = Schema.Literals([
  "pending",
  "confirmed",
  "unsubscribed",
  "bounced",
  "complained",
]);
export type SubscriberStatus = typeof SubscriberStatusSchema.Type;

const SubscriberRowSchema = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  locale: NewsletterLocaleSchema,
  status: SubscriberStatusSchema,
  signup_path: Schema.NullOr(Schema.String),
  signup_barrio: Schema.NullOr(Schema.String),
  preferred_barrios: Schema.String,
  preferred_kinds: Schema.String,
  prefer_free: Schema.Finite,
  resend_contact_id: Schema.NullOr(Schema.String),
  confirm_token_expires_at: Schema.NullOr(Schema.String),
  prefs_token_expires_at: Schema.NullOr(Schema.String),
  updated_at: Schema.String,
});

const UnsyncedSubscriberRowSchema = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  locale: NewsletterLocaleSchema,
});

const IssueRowSchema = Schema.Struct({
  id: Schema.String,
  week_friday: Schema.String,
  locale: NewsletterLocaleSchema,
  status: Schema.Literals(["sending", "sent", "skipped", "failed"]),
  subject: Schema.String,
  recipient_count: Schema.Finite,
  resend_broadcast_id: Schema.NullOr(Schema.String),
  error_message: Schema.NullOr(Schema.String),
  created_at: Schema.String,
});

const LocaleCountRowSchema = Schema.Struct({
  locale: NewsletterLocaleSchema,
  cnt: Schema.Finite,
});

const LiveEventRowSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  starts_at: Schema.String,
  doors_at: Schema.NullOr(Schema.String),
  time_tba: Schema.Finite,
  is_all_day: Schema.Finite,
  venue_name: Schema.NullOr(Schema.String),
  neighborhood: Schema.NullOr(Schema.String),
  price: Schema.NullOr(Schema.Finite),
  is_free: Schema.Finite,
  price_note: Schema.NullOr(Schema.String),
  description_summary_es: Schema.NullOr(Schema.String),
  description_summary_en: Schema.NullOr(Schema.String),
  description_es: Schema.NullOr(Schema.String),
  description_en: Schema.NullOr(Schema.String),
});

export interface SubscriberRecord {
  readonly id: string;
  readonly email: string;
  readonly locale: NewsletterLocale;
  readonly status: SubscriberStatus;
  readonly preferences: NewsletterPreferences;
  readonly resendContactId: string | null;
}

export interface UnsyncedSubscriber {
  readonly id: string;
  readonly email: string;
  readonly locale: NewsletterLocale;
}

export type RequestSubscriptionOutcome =
  | {
      readonly kind: "needs_confirmation";
      readonly subscriberId: string;
      readonly email: string;
      readonly locale: NewsletterLocale;
      readonly confirmToken: string;
    }
  | {
      readonly kind: "already_confirmed";
      readonly subscriberId: string;
      readonly email: string;
      readonly locale: NewsletterLocale;
      readonly needsResendSync: boolean;
    }
  | { readonly kind: "cooldown_active" };

export type ClaimIssueOutcome =
  | {
      readonly kind: "claimed";
      readonly issueId: string;
      readonly claimCreatedAt: string;
    }
  | {
      readonly kind: "existing";
      readonly issueId: string;
      readonly status: "sending" | "sent" | "skipped" | "failed";
      readonly resendBroadcastId: string | null;
      readonly recipientCount: number;
      readonly createdAt: string;
    };

export type ReclaimIssueOutcome =
  | { readonly claimed: true; readonly claimCreatedAt: string }
  | { readonly claimed: false };

export type BeginResendSyncOutcome =
  | {
      readonly acquired: true;
      readonly leaseUntil: string;
      readonly consentedAt: string;
      readonly locale: NewsletterLocale;
    }
  | { readonly acquired: false };

export type SetResendContactIdOutcome =
  | "saved"
  | "not_confirmed"
  | "superseded";

export interface NewsletterStoreService {
  readonly requestSubscription: (input: {
    readonly email: string;
    readonly locale: NewsletterLocale;
    readonly signupPath: string | null;
    readonly signupBarrio: string | null;
    readonly now?: Date;
  }) => Effect.Effect<RequestSubscriptionOutcome, NewsletterStoreError>;

  readonly confirmSubscription: (input: {
    readonly token: string;
    readonly now?: Date;
  }) => Effect.Effect<
    Option.Option<{
      readonly subscriber: SubscriberRecord;
      readonly prefsToken: string;
    }>,
    NewsletterStoreError
  >;

  readonly clearPendingConfirmToken: (input: {
    readonly subscriberId: string;
    readonly confirmToken: string;
    readonly now?: Date;
  }) => Effect.Effect<void, NewsletterStoreError>;

  readonly beginResendSync: (input: {
    readonly subscriberId: string;
    readonly leaseMs?: number;
    readonly now?: Date;
  }) => Effect.Effect<BeginResendSyncOutcome, NewsletterStoreError>;

  readonly releaseResendSyncLease: (input: {
    readonly subscriberId: string;
    readonly expectedLeaseUntil: string;
    readonly now?: Date;
  }) => Effect.Effect<void, NewsletterStoreError>;

  readonly setResendContactId: (input: {
    readonly subscriberId: string;
    readonly expectedLeaseUntil: string;
    readonly expectedConsentedAt: string;
    readonly resendContactId: string;
    readonly now?: Date;
  }) => Effect.Effect<SetResendContactIdOutcome, NewsletterStoreError>;

  readonly listUnsyncedConfirmedSubscribers: (input: {
    readonly limit: number;
    readonly now?: Date;
  }) => Effect.Effect<ReadonlyArray<UnsyncedSubscriber>, NewsletterStoreError>;

  readonly countUnsyncedConfirmedByLocale: Effect.Effect<
    Readonly<Record<NewsletterLocale, number>>,
    NewsletterStoreError
  >;

  readonly clearNeedsResendSuppression: (input: {
    readonly subscriberId: string;
    readonly expectedLeaseUntil?: string;
    readonly now?: Date;
  }) => Effect.Effect<boolean, NewsletterStoreError>;

  readonly listSubscribersNeedingSuppression: (input: {
    readonly limit: number;
    readonly now?: Date;
  }) => Effect.Effect<ReadonlyArray<UnsyncedSubscriber>, NewsletterStoreError>;

  readonly countPendingSuppressions: Effect.Effect<
    number,
    NewsletterStoreError
  >;

  readonly updatePreferences: (input: {
    readonly prefsToken: string;
    readonly preferences: NewsletterPreferences;
    readonly now?: Date;
  }) => Effect.Effect<
    Option.Option<NewsletterPreferences>,
    NewsletterStoreError
  >;

  readonly applyProviderStatus: (input: {
    readonly email: string;
    readonly status: "unsubscribed" | "bounced" | "complained";
    readonly now?: Date;
  }) => Effect.Effect<boolean, NewsletterStoreError>;

  readonly countConfirmedByLocale: Effect.Effect<
    Readonly<Record<NewsletterLocale, number>>,
    NewsletterStoreError
  >;

  readonly fetchLiveEventsByIds: (input: {
    readonly eventIds: ReadonlyArray<string>;
    readonly locale: NewsletterLocale;
    readonly weekFriday?: string;
    readonly now?: Date;
  }) => Effect.Effect<
    ReadonlyArray<NewsletterDigestEvent>,
    NewsletterStoreError
  >;

  readonly claimWeeklyIssue: (input: {
    readonly weekFriday: string;
    readonly locale: NewsletterLocale;
    readonly subject: string;
    readonly eventIds: ReadonlyArray<string>;
    readonly recipientCount: number;
    readonly now?: Date;
  }) => Effect.Effect<ClaimIssueOutcome, NewsletterStoreError>;

  readonly reclaimWeeklyIssue: (input: {
    readonly issueId: string;
    readonly fromStatus: "failed" | "sending";
    readonly expectedCreatedAt: string;
    readonly allowExistingBroadcastId?: boolean;
    readonly subject: string;
    readonly eventIds: ReadonlyArray<string>;
    readonly recipientCount: number;
    readonly now?: Date;
  }) => Effect.Effect<ReclaimIssueOutcome, NewsletterStoreError>;

  readonly saveIssueBroadcastId: (input: {
    readonly issueId: string;
    readonly expectedCreatedAt: string;
    readonly resendBroadcastId: string;
  }) => Effect.Effect<boolean, NewsletterStoreError>;

  readonly markWeeklyIssueOutcome: (input: {
    readonly issueId: string;
    readonly expectedCreatedAt?: string;
    readonly status: "sent" | "skipped" | "failed";
    readonly resendBroadcastId: string | null;
    readonly errorMessage: string | null;
    readonly now?: Date;
  }) => Effect.Effect<void, NewsletterStoreError>;
}

export class NewsletterStore extends Context.Service<
  NewsletterStore,
  NewsletterStoreService
>()("@ba-events/NewsletterStore") {}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

function generateOpaqueToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return toHex(new Uint8Array(digest));
}

function addCalendarDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function decodePreferences(
  barriosJson: string,
  kindsJson: string,
  preferFree: number
): NewsletterPreferences {
  const decodeBarrios = (raw: string): ReadonlyArray<NewsletterBarrio> => {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out: NewsletterBarrio[] = [];
      for (const item of parsed) {
        const res = Schema.decodeUnknownResult(NewsletterBarrioSchema)(item);
        if (res._tag === "Success") out.push(res.success);
      }
      return out;
    } catch {
      return [];
    }
  };
  const decodeKinds = (raw: string): ReadonlyArray<NewsletterEventKind> => {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out: NewsletterEventKind[] = [];
      for (const item of parsed) {
        const res = Schema.decodeUnknownResult(NewsletterEventKindSchema)(item);
        if (res._tag === "Success") out.push(res.success);
      }
      return out;
    } catch {
      return [];
    }
  };
  return {
    barrios: decodeBarrios(barriosJson),
    kinds: decodeKinds(kindsJson),
    preferFree: preferFree === 1,
  };
}

function toSubscriberRecord(
  row: typeof SubscriberRowSchema.Type
): SubscriberRecord {
  return {
    id: row.id,
    email: row.email,
    locale: row.locale,
    status: row.status,
    preferences: decodePreferences(
      row.preferred_barrios,
      row.preferred_kinds,
      row.prefer_free
    ),
    resendContactId: row.resend_contact_id,
  };
}

function mapStoreError(error: unknown): NewsletterStoreError {
  return error instanceof NewsletterStoreError
    ? error
    : new NewsletterStoreError({
        message: error instanceof Error ? error.message : String(error),
      });
}

function decodeRowEffect<A, I>(
  schema: Schema.Codec<A, I>,
  raw: unknown
): Effect.Effect<A, NewsletterStoreError> {
  return Schema.decodeUnknownEffect(schema)(raw).pipe(
    Effect.mapError(mapStoreError)
  );
}

export function makeD1NewsletterStore(db: D1Database): NewsletterStoreService {
  return {
    requestSubscription: Effect.fnUntraced(function* ({
      email,
      locale,
      signupPath,
      signupBarrio,
      now = new Date(),
    }: Parameters<NewsletterStoreService["requestSubscription"]>[0]) {
      const nowIso = now.toISOString();
      const expiresIso = new Date(
        now.getTime() + CONFIRM_TOKEN_TTL_MS
      ).toISOString();
      const existingRaw = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT id, email, locale, status, signup_path, signup_barrio,
                      preferred_barrios, preferred_kinds, prefer_free,
                      resend_contact_id, confirm_token_expires_at, prefs_token_expires_at,
                      updated_at
               FROM newsletter_subscribers
               WHERE email = ?
               LIMIT 1`
            )
            .bind(email)
            .first(),
        catch: mapStoreError,
      });

      if (existingRaw) {
        const existing = yield* decodeRowEffect(
          SubscriberRowSchema,
          existingRaw
        );
        if (existing.status === "confirmed") {
          return {
            kind: "already_confirmed" as const,
            subscriberId: existing.id,
            email: existing.email,
            locale: existing.locale,
            needsResendSync: existing.resend_contact_id === null,
          };
        }
        if (
          existing.status === "pending" &&
          existing.confirm_token_expires_at !== null &&
          now.getTime() - Date.parse(existing.updated_at) <
            CONFIRM_RESEND_COOLDOWN_MS
        ) {
          return { kind: "cooldown_active" as const };
        }
        const confirmToken = generateOpaqueToken();
        const confirmHash = yield* Effect.tryPromise({
          try: () => sha256Hex(confirmToken),
          catch: mapStoreError,
        });
        const prevUpdatedMs = Date.parse(existing.updated_at);
        const nextUpdatedAt = new Date(
          Number.isFinite(prevUpdatedMs)
            ? Math.max(now.getTime(), prevUpdatedMs + 1)
            : now.getTime()
        ).toISOString();
        const updateRes = yield* Effect.tryPromise({
          try: () =>
            db
              .prepare(
                `UPDATE newsletter_subscribers
                 SET locale = ?,
                     status = 'pending',
                     resend_contact_id = NULL,
                     signup_path = COALESCE(?, signup_path),
                     signup_barrio = COALESCE(?, signup_barrio),
                     confirm_token_hash = ?,
                     confirm_token_expires_at = ?,
                     consented_at = ?,
                     unsubscribed_at = NULL,
                     updated_at = ?
                 WHERE id = ? AND status != 'confirmed' AND updated_at = ?`
              )
              .bind(
                locale,
                signupPath,
                signupBarrio,
                confirmHash,
                expiresIso,
                nextUpdatedAt,
                nextUpdatedAt,
                existing.id,
                existing.updated_at
              )
              .run(),
          catch: mapStoreError,
        });
        // Exactly one concurrent signup retry may rotate the token and send a mail.
        if ((updateRes.meta?.changes ?? 0) !== 1) {
          return { kind: "cooldown_active" as const };
        }
        return {
          kind: "needs_confirmation" as const,
          subscriberId: existing.id,
          email: existing.email,
          locale,
          confirmToken,
        };
      }

      const subscriberId = crypto.randomUUID();
      const confirmToken = generateOpaqueToken();
      const confirmHash = yield* Effect.tryPromise({
        try: () => sha256Hex(confirmToken),
        catch: mapStoreError,
      });
      const insertRes = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `INSERT OR IGNORE INTO newsletter_subscribers (
                 id, email, locale, status, signup_path, signup_barrio,
                 preferred_barrios, preferred_kinds, prefer_free,
                 confirm_token_hash, confirm_token_expires_at,
                 consented_at, created_at, updated_at
               ) VALUES (?, ?, ?, 'pending', ?, ?, '[]', '[]', 0, ?, ?, ?, ?, ?)`
            )
            .bind(
              subscriberId,
              email,
              locale,
              signupPath,
              signupBarrio,
              confirmHash,
              expiresIso,
              nowIso,
              nowIso,
              nowIso
            )
            .run(),
        catch: mapStoreError,
      });
      if ((insertRes.meta?.changes ?? 0) !== 1) {
        return { kind: "cooldown_active" as const };
      }

      return {
        kind: "needs_confirmation" as const,
        subscriberId,
        email,
        locale,
        confirmToken,
      };
    }),

    confirmSubscription: Effect.fnUntraced(function* ({
      token,
      now = new Date(),
    }: Parameters<NewsletterStoreService["confirmSubscription"]>[0]) {
      const tokenHash = yield* Effect.tryPromise({
        try: () => sha256Hex(token),
        catch: mapStoreError,
      });
      const nowIso = now.toISOString();
      const rowRaw = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT id, email, locale, status, signup_path, signup_barrio,
                      preferred_barrios, preferred_kinds, prefer_free,
                      resend_contact_id, confirm_token_expires_at, prefs_token_expires_at,
                      updated_at
               FROM newsletter_subscribers
               WHERE confirm_token_hash = ?
               LIMIT 1`
            )
            .bind(tokenHash)
            .first(),
        catch: mapStoreError,
      });

      if (!rowRaw) return Option.none();
      const row = yield* decodeRowEffect(SubscriberRowSchema, rowRaw);
      if (
        !row.confirm_token_expires_at ||
        row.confirm_token_expires_at < nowIso
      ) {
        return Option.none();
      }

      const prefsToken = generateOpaqueToken();
      const prefsTokenHash = yield* Effect.tryPromise({
        try: () => sha256Hex(prefsToken),
        catch: mapStoreError,
      });
      const prefsExpiresIso = new Date(
        now.getTime() + PREFS_TOKEN_TTL_MS
      ).toISOString();

      const updateRes = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `UPDATE newsletter_subscribers
               SET status = 'confirmed',
                   resend_contact_id = NULL,
                   confirm_token_hash = NULL,
                   confirm_token_expires_at = NULL,
                   prefs_token_hash = ?,
                   prefs_token_expires_at = ?,
                   confirmed_at = COALESCE(confirmed_at, ?),
                   unsubscribed_at = NULL,
                   updated_at = ?
               WHERE id = ? AND confirm_token_hash = ?`
            )
            .bind(
              prefsTokenHash,
              prefsExpiresIso,
              nowIso,
              nowIso,
              row.id,
              tokenHash
            )
            .run(),
        catch: mapStoreError,
      });

      // Exactly one concurrent confirmation request may consume a given token.
      if ((updateRes.meta?.changes ?? 0) !== 1) {
        return Option.none();
      }

      const confirmedRow = {
        ...row,
        status: "confirmed" as const,
        resend_contact_id: null,
      };
      return Option.some({
        subscriber: toSubscriberRecord(confirmedRow),
        prefsToken,
      });
    }),

    clearPendingConfirmToken: ({
      subscriberId,
      confirmToken,
      now = new Date(),
    }) =>
      Effect.tryPromise({
        try: async () => {
          const tokenHash = await sha256Hex(confirmToken);
          await db
            .prepare(
              `UPDATE newsletter_subscribers
               SET confirm_token_hash = NULL,
                   confirm_token_expires_at = NULL,
                   updated_at = ?
               WHERE id = ? AND status = 'pending' AND confirm_token_hash = ?`
            )
            .bind(now.toISOString(), subscriberId, tokenHash)
            .run();
        },
        catch: mapStoreError,
      }),

    beginResendSync: ({ subscriberId, leaseMs = 45_000, now = new Date() }) =>
      Effect.tryPromise({
        try: async () => {
          const nowIso = now.toISOString();
          const leaseUntil = new Date(now.getTime() + leaseMs).toISOString();
          const row = await db
            .prepare(
              `UPDATE newsletter_subscribers
               SET needs_resend_suppression = 1,
                   resend_sync_lease_until = ?,
                   updated_at = ?
               WHERE id = ?
                 AND status = 'confirmed'
                 AND (resend_sync_lease_until IS NULL OR resend_sync_lease_until <= ?)
               RETURNING consented_at, locale`
            )
            .bind(leaseUntil, nowIso, subscriberId, nowIso)
            .first();
          if (
            row &&
            typeof row === "object" &&
            "consented_at" in row &&
            "locale" in row &&
            typeof (row as { consented_at?: unknown }).consented_at ===
              "string" &&
            ((row as { locale?: unknown }).locale === "es" ||
              (row as { locale?: unknown }).locale === "en")
          ) {
            return {
              acquired: true as const,
              leaseUntil,
              consentedAt: (row as { consented_at: string }).consented_at,
              locale: (row as { locale: NewsletterLocale }).locale,
            };
          }
          return { acquired: false as const };
        },
        catch: mapStoreError,
      }),

    releaseResendSyncLease: ({
      subscriberId,
      expectedLeaseUntil,
      now = new Date(),
    }) =>
      Effect.tryPromise({
        try: async () => {
          await db
            .prepare(
              `UPDATE newsletter_subscribers
               SET resend_sync_lease_until = NULL, updated_at = ?
               WHERE id = ? AND resend_sync_lease_until = ?`
            )
            .bind(now.toISOString(), subscriberId, expectedLeaseUntil)
            .run();
        },
        catch: mapStoreError,
      }),

    setResendContactId: ({
      subscriberId,
      expectedLeaseUntil,
      expectedConsentedAt,
      resendContactId,
      now = new Date(),
    }) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db
            .prepare(
              `UPDATE newsletter_subscribers
               SET resend_contact_id = ?,
                   needs_resend_suppression = 0,
                   resend_sync_lease_until = NULL,
                   updated_at = ?
               WHERE id = ?
                 AND status = 'confirmed'
                 AND resend_sync_lease_until = ?
                 AND consented_at = ?`
            )
            .bind(
              resendContactId,
              now.toISOString(),
              subscriberId,
              expectedLeaseUntil,
              expectedConsentedAt
            )
            .run();
          if ((res.meta?.changes ?? 0) === 1) {
            return "saved" as const;
          }
          const current = await db
            .prepare(
              `SELECT status FROM newsletter_subscribers WHERE id = ? LIMIT 1`
            )
            .bind(subscriberId)
            .first();
          const currentStatus =
            current &&
            typeof current === "object" &&
            "status" in current &&
            typeof (current as { status?: unknown }).status === "string"
              ? (current as { status: string }).status
              : null;
          return currentStatus === "confirmed"
            ? ("superseded" as const)
            : ("not_confirmed" as const);
        },
        catch: mapStoreError,
      }),

    listUnsyncedConfirmedSubscribers: Effect.fnUntraced(function* ({
      limit,
      now = new Date(),
    }: Parameters<
      NewsletterStoreService["listUnsyncedConfirmedSubscribers"]
    >[0]) {
      const boundedLimit = Math.max(1, Math.min(limit, 200));
      const nowIso = now.toISOString();
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT id, email, locale
               FROM newsletter_subscribers
               WHERE status = 'confirmed'
                 AND (resend_contact_id IS NULL OR needs_resend_suppression = 1)
                 AND (resend_sync_lease_until IS NULL OR resend_sync_lease_until <= ?)
               ORDER BY confirmed_at ASC, id ASC
               LIMIT ?`
            )
            .bind(nowIso, boundedLimit)
            .all(),
        catch: mapStoreError,
      });
      const out: UnsyncedSubscriber[] = [];
      for (const raw of result.results ?? []) {
        out.push(yield* decodeRowEffect(UnsyncedSubscriberRowSchema, raw));
      }
      return out;
    }),

    countUnsyncedConfirmedByLocale: Effect.gen(function* () {
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT locale, COUNT(*) AS cnt
               FROM newsletter_subscribers
               WHERE status = 'confirmed'
                 AND (resend_contact_id IS NULL OR needs_resend_suppression = 1)
               GROUP BY locale`
            )
            .all(),
        catch: mapStoreError,
      });
      const counts: Record<NewsletterLocale, number> = { es: 0, en: 0 };
      for (const raw of result.results ?? []) {
        const row = yield* decodeRowEffect(LocaleCountRowSchema, raw);
        counts[row.locale] = row.cnt;
      }
      return counts;
    }),

    clearNeedsResendSuppression: ({
      subscriberId,
      expectedLeaseUntil,
      now = new Date(),
    }) =>
      Effect.tryPromise({
        try: async () => {
          const nowIso = now.toISOString();
          const res =
            expectedLeaseUntil !== undefined
              ? await db
                  .prepare(
                    `UPDATE newsletter_subscribers
                     SET needs_resend_suppression = 0,
                         resend_sync_lease_until = NULL,
                         updated_at = ?
                     WHERE id = ?
                       AND status != 'confirmed'
                       AND resend_sync_lease_until = ?`
                  )
                  .bind(nowIso, subscriberId, expectedLeaseUntil)
                  .run()
              : await db
                  .prepare(
                    `UPDATE newsletter_subscribers
                     SET needs_resend_suppression = 0,
                         resend_sync_lease_until = NULL,
                         updated_at = ?
                     WHERE id = ?
                       AND status != 'confirmed'
                       AND (resend_sync_lease_until IS NULL OR resend_sync_lease_until <= ?)`
                  )
                  .bind(nowIso, subscriberId, nowIso)
                  .run();
          return (res.meta?.changes ?? 0) === 1;
        },
        catch: mapStoreError,
      }),

    listSubscribersNeedingSuppression: Effect.fnUntraced(function* ({
      limit,
      now = new Date(),
    }: Parameters<
      NewsletterStoreService["listSubscribersNeedingSuppression"]
    >[0]) {
      const boundedLimit = Math.max(1, Math.min(limit, 200));
      const nowIso = now.toISOString();
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT id, email, locale
               FROM newsletter_subscribers
               WHERE needs_resend_suppression = 1
                 AND status != 'confirmed'
                 AND (resend_sync_lease_until IS NULL OR resend_sync_lease_until <= ?)
               ORDER BY updated_at ASC, id ASC
               LIMIT ?`
            )
            .bind(nowIso, boundedLimit)
            .all(),
        catch: mapStoreError,
      });
      const out: UnsyncedSubscriber[] = [];
      for (const raw of result.results ?? []) {
        out.push(yield* decodeRowEffect(UnsyncedSubscriberRowSchema, raw));
      }
      return out;
    }),

    countPendingSuppressions: Effect.gen(function* () {
      const raw = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT COUNT(*) AS cnt
               FROM newsletter_subscribers
               WHERE needs_resend_suppression = 1 AND status != 'confirmed'`
            )
            .first(),
        catch: mapStoreError,
      });
      const cnt =
        raw &&
        typeof raw === "object" &&
        "cnt" in raw &&
        typeof (raw as { cnt?: unknown }).cnt === "number"
          ? (raw as { cnt: number }).cnt
          : 0;
      return cnt;
    }),

    updatePreferences: Effect.fnUntraced(function* ({
      prefsToken,
      preferences,
      now = new Date(),
    }: Parameters<NewsletterStoreService["updatePreferences"]>[0]) {
      const prefsHash = yield* Effect.tryPromise({
        try: () => sha256Hex(prefsToken),
        catch: mapStoreError,
      });
      const nowIso = now.toISOString();
      const rowRaw = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT id, email, locale, status, signup_path, signup_barrio,
                      preferred_barrios, preferred_kinds, prefer_free,
                      resend_contact_id, confirm_token_expires_at, prefs_token_expires_at,
                      updated_at
               FROM newsletter_subscribers
               WHERE prefs_token_hash = ? AND status = 'confirmed'
               LIMIT 1`
            )
            .bind(prefsHash)
            .first(),
        catch: mapStoreError,
      });

      if (!rowRaw) return Option.none();
      const row = yield* decodeRowEffect(SubscriberRowSchema, rowRaw);
      if (!row.prefs_token_expires_at || row.prefs_token_expires_at < nowIso) {
        return Option.none();
      }

      const uniqueBarrios = [...new Set(preferences.barrios)];
      const uniqueKinds = [...new Set(preferences.kinds)];

      yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `UPDATE newsletter_subscribers
               SET preferred_barrios = ?,
                   preferred_kinds = ?,
                   prefer_free = ?,
                   updated_at = ?
               WHERE id = ?`
            )
            .bind(
              JSON.stringify(uniqueBarrios),
              JSON.stringify(uniqueKinds),
              preferences.preferFree ? 1 : 0,
              nowIso,
              row.id
            )
            .run(),
        catch: mapStoreError,
      });

      return Option.some({
        barrios: uniqueBarrios,
        kinds: uniqueKinds,
        preferFree: preferences.preferFree,
      });
    }),

    applyProviderStatus: ({ email, status, now = new Date() }) =>
      Effect.tryPromise({
        try: async () => {
          const nowIso = now.toISOString();
          const whereClause =
            status === "unsubscribed"
              ? "WHERE email = ? AND status IN ('confirmed', 'pending')"
              : "WHERE email = ?";
          const res = await db
            .prepare(
              `UPDATE newsletter_subscribers
               SET status = ?,
                   unsubscribed_at = COALESCE(unsubscribed_at, ?),
                   confirm_token_hash = NULL,
                   confirm_token_expires_at = NULL,
                   prefs_token_hash = NULL,
                   prefs_token_expires_at = NULL,
                   updated_at = ?
               ${whereClause}`
            )
            .bind(status, nowIso, nowIso, email.trim().toLowerCase())
            .run();
          return (res.meta?.changes ?? 0) > 0;
        },
        catch: mapStoreError,
      }),

    countConfirmedByLocale: Effect.gen(function* () {
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT locale, COUNT(*) AS cnt
               FROM newsletter_subscribers
               WHERE status = 'confirmed'
               GROUP BY locale`
            )
            .all(),
        catch: mapStoreError,
      });
      const counts: Record<NewsletterLocale, number> = { es: 0, en: 0 };
      for (const raw of result.results ?? []) {
        const row = yield* decodeRowEffect(LocaleCountRowSchema, raw);
        counts[row.locale] = row.cnt;
      }
      return counts;
    }),

    fetchLiveEventsByIds: Effect.fnUntraced(function* ({
      eventIds,
      locale,
      weekFriday,
      now = new Date(),
    }: Parameters<NewsletterStoreService["fetchLiveEventsByIds"]>[0]) {
      const uniqueIds = [...new Set(eventIds)];
      if (uniqueIds.length === 0) return [];
      const placeholders = uniqueIds.map(() => "?").join(", ");
      const nowIso = now.toISOString();
      const windowClause = weekFriday
        ? ` AND e.starts_at >= ? AND e.starts_at < ?`
        : "";
      const windowBinds = weekFriday
        ? [
            baDayStartIso(weekFriday),
            baDayStartIso(addCalendarDays(weekFriday, 3)),
          ]
        : [];
      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .prepare(
              `SELECT e.id, e.name, e.starts_at, e.doors_at, e.time_tba, e.is_all_day,
                      v.name AS venue_name, v.neighborhood,
                      e.price, e.is_free,
                      ${intakePriceNote("e")} AS price_note,
                      e.description_summary_es, e.description_summary_en,
                      e.description_es, e.description_en
               FROM events e
               LEFT JOIN venues v ON v.id = e.venue_id
               WHERE e.id IN (${placeholders})
                 AND ${sqlScheduledInScope("e")}
                 AND ${sqlPublicLocation("e")}
                 AND COALESCE(e.ends_at, e.starts_at) >= ?${windowClause}`
            )
            .bind(...uniqueIds, nowIso, ...windowBinds)
            .all(),
        catch: mapStoreError,
      });

      const byId = new Map<string, NewsletterDigestEvent>();
      for (const raw of result.results ?? []) {
        const row = yield* decodeRowEffect(LiveEventRowSchema, raw);
        const summary =
          locale === "en"
            ? (row.description_summary_en ??
              row.description_en ??
              row.description_summary_es ??
              row.description_es)
            : (row.description_summary_es ??
              row.description_es ??
              row.description_summary_en ??
              row.description_en);
        const payWhatYouCan = isPayWhatYouCan(
          row.name,
          row.description_summary_es ?? row.description_es,
          row.price_note
        );
        byId.set(row.id, {
          id: row.id,
          name: row.name,
          startsAt: row.starts_at,
          doorsAt: row.doors_at,
          timeTba: row.time_tba === 1,
          isAllDay: row.is_all_day === 1,
          venueName: row.venue_name,
          neighborhood: row.neighborhood,
          price: row.price,
          isFree: row.is_free === 1 && !payWhatYouCan,
          payWhatYouCan,
          summary,
        });
      }

      return uniqueIds
        .map((id) => byId.get(id))
        .filter((item): item is NewsletterDigestEvent => item !== undefined);
    }),

    claimWeeklyIssue: Effect.fnUntraced(function* ({
      weekFriday,
      locale,
      subject,
      eventIds,
      recipientCount,
      now = new Date(),
    }: Parameters<NewsletterStoreService["claimWeeklyIssue"]>[0]) {
      const issueId = crypto.randomUUID();
      const nowIso = now.toISOString();
      const insertStmt = db
        .prepare(
          `INSERT OR IGNORE INTO newsletter_issues (
             id, week_friday, locale, status, subject, event_ids,
             recipient_count, created_at
           ) VALUES (?, ?, ?, 'sending', ?, ?, ?, ?)`
        )
        .bind(
          issueId,
          weekFriday,
          locale,
          subject,
          JSON.stringify(eventIds),
          recipientCount,
          nowIso
        );
      const readStmt = db
        .prepare(
          `SELECT id, week_friday, locale, status, subject, recipient_count,
                  resend_broadcast_id, error_message, created_at
           FROM newsletter_issues
           WHERE week_friday = ? AND locale = ?
           LIMIT 1`
        )
        .bind(weekFriday, locale);

      const batchResults = yield* Effect.tryPromise({
        try: () => db.batch([insertStmt, readStmt]),
        catch: mapStoreError,
      });
      const firstRow = batchResults[1]?.results?.[0];
      if (!firstRow) {
        return yield* new NewsletterStoreError({
          message: "Failed to claim or read newsletter_issues row",
        });
      }
      const row = yield* decodeRowEffect(IssueRowSchema, firstRow);
      if (row.id === issueId) {
        return {
          kind: "claimed" as const,
          issueId,
          claimCreatedAt: row.created_at,
        };
      }
      return {
        kind: "existing" as const,
        issueId: row.id,
        status: row.status,
        resendBroadcastId: row.resend_broadcast_id,
        recipientCount: row.recipient_count,
        createdAt: row.created_at,
      };
    }),

    reclaimWeeklyIssue: ({
      issueId,
      fromStatus,
      expectedCreatedAt,
      allowExistingBroadcastId = false,
      subject,
      eventIds,
      recipientCount,
      now = new Date(),
    }) =>
      Effect.tryPromise({
        try: async () => {
          const expectedMs = Date.parse(expectedCreatedAt);
          const nextCreatedAt = new Date(
            Number.isFinite(expectedMs)
              ? Math.max(now.getTime(), expectedMs + 1)
              : now.getTime()
          ).toISOString();
          const conditions = ["id = ?", "status = ?", "created_at = ?"];
          const binds: Array<string | number> = [
            subject,
            JSON.stringify(eventIds),
            recipientCount,
            nextCreatedAt,
            issueId,
            fromStatus,
            expectedCreatedAt,
          ];
          if (!allowExistingBroadcastId) {
            conditions.push("resend_broadcast_id IS NULL");
          }
          const res = await db
            .prepare(
              `UPDATE newsletter_issues
               SET status = 'sending',
                   subject = ?,
                   event_ids = ?,
                   recipient_count = ?,
                   error_message = NULL,
                   created_at = ?
               WHERE ${conditions.join(" AND ")}`
            )
            .bind(...binds)
            .run();
          if ((res.meta?.changes ?? 0) === 1) {
            return {
              claimed: true as const,
              claimCreatedAt: nextCreatedAt,
            };
          }
          return { claimed: false as const };
        },
        catch: mapStoreError,
      }),

    saveIssueBroadcastId: ({ issueId, expectedCreatedAt, resendBroadcastId }) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db
            .prepare(
              `UPDATE newsletter_issues
               SET resend_broadcast_id = ?
               WHERE id = ? AND status = 'sending' AND created_at = ?`
            )
            .bind(resendBroadcastId, issueId, expectedCreatedAt)
            .run();
          return (res.meta?.changes ?? 0) === 1;
        },
        catch: mapStoreError,
      }),

    markWeeklyIssueOutcome: ({
      issueId,
      expectedCreatedAt,
      status,
      resendBroadcastId,
      errorMessage,
      now = new Date(),
    }) =>
      Effect.tryPromise({
        try: async () => {
          const sentAt = status === "sent" ? now.toISOString() : null;
          const whereClause =
            expectedCreatedAt !== undefined
              ? "WHERE id = ? AND created_at = ?"
              : "WHERE id = ?";
          const binds =
            expectedCreatedAt !== undefined
              ? [
                  status,
                  resendBroadcastId,
                  errorMessage,
                  sentAt,
                  issueId,
                  expectedCreatedAt,
                ]
              : [status, resendBroadcastId, errorMessage, sentAt, issueId];
          await db
            .prepare(
              `UPDATE newsletter_issues
               SET status = ?,
                   resend_broadcast_id = COALESCE(?, resend_broadcast_id),
                   error_message = ?,
                   sent_at = COALESCE(?, sent_at)
               ${whereClause}`
            )
            .bind(...binds)
            .run();
        },
        catch: mapStoreError,
      }),
  };
}

export const newsletterStoreLayer = (
  db: D1Database
): Layer.Layer<NewsletterStore> =>
  Layer.succeed(NewsletterStore, makeD1NewsletterStore(db));
