import { browser } from "$app/env";
import type { CaptureResult } from "posthog-js";

import { getLocale } from "#paraglide/runtime.js";

export type AnalyticsEvent =
  | "chat:message_sent"
  | "chat:response_received"
  | "chat:feedback_shown"
  | "chat:helpfulness_rated"
  | "chat:event_clicked"
  | "chat:error"
  | "event:saved"
  | "event:unsaved"
  | "event:link_clicked"
  | "event:agenda_clicked"
  | "agenda:card_clicked"
  | "feedback:submitted"
  | "telegram:link_clicked"
  | "mcp:signpost_clicked"
  | "mcp:endpoint_copied";

export const INTERNAL_BROWSER_KEY = "ba_events.analytics.internal";
const ANALYTICS_HOSTS = new Set(["baeventos.com", "www.baeventos.com"]);
const REFERRER_KEYS = [
  "$referrer",
  "$initial_referrer",
  "$session_referrer",
  "$session_entry_referrer",
] as const;

// Lazy-loaded PostHog instance (client-side only)
let posthogInstance: typeof import("posthog-js").default | null = null;
let posthogPromise: Promise<typeof import("posthog-js").default> | null = null;
let internalActivity = false;
let currentPageStatus = 200;

export function setCurrentPageStatus(status: number): void {
  currentPageStatus = status;
}

function isInternalBrowser(): boolean {
  if (internalActivity) return true;
  try {
    return window.localStorage.getItem(INTERNAL_BROWSER_KEY) === "1";
  } catch {
    return false;
  }
}

export function excludeInternalBrowser(): void {
  internalActivity = true;
  try {
    window.localStorage.setItem(INTERNAL_BROWSER_KEY, "1");
  } catch {
    // Storage is best effort.
  }
  if (posthogInstance) {
    posthogInstance.stopSessionRecording();
    posthogInstance.opt_out_capturing();
  }
}

export function isAnalyticsEnabled(): boolean {
  return browser && ANALYTICS_HOSTS.has(window.location.hostname);
}

export function isPostHogEnabled(): boolean {
  if (!isAnalyticsEnabled()) return false;
  if (currentPageStatus >= 400) return false;
  if (isInternalBrowser()) return false;
  if (navigator.webdriver) return false;
  if (navigator.doNotTrack === "1") return false;
  if (
    (navigator as Navigator & { globalPrivacyControl?: boolean })
      .globalPrivacyControl
  )
    return false;
  return true;
}

export function toOriginOnly(value: unknown): unknown {
  if (typeof value !== "string" || !value || value === "$direct") return value;
  try {
    return `${new URL(value).origin}/`;
  } catch {
    return value;
  }
}

function sanitizeReferrers(
  record?: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (!record) return record;
  const next = { ...record };
  for (const key of REFERRER_KEYS) {
    if (key in next) next[key] = toOriginOnly(next[key]);
  }
  return next;
}

export function sanitizePostHogEvent(
  event: CaptureResult | null
): CaptureResult | null {
  if (!event || currentPageStatus >= 400) return null;
  return {
    ...event,
    properties: sanitizeReferrers(event.properties) ?? {},
    ...(event.$set ? { $set: sanitizeReferrers(event.$set) } : {}),
    ...(event.$set_once
      ? { $set_once: sanitizeReferrers(event.$set_once) }
      : {}),
  };
}

async function getPostHog() {
  if (!isPostHogEnabled()) return null;
  if (posthogInstance) return posthogInstance;

  if (!posthogPromise) {
    posthogPromise = import("posthog-js").then((m) => {
      posthogInstance = m.default;
      return m.default;
    });
  }

  return posthogPromise;
}

/**
 * Track an analytics event with PostHog.
 * Automatically includes locale in all events.
 * No-op during SSR.
 */
export function track(
  event: AnalyticsEvent,
  properties?: Record<string, unknown>
) {
  if (!isPostHogEnabled()) return;

  getPostHog()
    .then((posthog) => {
      if (posthog) {
        posthog.capture(event, {
          ...properties,
          locale: getLocale(),
        });
      }
    })
    .catch(() => {
      /* Analytics outages must not interrupt product controls. */
    });
}

export type AgendaCardSurface = "home" | "discovery" | "event_detail";

export function trackEventAgendaClick(
  eventId: string,
  kind: "barrio" | "city"
): void {
  track("event:agenda_clicked", {
    event_id: eventId,
    surface: "event_detail",
    link_kind: kind,
  });
}

export function trackAgendaCardClick(
  eventId: string,
  surface: AgendaCardSurface,
  kind: "event_detail" | "source"
): void {
  track("agenda:card_clicked", { event_id: eventId, surface, link_kind: kind });
}
