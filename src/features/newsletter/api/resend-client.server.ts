import { Context, Data, Effect, Layer } from "effect";

import type { NewsletterLocale } from "#shared/contracts/newsletter.ts";

const RESEND_API_BASE = "https://api.resend.com";
const RESEND_TIMEOUT_MS = 10_000;
const RESEND_MIN_INTERVAL_MS = 120;
const RESEND_MAX_429_RETRIES = 2;
const RESEND_MAX_RETRY_AFTER_MS = 2_000;
const WEBHOOK_TOLERANCE_SECONDS = 300;

export class ResendApiError extends Data.TaggedError("ResendApiError")<{
  readonly status: number | null;
  readonly message: string;
}> {}

export interface ResendNewsletterConfig {
  readonly apiKey: string;
  readonly segmentIds: Readonly<Record<NewsletterLocale, string>>;
  readonly minRequestIntervalMs?: number;
}

export interface ResendNewsletterClientService {
  readonly upsertConfirmedContact: (input: {
    readonly email: string;
    readonly locale: NewsletterLocale;
    readonly deadlineMs?: number;
  }) => Effect.Effect<{ readonly contactId: string }, ResendApiError>;
  readonly unsubscribeContact: (input: {
    readonly email: string;
    readonly deadlineMs?: number;
  }) => Effect.Effect<void, ResendApiError>;
  readonly createBroadcast: (input: {
    readonly locale: NewsletterLocale;
    readonly name: string;
    readonly from: string;
    readonly replyTo: string;
    readonly subject: string;
    readonly html: string;
    readonly text: string;
  }) => Effect.Effect<{ readonly broadcastId: string }, ResendApiError>;
  readonly updateBroadcast: (input: {
    readonly broadcastId: string;
    readonly subject: string;
    readonly html: string;
    readonly text: string;
  }) => Effect.Effect<void, ResendApiError>;
  readonly sendBroadcast: (input: {
    readonly broadcastId: string;
  }) => Effect.Effect<void, ResendApiError>;
  readonly getBroadcastStatus: (input: {
    readonly broadcastId: string;
  }) => Effect.Effect<{ readonly status: string }, ResendApiError>;
}

export class ResendNewsletterClient extends Context.Service<
  ResendNewsletterClient,
  ResendNewsletterClientService
>()("@ba-events/ResendNewsletterClient") {}

function parseRetryAfterMs(header: string | null): number {
  if (!header) return 1_000;
  const trimmed = header.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.ceil(seconds * 1_000), RESEND_MAX_RETRY_AFTER_MS);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(
      Math.max(0, dateMs - Date.now()),
      RESEND_MAX_RETRY_AFTER_MS
    );
  }
  return 1_000;
}

function makeRequestPacer(minIntervalMs: number) {
  let nextSlotAt = 0;
  return async (deadlineMs?: number): Promise<void> => {
    if (minIntervalMs <= 0) return;
    const now = Date.now();
    const waitMs = Math.max(0, nextSlotAt - now);
    if (deadlineMs !== undefined && now + waitMs >= deadlineMs) {
      throw new ResendApiError({
        status: null,
        message: "Resend sync deadline exceeded",
      });
    }
    nextSlotAt = Math.max(now, nextSlotAt) + minIntervalMs;
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  };
}

