import type { NewsletterPublishResponse } from "#shared/contracts/newsletter.ts";

import * as alerts from "./alerts.ts";
import { runWindow, type FormatKey } from "./formats.ts";

/** Number of consecutive syncing ticks before backfill counts toward the failure budget. */
export const NEWSLETTER_STALLED_BACKFILL_TICKS = 20;

/** Failure count at which weekly newsletter dispatch raises an operator alert. */
export const NEWSLETTER_ALERT_FAILURE_THRESHOLD = 3;

export interface DraftNewsletterEditionState {
  locale: "es" | "en";
  status: string;
  recipientCount: number;
  broadcastId: string | null;
}

export interface DraftNewsletterState {
  status: "sent" | "skipped" | "held" | "failed";
  at: string;
  failures: number;
  backfillTicks?: number;
  reason?: string | null;
  alertPending?: boolean;
  editions?: ReadonlyArray<DraftNewsletterEditionState>;
}

export interface NewsletterDispatchConfig {
  readonly enabled: boolean;
  readonly endpoint: string;
  readonly tokenFile: string;
}

export interface NewsletterDispatchDraft {
  id: string;
  format: FormatKey;
  from: string;
  state: string;
  events: ReadonlyArray<{ id: string }>;
  newsletter?: DraftNewsletterState | undefined;
}

export interface NewsletterDispatchHost<
  TDraft extends NewsletterDispatchDraft = NewsletterDispatchDraft,
> {
  readonly config: NewsletterDispatchConfig | undefined;
  readonly maxPublishFailures: number;
  now(): Date;
  draftIds(): string[];
  loadDraft(id: string): TDraft | null;
  save(draft: TDraft): void;
  publishNewsletter?:
    | ((input: {
        readonly weekFriday: string;
        readonly eventIds: ReadonlyArray<string>;
        readonly endpoint: string;
        readonly tokenFile: string;
      }) => Promise<NewsletterPublishResponse>)
    | undefined;
  alert(
    key: string,
    title: string,
    text: string,
    fingerprint?: string
  ): Promise<boolean>;
  resolveAlert(key: string, text?: string): Promise<boolean | void>;
  log(message: string): void;
}

/**
 * Dispatch weekly Thursday newsletter editions for published Este finde drafts.
 * Retries undelivered hold alerts, tracks Resend subscriber backfill stalls,
 * caps failure retries at `maxPublishFailures`, and resolves alerts on settlement.
 */
export async function dispatchWeeklyNewsletters<
  TDraft extends NewsletterDispatchDraft = NewsletterDispatchDraft,
