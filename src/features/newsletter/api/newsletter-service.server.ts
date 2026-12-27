import type { D1Database } from "@cloudflare/workers-types";
import { Effect, Option, Schema } from "effect";

import type { MagicLinkMailer } from "#features/auth/api/magic-link-email.server.ts";
import {
  normalizeNewsletterEmail,
  type NewsletterLocale,
  type NewsletterLocalePublishOutcome,
  type NewsletterPreferences,
  type NewsletterPublishBody,
  type NewsletterPublishResponse,
  type NewsletterSubscribeBody,
} from "#shared/contracts/newsletter.ts";
import { SITE_ORIGIN } from "#shared/domain/links.ts";

import {
  NEWSLETTER_BROADCAST_FROM,
  NEWSLETTER_CONFIRM_FROM,
  NEWSLETTER_REPLY_TO,
  renderNewsletterConfirmEmail,
  renderWeeklyDigestEmail,
} from "../lib/email-template.ts";
import {
  makeD1NewsletterStore,
  type NewsletterStoreService,
} from "./newsletter-store.server.ts";
import {
  makeResendNewsletterClient,
  verifyResendWebhookSignature,
  type ResendNewsletterClientService,
  type ResendNewsletterConfig,
} from "./resend-client.server.ts";

const MIN_EVENTS_FOR_NEWSLETTER = 3;
const STALE_SENDING_MS = 60_000;
const UNSYNCED_SYNC_BATCH = 50;
const MAX_UNSYNCED_SYNC_BATCHES = 10;
const DEFAULT_SYNC_TIME_BUDGET_MS = 15_000;
const RESEND_SYNC_LEASE_MS = 45_000;
const RESEND_SYNC_CALL_CAP_MS = 35_000;
const RESEND_SENT_STATUSES = new Set([
  "sent",
  "queued",
  "sending",
  "scheduled",
]);

export interface NewsletterMailer {
  send(message: {
    readonly from: { readonly name: string; readonly email: string };
    readonly to: string;
    readonly subject: string;
    readonly html: string;
    readonly text: string;
  }): Promise<unknown>;
}

export type SubscribeResult =
  | { readonly status: 200; readonly ok: true }
  | { readonly status: 400 | 503; readonly error: string };

export type ConfirmResult =
  | {
      readonly status: 200;
      readonly locale: NewsletterLocale;
      readonly prefsToken: string;
      readonly preferences: NewsletterPreferences;
    }
  | { readonly status: 400 | 404 | 503; readonly error: string };

export type PreferencesResult =
  | { readonly status: 200; readonly preferences: NewsletterPreferences }
  | { readonly status: 400 | 404 | 503; readonly error: string };