async function resendJson(
  apiKey: string,
  path: string,
  init: {
    readonly method: "GET" | "POST" | "PATCH" | "DELETE";
    readonly body?: unknown;
    readonly idempotencyKey?: string;
    readonly deadlineMs?: number;
  },
  pace?: (deadlineMs?: number) => Promise<void>
): Promise<{ readonly status: number; readonly body: unknown }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (init.idempotencyKey) {
    headers["Idempotency-Key"] = init.idempotencyKey;
  }

  for (let attempt = 0; attempt <= RESEND_MAX_429_RETRIES; attempt += 1) {
    if (pace) await pace(init.deadlineMs);
    const timeoutMs =
      init.deadlineMs !== undefined
        ? Math.min(RESEND_TIMEOUT_MS, init.deadlineMs - Date.now())
        : RESEND_TIMEOUT_MS;
    if (timeoutMs <= 0) {
      throw new ResendApiError({
        status: null,
        message: "Resend sync deadline exceeded",
      });
    }
    const response = await fetch(`${RESEND_API_BASE}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status === 429 && attempt < RESEND_MAX_429_RETRIES) {
      const waitMs = parseRetryAfterMs(response.headers.get("retry-after"));
      await response.text().catch(() => "");
      if (
        init.deadlineMs !== undefined &&
        Date.now() + waitMs >= init.deadlineMs
      ) {
        throw new ResendApiError({
          status: 429,
          message: "Resend rate limit exceeded before sync deadline",
        });
      }
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      continue;
    }

    const raw = await response.text();
    let parsed: unknown = null;
    if (raw.length > 0) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = { message: raw.slice(0, 300) };
      }
    }
    return { status: response.status, body: parsed };
  }

  return { status: 429, body: { message: "Resend rate limit exceeded" } };
}

function errorMessageFrom(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "message" in body) {
    const msg = (body as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim().length > 0) return msg;
  }
  return fallback;
}

function extractId(body: unknown): string | null {
  if (body && typeof body === "object" && "id" in body) {
    const id = (body as { id?: unknown }).id;
    if (typeof id === "string" && id.length > 0) return id;
  }
  return null;
}

export function makeResendNewsletterClient(
  config: ResendNewsletterConfig
): ResendNewsletterClientService {
  const pace = makeRequestPacer(
    config.minRequestIntervalMs ?? RESEND_MIN_INTERVAL_MS
  );
  const request = (
    path: string,
    init: {
      readonly method: "GET" | "POST" | "PATCH" | "DELETE";
      readonly body?: unknown;
      readonly idempotencyKey?: string;
      readonly deadlineMs?: number;
    }
  ) => resendJson(config.apiKey, path, init, pace);

  return {
    upsertConfirmedContact: ({ email, locale, deadlineMs }) =>
      Effect.tryPromise({
        try: async () => {
          const segmentId = config.segmentIds[locale];
          if (!segmentId) {
            throw new ResendApiError({
              status: null,
              message: `Missing Resend segment ID for locale ${locale}`,
            });
          }

          const deadlineInit = deadlineMs !== undefined ? { deadlineMs } : {};

          const created = await request("/contacts", {
            method: "POST",
            body: {
              email,
              unsubscribed: false,
              segments: [{ id: segmentId }],
            },
            ...deadlineInit,
          });

          const encodedEmail = encodeURIComponent(email);
          const otherLocale: NewsletterLocale = locale === "es" ? "en" : "es";
          const otherSegmentId = config.segmentIds[otherLocale];

          const attachAndReconcileSegments = async () => {
            const addedSeg = await request(
              `/contacts/${encodedEmail}/segments/${encodeURIComponent(segmentId)}`,
              { method: "POST", ...deadlineInit }
            );
            if (
              addedSeg.status < 200 ||
              (addedSeg.status >= 300 && addedSeg.status !== 409)
            ) {
              throw new ResendApiError({
                status: addedSeg.status,
                message: errorMessageFrom(
                  addedSeg.body,
                  `Resend segment attach failed (${addedSeg.status})`
                ),
              });
            }
            if (otherSegmentId && otherSegmentId !== segmentId) {
              const removed = await request(
                `/contacts/${encodedEmail}/segments/${encodeURIComponent(otherSegmentId)}`,
                { method: "DELETE", ...deadlineInit }
              );
              if (
                removed.status < 200 ||
                (removed.status >= 300 && removed.status !== 404)
              ) {
                throw new ResendApiError({
                  status: removed.status,
                  message: errorMessageFrom(
                    removed.body,
                    `Resend segment detach failed (${removed.status})`
                  ),
                });
              }
            }
          };

          if (
            (created.status >= 200 && created.status < 300) ||
            created.status === 409 ||
            created.status === 422
          ) {
            const createdId =
              created.status >= 200 && created.status < 300
                ? extractId(created.body)
                : null;
            if (created.status >= 200 && created.status < 300 && !createdId) {
              throw new ResendApiError({
                status: created.status,
                message: "Resend contact response missing id",
              });
            }
            const reactivated = await request(`/contacts/${encodedEmail}`, {
              method: "PATCH",
              body: { unsubscribed: false },
              ...deadlineInit,
            });
            if (reactivated.status < 200 || reactivated.status >= 300) {
              throw new ResendApiError({
                status: reactivated.status,
                message: errorMessageFrom(
                  reactivated.body,
                  `Resend PATCH /contacts failed (${reactivated.status})`
                ),
              });
            }
            await attachAndReconcileSegments();
            return {
              contactId: createdId ?? extractId(reactivated.body) ?? email,
            };
          }

          throw new ResendApiError({
            status: created.status,
            message: errorMessageFrom(
              created.body,
              `Resend POST /contacts failed (${created.status})`
            ),
          });
        },
        catch: (error) =>
          error instanceof ResendApiError
            ? error
            : new ResendApiError({
                status: null,
                message: error instanceof Error ? error.message : String(error),
              }),
      }),

    unsubscribeContact: ({ email, deadlineMs }) =>
      Effect.tryPromise({
        try: async () => {
          const encodedEmail = encodeURIComponent(email);
          const res = await request(`/contacts/${encodedEmail}`, {
            method: "PATCH",
            body: { unsubscribed: true },
            ...(deadlineMs !== undefined ? { deadlineMs } : {}),
          });
          if (res.status < 200 || (res.status >= 300 && res.status !== 404)) {
            throw new ResendApiError({
              status: res.status,
              message: errorMessageFrom(
                res.body,
                `Resend PATCH /contacts unsubscribe failed (${res.status})`
              ),
            });
          }
        },
        catch: (error) =>
          error instanceof ResendApiError
            ? error
            : new ResendApiError({
                status: null,
                message: error instanceof Error ? error.message : String(error),
              }),
      }),

    createBroadcast: ({ locale, name, from, replyTo, subject, html, text }) =>
      Effect.tryPromise({
        try: async () => {
          const segmentId = config.segmentIds[locale];
          if (!segmentId) {
            throw new ResendApiError({
              status: null,
              message: `Missing Resend segment ID for locale ${locale}`,
            });
          }

          const created = await request("/broadcasts", {
            method: "POST",
            body: {
              name,
              segment_id: segmentId,
              from,
              reply_to: replyTo,
              subject,
              html,
              text,
            },
          });

          if (created.status < 200 || created.status >= 300) {
            throw new ResendApiError({
              status: created.status,
              message: errorMessageFrom(
                created.body,
                `Resend POST /broadcasts failed (${created.status})`
              ),
            });
          }

          const broadcastId = extractId(created.body);
          if (!broadcastId) {
            throw new ResendApiError({
              status: created.status,
              message: "Resend broadcast response missing id",
            });
          }

          return { broadcastId };
        },
        catch: (error) =>
          error instanceof ResendApiError
            ? error
            : new ResendApiError({
                status: null,
                message: error instanceof Error ? error.message : String(error),
              }),
      }),

    updateBroadcast: ({ broadcastId, subject, html, text }) =>
      Effect.tryPromise({
        try: async () => {
          const updated = await request(
            `/broadcasts/${encodeURIComponent(broadcastId)}`,
            {
              method: "PATCH",
              body: { subject, html, text },
            }
          );

          if (updated.status < 200 || updated.status >= 300) {
            throw new ResendApiError({
              status: updated.status,
              message: errorMessageFrom(
                updated.body,
                `Resend PATCH /broadcasts/${broadcastId} failed (${updated.status})`
              ),
            });
          }
        },
        catch: (error) =>
          error instanceof ResendApiError
            ? error
            : new ResendApiError({
                status: null,
                message: error instanceof Error ? error.message : String(error),
              }),
      }),

    sendBroadcast: ({ broadcastId }) =>
      Effect.tryPromise({
        try: async () => {
          const sent = await request(
            `/broadcasts/${encodeURIComponent(broadcastId)}/send`,
            {
              method: "POST",
              body: {},
            }
          );

          if (sent.status < 200 || sent.status >= 300) {
            throw new ResendApiError({
              status: sent.status,
              message: errorMessageFrom(
                sent.body,
                `Resend POST /broadcasts/${broadcastId}/send failed (${sent.status})`
              ),
            });
          }
        },
        catch: (error) =>
          error instanceof ResendApiError
            ? error
            : new ResendApiError({
                status: null,
                message: error instanceof Error ? error.message : String(error),
              }),
      }),

    getBroadcastStatus: ({ broadcastId }) =>
      Effect.tryPromise({
        try: async () => {
          const fetched = await request(
            `/broadcasts/${encodeURIComponent(broadcastId)}`,
            { method: "GET" }
          );
          if (fetched.status < 200 || fetched.status >= 300) {
            throw new ResendApiError({
              status: fetched.status,
              message: errorMessageFrom(
                fetched.body,
                `Resend GET /broadcasts/${broadcastId} failed (${fetched.status})`
              ),
            });
          }
          const rawStatus =
            fetched.body &&
            typeof fetched.body === "object" &&
            "status" in fetched.body &&
            typeof (fetched.body as { status?: unknown }).status === "string"
              ? (fetched.body as { status: string }).status
              : "";
          if (!rawStatus) {
            throw new ResendApiError({
              status: fetched.status,
              message: "Resend broadcast status response missing status",
            });
          }
          return { status: rawStatus.toLowerCase() };
        },
        catch: (error) =>
          error instanceof ResendApiError
            ? error
            : new ResendApiError({
                status: null,
                message: error instanceof Error ? error.message : String(error),
              }),
      }),
  };
}

export const resendNewsletterClientLayer = (
  config: ResendNewsletterConfig
): Layer.Layer<ResendNewsletterClient> =>
  Layer.succeed(ResendNewsletterClient, makeResendNewsletterClient(config));

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.codePointAt(i) ?? 0;
  }
  return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary);
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= (a.codePointAt(i) ?? 0) ^ (b.codePointAt(i) ?? 0);
  }
  return diff === 0;
}

/**
 * Verify Resend's Svix webhook signature using Web Crypto HMAC-SHA256.
 * Fails closed on missing headers, stale timestamps (>5 min), or mismatched signatures.
 */
export async function verifyResendWebhookSignature(input: {
  readonly rawBody: string;
  readonly svixId: string | null;
  readonly svixTimestamp: string | null;
  readonly svixSignature: string | null;
  readonly secret: string;
  readonly nowMs?: number;
}): Promise<boolean> {
  const { rawBody, svixId, svixTimestamp, svixSignature, secret } = input;
  if (!svixId || !svixTimestamp || !svixSignature || !secret) return false;

  const tsSeconds = Number(svixTimestamp);
  if (!Number.isInteger(tsSeconds)) return false;

  const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }

  const secretBody = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let keyBytes: Uint8Array;
  try {
    keyBytes = decodeBase64(secretBody);
  } catch {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes.buffer as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signedContent)
  );
  const expected = encodeBase64(new Uint8Array(signatureBuffer));

  const candidates = svixSignature
    .split(" ")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1,"))
    .map((part) => part.slice(3));

  return candidates.some((candidate) =>
    timingSafeEqualStrings(candidate, expected)
  );
}
