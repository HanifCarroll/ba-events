export function buildCloudflareBeaconConfig(
  token: string | undefined
): string | null {
  const trimmed = token?.trim();
  if (!trimmed) return null;
  return JSON.stringify({ token: trimmed });
}

export function renderCloudflareBeaconTag(token: string | undefined): string {
  const config = buildCloudflareBeaconConfig(token);
  if (!config) return "";
  const escaped = config
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return (
    `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon="${escaped}"><` +
    "/script>"
  );
}