export function subscribeToNewsletter(input: {
  readonly store: NewsletterStoreService;
  readonly mailer: NewsletterMailer | MagicLinkMailer;
  readonly resend?: ResendNewsletterClientService;
  readonly body: NewsletterSubscribeBody;
  readonly origin?: string;
  readonly now?: Date;
}): Effect.Effect<SubscribeResult> {
  return Effect.gen(function* () {
    // Honeypot: pretend success silently so bots don't retry.
    if (input.body.website && input.body.website.trim().length > 0) {
      return { status: 200 as const, ok: true as const };
    }

    const email = normalizeNewsletterEmail(input.body.email);
    if (!email) {
      return { status: 400 as const, error: "Invalid email address." };
    }

    const outcome = yield* Effect.result(
      input.store.requestSubscription({
        email,
        locale: input.body.locale,
        signupPath: input.body.signupPath?.trim() || null,
        signupBarrio: input.body.signupBarrio?.trim() || null,
        ...(input.now ? { now: input.now } : {}),
      })
    );

    if (outcome._tag === "Failure") {
      return {
        status: 503 as const,
        error: "Newsletter signup is temporarily unavailable.",
      };
    }

    const pending = outcome.success;
    if (pending.kind === "cooldown_active") {
      return { status: 200 as const, ok: true as const };
    }

    if (pending.kind === "already_confirmed") {
      if (pending.needsResendSync && input.resend) {
        // Acquire a time-bounded write-ahead sync lease BEFORE contacting Resend.
        // Suppression reconciliation will not clear this row while the lease is active,
        // and deadlineMs ensures this call aborts before the lease expires.
        const began = yield* Effect.result(
          input.store.beginResendSync({
            subscriberId: pending.subscriberId,
            leaseMs: RESEND_SYNC_LEASE_MS,
            ...(input.now ? { now: input.now } : {}),
          })
        );
        if (began._tag === "Success" && began.success.acquired) {
          const {
            leaseUntil,
            consentedAt,
            locale: leasedLocale,
          } = began.success;
          const synced = yield* Effect.result(
            input.resend.upsertConfirmedContact({
              email: pending.email,
              locale: leasedLocale,
              deadlineMs: Date.now() + RESEND_SYNC_CALL_CAP_MS,
            })
          );
          if (synced._tag === "Success") {
            const saved = yield* Effect.result(
              input.store.setResendContactId({
                subscriberId: pending.subscriberId,
                expectedLeaseUntil: leaseUntil,
                expectedConsentedAt: consentedAt,
                resendContactId: synced.success.contactId,
                ...(input.now ? { now: input.now } : {}),
              })
            );
            if (saved._tag === "Success" && saved.success === "superseded") {
              // Newer consent generation confirmed while this upsert was in flight:
              // release our lease while keeping needs_resend_suppression = 1 so the
              // newer generation reconciles cleanly on publish.
              yield* input.store
                .releaseResendSyncLease({
                  subscriberId: pending.subscriberId,
                  expectedLeaseUntil: leaseUntil,
                  ...(input.now ? { now: input.now } : {}),
                })
                .pipe(Effect.orElseSucceed(() => undefined));
            } else if (
              saved._tag === "Success" &&
              saved.success === "not_confirmed"
            ) {
              const suppressed = yield* Effect.result(
                input.resend.unsubscribeContact({
                  email: pending.email,
                  deadlineMs: Date.now() + RESEND_SYNC_CALL_CAP_MS,
                })
              );
              if (suppressed._tag === "Success") {
                yield* input.store
                  .clearNeedsResendSuppression({
                    subscriberId: pending.subscriberId,
                    expectedLeaseUntil: leaseUntil,
                    ...(input.now ? { now: input.now } : {}),
                  })
                  .pipe(Effect.orElseSucceed(() => false));
              } else {
                yield* input.store
                  .releaseResendSyncLease({
                    subscriberId: pending.subscriberId,
                    expectedLeaseUntil: leaseUntil,
                    ...(input.now ? { now: input.now } : {}),
                  })
                  .pipe(Effect.orElseSucceed(() => undefined));
              }
            }
          } else {
            yield* input.store
              .releaseResendSyncLease({
                subscriberId: pending.subscriberId,
                expectedLeaseUntil: leaseUntil,
                ...(input.now ? { now: input.now } : {}),
              })
              .pipe(Effect.orElseSucceed(() => undefined));
          }
        }
      }
      return { status: 200 as const, ok: true as const };
    }

    const confirmUrl = new URL(
      "/newsletter/confirm",
      input.origin ?? SITE_ORIGIN
    );
    confirmUrl.searchParams.set("token", pending.confirmToken);
    if (pending.locale === "en") {
      confirmUrl.searchParams.set("lang", "en");
    }

    const emailContent = renderNewsletterConfirmEmail(
      confirmUrl.toString(),
      pending.locale
    );

    const sent = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          input.mailer.send({
            from: NEWSLETTER_CONFIRM_FROM,
            to: pending.email,
            subject: emailContent.subject,
            html: emailContent.html,
            text: emailContent.text,
          }),
        catch: () => "send_failed" as const,
      })
    );

    if (sent._tag === "Failure") {
      yield* input.store
        .clearPendingConfirmToken({
          subscriberId: pending.subscriberId,
          confirmToken: pending.confirmToken,
          ...(input.now ? { now: input.now } : {}),
        })
        .pipe(Effect.orElseSucceed(() => undefined));
      return {
        status: 503 as const,
        error: "Could not send confirmation email right now.",
      };
    }

    return { status: 200 as const, ok: true as const };
  });
}

export function confirmNewsletterSubscription(input: {
  readonly store: NewsletterStoreService;
  readonly resend: ResendNewsletterClientService;
  readonly token: string;
  readonly now?: Date;
}): Effect.Effect<ConfirmResult> {
  return Effect.gen(function* () {
    const trimmed = input.token.trim();
    if (trimmed.length < 16 || trimmed.length > 160) {
      return { status: 400 as const, error: "Invalid confirmation token." };
    }

    const confirmed = yield* Effect.result(
      input.store.confirmSubscription({
        token: trimmed,
        ...(input.now ? { now: input.now } : {}),
      })
    );

    if (confirmed._tag === "Failure") {
      return {
        status: 503 as const,
        error: "Confirmation is temporarily unavailable.",
      };
    }

    if (Option.isNone(confirmed.success)) {
      return {
        status: 404 as const,
        error: "Confirmation link is invalid or has expired.",
      };
    }

    const { subscriber, prefsToken } = confirmed.success.value;
    // Acquire a time-bounded write-ahead sync lease BEFORE calling Resend so any concurrent
    // unsubscribe, D1 write failure, or concurrent publish holds until this call finishes or expires.
    const began = yield* Effect.result(
      input.store.beginResendSync({
        subscriberId: subscriber.id,
        leaseMs: RESEND_SYNC_LEASE_MS,
        ...(input.now ? { now: input.now } : {}),
      })
    );
    if (began._tag === "Success" && began.success.acquired) {
      const { leaseUntil, consentedAt, locale: leasedLocale } = began.success;
      const synced = yield* Effect.result(
        input.resend.upsertConfirmedContact({
          email: subscriber.email,
          locale: leasedLocale,
          deadlineMs: Date.now() + RESEND_SYNC_CALL_CAP_MS,
        })
      );

      if (synced._tag === "Success") {
        const saved = yield* Effect.result(
          input.store.setResendContactId({
            subscriberId: subscriber.id,
            expectedLeaseUntil: leaseUntil,
            expectedConsentedAt: consentedAt,
            resendContactId: synced.success.contactId,
            ...(input.now ? { now: input.now } : {}),
          })
        );
        if (saved._tag === "Success" && saved.success === "superseded") {
          yield* input.store
            .releaseResendSyncLease({
              subscriberId: subscriber.id,
              expectedLeaseUntil: leaseUntil,
              ...(input.now ? { now: input.now } : {}),
            })
            .pipe(Effect.orElseSucceed(() => undefined));
        } else if (
          saved._tag === "Success" &&
          saved.success === "not_confirmed"
        ) {
          const suppressed = yield* Effect.result(
            input.resend.unsubscribeContact({
              email: subscriber.email,
              deadlineMs: Date.now() + RESEND_SYNC_CALL_CAP_MS,
            })
          );
          if (suppressed._tag === "Success") {
            yield* input.store
              .clearNeedsResendSuppression({
                subscriberId: subscriber.id,
                expectedLeaseUntil: leaseUntil,
                ...(input.now ? { now: input.now } : {}),
              })
              .pipe(Effect.orElseSucceed(() => false));
          } else {
            yield* input.store
              .releaseResendSyncLease({
                subscriberId: subscriber.id,
                expectedLeaseUntil: leaseUntil,
                ...(input.now ? { now: input.now } : {}),
              })
              .pipe(Effect.orElseSucceed(() => undefined));
          }
        }
      } else {
        yield* input.store
          .releaseResendSyncLease({
            subscriberId: subscriber.id,
            expectedLeaseUntil: leaseUntil,
            ...(input.now ? { now: input.now } : {}),
          })
          .pipe(Effect.orElseSucceed(() => undefined));
      }
    }

    return {
      status: 200 as const,
      locale: subscriber.locale,
      prefsToken,
      preferences: subscriber.preferences,
    };
  });
}

