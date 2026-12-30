const browser = () => typeof window !== "undefined";
import type { CaptureResult } from "posthog-js";

import { readBrowserLocale } from "#shared/copy/index.ts";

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
  | "event:shared"
  | "event:agenda_clicked"
  | "agenda:card_clicked"
  | "newsletter:signup_submitted"
  | "newsletter:confirmed"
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
  return browser() && ANALYTICS_HOSTS.has(window.location.hostname);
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
  record: Record<string, unknown>
): Record<string, unknown> {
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
    properties: event.properties ? sanitizeReferrers(event.properties) : {},
    ...(event.$set ? { $set: sanitizeReferrers(event.$set) } : {}),
    ...(event.$set_once
      ? { $set_once: sanitizeReferrers(event.$set_once) }
      : {}),
  };
}

let posthogInitStarted = false;
let lastTrackedPathname = "";

export function syncPageAnalytics(pathname: string, status: number): void {
  setCurrentPageStatus(status);
  const ph = posthogInstance;
  if (!ph) return;
  if (status >= 400) {
    lastTrackedPathname = "";
    ph.stopSessionRecording();
    return;
  }
  if (!isPostHogEnabled() || ph.has_opted_out_capturing()) return;
  ph.startSessionRecording();
  if (pathname !== lastTrackedPathname) {
    lastTrackedPathname = pathname;
    ph.capture("$pageview");
  }
}

export async function initPostHogAnalytics(options: {
  readonly key: string;
  readonly dev?: boolean;
  readonly pathname: string;
  readonly status: number;
}): Promise<void> {
  if (!browser()) return;
  setCurrentPageStatus(options.status);
  if (posthogInitStarted || !options.key || options.status >= 400) return;
  if (!isPostHogEnabled()) return;
  posthogInitStarted = true;
  const { redactReplayNetworkRequest } = await import("./replay-network");
  const posthogModule = await import("posthog-js");
  const ph = posthogModule.default;
  if (!posthogInstance) {
    ph.init(options.key, {
      api_host: "/_m",
      ui_host: "https://us.posthog.com",
      defaults: "2025-05-24",
      capture_pageview: false,
      capture_pageleave: true,
      autocapture: { capture_copied_text: false },
      mask_all_text: true,
      mask_all_element_attributes: true,
      disable_capture_url_hashes: true,
      property_denylist: ["title", "$title"],
      save_referrer: true,
      before_send: sanitizePostHogEvent,
      mask_personal_data_properties: true,
      custom_personal_data_properties: [
        "code",
        "token",
        "token_hash",
        "access_token",
        "refresh_token",
        "email",
        "password",
        "error_description",
        "redirect",
        "next",
        "callbackURL",
        "redirect_uri",
        "state",
        "q",
        "url",
      ],
      respect_dnt: true,
      disable_surveys: true,
      session_recording: {
        maskAllInputs: true,
        maskInputOptions: { password: true },
        maskTextSelector: "",
        maskAllElementAttributes: false,
        recordHeaders: false,
        recordBody: false,
        maskCapturedNetworkRequestFn: redactReplayNetworkRequest,
      },
      loaded: (client) => {
        (window as unknown as Record<string, unknown>).posthog = client;
        if (options.dev) client.opt_out_capturing();
      },
    });
    posthogInstance = ph;
    syncPageAnalytics(options.pathname, options.status);
  }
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
          locale: readBrowserLocale(),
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
  if (kind === "source") {
    track("event:link_clicked", {
      event_id: eventId,
      link_type: "source",
      surface,
    });
    return;
  }
  track("agenda:card_clicked", { event_id: eventId, surface, link_kind: kind });
}
