import { SITE_ORIGIN } from "#shared/domain/links.ts";

import type { FormatKey } from "./formats.ts";

type SocialPlacement = "threads" | "cover" | "event" | "closing";

const DRAFT_FORMAT = /^(hoy|finde|gratis|reel)-\d{4}-\d{2}-\d{2}$/;

/** Match each publisher format to its dedicated BA Eventos agenda route. */
export function agendaPathForDraft(draftId: string): string {
  const match = DRAFT_FORMAT.exec(draftId);
  if (!match) return "/";
  const format = match[1] as FormatKey;
  switch (format) {
    case "hoy":
      return "/agenda/hoy";
    case "finde":
    case "reel":
      return "/agenda/fin-de-semana";
    case "gratis":
      return "/agenda/gratis";
  }
}

/** Tag a public publisher link without replacing the destination's own query parameters. */
export function socialLink(
  path: string,
  draftId: string,
  placement: SocialPlacement
): string {
  const url = new URL(path, SITE_ORIGIN);
  const threads = placement === "threads";
  url.searchParams.set("utm_source", threads ? "threads" : "instagram");
  url.searchParams.set("utm_medium", threads ? "social" : "story");
  url.searchParams.set("utm_campaign", draftId);
  if (!threads) url.searchParams.set("utm_content", placement);
  return url.href;
}