export function updateNewsletterPreferences(input: {
  readonly store: NewsletterStoreService;
  readonly prefsToken: string;
  readonly preferences: NewsletterPreferences;
  readonly now?: Date;
}): Effect.Effect<PreferencesResult> {
  return Effect.gen(function* () {
    const updated = yield* Effect.result(
      input.store.updatePreferences({
        prefsToken: input.prefsToken.trim(),
        preferences: input.preferences,
        ...(input.now ? { now: input.now } : {}),
      })
    );

    if (updated._tag === "Failure") {
      return {
        status: 503 as const,
        error: "Could not save preferences right now.",
      };
    }

    if (Option.isNone(updated.success)) {
      return {
        status: 404 as const,
        error: "Preference link is invalid or has expired.",
      };
    }

    return { status: 200 as const, preferences: updated.success.value };
  });
}

const ResendWebhookEventSchema = Schema.Struct({
  type: Schema.String,
  data: Schema.Struct({
    email: Schema.optional(Schema.String),
    to: Schema.optional(Schema.Array(Schema.String)),
    unsubscribed: Schema.optional(Schema.Boolean),
    bounce: Schema.optional(
      Schema.Struct({
        type: Schema.optional(Schema.String),
      })
    ),
  }),
});

export function handleResendWebhook(input: {
  readonly store: NewsletterStoreService;
  readonly rawBody: string;
  readonly svixId: string | null;
  readonly svixTimestamp: string | null;
  readonly svixSignature: string | null;
  readonly webhookSecret: string;
  readonly now?: Date;
}): Effect.Effect<
  | { readonly status: 200; readonly handled: boolean }
  | { readonly status: 400 | 401 | 503; readonly error: string }
> {
  return Effect.gen(function* () {
    const valid = yield* Effect.promise(() =>
      verifyResendWebhookSignature({
        rawBody: input.rawBody,
        svixId: input.svixId,
        svixTimestamp: input.svixTimestamp,
        svixSignature: input.svixSignature,
        secret: input.webhookSecret,
        ...(input.now ? { nowMs: input.now.getTime() } : {}),
      })
    );
    if (!valid) {
      return { status: 401 as const, error: "Invalid webhook signature." };
    }

    const parsedResult = yield* Effect.result(
      Effect.try({
        try: () => JSON.parse(input.rawBody) as unknown,
        catch: () => "malformed_json" as const,
      })
    );
    if (parsedResult._tag === "Failure") {
      return { status: 400 as const, error: "Malformed JSON body." };
    }

    const decoded = Schema.decodeUnknownResult(ResendWebhookEventSchema)(
      parsedResult.success
    );
    if (decoded._tag === "Failure") {
      return { status: 200 as const, handled: false };
    }

    const { type, data } = decoded.success;
    let targetStatus: "unsubscribed" | "bounced" | "complained" | null = null;
    if (type === "contact.deleted") targetStatus = "unsubscribed";
    else if (type === "contact.updated" && data.unsubscribed === true) {
      targetStatus = "unsubscribed";
    } else if (type === "email.bounced") {
      const bounceType = data.bounce?.type?.toLowerCase();
      if (bounceType === "permanent") {
        targetStatus = "bounced";
      }
    } else if (type === "email.complained") targetStatus = "complained";

    if (!targetStatus) {
      return { status: 200 as const, handled: false };
    }

    const emails = [
      ...(data.email ? [data.email] : []),
      ...(data.to ?? []),
    ].filter((addr) => addr.trim().length > 0);

    let updatedAny = false;
    for (const email of emails) {
      const writeRes = yield* Effect.result(
        input.store.applyProviderStatus({
          email,
          status: targetStatus,
          ...(input.now ? { now: input.now } : {}),
        })
      );
      if (writeRes._tag === "Failure") {
        return {
          status: 503 as const,
          error: "Could not persist webhook status update.",
        };
      }
      if (writeRes.success) updatedAny = true;
    }

    return { status: 200 as const, handled: updatedAny };
  });
}

