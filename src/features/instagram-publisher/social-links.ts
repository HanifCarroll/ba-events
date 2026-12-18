import { SITE_ORIGIN } from "#shared/domain/links.ts";

type SocialPlacement = "threads" | "cover" | "event" | "closing";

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
