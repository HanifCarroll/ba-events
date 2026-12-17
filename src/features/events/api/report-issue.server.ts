/**
 * Visitor event-issue reporting persistence, IP/alert deduplication, and urgent freshness queueing.
 */

import { createHash } from "node:crypto";

import type { D1Database } from "@cloudflare/workers-types";
import { Schema } from "effect";

import { resolveLivenessTarget } from "#features/import/core/event-liveness.ts";
import { enqueueFreshnessCheck } from "#features/import/core/freshness-queue.ts";
import { isProcessReadOnly } from "#shared/lib/db/read-only.ts";
import {
  sendFeedbackAlert,
  type FeedbackAlertConfig,
  type FeedbackAlertResult,
} from "#shared/lib/feedback/alert.server.ts";

export const MAX_REPORT_NOTE_LENGTH = 300;
export const REPORT_IP_DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const REPORT_ALERT_DEDUPE_WINDOW_MS = 12 * 60 * 60 * 1000;

export const REPORT_ISSUE_TYPES = [
  "canceled",
  "wrong_time",
  "wrong_venue",
  "sold_out",
  "other",
] as const;

export type ReportIssueType = (typeof REPORT_ISSUE_TYPES)[number];

const ReportIssueBodySchema = Schema.Struct({
  issueType: Schema.Literals(REPORT_ISSUE_TYPES),
  note: Schema.optional(Schema.NullOr(Schema.String)),
  locale: Schema.optional(Schema.NullOr(Schema.Literals(["es", "en"]))),
  website: Schema.optional(Schema.NullOr(Schema.String)),
});

export interface SubmitEventIssueOptions {
  ip: string;
  nowMs?: number;
  alertConfig?: FeedbackAlertConfig;
  sendAlertFn?: (
    message: string,
    config: FeedbackAlertConfig
  ) => Promise<FeedbackAlertResult>;
}

export type SubmitEventIssueOutcome =
  | { status: 200; body: { ok: true; duplicate?: true; queuedCheck?: boolean } }
  | { status: 400; body: { error: string } }
  | { status: 404; body: { error: string } }
  | { status: 503; body: { error: string } };

function hashReporterIp(ip: string): string {
  return createHash("sha256")
    .update(`event_report_v1:${ip || "unknown"}`)
    .digest("hex");
}

export async function submitEventIssueReport(
  db: D1Database,
  eventId: string,
  rawBody: unknown,
  options: SubmitEventIssueOptions
): Promise<SubmitEventIssueOutcome> {
  const decoded = Schema.decodeUnknownResult(ReportIssueBodySchema)(rawBody);
  if (decoded._tag === "Failure") {
    return { status: 400, body: { error: "Invalid issue report payload." } };
  }

  const parsed = decoded.success;
  if (parsed.website?.trim()) {
    return { status: 200, body: { ok: true } };
  }

  const trimmedNote = parsed.note?.trim() || null;
  if (trimmedNote && trimmedNote.length > MAX_REPORT_NOTE_LENGTH) {
    return {
      status: 400,
      body: {
        error: `Note must be ${MAX_REPORT_NOTE_LENGTH} characters or fewer.`,
      },
    };
  }

  if (isProcessReadOnly()) {
    return {
      status: 503,
      body: { error: "Issue reports are temporarily paused for maintenance." },
    };
  }

  const event = await db
    .prepare(
      `SELECT id, name, source, link, ticket_url, starts_at
       FROM events
       WHERE id = ?`
    )
    .bind(eventId)
    .first<{
      id: string;
      name: string;
      source: string;
      link: string | null;
      ticket_url: string | null;
      starts_at: string;
    }>();

  if (!event) {
    return { status: 404, body: { error: "Event not found." } };
  }

  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ipHash = hashReporterIp(options.ip);
  const ipDedupeSinceIso = new Date(
    nowMs - REPORT_IP_DEDUPE_WINDOW_MS
  ).toISOString();

  const recentFromSameIp = await db
    .prepare(
      `SELECT id
       FROM event_issue_reports
       WHERE event_id = ?
         AND ip_hash = ?
         AND created_at >= ?
       LIMIT 1`
    )
    .bind(event.id, ipHash, ipDedupeSinceIso)
    .first<{ id: string }>();

  if (recentFromSameIp) {
    return { status: 200, body: { ok: true, duplicate: true } };
  }

  const reportId = crypto.randomUUID();
  const locale = parsed.locale ?? null;

  await db
    .prepare(
      `INSERT INTO event_issue_reports (
         id, event_id, issue_type, note, ip_hash, locale, alerted_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
    )
    .bind(
      reportId,
      event.id,
      parsed.issueType,
      trimmedNote,
      ipHash,
      locale,
      nowIso
    )
    .run();

  const target = resolveLivenessTarget(event);
  let queuedCheck = false;
  if (target) {
    await enqueueFreshnessCheck(db, {
      eventId: event.id,
      priority: "urgent",
      reason: "user_report",
      needsTier1: target.kind === "ticket_or_event_page",
      nowMs,
    });
    queuedCheck = true;
  }

  const alertSinceIso = new Date(
    nowMs - REPORT_ALERT_DEDUPE_WINDOW_MS
  ).toISOString();
  const recentAlert = await db
    .prepare(
      `SELECT 1 AS alerted
       FROM event_issue_reports
       WHERE event_id = ?
         AND alerted_at >= ?
       LIMIT 1`
    )
    .bind(event.id, alertSinceIso)
    .first<{ alerted: number }>();

  if (!recentAlert && options.alertConfig) {
    const summaryLines = [
      `Event issue report: ${event.name} (${parsed.issueType})`,
      `Starts: ${event.starts_at}`,
      `Link: https://baeventos.com/events/${event.id}`,
      `Verification check queued: ${queuedCheck ? "yes (urgent)" : "no checkable URL"}`,
    ];
    if (trimmedNote) {
      summaryLines.push(`Note: ${trimmedNote}`);
    }
    const sendFn = options.sendAlertFn ?? sendFeedbackAlert;
    const alertResult = await sendFn(
      summaryLines.join("\n"),
      options.alertConfig
    );
    if (alertResult.delivered) {
      await db
        .prepare("UPDATE event_issue_reports SET alerted_at = ? WHERE id = ?")
        .bind(nowIso, reportId)
        .run();
    }
  }

  return { status: 200, body: { ok: true, queuedCheck } };
}