function syncPendingConfirmedContacts(input: {
  readonly store: NewsletterStoreService;
  readonly resend: ResendNewsletterClientService;
  readonly now: Date;
  readonly timeBudgetMs?: number;
}): Effect.Effect<
  {
    readonly ok: boolean;
    readonly syncedCount: number;
    readonly remainingUnsynced: number;
    readonly remainingSuppressions: number;
    readonly failedCount: number;
    readonly lastError: string | null;
  },
  never
> {
  return Effect.gen(function* () {
    const budgetMs = input.timeBudgetMs ?? DEFAULT_SYNC_TIME_BUDGET_MS;
    const deadlineMs = Date.now() + budgetMs;
    let syncedCount = 0;
    let failedCount = 0;
    let lastError: string | null = null;
    const attemptedSuppressionIds = new Set<string>();
    const attemptedSyncIds = new Set<string>();

    // Phase 1: Drain persisted Resend suppressions whose upsert leases have ended/expired.
    for (let batch = 0; batch < MAX_UNSYNCED_SYNC_BATCHES; batch += 1) {
      if (Date.now() >= deadlineMs) break;
      const suppressRes = yield* Effect.result(
        input.store.listSubscribersNeedingSuppression({
          limit: UNSYNCED_SYNC_BATCH,
          now: input.now,
        })
      );
      if (suppressRes._tag === "Failure") {
        return {
          ok: false,
          syncedCount,
          remainingUnsynced: 0,
          remainingSuppressions: 0,
          failedCount,
          lastError: suppressRes.failure.message,
        };
      }
      const fresh = suppressRes.success.filter(
        (sub) => !attemptedSuppressionIds.has(sub.id)
      );
      if (fresh.length === 0) break;

      let budgetExhausted = false;
      for (const sub of fresh) {
        if (Date.now() >= deadlineMs) {
          budgetExhausted = true;
          break;
        }
        attemptedSuppressionIds.add(sub.id);
        const reverted = yield* Effect.result(
          input.resend.unsubscribeContact({ email: sub.email, deadlineMs })
        );
        if (reverted._tag === "Failure") {
          failedCount += 1;
          lastError = `subscriber ${sub.id}: ${reverted.failure.message}`;
          continue;
        }
        const cleared = yield* Effect.result(
          input.store.clearNeedsResendSuppression({
            subscriberId: sub.id,
            now: input.now,
          })
        );
        if (cleared._tag === "Failure") {
          failedCount += 1;
          lastError = `subscriber ${sub.id}: ${cleared.failure.message}`;
          continue;
        }
        if (cleared.success) {
          syncedCount += 1;
        }
      }

      if (budgetExhausted || suppressRes.success.length < UNSYNCED_SYNC_BATCH) {
        break;
      }
    }

    // Phase 2: Drain unsynced confirmed subscribers within the shared deadline.
    for (let batch = 0; batch < MAX_UNSYNCED_SYNC_BATCHES; batch += 1) {
      if (Date.now() >= deadlineMs) {
        break;
      }
      const pendingRes = yield* Effect.result(
        input.store.listUnsyncedConfirmedSubscribers({
          limit: UNSYNCED_SYNC_BATCH,
          now: input.now,
        })
      );
      if (pendingRes._tag === "Failure") {
        return {
          ok: false,
          syncedCount,
          remainingUnsynced: 0,
          remainingSuppressions: 0,
          failedCount,
          lastError: pendingRes.failure.message,
        };
      }

      const fresh = pendingRes.success.filter(
        (sub) => !attemptedSyncIds.has(sub.id)
      );
      if (fresh.length === 0) {
        break;
      }

      let budgetExhausted = false;
      for (const sub of fresh) {
        if (Date.now() >= deadlineMs) {
          budgetExhausted = true;
          break;
        }
        attemptedSyncIds.add(sub.id);
        const began = yield* Effect.result(
          input.store.beginResendSync({
            subscriberId: sub.id,
            leaseMs: RESEND_SYNC_LEASE_MS,
            now: input.now,
          })
        );
        if (began._tag === "Failure") {
          failedCount += 1;
          lastError = `subscriber ${sub.id}: ${began.failure.message}`;
          continue;
        }
        if (!began.success.acquired) {
          continue;
        }
        const { leaseUntil, consentedAt, locale: leasedLocale } = began.success;
        const callDeadline = Math.min(
          deadlineMs,
          Date.now() + RESEND_SYNC_CALL_CAP_MS
        );
        const synced = yield* Effect.result(
          input.resend.upsertConfirmedContact({
            email: sub.email,
            locale: leasedLocale,
            deadlineMs: callDeadline,
          })
        );
        if (synced._tag === "Failure") {
          yield* input.store
            .releaseResendSyncLease({
              subscriberId: sub.id,
              expectedLeaseUntil: leaseUntil,
              now: input.now,
            })
            .pipe(Effect.orElseSucceed(() => undefined));
          failedCount += 1;
          lastError = `subscriber ${sub.id}: ${synced.failure.message}`;
          continue;
        }
        const saved = yield* Effect.result(
          input.store.setResendContactId({
            subscriberId: sub.id,
            expectedLeaseUntil: leaseUntil,
            expectedConsentedAt: consentedAt,
            resendContactId: synced.success.contactId,
            now: input.now,
          })
        );
        if (saved._tag === "Failure") {
          failedCount += 1;
          lastError = `subscriber ${sub.id}: ${saved.failure.message}`;
          continue;
        }
        if (saved.success === "superseded") {
          yield* input.store
            .releaseResendSyncLease({
              subscriberId: sub.id,
              expectedLeaseUntil: leaseUntil,
              now: input.now,
            })
            .pipe(Effect.orElseSucceed(() => undefined));
          continue;
        }
        if (saved.success === "not_confirmed") {
          const reverted = yield* Effect.result(
            input.resend.unsubscribeContact({
              email: sub.email,
              deadlineMs: callDeadline,
            })
          );
          if (reverted._tag === "Failure") {
            yield* input.store
              .releaseResendSyncLease({
                subscriberId: sub.id,
                expectedLeaseUntil: leaseUntil,
                now: input.now,
              })
              .pipe(Effect.orElseSucceed(() => undefined));
            failedCount += 1;
            lastError = `subscriber ${sub.id}: ${reverted.failure.message}`;
            continue;
          }
          const cleared = yield* Effect.result(
            input.store.clearNeedsResendSuppression({
              subscriberId: sub.id,
              expectedLeaseUntil: leaseUntil,
              now: input.now,
            })
          );
          if (cleared._tag === "Failure") {
            failedCount += 1;
            lastError = `subscriber ${sub.id}: ${cleared.failure.message}`;
          } else {
            syncedCount += 1;
          }
          continue;
        }
        syncedCount += 1;
      }

      if (budgetExhausted || pendingRes.success.length < UNSYNCED_SYNC_BATCH) {
        break;
      }
    }

    // Count remaining unsynced confirmed subscribers AND pending suppressions across the ENTIRE table.
    const remainingCounts = yield* Effect.result(
      input.store.countUnsyncedConfirmedByLocale
    );
    const pendingSuppressions = yield* Effect.result(
      input.store.countPendingSuppressions
    );
    if (
      remainingCounts._tag === "Failure" ||
      pendingSuppressions._tag === "Failure"
    ) {
      return {
        ok: false,
        syncedCount,
        remainingUnsynced: 0,
        remainingSuppressions: 0,
        failedCount,
        lastError,
      };
    }
    const remainingUnsynced =
      remainingCounts.success.es + remainingCounts.success.en;

    return {
      ok: true,
      syncedCount,
      remainingUnsynced,
      remainingSuppressions: pendingSuppressions.success,
      failedCount,
      lastError,
    };
  });
}

