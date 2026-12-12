import { describe, expect, it } from "vitest";

import {
  isRetiredBloggerPath,
  proxyPosthogRequest,
  resolvePosthogUpstream,
} from "./posthog-proxy.server";

describe("posthog-proxy.server", () => {
  it("routes /_m/static/* to us-assets and other /_m/* paths to us.i.posthog.com", () => {
    expect(resolvePosthogUpstream("/_m/static/array.js")).toBe(
      "https://us-assets.i.posthog.com/static/array.js"
    );
    expect(resolvePosthogUpstream("/_m/e/", "?v=1")).toBe(
      "https://us.i.posthog.com/e/?v=1"
    );
    expect(resolvePosthogUpstream("/api/health")).toBeNull();
  });

  it("strips Cookie, Authorization, Origin, Referer, and upstream Set-Cookie headers, and rejects unsupported methods", async () => {
    const captured: { url?: string; headers?: Headers } = {};
    const res = await proxyPosthogRequest(
      new Request("https://baeventos.com/_m/e/?ip=1", {
        method: "POST",
        headers: {
          cookie: "session=secret",
          authorization: "Bearer secret",
          origin: "https://evil.example",
          referer: "https://baeventos.com/chat/123?q=private-query",
          "cf-connecting-ip": "203.0.113.4",
          "content-type": "application/json",
        },
        body: JSON.stringify({ event: "$pageview" }),
      }),
      async (url, init) => {
        captured.url = String(url);
        captured.headers = new Headers(init?.headers);
        return new Response("ok", {
          status: 200,
          headers: { "set-cookie": "ph_cookie=1" },
        });
      }
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(captured.url).toBe("https://us.i.posthog.com/e/?ip=1");
    expect(captured.headers?.get("cookie")).toBeNull();
    expect(captured.headers?.get("authorization")).toBeNull();
    expect(captured.headers?.get("origin")).toBeNull();
    expect(captured.headers?.get("referer")).toBeNull();
    expect(captured.headers?.get("x-forwarded-for")).toBe("203.0.113.4");

    const rejected = await proxyPosthogRequest(
      new Request("https://baeventos.com/_m/e/", { method: "DELETE" })
    );
    expect(rejected.status).toBe(405);
  });

  it("identifies all four retired Blogger URL families without overmatching non-post year paths", () => {
    expect(isRetiredBloggerPath("/2015/03/some-old-post.html")).toBe(true);
    expect(isRetiredBloggerPath("/search/label/musica")).toBe(true);
    expect(isRetiredBloggerPath("/feeds/posts/default")).toBe(true);
    expect(isRetiredBloggerPath("/p/contacto.html")).toBe(true);
    expect(isRetiredBloggerPath("/2026/agenda")).toBe(false);
    expect(isRetiredBloggerPath("/2015/13/not-a-month.html")).toBe(false);
    expect(isRetiredBloggerPath("/agenda/hoy")).toBe(false);
    expect(isRetiredBloggerPath("/events/abc-123")).toBe(false);
  });
});
