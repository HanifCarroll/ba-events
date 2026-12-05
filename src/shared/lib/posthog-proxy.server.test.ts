import { describe, expect, it } from "vitest"
import {
  isRetiredBloggerPath,
  proxyPosthogRequest,
  resolvePosthogUpstream,
} from "./posthog-proxy.server.ts"

describe("posthog proxy and retired Blogger paths", () => {
  it("routes static and ingestion paths and rejects unrelated paths", () => {
    expect(resolvePosthogUpstream("/_m/static/array.js")).toBe(
      "https://us-assets.i.posthog.com/static/array.js",
    )
    expect(resolvePosthogUpstream("/_m/e/", "?ip=1")).toBe("https://us.i.posthog.com/e/?ip=1")
    expect(resolvePosthogUpstream("/agenda/hoy")).toBeNull()
  })

  it("strips cookies and authorization before forwarding upstream", async () => {
    const captured: { headers?: Headers } = {}
    const req = new Request("https://baeventos.com/_m/e/?v=1", {
      method: "POST",
      headers: {
        cookie: "session=secret",
        authorization: "Bearer secret",
        "cf-connecting-ip": "203.0.113.8",
      },
      body: "{}",
    })
    const res = await proxyPosthogRequest(req, async (_url, init) => {
      captured.headers = new Headers(init?.headers)
      return new Response("ok", { status: 200, headers: { "set-cookie": "x=1" } })
    })
    expect(res.status).toBe(200)
    expect(res.headers.get("set-cookie")).toBeNull()
    expect(captured.headers?.get("cookie")).toBeNull()
    expect(captured.headers?.get("authorization")).toBeNull()
    expect(captured.headers?.get("x-forwarded-for")).toBe("203.0.113.8")
  })

  it("matches retired Blogger paths without matching current routes", () => {
    expect(isRetiredBloggerPath("/2015/03/old-post.html")).toBe(true)
    expect(isRetiredBloggerPath("/feeds/posts/default")).toBe(true)
    expect(isRetiredBloggerPath("/p/convites.html")).toBe(true)
    expect(isRetiredBloggerPath("/agenda/hoy")).toBe(false)
    expect(isRetiredBloggerPath("/privacy")).toBe(false)
    expect(isRetiredBloggerPath("/events/2026-id")).toBe(false)
  })
})
