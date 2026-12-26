/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/http server security boundary (see docs/effect-4.md) */
import { readOnlyResponse } from "#shared/lib/db/read-only.ts";
import { isRetiredBloggerPath } from "#shared/lib/posthog-proxy.server.ts";

/**
 * Strict CSP without `script-src unsafe-inline`.
 * `<script type="application/json" id="state">` and `application/ld+json`
 * emitted by `HtmlServer.document` / `HtmlHead.jsonLd` are non-executable
 * JSON data blocks, so browsers permit them under `script-src self`.
 */
export const EFFECT_UI_CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: https:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "media-src 'self' https:",
  "connect-src 'self' https:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export const SECURITY_HEADERS_RECORD: Readonly<Record<string, string>> = {
  "content-security-policy": EFFECT_UI_CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
};

const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["content-security-policy", EFFECT_UI_CSP],
  ["x-content-type-options", "nosniff"],
  ["referrer-policy", "strict-origin-when-cross-origin"],
  ["x-frame-options", "DENY"],
];

export interface SecurityCheckOptions {
  readonly env?: unknown;
  readonly signedIn?: boolean | undefined;
  readonly canonicalHost?: string | undefined;
  readonly skipCsrf?: boolean | undefined;
}

/**
 * Same-origin CSRF verification for state-changing API and RPC requests.
 * Rejects `Sec-Fetch-Site: cross-site` or mismatched `Origin`/`Referer` origins.
 */
export function verifySameOriginRequest(
  request: Request,
  allowedOrigins: ReadonlySet<string>
): Response | null {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) return null;

  const url = new URL(request.url);
  // Better Auth manages its own CSRF / OAuth state callbacks on /api/auth/*.
  if (url.pathname.startsWith("/api/auth/")) return null;
  // Internal service-binding chat execution authenticates with delivery secret headers.
  if (url.pathname === "/api/chat/execute") return null;
  // Newsletter webhook verifies Svix HMAC signatures; publish authenticates with a bearer token.
  if (
    url.pathname === "/api/newsletter/webhook" ||
    url.pathname === "/api/newsletter/publish"
  ) {
    return null;
  }

  const secFetchSite = request.headers
    .get("sec-fetch-site")
    ?.trim()
    .toLowerCase();
  if (secFetchSite === "cross-site") {
    return Response.json(
      { error: "Cross-site mutation rejected" },
      { status: 403, headers: { "cache-control": "no-store" } }
    );
  }

  const originHeader = request.headers.get("origin")?.trim();
  const refererHeader = request.headers.get("referer")?.trim();
  const candidateOrigin =
    originHeader || (refererHeader ? safeOrigin(refererHeader) : null);

  if (!candidateOrigin) {
    if (originHeader === "null") {
      return Response.json(
        { error: "Untrusted origin" },
        { status: 403, headers: { "cache-control": "no-store" } }
      );
    }
    return null;
  }

  if (candidateOrigin === "null" || !allowedOrigins.has(candidateOrigin)) {
    return Response.json(
      { error: "Cross-origin mutation rejected" },
      { status: 403, headers: { "cache-control": "no-store" } }
    );
  }

  return null;
}

function safeOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function allowedRequestOrigins(
  request: Request,
  canonicalHost?: string
): Set<string> {
  const url = new URL(request.url);
  const origins = new Set<string>([url.origin]);
  if (canonicalHost) {
    const trimmed = canonicalHost.trim();
    if (trimmed) {
      const origin = trimmed.includes("://")
        ? safeOrigin(trimmed)
        : `https://${trimmed}`;
      if (origin) origins.add(origin);
    }
  }
  return origins;
}

export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of SECURITY_HEADERS) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function checkRequestSecurity(
  request: Request,
  options: SecurityCheckOptions = {}
): Response | null {
  const url = new URL(request.url);
  const canonical = options.canonicalHost?.trim();
  if (
    canonical &&
    (url.hostname !== canonical || url.protocol !== "https:") &&
    !url.hostname.endsWith(".workers.dev") &&
    !url.hostname.endsWith(".localhost") &&
    url.hostname !== "localhost" &&
    url.hostname !== "127.0.0.1" &&
    !url.pathname.startsWith("/.well-known/") &&
    url.pathname !== "/api/chat/execute"
  ) {
    const redirectUrl = new URL(url.toString());
    redirectUrl.hostname = canonical;
    redirectUrl.protocol = "https:";
    const method = request.method.toUpperCase();
    const status = method === "GET" || method === "HEAD" ? 301 : 308;
    return withSecurityHeaders(
      Response.redirect(redirectUrl.toString(), status)
    );
  }

  if (isRetiredBloggerPath(url.pathname)) {
    return withSecurityHeaders(
      new Response("Gone", {
        status: 410,
        headers: { "cache-control": "public, max-age=86400" },
      })
    );
  }

  if (!options.skipCsrf) {
    const csrfBlocked = verifySameOriginRequest(
      request,
      allowedRequestOrigins(request, canonical)
    );
    if (csrfBlocked) return withSecurityHeaders(csrfBlocked);
  }

  const freezeBlocked = readOnlyResponse(
    options.env,
    request.method,
    url.pathname,
    Boolean(options.signedIn)
  );
  if (freezeBlocked) return withSecurityHeaders(freezeBlocked);

  return null;
}