>(host: NewsletterDispatchHost<TDraft>): Promise<void> {
  const nl = host.config;
  if (!nl?.enabled || !host.publishNewsletter) return;
  const now = host.now();

  for (const id of host.draftIds()) {
    const draft = host.loadDraft(id);
    if (!draft || draft.format !== "finde" || draft.state !== "published") {
      continue;
    }

    if (draft.newsletter?.status === "held" && draft.newsletter.alertPending) {
      const alertKey = `${alerts.draftKey(draft)}/newsletter`;
      const delivered = await host.alert(
        alertKey,
        `${alerts.draftTitle(draft)} newsletter held`,
        `Weekly newsletter for ${draft.from} was held before sending.\n\n${draft.newsletter.reason ?? "Too few live events remained."}\n\ndraft=${draft.id}`,
        `held:${draft.from}:${draft.newsletter.reason ?? ""}`
      );
      if (delivered) {
        draft.newsletter = { ...draft.newsletter, alertPending: false };
        host.save(draft);
      }
      continue;
    }

    if (
      draft.newsletter &&
      (draft.newsletter.status === "sent" ||
        draft.newsletter.status === "skipped" ||
        draft.newsletter.status === "held" ||
        draft.newsletter.failures >= host.maxPublishFailures)
    ) {
      continue;
    }

    const window = runWindow("finde", draft.from);
    if (now >= window.deadline) continue;

    const eventIds = draft.events.map((e) => e.id);
    const prevFailures = draft.newsletter?.failures ?? 0;
    const alertKey = `${alerts.draftKey(draft)}/newsletter`;

    try {
      const res = await host.publishNewsletter({
        weekFriday: draft.from,
        eventIds,
        endpoint: nl.endpoint,
        tokenFile: nl.tokenFile,
      });

      if (res.status === "held") {
        const delivered = await host.alert(
          alertKey,
          `${alerts.draftTitle(draft)} newsletter held`,
          `Weekly newsletter for ${draft.from} was held before sending.\n\n${res.reason ?? "Too few live events remained."}\n\ndraft=${draft.id}`,
          `held:${draft.from}:${res.reason ?? ""}`
        );
        draft.newsletter = {
          status: "held",
          at: now.toISOString(),
          failures: prevFailures,
          reason: res.reason,
          alertPending: !delivered,
        };
        host.save(draft);
        continue;
      }

      if (res.status === "syncing") {
        const nextBackfillTicks = (draft.newsletter?.backfillTicks ?? 0) + 1;
        const stalledBackfill =
          nextBackfillTicks > NEWSLETTER_STALLED_BACKFILL_TICKS;
        const nextFailures = stalledBackfill ? prevFailures + 1 : prevFailures;
        draft.newsletter = {
          status: "failed",
          at: now.toISOString(),
          failures: nextFailures,
          backfillTicks: nextBackfillTicks,
          reason: res.reason ?? "Syncing subscriber backlog to Resend.",
        };
        host.save(draft);
        if (
          stalledBackfill &&
          nextFailures >= NEWSLETTER_ALERT_FAILURE_THRESHOLD
        ) {
          await host.alert(
            alertKey,
            `${alerts.draftTitle(draft)} newsletter sync stalled`,
            `Weekly newsletter for ${draft.from} is still backfilling contacts after ${nextBackfillTicks} ticks.\n\n${res.reason ?? ""}\n\ndraft=${draft.id}`,
            `syncing:${draft.from}`
          );
        }
        continue;
      }

      const anyUnsettled =
        res.status === "error" ||
        res.editions.some(
          (e) => e.status === "failed" || e.status === "sending"
        );
      if (anyUnsettled || !res.ok) {
        const nextFailures = prevFailures + 1;
        const failReason =
          res.reason ||
          res.editions
            .filter((e) => e.status === "failed" || e.status === "sending")
            .map((e) => `${e.locale}: ${e.reason ?? e.status}`)
            .join("; ") ||
          "Newsletter broadcast failed";
        draft.newsletter = {
          status: "failed",
          at: now.toISOString(),
          failures: nextFailures,
          reason: failReason,
          editions: res.editions.map((e) => ({
            locale: e.locale,
            status: e.status,
            recipientCount: e.recipientCount,
            broadcastId: e.broadcastId,
          })),
        };
        host.save(draft);
        if (nextFailures >= NEWSLETTER_ALERT_FAILURE_THRESHOLD) {
          await host.alert(
            alertKey,
            `${alerts.draftTitle(draft)} newsletter failed`,
            `Weekly newsletter for ${draft.from} failed (${nextFailures}/${host.maxPublishFailures}).\n\n${failReason}\n\ndraft=${draft.id}`,
            `failed:${draft.from}:${failReason}`
          );
        }
        continue;
      }

      const allSkipped =
        res.editions.length > 0 &&
        res.editions.every((e) => e.status === "skipped");
      draft.newsletter = {
        status: allSkipped ? "skipped" : "sent",
        at: now.toISOString(),
        failures: prevFailures,
        reason: null,
        editions: res.editions.map((e) => ({
          locale: e.locale,
          status: e.status,
          recipientCount: e.recipientCount,
          broadcastId: e.broadcastId,
        })),
      };
      host.save(draft);
      await host.resolveAlert(
        alertKey,
        `✅ Weekly newsletter for ${draft.from} settled (${draft.newsletter.status}).`
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const nextFailures = prevFailures + 1;
      draft.newsletter = {
        status: "failed",
        at: now.toISOString(),
        failures: nextFailures,
        reason: msg,
      };
      host.save(draft);
      host.log(`${draft.id}: newsletter publish failed: ${msg}`);
      if (nextFailures >= NEWSLETTER_ALERT_FAILURE_THRESHOLD) {
        await host.alert(
          alertKey,
          `${alerts.draftTitle(draft)} newsletter failed`,
          `Weekly newsletter for ${draft.from} failed (${nextFailures}/${host.maxPublishFailures}).\n\n${msg}\n\ndraft=${draft.id}`,
          `error:${draft.from}:${msg}`
        );
      }
    }
  }
}