export function publishWeeklyNewsletter(input: {
  readonly store: NewsletterStoreService;
  readonly resend: ResendNewsletterClientService;
  readonly body: NewsletterPublishBody;
  readonly now?: Date;
  readonly syncTimeBudgetMs?: number;
}): Effect.Effect<NewsletterPublishResponse> {
  return Effect.gen(function* () {
    const now = input.now ?? new Date();
    const requestedLocales: ReadonlyArray<NewsletterLocale> = input.body
      .locales ?? ["es", "en"];
    const dryRun = input.body.dryRun === true;
    const uniqueRequestedIds = [...new Set(input.body.eventIds)];

    const liveEsRes = yield* Effect.result(
      input.store.fetchLiveEventsByIds({
        eventIds: uniqueRequestedIds,
        locale: "es",
        weekFriday: input.body.weekFriday,
        now,
      })
    );
    if (liveEsRes._tag === "Failure") {
      return {
        ok: false,
        status: "error" as const,
        weekFriday: input.body.weekFriday,
        validEventIds: [],
        droppedEventIds: [],
        reason: `Failed reading live events from D1: ${liveEsRes.failure.message}`,
        editions: [],
      };
    }

    const liveEs = liveEsRes.success;
    const liveIds = new Set(liveEs.map((ev) => ev.id));
    const validEventIds = uniqueRequestedIds.filter((id) => liveIds.has(id));
    const droppedEventIds = uniqueRequestedIds.filter((id) => !liveIds.has(id));

    if (validEventIds.length < MIN_EVENTS_FOR_NEWSLETTER) {
      return {
        ok: false,
        status: "held" as const,
        weekFriday: input.body.weekFriday,
        validEventIds,
        droppedEventIds,
        reason: `Only ${validEventIds.length} valid upcoming events remained (minimum ${MIN_EVENTS_FOR_NEWSLETTER}).`,
        editions: [],
      };
    }

    // Backfill any confirmed subscribers whose initial Resend sync failed during confirmation.
    // Hold ALL editions if any confirmed subscriber remains unsynced or consent reconciliation
    // failed (e.g. a language-switching subscriber whose old segment detach failed).
    if (!dryRun) {
      const syncOutcome = yield* syncPendingConfirmedContacts({
        store: input.store,
        resend: input.resend,
        now,
        ...(input.syncTimeBudgetMs !== undefined
          ? { timeBudgetMs: input.syncTimeBudgetMs }
          : {}),
      });
      if (!syncOutcome.ok) {
        return {
          ok: false,
          status: "error" as const,
          weekFriday: input.body.weekFriday,
          validEventIds,
          droppedEventIds,
          reason: "Failed reading pending Resend contact sync queue from D1.",
          editions: [],
        };
      }
      const remainingTotal =
        syncOutcome.remainingUnsynced + syncOutcome.remainingSuppressions;
      if (remainingTotal > 0 || syncOutcome.failedCount > 0) {
        const madeProgress = syncOutcome.syncedCount > 0;
        const detail = syncOutcome.lastError
          ? ` (${syncOutcome.lastError})`
          : "";
        return {
          ok: false,
          status: madeProgress ? ("syncing" as const) : ("completed" as const),
          weekFriday: input.body.weekFriday,
          validEventIds,
          droppedEventIds,
          reason: madeProgress
            ? `Synced ${syncOutcome.syncedCount} subscriber(s); ${remainingTotal} pending (${syncOutcome.remainingUnsynced} unsynced, ${syncOutcome.remainingSuppressions} suppression(s))${detail}.`
            : `${Math.max(remainingTotal, syncOutcome.failedCount)} subscriber sync/suppression issue(s) remain before sending${detail}.`,
          editions: requestedLocales.map((locale) => ({
            locale,
            status: "failed" as const,
            recipientCount: 0,
            broadcastId: null,
            subject: "",
            reason: madeProgress
              ? "Waiting for subscriber sync backfill to finish."
              : `Subscriber sync or suppression reconciliation failed${detail}; holding all editions.`,
          })),
        };
      }
    }

    const countsRes = yield* Effect.result(input.store.countConfirmedByLocale);
    if (countsRes._tag === "Failure") {
      return {
        ok: false,
        status: "error" as const,
        weekFriday: input.body.weekFriday,
        validEventIds,
        droppedEventIds,
        reason: `Failed reading confirmed subscriber counts: ${countsRes.failure.message}`,
        editions: [],
      };
    }
    const counts = countsRes.success;

    const editions: NewsletterLocalePublishOutcome[] = [];
    let allOk = true;

    for (const locale of requestedLocales) {
      const eventsRes =
        locale === "es"
          ? { _tag: "Success" as const, success: liveEs }
          : yield* Effect.result(
              input.store.fetchLiveEventsByIds({
                eventIds: validEventIds,
                locale,
                weekFriday: input.body.weekFriday,
                now,
              })
            );

      if (eventsRes._tag === "Failure") {
        allOk = false;
        editions.push({
          locale,
          status: "failed",
          recipientCount: counts[locale],
          broadcastId: null,
          subject: "",
          reason: `Failed reading ${locale} event details: ${eventsRes.failure.message}`,
        });
        continue;
      }

      const events = eventsRes.success;
      if (events.length < MIN_EVENTS_FOR_NEWSLETTER) {
        allOk = false;
        editions.push({
          locale,
          status: "failed",
          recipientCount: counts[locale],
          broadcastId: null,
          subject: "",
          reason: `Only ${events.length} valid events loaded for ${locale} (minimum ${MIN_EVENTS_FOR_NEWSLETTER}).`,
        });
        continue;
      }

      const rendered = renderWeeklyDigestEmail({
        weekFriday: input.body.weekFriday,
        locale,
        events,
      });
      const recipientCount = counts[locale];

      if (dryRun) {
        editions.push({
          locale,
          status: "dry_run",
          recipientCount,
          broadcastId: null,
          subject: rendered.subject,
          reason: null,
        });
        continue;
      }

      const claimNow = input.now ?? new Date();
      const claimed = yield* Effect.result(
        input.store.claimWeeklyIssue({
          weekFriday: input.body.weekFriday,
          locale,
          subject: rendered.subject,
          eventIds: validEventIds,
          recipientCount,
          now: claimNow,
        })
      );

      if (claimed._tag === "Failure") {
        allOk = false;
        editions.push({
          locale,
          status: "failed",
          recipientCount,
          broadcastId: null,
          subject: rendered.subject,
          reason: claimed.failure.message,
        });
        continue;
      }

      let issueId: string;
      let claimCreatedAt: string;
      let existingBroadcastId: string | null = null;

      if (claimed.success.kind === "existing") {
        const existing = claimed.success;
        if (existing.status === "sent") {
          editions.push({
            locale,
            status: "already_sent",
            recipientCount: existing.recipientCount,
            broadcastId: existing.resendBroadcastId,
            subject: rendered.subject,
            reason: "Issue already sent.",
          });
          continue;
        }
        if (existing.status === "skipped") {
          editions.push({
            locale,
            status: "skipped",
            recipientCount: existing.recipientCount,
            broadcastId: existing.resendBroadcastId,
            subject: rendered.subject,
            reason: "Issue already skipped.",
          });
          continue;
        }

        // Status is "sending" or "failed": reconcile saved broadcastId or reclaim if none was created.
        if (existing.resendBroadcastId) {
          const check = yield* Effect.result(
            input.resend.getBroadcastStatus({
              broadcastId: existing.resendBroadcastId,
            })
          );
          if (check._tag === "Failure") {
            allOk = false;
            editions.push({
              locale,
              status: "sending",
              recipientCount: existing.recipientCount,
              broadcastId: existing.resendBroadcastId,
              subject: rendered.subject,
              reason: `Could not reconcile existing broadcast ${existing.resendBroadcastId}: ${check.failure.message}`,
            });
            continue;
          }
          if (RESEND_SENT_STATUSES.has(check.success.status)) {
            yield* input.store
              .markWeeklyIssueOutcome({
                issueId: existing.issueId,
                expectedCreatedAt: existing.createdAt,
                status: "sent",
                resendBroadcastId: existing.resendBroadcastId,
                errorMessage: null,
                now: claimNow,
              })
              .pipe(Effect.orElseSucceed(() => undefined));
            editions.push({
              locale,
              status: "sent",
              recipientCount: existing.recipientCount,
              broadcastId: existing.resendBroadcastId,
              subject: rendered.subject,
              reason: `Reconciled existing broadcast (${check.success.status}).`,
            });
            continue;
          }
          // Draft was created in Resend but never sent: atomically reclaim before updating/resending
          // so concurrent retries cannot double-send the same draft broadcast.
          const ageMs = claimNow.getTime() - Date.parse(existing.createdAt);
          if (
            existing.status === "sending" &&
            Number.isFinite(ageMs) &&
            ageMs < STALE_SENDING_MS
          ) {
            allOk = false;
            editions.push({
              locale,
              status: "sending",
              recipientCount: existing.recipientCount,
              broadcastId: existing.resendBroadcastId,
              subject: rendered.subject,
              reason: "Another send attempt is currently in progress.",
            });
            continue;
          }
          const reclaimedDraft = yield* Effect.result(
            input.store.reclaimWeeklyIssue({
              issueId: existing.issueId,
              fromStatus: existing.status,
              expectedCreatedAt: existing.createdAt,
              allowExistingBroadcastId: true,
              subject: rendered.subject,
              eventIds: validEventIds,
              recipientCount,
              now: claimNow,
            })
          );
          if (
            reclaimedDraft._tag === "Failure" ||
            !reclaimedDraft.success.claimed
          ) {
            allOk = false;
            editions.push({
              locale,
              status: existing.status,
              recipientCount: existing.recipientCount,
              broadcastId: existing.resendBroadcastId,
              subject: rendered.subject,
              reason: "Could not reclaim draft broadcast for resend.",
            });
            continue;
          }
          issueId = existing.issueId;
          claimCreatedAt = reclaimedDraft.success.claimCreatedAt;
          existingBroadcastId = existing.resendBroadcastId;
        } else if (existing.status === "sending") {
          const ageMs = claimNow.getTime() - Date.parse(existing.createdAt);
          if (Number.isFinite(ageMs) && ageMs < STALE_SENDING_MS) {
            allOk = false;
            editions.push({
              locale,
              status: "sending",
              recipientCount: existing.recipientCount,
              broadcastId: null,
              subject: rendered.subject,
              reason: "Another send attempt is currently in progress.",
            });
            continue;
          }
          const reclaimed = yield* Effect.result(
            input.store.reclaimWeeklyIssue({
              issueId: existing.issueId,
              fromStatus: "sending",
              expectedCreatedAt: existing.createdAt,
              subject: rendered.subject,
              eventIds: validEventIds,
              recipientCount,
              now: claimNow,
            })
          );
          if (reclaimed._tag === "Failure" || !reclaimed.success.claimed) {
            allOk = false;
            editions.push({
              locale,
              status: "sending",
              recipientCount: existing.recipientCount,
              broadcastId: null,
              subject: rendered.subject,
              reason: "Could not reclaim stale sending issue.",
            });
            continue;
          }
          issueId = existing.issueId;
          claimCreatedAt = reclaimed.success.claimCreatedAt;
        } else {
          // existing.status === "failed" with no broadcastId: reclaim for retry.
          const reclaimed = yield* Effect.result(
            input.store.reclaimWeeklyIssue({
              issueId: existing.issueId,
              fromStatus: "failed",
              expectedCreatedAt: existing.createdAt,
              subject: rendered.subject,
              eventIds: validEventIds,
              recipientCount,
              now: claimNow,
            })
          );
          if (reclaimed._tag === "Failure" || !reclaimed.success.claimed) {
            allOk = false;
            editions.push({
              locale,
              status: "failed",
              recipientCount: existing.recipientCount,
              broadcastId: null,
              subject: rendered.subject,
              reason: "Could not reclaim failed issue for retry.",
            });
            continue;
          }
          issueId = existing.issueId;
          claimCreatedAt = reclaimed.success.claimCreatedAt;
        }
      } else {
        issueId = claimed.success.issueId;
        claimCreatedAt = claimed.success.claimCreatedAt;
      }

      if (recipientCount === 0) {
        yield* input.store
          .markWeeklyIssueOutcome({
            issueId,
            expectedCreatedAt: claimCreatedAt,
            status: "skipped",
            resendBroadcastId: existingBroadcastId,
            errorMessage: "No confirmed subscribers in locale.",
            now: claimNow,
          })
          .pipe(Effect.orElseSucceed(() => undefined));
        editions.push({
          locale,
          status: "skipped",
          recipientCount: 0,
          broadcastId: existingBroadcastId,
          subject: rendered.subject,
          reason: "No confirmed subscribers in locale.",
        });
        continue;
      }

      let broadcastId = existingBroadcastId;
      if (broadcastId) {
        // Refresh existing draft with revalidated events so canceled/hidden items never go out.
        const updatedDraft = yield* Effect.result(
          input.resend.updateBroadcast({
            broadcastId,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
          })
        );
        if (updatedDraft._tag === "Failure") {
          allOk = false;
          yield* input.store
            .markWeeklyIssueOutcome({
              issueId,
              expectedCreatedAt: claimCreatedAt,
              status: "failed",
              resendBroadcastId: broadcastId,
              errorMessage: updatedDraft.failure.message,
              now: claimNow,
            })
            .pipe(Effect.orElseSucceed(() => undefined));
          editions.push({
            locale,
            status: "failed",
            recipientCount,
            broadcastId,
            subject: rendered.subject,
            reason: updatedDraft.failure.message,
          });
          continue;
        }
      } else {
        const created = yield* Effect.result(
          input.resend.createBroadcast({
            locale,
            name: `BA Eventos Este finde ${input.body.weekFriday} (${locale.toUpperCase()})`,
            from: NEWSLETTER_BROADCAST_FROM,
            replyTo: NEWSLETTER_REPLY_TO,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
          })
        );
        if (created._tag === "Failure") {
          allOk = false;
          yield* input.store
            .markWeeklyIssueOutcome({
              issueId,
              expectedCreatedAt: claimCreatedAt,
              status: "failed",
              resendBroadcastId: null,
              errorMessage: created.failure.message,
              now: claimNow,
            })
            .pipe(Effect.orElseSucceed(() => undefined));
          editions.push({
            locale,
            status: "failed",
            recipientCount,
            broadcastId: null,
            subject: rendered.subject,
            reason: created.failure.message,
          });
          continue;
        }
        broadcastId = created.success.broadcastId;
        // Persist broadcastId ONLY if this worker still owns the active claim.
        const savedId = yield* Effect.result(
          input.store.saveIssueBroadcastId({
            issueId,
            expectedCreatedAt: claimCreatedAt,
            resendBroadcastId: broadcastId,
          })
        );
        if (savedId._tag === "Failure" || !savedId.success) {
          allOk = false;
          editions.push({
            locale,
            status: "sending",
            recipientCount,
            broadcastId,
            subject: rendered.subject,
            reason:
              savedId._tag === "Failure"
                ? `Broadcast ${broadcastId} created but could not be saved to D1: ${savedId.failure.message}`
                : `Claim ownership lost before sending broadcast ${broadcastId}.`,
          });
          continue;
        }
      }

      const sent = yield* Effect.result(
        input.resend.sendBroadcast({ broadcastId })
      );

      if (sent._tag === "Failure") {
        allOk = false;
        yield* input.store
          .markWeeklyIssueOutcome({
            issueId,
            expectedCreatedAt: claimCreatedAt,
            status: "failed",
            resendBroadcastId: broadcastId,
            errorMessage: sent.failure.message,
            now: claimNow,
          })
          .pipe(Effect.orElseSucceed(() => undefined));
        editions.push({
          locale,
          status: "failed",
          recipientCount,
          broadcastId,
          subject: rendered.subject,
          reason: sent.failure.message,
        });
        continue;
      }

      yield* input.store
        .markWeeklyIssueOutcome({
          issueId,
          expectedCreatedAt: claimCreatedAt,
          status: "sent",
          resendBroadcastId: broadcastId,
          errorMessage: null,
          now: claimNow,
        })
        .pipe(Effect.orElseSucceed(() => undefined));

      editions.push({
        locale,
        status: "sent",
        recipientCount,
        broadcastId,
        subject: rendered.subject,
        reason: null,
      });
    }

    return {
      ok: allOk,
      status: "completed" as const,
      weekFriday: input.body.weekFriday,
      validEventIds,
      droppedEventIds,
      reason: null,
      editions,
    };
  });
}

export function resolveResendConfig(env: {
  readonly RESEND_API_KEY?: string | undefined;
  readonly RESEND_SEGMENT_ES?: string | undefined;
  readonly RESEND_SEGMENT_EN?: string | undefined;
}): ResendNewsletterConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  const es = env.RESEND_SEGMENT_ES?.trim();
  const en = env.RESEND_SEGMENT_EN?.trim();
  if (!apiKey || !es || !en) return null;
  return { apiKey, segmentIds: { es, en } };
}

export function createNewsletterDeps(
  db: D1Database,
  resendConfig: ResendNewsletterConfig
): {
  readonly store: NewsletterStoreService;
  readonly resend: ResendNewsletterClientService;
} {
  return {
    store: makeD1NewsletterStore(db),
    resend: makeResendNewsletterClient(resendConfig),
  };
}
