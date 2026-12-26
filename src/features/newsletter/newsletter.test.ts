import type { D1Database } from "@cloudflare/workers-types";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, vi } from "vitest";

import { freshD1 } from "../../../tests/support/d1.ts";
import {
  confirmNewsletterSubscription,
  handleResendWebhook,
  publishWeeklyNewsletter,
  subscribeToNewsletter,
  updateNewsletterPreferences,
} from "./api/newsletter-service.server.ts";
import {
  makeD1NewsletterStore,
  NewsletterStoreError,
  type NewsletterStoreService,
} from "./api/newsletter-store.server.ts";
import {
  makeResendNewsletterClient,
  ResendApiError,
  type ResendNewsletterClientService,
} from "./api/resend-client.server.ts";
import { renderWeeklyDigestEmail } from "./lib/email-template.ts";

async function signSvix(
  secret: string,
  svixId: string,
  svixTimestamp: string,
  rawBody: string
): Promise<string> {
  const b64 = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.codePointAt(i) ?? 0;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    bytes.buffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${svixId}.${svixTimestamp}.${rawBody}`)
  );
  let out = "";
  for (const byte of new Uint8Array(sig)) {
    out += String.fromCodePoint(byte);
  }
  return `v1,${btoa(out)}`;
}

interface FakeBroadcast {
  readonly id: string;
  readonly locale: "es" | "en";
  subject: string;
  html: string;
  text: string;
  status: string;
  sentCount: number;
  updateCount: number;
}

describe("newsletter store, service, and templates (Miniflare D1)", () => {
  let db: D1Database;
  let dispose: () => Promise<void>;

  beforeAll(async () => {
    const handle = await freshD1();
    db = handle.db;
    dispose = handle.dispose;
  }, 60_000);

  afterAll(async () => {
    await dispose();
  });

  beforeEach(async () => {
    await db.batch([
      db.prepare("DELETE FROM newsletter_issues"),
      db.prepare("DELETE FROM newsletter_subscribers"),
      db.prepare("DELETE FROM events"),
      db.prepare("DELETE FROM venues"),
    ]);
  });

  const makeFakeResend = (options?: {
    failUpsert?: (email: string) => boolean;
    failUnsubscribe?: (email: string) => boolean;
    failCreate?: () => boolean;
    failSend?: () => boolean;
    forceStatus?: (id: string) => string | null;
    onUpsert?: (email: string) => Promise<void> | void;
    onUpsertEffect?: (email: string) => Effect.Effect<void>;
  }) => {
    const contacts: Array<{ email: string; locale: "es" | "en" }> = [];
    const unsubscribed: Array<string> = [];
    const upsertAttempts: Array<string> = [];
    const broadcasts: Array<FakeBroadcast> = [];
    const client: ResendNewsletterClientService = {
      upsertConfirmedContact: Effect.fnUntraced(function* ({ email, locale }) {
        upsertAttempts.push(email);
        if (options?.onUpsert) {
          yield* Effect.promise(() =>
            Promise.resolve(options.onUpsert?.(email))
          );
        }
        if (options?.onUpsertEffect) {
          yield* options.onUpsertEffect(email);
        }
        if (options?.failUpsert?.(email)) {
          return yield* new ResendApiError({
            status: 503,
            message: "resend upsert down",
          });
        }
        contacts.push({ email, locale });
        return { contactId: `ct_${contacts.length}` };
      }),
      unsubscribeContact: ({ email }) => {
        if (options?.failUnsubscribe?.(email)) {
          return Effect.fail(
            new ResendApiError({
              status: 503,
              message: "resend unsubscribe down",
            })
          );
        }
        unsubscribed.push(email);
        return Effect.void;
      },
      createBroadcast: (input) => {
        if (options?.failCreate?.()) {
          return Effect.fail(
            new ResendApiError({ status: 429, message: "rate limited" })
          );
        }
        const id = `bc_${broadcasts.length + 1}`;
        broadcasts.push({
          id,
          locale: input.locale,
          subject: input.subject,
          html: input.html,
          text: input.text,
          status: "draft",
          sentCount: 0,
          updateCount: 0,
        });
        return Effect.succeed({ broadcastId: id });
      },
      updateBroadcast: ({ broadcastId, subject, html, text }) => {
        const item = broadcasts.find((b) => b.id === broadcastId);
        if (item) {
          item.subject = subject;
          item.html = html;
          item.text = text;
          item.updateCount += 1;
        }
        return Effect.void;
      },
      sendBroadcast: ({ broadcastId }) => {
        if (options?.failSend?.()) {
          return Effect.fail(
            new ResendApiError({ status: 502, message: "send interrupted" })
          );
        }
        const item = broadcasts.find((b) => b.id === broadcastId);
        if (item) {
          item.status = "sent";
          item.sentCount += 1;
        }
        return Effect.void;
      },
      getBroadcastStatus: ({ broadcastId }) => {
        const forced = options?.forceStatus?.(broadcastId);
        if (forced) return Effect.succeed({ status: forced });
        const item = broadcasts.find((b) => b.id === broadcastId);
        return Effect.succeed({ status: item?.status ?? "unknown" });
      },
    };
    return { client, contacts, unsubscribed, upsertAttempts, broadcasts };
  };

  const seedThreeWeekendEvents = async () => {
    const venueId = crypto.randomUUID();
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await db.batch([
      db
        .prepare(`INSERT INTO venues (id, name, neighborhood) VALUES (?, ?, ?)`)
        .bind(venueId, "Sala Independiente", "Palermo"),
      ...ids.map((eventId, idx) =>
        db
          .prepare(
            `INSERT INTO events (
               id, name, starts_at, venue_id, categories, price, is_free,
               source, status, scope, description_summary_es, description_summary_en
             ) VALUES (?, ?, ?, ?, '["music"]', ?, ?, 'instagram', 'scheduled', 'in', ?, ?)`
          )
          .bind(
            eventId,
            `Show ${idx + 1}`,
            `2027-01-0${idx + 1}T23:00:00.000Z`,
            venueId,
            idx === 0 ? null : 10000,
            idx === 0 ? 1 : 0,
            `Resumen en español ${idx + 1}`,
            `English summary ${idx + 1}`
          )
      ),
    ]);
    return { venueId, ids };
  };

  const seedConfirmedSubscriber = async (
    email: string,
    locale: "es" | "en",
    resendContactId: string | null = "ct_existing"
  ) => {
    const nowIso = "2026-12-26T15:00:00.000Z";
    await db
      .prepare(
        `INSERT INTO newsletter_subscribers (
           id, email, locale, status, resend_contact_id, consented_at, confirmed_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'confirmed', ?, ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        email,
        locale,
        resendContactId,
        nowIso,
        nowIso,
        nowIso,
        nowIso
      )
      .run();
  };

  it.effect(
    "runs double opt-in, cooldown, preferences, webhook sync, and idempotent weekly broadcast",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        const sentEmails: Array<{
          to: string;
          subject: string;
          html: string;
          text: string;
        }> = [];
        const mailer = {
          send: async (msg: {
            to: string;
            subject: string;
            html: string;
            text: string;
          }) => {
            sentEmails.push(msg);
          },
        };
        const fakeResend = makeFakeResend();
        const now = new Date("2026-12-26T15:00:00.000Z");

        const botRes = yield* subscribeToNewsletter({
          store,
          mailer,
          body: {
            email: "bot@example.com",
            locale: "es",
            website: "https://spam.example",
          },
          now,
        });
        expect(botRes).toEqual({ status: 200, ok: true });
        expect(sentEmails).toHaveLength(0);

        const subRes = yield* subscribeToNewsletter({
          store,
          mailer,
          body: {
            email: "Lector@Example.com ",
            locale: "es",
            signupPath: "/agenda/barrio/palermo",
            signupBarrio: "palermo",
          },
          now,
        });
        expect(subRes).toEqual({ status: 200, ok: true });
        expect(sentEmails).toHaveLength(1);
        expect(sentEmails[0]?.html).not.toContain("color:transparent");
        expect(sentEmails[0]?.html).not.toContain("color: transparent");

        // Second pending signup within 5-minute cooldown returns 200 without resending.
        const cooldownRes = yield* subscribeToNewsletter({
          store,
          mailer,
          body: { email: "lector@example.com", locale: "es" },
          now: new Date("2026-12-26T15:02:00.000Z"),
        });
        expect(cooldownRes).toEqual({ status: 200, ok: true });
        expect(sentEmails).toHaveLength(1);

        const tokenMatch = sentEmails[0]?.text.match(/token=([a-f0-9]+)/);
        expect(tokenMatch?.[1]).toBeTruthy();
        const token = tokenMatch?.[1] ?? "";

        // Concurrent confirmations: exactly one succeeds, the other gets 404.
        const [confirmA, confirmB] = yield* Effect.all(
          [
            confirmNewsletterSubscription({
              store,
              resend: fakeResend.client,
              token,
              now: new Date("2026-12-26T15:05:00.000Z"),
            }),
            confirmNewsletterSubscription({
              store,
              resend: fakeResend.client,
              token,
              now: new Date("2026-12-26T15:05:00.000Z"),
            }),
          ],
          { concurrency: "unbounded" }
        );
        const statuses = [confirmA.status, confirmB.status].toSorted();
        expect(statuses).toEqual([200, 404]);
        const winner = confirmA.status === 200 ? confirmA : confirmB;
        if (winner.status !== 200) return;
        expect(winner.locale).toBe("es");
        expect(fakeResend.contacts).toEqual([
          { email: "lector@example.com", locale: "es" },
        ]);

        const reSub = yield* subscribeToNewsletter({
          store,
          mailer,
          resend: fakeResend.client,
          body: { email: "lector@example.com", locale: "es" },
          now: new Date("2026-12-26T15:07:00.000Z"),
        });
        expect(reSub).toEqual({ status: 200, ok: true });
        expect(sentEmails).toHaveLength(1);

        const prefsRes = yield* updateNewsletterPreferences({
          store,
          prefsToken: winner.prefsToken,
          preferences: {
            barrios: ["Palermo", "Villa Crespo"],
            kinds: ["music", "theater"],
            preferFree: true,
          },
          now: new Date("2026-12-26T15:08:00.000Z"),
        });
        expect(prefsRes).toEqual({
          status: 200,
          preferences: {
            barrios: ["Palermo", "Villa Crespo"],
            kinds: ["music", "theater"],
            preferFree: true,
          },
        });

        const { venueId, ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const canceledId = crypto.randomUUID();
        const mondayId = crypto.randomUUID();
        yield* Effect.promise(() =>
          db.batch([
            db
              .prepare(
                `INSERT INTO events (
                   id, name, starts_at, venue_id, categories, price, is_free,
                   source, status, scope
                 ) VALUES (?, 'Canceled', '2027-01-02T23:00:00.000Z', ?, '["music"]', 10000, 0, 'instagram', 'canceled', 'in')`
              )
              .bind(canceledId, venueId),
            db
              .prepare(
                `INSERT INTO events (
                   id, name, starts_at, venue_id, categories, price, is_free,
                   source, status, scope
                 ) VALUES (?, 'Monday Show', '2027-01-04T23:00:00.000Z', ?, '["music"]', 10000, 0, 'instagram', 'scheduled', 'in')`
              )
              .bind(mondayId, venueId),
          ])
        );

        const pubRes = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: {
            weekFriday: "2027-01-01",
            eventIds: [
              ids[0]!,
              ids[0]!,
              ids[1]!,
              ids[2]!,
              canceledId,
              mondayId,
            ],
          },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(pubRes.ok).toBe(true);
        expect(pubRes.status).toBe("completed");
        expect(pubRes.validEventIds).toEqual(ids);
        expect(pubRes.droppedEventIds).toEqual([canceledId, mondayId]);
        expect(fakeResend.broadcasts).toHaveLength(1);
        expect(fakeResend.broadcasts[0]?.locale).toBe("es");
        expect(fakeResend.broadcasts[0]?.sentCount).toBe(1);
        expect(fakeResend.broadcasts[0]?.html).toContain(
          "utm_campaign=este-finde-2027-01-01"
        );
        expect(fakeResend.broadcasts[0]?.html).toContain(
          "{{{RESEND_UNSUBSCRIBE_URL}}}"
        );
        expect(pubRes.editions.find((e) => e.locale === "en")?.status).toBe(
          "skipped"
        );

        const dupRes = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:10:00.000Z"),
        });
        expect(dupRes.editions.find((e) => e.locale === "es")?.status).toBe(
          "already_sent"
        );
        expect(fakeResend.broadcasts).toHaveLength(1);

        // Temporary bounce is ignored; permanent bounce or unsubscribe updates D1.
        const secret = `whsec_${btoa("test-svix-key-for-ba-events")}`;
        const hookNow = new Date("2027-01-01T12:00:00.000Z");
        const ts = String(Math.floor(hookNow.getTime() / 1000));

        const tempBounceBody = JSON.stringify({
          type: "email.bounced",
          data: {
            to: ["lector@example.com"],
            bounce: { type: "Temporary" },
          },
        });
        const tempBounceSig = yield* Effect.promise(() =>
          signSvix(secret, "msg_temp_1", ts, tempBounceBody)
        );
        const tempBounceRes = yield* handleResendWebhook({
          store,
          rawBody: tempBounceBody,
          svixId: "msg_temp_1",
          svixTimestamp: ts,
          svixSignature: tempBounceSig,
          webhookSecret: secret,
          now: hookNow,
        });
        expect(tempBounceRes).toEqual({ status: 200, handled: false });
        expect(yield* store.countConfirmedByLocale).toEqual({ es: 1, en: 0 });

        const hookBody = JSON.stringify({
          type: "contact.updated",
          data: { email: "lector@example.com", unsubscribed: true },
        });
        const validSig = yield* Effect.promise(() =>
          signSvix(secret, "msg_test_1", ts, hookBody)
        );

        const badHook = yield* handleResendWebhook({
          store,
          rawBody: hookBody,
          svixId: "msg_test_1",
          svixTimestamp: ts,
          svixSignature: "v1,invalid",
          webhookSecret: secret,
          now: hookNow,
        });
        expect(badHook.status).toBe(401);

        const goodHook = yield* handleResendWebhook({
          store,
          rawBody: hookBody,
          svixId: "msg_test_1",
          svixTimestamp: ts,
          svixSignature: validSig,
          webhookSecret: secret,
          now: hookNow,
        });
        expect(goodHook).toEqual({ status: 200, handled: true });
        expect(yield* store.countConfirmedByLocale).toEqual({ es: 0, en: 0 });
      })
  );

  it.effect(
    "clears pending cooldown when confirmation mail fails so user can retry immediately",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        let failMail = true;
        let sentCount = 0;
        const mailer = {
          send: async () => {
            if (failMail) throw new Error("cf email down");
            sentCount += 1;
          },
        };
        const now = new Date("2026-12-26T15:00:00.000Z");

        const first = yield* subscribeToNewsletter({
          store,
          mailer,
          body: { email: "retry@example.com", locale: "es" },
          now,
        });
        expect(first.status).toBe(503);

        failMail = false;
        const second = yield* subscribeToNewsletter({
          store,
          mailer,
          body: { email: "retry@example.com", locale: "es" },
          now: new Date("2026-12-26T15:00:10.000Z"),
        });
        expect(second).toEqual({ status: 200, ok: true });
        expect(sentCount).toBe(1);
      })
  );

  it.effect(
    "backfills confirmed subscribers whose initial Resend sync failed before sending",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        let resendDown = true;
        const fakeResend = makeFakeResend({ failUpsert: () => resendDown });
        const sentEmails: Array<{ text: string }> = [];
        const mailer = {
          send: async (msg: { text: string }) => {
            sentEmails.push(msg);
          },
        };

        yield* subscribeToNewsletter({
          store,
          mailer,
          body: { email: "delayed@example.com", locale: "es" },
          now: new Date("2026-12-26T15:00:00.000Z"),
        });
        const token = sentEmails[0]?.text.match(/token=([a-f0-9]+)/)?.[1] ?? "";
        const confirmRes = yield* confirmNewsletterSubscription({
          store,
          resend: fakeResend.client,
          token,
          now: new Date("2026-12-26T15:01:00.000Z"),
        });
        expect(confirmRes.status).toBe(200);
        expect(fakeResend.contacts).toHaveLength(0);
        expect(
          yield* store.listUnsyncedConfirmedSubscribers({ limit: 10 })
        ).toHaveLength(1);

        // Resend recovers before Thursday publish: publish backfills the contact first.
        resendDown = false;
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const pubRes = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids, locales: ["es"] },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(pubRes.ok).toBe(true);
        expect(fakeResend.contacts).toEqual([
          { email: "delayed@example.com", locale: "es" },
        ]);
        expect(
          yield* store.listUnsyncedConfirmedSubscribers({ limit: 10 })
        ).toHaveLength(0);
      }),
    20_000
  );

  it.effect(
    "reclaims and retries a failed broadcast, and reconciles an interrupted sending broadcast",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("a@example.com", "es")
        );
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const now = new Date("2026-12-31T15:00:00.000Z");

        // 1. Fail on createBroadcast (429), then recover and succeed on retry.
        let failCreate = true;
        const resendCreateRetry = makeFakeResend({
          failCreate: () => failCreate,
        });
        const first = yield* publishWeeklyNewsletter({
          store,
          resend: resendCreateRetry.client,
          body: { weekFriday: "2027-01-01", eventIds: ids, locales: ["es"] },
          now,
        });
        expect(first.ok).toBe(false);
        expect(first.editions[0]?.status).toBe("failed");
        expect(resendCreateRetry.broadcasts).toHaveLength(0);

        failCreate = false;
        const second = yield* publishWeeklyNewsletter({
          store,
          resend: resendCreateRetry.client,
          body: { weekFriday: "2027-01-01", eventIds: ids, locales: ["es"] },
          now: new Date("2026-12-31T15:05:00.000Z"),
        });
        expect(second.ok).toBe(true);
        expect(second.editions[0]?.status).toBe("sent");
        expect(resendCreateRetry.broadcasts).toHaveLength(1);

        // 2. Interrupted send on a different week: broadcast created as draft, send fails,
        //    retry reconciles draft and sends the SAME broadcast without creating a duplicate.
        let failSend = true;
        const resendSendRetry = makeFakeResend({ failSend: () => failSend });
        const { ids: week2Ids } = yield* Effect.promise(async () => {
          const venueId = crypto.randomUUID();
          const eids = [
            crypto.randomUUID(),
            crypto.randomUUID(),
            crypto.randomUUID(),
          ];
          await db.batch([
            db
              .prepare(
                `INSERT INTO venues (id, name, neighborhood) VALUES (?, 'Sala 2', 'Almagro')`
              )
              .bind(venueId),
            ...eids.map((id, i) =>
              db
                .prepare(
                  `INSERT INTO events (id, name, starts_at, venue_id, categories, is_free, source, status, scope)
                   VALUES (?, ?, ?, ?, '["music"]', 1, 'instagram', 'scheduled', 'in')`
                )
                .bind(
                  id,
                  `W2 Show ${i + 1}`,
                  `2027-01-${String(8 + i).padStart(2, "0")}T23:00:00.000Z`,
                  venueId
                )
            ),
          ]);
          return { ids: eids };
        });

        const sendFailRes = yield* publishWeeklyNewsletter({
          store,
          resend: resendSendRetry.client,
          body: {
            weekFriday: "2027-01-08",
            eventIds: week2Ids,
            locales: ["es"],
          },
          now: new Date("2027-01-07T15:00:00.000Z"),
        });
        expect(sendFailRes.ok).toBe(false);
        expect(sendFailRes.editions[0]?.status).toBe("failed");
        expect(sendFailRes.editions[0]?.broadcastId).toBe("bc_1");
        expect(resendSendRetry.broadcasts).toHaveLength(1);
        expect(resendSendRetry.broadcasts[0]?.sentCount).toBe(0);

        failSend = false;
        const sendRecovered = yield* publishWeeklyNewsletter({
          store,
          resend: resendSendRetry.client,
          body: {
            weekFriday: "2027-01-08",
            eventIds: week2Ids,
            locales: ["es"],
          },
          now: new Date("2027-01-07T15:05:00.000Z"),
        });
        expect(sendRecovered.ok).toBe(true);
        expect(sendRecovered.editions[0]?.status).toBe("sent");
        expect(resendSendRetry.broadcasts).toHaveLength(1);
        expect(resendSendRetry.broadcasts[0]?.sentCount).toBe(1);

        // 3. A row stuck in 'sending' with no broadcastId is NOT reported as already_sent.
        const stuckWeek = "2027-01-15";
        const { ids: week3Ids } = yield* Effect.promise(async () => {
          const venueId = crypto.randomUUID();
          const eids = [
            crypto.randomUUID(),
            crypto.randomUUID(),
            crypto.randomUUID(),
          ];
          await db.batch([
            db
              .prepare(
                `INSERT INTO venues (id, name, neighborhood) VALUES (?, 'Sala 3', 'Colegiales')`
              )
              .bind(venueId),
            ...eids.map((id, i) =>
              db
                .prepare(
                  `INSERT INTO events (id, name, starts_at, venue_id, categories, is_free, source, status, scope)
                   VALUES (?, ?, ?, ?, '["music"]', 1, 'instagram', 'scheduled', 'in')`
                )
                .bind(
                  id,
                  `W3 Show ${i + 1}`,
                  `2027-01-${String(15 + i).padStart(2, "0")}T23:00:00.000Z`,
                  venueId
                )
            ),
            db
              .prepare(
                `INSERT INTO newsletter_issues (
                   id, week_friday, locale, status, subject, event_ids, recipient_count, created_at
                 ) VALUES (?, ?, 'es', 'sending', 'Este finde', '[]', 1, ?)`
              )
              .bind(crypto.randomUUID(), stuckWeek, "2027-01-14T15:00:00.000Z"),
          ]);
          return { ids: eids };
        });

        const freshStuck = yield* publishWeeklyNewsletter({
          store,
          resend: resendSendRetry.client,
          body: {
            weekFriday: stuckWeek,
            eventIds: week3Ids,
            locales: ["es"],
          },
          now: new Date("2027-01-14T15:00:30.000Z"),
        });
        expect(freshStuck.ok).toBe(false);
        expect(freshStuck.editions[0]?.status).toBe("sending");

        // Once stale (>= 60s), retry atomically reclaims and sends.
        const staleRecovered = yield* publishWeeklyNewsletter({
          store,
          resend: resendSendRetry.client,
          body: {
            weekFriday: stuckWeek,
            eventIds: week3Ids,
            locales: ["es"],
          },
          now: new Date("2027-01-14T15:02:00.000Z"),
        });
        expect(staleRecovered.ok).toBe(true);
        expect(staleRecovered.editions[0]?.status).toBe("sent");
      })
  );

  it.effect(
    "propagates D1 read failures as retryable errors instead of holding or sending empty editions",
    () =>
      Effect.gen(function* () {
        const realStore = makeD1NewsletterStore(db);
        const failingStore: NewsletterStoreService = {
          ...realStore,
          countConfirmedByLocale: Effect.fail(
            new NewsletterStoreError({ message: "d1 transient read error" })
          ),
        };
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const fakeResend = makeFakeResend();

        const res = yield* publishWeeklyNewsletter({
          store: failingStore,
          resend: fakeResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(res.ok).toBe(false);
        expect(res.status).toBe("error");
        expect(fakeResend.broadcasts).toHaveLength(0);

        // No permanent skipped ledger row was written, so healthy retry succeeds.
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("ok@example.com", "es")
        );
        const retry = yield* publishWeeklyNewsletter({
          store: realStore,
          resend: fakeResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids, locales: ["es"] },
          now: new Date("2026-12-31T15:05:00.000Z"),
        });
        expect(retry.ok).toBe(true);
        expect(retry.editions[0]?.status).toBe("sent");
      })
  );

  it.effect("returns 503 from webhook when D1 status write fails", () =>
    Effect.gen(function* () {
      const realStore = makeD1NewsletterStore(db);
      const failingStore: NewsletterStoreService = {
        ...realStore,
        applyProviderStatus: () =>
          Effect.fail(new NewsletterStoreError({ message: "d1 write failed" })),
      };
      const secret = `whsec_${btoa("test-svix-key-for-ba-events")}`;
      const hookNow = new Date("2027-01-01T12:00:00.000Z");
      const ts = String(Math.floor(hookNow.getTime() / 1000));
      const body = JSON.stringify({
        type: "contact.updated",
        data: { email: "lector@example.com", unsubscribed: true },
      });
      const sig = yield* Effect.promise(() =>
        signSvix(secret, "msg_err_1", ts, body)
      );

      const res = yield* handleResendWebhook({
        store: failingStore,
        rawBody: body,
        svixId: "msg_err_1",
        svixTimestamp: ts,
        svixSignature: sig,
        webhookSecret: secret,
        now: hookNow,
      });
      expect(res.status).toBe(503);
    })
  );

  it.effect(
    "excludes hidden-location events and marks pay-what-you-can events accurately",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        const secretVenueId = crypto.randomUUID();
        const publicVenueId = crypto.randomUUID();
        const hiddenEventId = crypto.randomUUID();
        const pwycEventId = crypto.randomUUID();
        yield* Effect.promise(() =>
          db.batch([
            db
              .prepare(
                `INSERT INTO venues (id, name, neighborhood) VALUES (?, 'Club Secreto', 'Palermo')`
              )
              .bind(secretVenueId),
            db
              .prepare(
                `INSERT INTO venues (id, name, neighborhood) VALUES (?, 'Sala Pública', 'Almagro')`
              )
              .bind(publicVenueId),
            db
              .prepare(
                `INSERT INTO events (
                   id, name, starts_at, venue_id, categories, is_free,
                   source, status, scope, location_hidden, description_summary_es
                 ) VALUES (?, 'Fiesta Privada', '2027-01-02T23:00:00.000Z', ?, '["music"]', 1,
                           'instagram', 'scheduled', 'in', 1, 'En Club Secreto en Palermo')`
              )
              .bind(hiddenEventId, secretVenueId),
            db
              .prepare(
                `INSERT INTO events (
                   id, name, starts_at, venue_id, categories, is_free,
                   source, status, scope, description_summary_es
                 ) VALUES (?, 'Ciclo Acústico', '2027-01-02T23:00:00.000Z', ?, '["music"]', 1,
                           'instagram', 'scheduled', 'in', 'Entrada a la gorra.')`
              )
              .bind(pwycEventId, publicVenueId),
          ])
        );

        const events = yield* store.fetchLiveEventsByIds({
          eventIds: [hiddenEventId, pwycEventId],
          locale: "es",
          weekFriday: "2027-01-01",
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(events.map((e) => e.id)).toEqual([pwycEventId]);
        expect(events[0]?.payWhatYouCan).toBe(true);
        expect(events[0]?.isFree).toBe(false);

        const rendered = renderWeeklyDigestEmail({
          weekFriday: "2027-01-01",
          locale: "es",
          events,
        });
        expect(rendered.html).toContain("A la gorra");
        expect(rendered.html).not.toContain("Gratis");
        expect(rendered.html).not.toContain("Club Secreto");
      })
  );

  it.effect(
    "holds weekly newsletter when fewer than 3 unique valid events remain",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        const fakeResend = makeFakeResend();
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const res = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: {
            weekFriday: "2027-01-01",
            eventIds: [ids[0]!, ids[0]!, ids[0]!],
          },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(res.ok).toBe(false);
        expect(res.status).toBe("held");
        expect(fakeResend.broadcasts).toHaveLength(0);
      })
  );

  it.effect("renders safe HTML without color:transparent preheader", () =>
    Effect.sync(() => {
      const rendered = renderWeeklyDigestEmail({
        weekFriday: "2027-01-01",
        locale: "en",
        events: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Jazz Trio",
            startsAt: "2027-01-02T00:00:00.000Z",
            doorsAt: "2027-01-01T23:30:00.000Z",
            timeTba: false,
            isAllDay: false,
            venueName: "Club de Jazz",
            neighborhood: "Palermo",
            price: null,
            isFree: true,
            payWhatYouCan: false,
            summary: "Intimate set in Palermo.",
          },
        ],
      });
      expect(rendered.html).not.toContain("color:transparent");
      expect(rendered.html).not.toContain("color: transparent");
      expect(rendered.html).toContain("{{{RESEND_UNSUBSCRIBE_URL}}}");
      expect(rendered.text).toContain("utm_source=newsletter");
    })
  );

  it.effect(
    "clears stale resend_contact_id when a returning subscriber reconfirms during a Resend outage",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        const sentEmails: Array<{ text: string }> = [];
        const mailer = {
          send: async (msg: { text: string }) => {
            sentEmails.push(msg);
          },
        };
        let resendDown = false;
        const fakeResend = makeFakeResend({ failUpsert: () => resendDown });

        // First subscribe + confirm (syncs ct_1)
        yield* subscribeToNewsletter({
          store,
          mailer,
          body: { email: "returning@example.com", locale: "es" },
          now: new Date("2026-12-26T15:00:00.000Z"),
        });
        const tok1 = sentEmails[0]?.text.match(/token=([a-f0-9]+)/)?.[1] ?? "";
        yield* confirmNewsletterSubscription({
          store,
          resend: fakeResend.client,
          token: tok1,
          now: new Date("2026-12-26T15:01:00.000Z"),
        });
        expect(fakeResend.contacts).toHaveLength(1);

        // Unsubscribe via provider status
        yield* store.applyProviderStatus({
          email: "returning@example.com",
          status: "unsubscribed",
          now: new Date("2026-12-26T15:02:00.000Z"),
        });

        // Resubscribe in EN and confirm while Resend is down
        resendDown = true;
        yield* subscribeToNewsletter({
          store,
          mailer,
          body: { email: "returning@example.com", locale: "en" },
          now: new Date("2026-12-26T15:10:00.000Z"),
        });
        const tok2 = sentEmails[1]?.text.match(/token=([a-f0-9]+)/)?.[1] ?? "";
        const reconfirm = yield* confirmNewsletterSubscription({
          store,
          resend: fakeResend.client,
          token: tok2,
          now: new Date("2026-12-26T15:11:00.000Z"),
        });
        expect(reconfirm.status).toBe(200);
        // Must appear in unsynced queue despite having an earlier contact ID!
        const unsynced = yield* store.listUnsyncedConfirmedSubscribers({
          limit: 10,
        });
        expect(
          unsynced.map((u) => ({ email: u.email, locale: u.locale }))
        ).toEqual([{ email: "returning@example.com", locale: "en" }]);

        // When Resend recovers, publish backfills returning subscriber cleanly.
        resendDown = false;
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const pub = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids, locales: ["en"] },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(pub.ok).toBe(true);
        expect(fakeResend.contacts).toEqual([
          { email: "returning@example.com", locale: "es" },
          { email: "returning@example.com", locale: "en" },
        ]);
      })
  );

  it.effect(
    "ignores Transient and Undetermined bounces and suppresses only Permanent bounces",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("soft@example.com", "es")
        );
        const secret = `whsec_${btoa("test-svix-key-for-ba-events")}`;
        const hookNow = new Date("2027-01-01T12:00:00.000Z");
        const ts = String(Math.floor(hookNow.getTime() / 1000));

        for (const kind of ["Temporary", "Transient", "Undetermined"]) {
          const body = JSON.stringify({
            type: "email.bounced",
            data: { to: ["soft@example.com"], bounce: { type: kind } },
          });
          const sig = yield* Effect.promise(() =>
            signSvix(secret, `msg_${kind}`, ts, body)
          );
          const res = yield* handleResendWebhook({
            store,
            rawBody: body,
            svixId: `msg_${kind}`,
            svixTimestamp: ts,
            svixSignature: sig,
            webhookSecret: secret,
            now: hookNow,
          });
          expect(res).toEqual({ status: 200, handled: false });
          expect(yield* store.countConfirmedByLocale).toEqual({ es: 1, en: 0 });
        }

        const permBody = JSON.stringify({
          type: "email.bounced",
          data: { to: ["soft@example.com"], bounce: { type: "Permanent" } },
        });
        const permSig = yield* Effect.promise(() =>
          signSvix(secret, "msg_Permanent", ts, permBody)
        );
        const permRes = yield* handleResendWebhook({
          store,
          rawBody: permBody,
          svixId: "msg_Permanent",
          svixTimestamp: ts,
          svixSignature: permSig,
          webhookSecret: secret,
          now: hookNow,
        });
        expect(permRes).toEqual({ status: 200, handled: true });
        expect(yield* store.countConfirmedByLocale).toEqual({ es: 0, en: 0 });
      })
  );

  it.effect(
    "updates a retried Resend draft with revalidated events and skips when recipients drop to zero",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("reader@example.com", "es")
        );
        const { venueId, ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const fourthId = crypto.randomUUID();
        yield* Effect.promise(() =>
          db
            .prepare(
              `INSERT INTO events (
                 id, name, starts_at, venue_id, categories, is_free,
                 source, status, scope
               ) VALUES (?, 'Show Cancelado Luego', '2027-01-03T23:00:00.000Z', ?, '["music"]', 1, 'instagram', 'scheduled', 'in')`
            )
            .bind(fourthId, venueId)
            .run()
        );
        const allFour = [...ids, fourthId];

        let failSend = true;
        const fakeResend = makeFakeResend({ failSend: () => failSend });
        const attempt1 = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: {
            weekFriday: "2027-01-01",
            eventIds: allFour,
            locales: ["es"],
          },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(attempt1.ok).toBe(false);
        expect(fakeResend.broadcasts[0]?.html).toContain(
          "Show Cancelado Luego"
        );

        // Cancel the 4th event before retrying.
        yield* Effect.promise(() =>
          db
            .prepare(`UPDATE events SET status = 'canceled' WHERE id = ?`)
            .bind(fourthId)
            .run()
        );
        failSend = false;
        const attempt2 = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: {
            weekFriday: "2027-01-01",
            eventIds: allFour,
            locales: ["es"],
          },
          now: new Date("2026-12-31T15:05:00.000Z"),
        });
        expect(attempt2.ok).toBe(true);
        expect(fakeResend.broadcasts).toHaveLength(1);
        expect(fakeResend.broadcasts[0]?.updateCount).toBe(1);
        expect(fakeResend.broadcasts[0]?.html).not.toContain(
          "Show Cancelado Luego"
        );
      })
  );

  it.effect(
    "fences expired claims so a delayed attempt that lost ownership does not send a duplicate broadcast",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("fence@example.com", "es")
        );
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const t0 = new Date("2026-12-31T15:00:00.000Z");
        const t1 = new Date("2026-12-31T15:02:00.000Z");

        // Simulate Worker A claiming, then stalling while Worker B reclaims and sends.
        const claimA = yield* store.claimWeeklyIssue({
          weekFriday: "2027-01-01",
          locale: "es",
          subject: "Subj",
          eventIds: ids,
          recipientCount: 1,
          now: t0,
        });
        expect(claimA.kind).toBe("claimed");
        if (claimA.kind !== "claimed") return;

        const fakeResend = makeFakeResend();
        const workerB = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids, locales: ["es"] },
          now: t1,
        });
        expect(workerB.ok).toBe(true);
        expect(fakeResend.broadcasts).toHaveLength(1);

        // Delayed Worker A tries to save its newly created broadcastId using stale claimCreatedAt.
        const savedA = yield* store.saveIssueBroadcastId({
          issueId: claimA.issueId,
          expectedCreatedAt: claimA.claimCreatedAt,
          resendBroadcastId: "bc_stale_from_A",
        });
        expect(savedA).toBe(false);
      })
  );

  it.effect(
    "drains more than 100 unsynced confirmed subscribers in batches before sending",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        const nowIso = "2026-12-26T15:00:00.000Z";
        const stmts = Array.from({ length: 105 }, (_, i) =>
          db
            .prepare(
              `INSERT INTO newsletter_subscribers (
                 id, email, locale, status, resend_contact_id, consented_at, confirmed_at, created_at, updated_at
               ) VALUES (?, ?, 'es', 'confirmed', NULL, ?, ?, ?, ?)`
            )
            .bind(
              crypto.randomUUID(),
              `batch-${i}@example.com`,
              nowIso,
              nowIso,
              nowIso,
              nowIso
            )
        );
        yield* Effect.promise(() => db.batch(stmts));
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        const fakeResend = makeFakeResend();

        const res = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids, locales: ["es"] },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(res.ok).toBe(true);
        expect(fakeResend.contacts).toHaveLength(105);
        expect(
          yield* store.listUnsyncedConfirmedSubscribers({ limit: 10 })
        ).toHaveLength(0);
      }),
    20_000
  );

  it.effect(
    "prevents concurrent signup retries after cooldown from sending two confirmation emails",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        let sentCount = 0;
        const mailer = {
          send: async () => {
            sentCount += 1;
          },
        };
        // Initial signup
        yield* subscribeToNewsletter({
          store,
          mailer,
          body: { email: "race@example.com", locale: "es" },
          now: new Date("2026-12-26T15:00:00.000Z"),
        });
        expect(sentCount).toBe(1);

        // Two simultaneous retries after the 5-minute cooldown expires
        const retryNow = new Date("2026-12-26T15:10:00.000Z");
        const [r1, r2] = yield* Effect.all(
          [
            subscribeToNewsletter({
              store,
              mailer,
              body: { email: "race@example.com", locale: "es" },
              now: retryNow,
            }),
            subscribeToNewsletter({
              store,
              mailer,
              body: { email: "race@example.com", locale: "es" },
              now: retryNow,
            }),
          ],
          { concurrency: "unbounded" }
        );
        expect(r1).toEqual({ status: 200, ok: true });
        expect(r2).toEqual({ status: 200, ok: true });
        expect(sentCount).toBe(2);
      })
  );

  it.effect(
    "re-suppresses in Resend when an unsubscribe races with contact sync, and holds all editions when any sync fails",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        const nowIso = "2026-12-26T15:00:00.000Z";
        const racingId = crypto.randomUUID();
        yield* Effect.promise(() =>
          db.batch([
            db
              .prepare(
                `INSERT INTO newsletter_subscribers (
                   id, email, locale, status, resend_contact_id, consented_at, confirmed_at, created_at, updated_at
                 ) VALUES (?, 'racer@example.com', 'es', 'confirmed', NULL, ?, ?, ?, ?)`
              )
              .bind(racingId, nowIso, nowIso, nowIso, nowIso),
            db
              .prepare(
                `INSERT INTO newsletter_subscribers (
                   id, email, locale, status, resend_contact_id, consented_at, confirmed_at, created_at, updated_at
                 ) VALUES (?, 'en-reader@example.com', 'en', 'confirmed', 'ct_en', ?, ?, ?, ?)`
              )
              .bind(crypto.randomUUID(), nowIso, nowIso, nowIso, nowIso),
          ])
        );
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);

        // Simulate webhook unsubscribing racer@example.com while upsertConfirmedContact is in flight.
        const racingResend = makeFakeResend({
          onUpsert: async (email) => {
            if (email === "racer@example.com") {
              await db
                .prepare(
                  `UPDATE newsletter_subscribers SET status = 'unsubscribed' WHERE email = ?`
                )
                .bind(email)
                .run();
            }
          },
        });
        const res = yield* publishWeeklyNewsletter({
          store,
          resend: racingResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(res.ok).toBe(true);
        expect(racingResend.unsubscribed).toEqual(["racer@example.com"]);

        // Now test that a failing EN sync holds BOTH ES and EN editions (e.g. failed segment detach).
        yield* Effect.promise(() =>
          db.prepare("DELETE FROM newsletter_issues").run()
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("stuck-switcher@example.com", "en", null)
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("es-ready@example.com", "es", "ct_es")
        );
        const failingResend = makeFakeResend({
          failUpsert: (email) => email === "stuck-switcher@example.com",
        });
        const heldBoth = yield* publishWeeklyNewsletter({
          store,
          resend: failingResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(heldBoth.ok).toBe(false);
        expect(heldBoth.status).toBe("completed");
        expect(failingResend.upsertAttempts).toContain(
          "stuck-switcher@example.com"
        );
        expect(failingResend.broadcasts).toHaveLength(0);
      })
  );

  it.effect(
    "persists pending Resend suppression across retries after failed re-suppression or partial upsert race",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("race-fail@example.com", "es", null)
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("healthy@example.com", "en", "ct_en")
        );

        let failUnsub = true;
        const resend = makeFakeResend({
          failUnsubscribe: () => failUnsub,
          onUpsert: async (email) => {
            if (email === "race-fail@example.com") {
              await db
                .prepare(
                  `UPDATE newsletter_subscribers SET status = 'unsubscribed' WHERE email = ?`
                )
                .bind(email)
                .run();
            }
          },
        });

        // Attempt 1: unsubscribe races during upsert, and immediate re-suppression PATCH fails -> holds all.
        const p1 = yield* publishWeeklyNewsletter({
          store,
          resend: resend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(p1.ok).toBe(false);
        expect(resend.broadcasts).toHaveLength(0);
        expect(yield* store.countPendingSuppressions).toBe(1);

        // Attempt 2: re-suppression PATCH still fails -> MUST KEEP HOLDING all editions!
        const p2 = yield* publishWeeklyNewsletter({
          store,
          resend: resend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:05:00.000Z"),
        });
        expect(p2.ok).toBe(false);
        expect(resend.broadcasts).toHaveLength(0);
        expect(yield* store.countPendingSuppressions).toBe(1);

        // Attempt 3: Resend recovers -> drains pending suppression first, then sends!
        failUnsub = false;
        const p3 = yield* publishWeeklyNewsletter({
          store,
          resend: resend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:10:00.000Z"),
        });
        expect(p3.ok).toBe(true);
        expect(resend.unsubscribed).toEqual(["race-fail@example.com"]);
        expect(yield* store.countPendingSuppressions).toBe(0);
        expect(resend.broadcasts).toHaveLength(1);
      })
  );

  it.effect(
    "write-ahead sync intent blocks concurrent publish during signup retry and survives post-upsert D1 write failure",
    () =>
      Effect.gen(function* () {
        const realStore = makeD1NewsletterStore(db);
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("midflight@example.com", "es", null)
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("active-en@example.com", "en", "ct_en")
        );

        // Case 1: Signup retry starts Resend upsert (acquiring a 45s lease); mid-flight,
        // the user unsubscribes AND a concurrent publish runs with a HEALTHY Resend client.
        // Because the upsert lease is active, the concurrent publish MUST NOT clear the
        // suppression flag early; even if the late upsert fails its D1 write, the next publish
        // after lease expiry suppresses the contact before sending!
        const concurrentResend = makeFakeResend();
        let concurrentPublishRes: { ok: boolean } | null = null;
        const flakySignupStore: NewsletterStoreService = {
          ...realStore,
          setResendContactId: () =>
            Effect.fail(
              new NewsletterStoreError({ message: "late d1 write failed" })
            ),
        };
        const signupResend = makeFakeResend({
          onUpsertEffect: Effect.fnUntraced(function* (email: string) {
            yield* Effect.promise(() =>
              db
                .prepare(
                  `UPDATE newsletter_subscribers SET status = 'unsubscribed' WHERE email = ?`
                )
                .bind(email)
                .run()
            );
            // Concurrent publish at T+5s while signup lease (T+45s) is still active:
            concurrentPublishRes = yield* publishWeeklyNewsletter({
              store: realStore,
              resend: concurrentResend.client,
              body: { weekFriday: "2027-01-01", eventIds: ids },
              now: new Date("2026-12-31T15:00:05.000Z"),
            });
          }),
        });
        const mailer = { send: async () => undefined };
        yield* subscribeToNewsletter({
          store: flakySignupStore,
          mailer,
          resend: signupResend.client,
          body: { email: "midflight@example.com", locale: "es" },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        // Concurrent publish saw the active lease -> did NOT clear suppression and held!
        expect(concurrentPublishRes).not.toBeNull();
        expect((concurrentPublishRes as { ok: boolean } | null)?.ok).toBe(
          false
        );
        expect(concurrentResend.unsubscribed).toEqual([]);
        expect(concurrentResend.broadcasts).toHaveLength(0);
        expect(yield* realStore.countPendingSuppressions).toBe(1);

        // After lease expiry (T+60s), publish suppresses the contact and then sends!
        const afterLease = yield* publishWeeklyNewsletter({
          store: realStore,
          resend: concurrentResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:01:00.000Z"),
        });
        expect(afterLease.ok).toBe(true);
        expect(concurrentResend.unsubscribed).toEqual([
          "midflight@example.com",
        ]);
        expect(yield* realStore.countPendingSuppressions).toBe(0);
        expect(concurrentResend.broadcasts).toHaveLength(1);

        // Case 2: Clear previous state; simulate a D1 write failure on setResendContactId
        // after an unsubscribe arrived mid-upsert. Next publish MUST still suppress before sending!
        yield* Effect.promise(() =>
          db.batch([
            db.prepare("DELETE FROM newsletter_issues"),
            db.prepare("DELETE FROM newsletter_subscribers"),
          ])
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("d1fail@example.com", "es", null)
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("ready@example.com", "en", "ct_en")
        );
        const flakyStore: NewsletterStoreService = {
          ...realStore,
          setResendContactId: () =>
            Effect.fail(
              new NewsletterStoreError({ message: "d1 transient write error" })
            ),
        };
        const resend2 = makeFakeResend({
          onUpsert: async (email) => {
            if (email === "d1fail@example.com") {
              await db
                .prepare(
                  `UPDATE newsletter_subscribers SET status = 'unsubscribed' WHERE email = ?`
                )
                .bind(email)
                .run();
            }
          },
        });
        const firstAttempt = yield* publishWeeklyNewsletter({
          store: flakyStore,
          resend: resend2.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        expect(firstAttempt.ok).toBe(false);
        expect(resend2.broadcasts).toHaveLength(0);
        expect(yield* realStore.countPendingSuppressions).toBe(1);

        // Next publish with healthy D1 drains the persisted suppression before broadcasting.
        const secondAttempt = yield* publishWeeklyNewsletter({
          store: realStore,
          resend: resend2.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:05:00.000Z"),
        });
        expect(secondAttempt.ok).toBe(true);
        expect(resend2.unsubscribed).toEqual(["d1fail@example.com"]);
        expect(yield* realStore.countPendingSuppressions).toBe(0);
        expect(resend2.broadcasts).toHaveLength(1);

        // Case 3: Reconfirmation during an active lease MUST preserve the active lease
        // and suppression intent, prevent Upsert B from starting, prevent Upsert A from
        // finalizing the newer consent generation, and hold broadcasts if unsubscribed again!
        yield* Effect.promise(() =>
          db.batch([
            db.prepare("DELETE FROM newsletter_issues"),
            db.prepare("DELETE FROM newsletter_subscribers"),
          ])
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("reconfirm-race@example.com", "es", null)
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("other-en@example.com", "en", "ct_en")
        );

        const reconfirmEmails: Array<{ text: string }> = [];
        const reconfirmMailer = {
          send: async (msg: { text: string }) => {
            reconfirmEmails.push(msg);
          },
        };
        const upsertBResend = makeFakeResend();
        const upsertAResend = makeFakeResend({
          failUpsert: () => true,
          onUpsertEffect: Effect.fnUntraced(function* (email: string) {
            // While Upsert A holds its 45s lease:
            // Unsubscribe -> re-signup in EN -> reconfirm -> unsubscribe again!
            yield* realStore
              .applyProviderStatus({
                email,
                status: "unsubscribed",
                now: new Date("2026-12-31T15:00:02.000Z"),
              })
              .pipe(Effect.orDie);
            yield* subscribeToNewsletter({
              store: realStore,
              mailer: reconfirmMailer,
              body: { email, locale: "en" },
              now: new Date("2026-12-31T15:00:05.000Z"),
            });
            const tok =
              reconfirmEmails[0]?.text.match(/token=([a-f0-9]+)/)?.[1] ?? "";
            yield* confirmNewsletterSubscription({
              store: realStore,
              resend: upsertBResend.client,
              token: tok,
              now: new Date("2026-12-31T15:00:06.000Z"),
            });
            yield* realStore
              .applyProviderStatus({
                email,
                status: "unsubscribed",
                now: new Date("2026-12-31T15:00:08.000Z"),
              })
              .pipe(Effect.orDie);
          }),
        });

        // Upsert A runs (acquires lease, runs onUpsertEffect above, then fails partial upsert).
        yield* subscribeToNewsletter({
          store: realStore,
          mailer: reconfirmMailer,
          resend: upsertAResend.client,
          body: { email: "reconfirm-race@example.com", locale: "es" },
          now: new Date("2026-12-31T15:00:00.000Z"),
        });
        // Upsert B did NOT start while Upsert A held the lease, and pending suppression is still 1!
        expect(upsertBResend.upsertAttempts).toEqual([]);
        expect(yield* realStore.countPendingSuppressions).toBe(1);

        // Next publish drains the pending suppression before sending any broadcast!
        const cleanResend = makeFakeResend();
        const afterReconfirm = yield* publishWeeklyNewsletter({
          store: realStore,
          resend: cleanResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:01:00.000Z"),
        });
        expect(afterReconfirm.ok).toBe(true);
        expect(cleanResend.unsubscribed).toEqual([
          "reconfirm-race@example.com",
        ]);
        expect(yield* realStore.countPendingSuppressions).toBe(0);

        // Case 4: Pre-lease locale switch — publisher lists unsynced ES row, subscriber
        // switches to EN and confirms before beginResendSync runs -> publisher MUST use
        // the leased EN locale returned by beginResendSync, not the stale ES snapshot!
        yield* Effect.promise(() =>
          db.batch([
            db.prepare("DELETE FROM newsletter_issues"),
            db.prepare("DELETE FROM newsletter_subscribers"),
          ])
        );
        yield* Effect.promise(() =>
          seedConfirmedSubscriber("locale-switch@example.com", "es", null)
        );
        let switchedBeforeLease = false;
        const switchStore: NewsletterStoreService = {
          ...realStore,
          beginResendSync: Effect.fnUntraced(function* (input) {
            if (!switchedBeforeLease) {
              switchedBeforeLease = true;
              yield* Effect.promise(() =>
                db
                  .prepare(
                    `UPDATE newsletter_subscribers
                     SET locale = 'en', consented_at = '2026-12-31T15:00:05.000Z'
                     WHERE id = ?`
                  )
                  .bind(input.subscriberId)
                  .run()
              );
            }
            return yield* realStore.beginResendSync(input);
          }),
        };
        const switchResend = makeFakeResend();
        const switchPub = yield* publishWeeklyNewsletter({
          store: switchStore,
          resend: switchResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids },
          now: new Date("2026-12-31T15:00:10.000Z"),
        });
        expect(switchPub.ok).toBe(true);
        expect(switchResend.contacts).toEqual([
          { email: "locale-switch@example.com", locale: "en" },
        ]);
      })
  );

  it.effect(
    "enforces shared deadlineMs inside Resend client so slow calls abort before overshooting",
    () =>
      Effect.gen(function* () {
        const fetchSpy = vi
          .spyOn(globalThis, "fetch")
          .mockImplementation((_input, init) => {
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => {
                reject(new DOMException("Aborted", "AbortError"));
              });
            });
          });

        try {
          const client = makeResendNewsletterClient({
            apiKey: "test-api-key",
            segmentIds: { es: "seg_es", en: "seg_en" },
            minRequestIntervalMs: 0,
          });
          const start = Date.now();
          const res = yield* Effect.result(
            client.upsertConfirmedContact({
              email: "slow@example.com",
              locale: "es",
              deadlineMs: start + 80,
            })
          );
          const elapsed = Date.now() - start;
          expect(res._tag).toBe("Failure");
          expect(elapsed).toBeLessThan(1_000);
        } finally {
          fetchSpy.mockRestore();
        }
      })
  );

  it.effect(
    "advances claim timestamps monotonically across same-millisecond reclaims and skips zero-recipient drafts",
    () =>
      Effect.gen(function* () {
        const store = makeD1NewsletterStore(db);
        const t0 = new Date("2026-12-31T15:00:00.000Z");
        const { ids } = yield* Effect.promise(seedThreeWeekendEvents);

        const c1 = yield* store.claimWeeklyIssue({
          weekFriday: "2027-01-01",
          locale: "es",
          subject: "S",
          eventIds: ids,
          recipientCount: 1,
          now: t0,
        });
        expect(c1.kind).toBe("claimed");
        if (c1.kind !== "claimed") return;

        const r1 = yield* store.reclaimWeeklyIssue({
          issueId: c1.issueId,
          fromStatus: "sending",
          expectedCreatedAt: c1.claimCreatedAt,
          subject: "S",
          eventIds: ids,
          recipientCount: 1,
          now: t0,
        });
        expect(r1.claimed).toBe(true);
        if (!r1.claimed) return;

        const r2 = yield* store.reclaimWeeklyIssue({
          issueId: c1.issueId,
          fromStatus: "sending",
          expectedCreatedAt: r1.claimCreatedAt,
          subject: "S",
          eventIds: ids,
          recipientCount: 1,
          now: t0,
        });
        expect(r2.claimed).toBe(true);
        if (!r2.claimed) return;
        expect(c1.claimCreatedAt).toBe("2026-12-31T15:00:00.000Z");
        expect(r1.claimCreatedAt).toBe("2026-12-31T15:00:00.001Z");
        expect(r2.claimCreatedAt).toBe("2026-12-31T15:00:00.002Z");

        // Save draft broadcast, mark failed, then drop all confirmed subscribers to 0: retry skips!
        const saved = yield* store.saveIssueBroadcastId({
          issueId: c1.issueId,
          expectedCreatedAt: r2.claimCreatedAt,
          resendBroadcastId: "bc_zero_test",
        });
        expect(saved).toBe(true);
        yield* store.markWeeklyIssueOutcome({
          issueId: c1.issueId,
          expectedCreatedAt: r2.claimCreatedAt,
          status: "failed",
          resendBroadcastId: "bc_zero_test",
          errorMessage: "transient",
          now: t0,
        });

        const fakeResend = makeFakeResend({ forceStatus: () => "draft" });
        const zeroRetry = yield* publishWeeklyNewsletter({
          store,
          resend: fakeResend.client,
          body: { weekFriday: "2027-01-01", eventIds: ids, locales: ["es"] },
          now: new Date("2026-12-31T15:05:00.000Z"),
        });
        expect(zeroRetry.ok).toBe(true);
        expect(zeroRetry.editions[0]?.status).toBe("skipped");
        expect(fakeResend.broadcasts).toHaveLength(0);
      })
  );

  it.effect(
    "attaches target segment and removes opposite segment on 2xx Resend responses and retries HTTP 429",
    () =>
      Effect.gen(function* () {
        const calls: Array<{ method: string; url: string }> = [];
        let firstPostReturned429 = false;
        const fetchSpy = vi
          .spyOn(globalThis, "fetch")
          .mockImplementation(async (input, init) => {
            const url = typeof input === "string" ? input : input.toString();
            const method = init?.method ?? "GET";
            calls.push({ method, url });
            if (
              method === "POST" &&
              url.endsWith("/contacts") &&
              !firstPostReturned429
            ) {
              firstPostReturned429 = true;
              return new Response(JSON.stringify({ message: "rate limit" }), {
                status: 429,
                headers: { "retry-after": "0" },
              });
            }
            if (method === "DELETE") {
              return new Response(null, { status: 404 });
            }
            return new Response(JSON.stringify({ id: "ct_live_1" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          });

        try {
          const client = makeResendNewsletterClient({
            apiKey: "test-api-key",
            segmentIds: { es: "seg_es", en: "seg_en" },
            minRequestIntervalMs: 0,
          });
          const res = yield* client.upsertConfirmedContact({
            email: "switcher@example.com",
            locale: "en",
          });
          expect(res).toEqual({ contactId: "ct_live_1" });
          expect(calls).toEqual([
            { method: "POST", url: "https://api.resend.com/contacts" },
            { method: "POST", url: "https://api.resend.com/contacts" },
            {
              method: "PATCH",
              url: "https://api.resend.com/contacts/switcher%40example.com",
            },
            {
              method: "POST",
              url: "https://api.resend.com/contacts/switcher%40example.com/segments/seg_en",
            },
            {
              method: "DELETE",
              url: "https://api.resend.com/contacts/switcher%40example.com/segments/seg_es",
            },
          ]);
        } finally {
          fetchSpy.mockRestore();
        }
      })
  );
});
