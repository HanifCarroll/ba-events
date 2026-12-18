import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";

import { EMPTY_FACETS } from "#shared/lib/search-facets.ts";
import type { EventWithVenue } from "#shared/lib/types.ts";

import { createWorkerHandler, type McpWorkerEnv } from "./index.ts";
import {
  FeedbackUnavailableError,
  publicSearchInputSchema,
  toPublicEvent,
} from "./public.ts";

const EVENT_ID = "11111111-1111-4111-8111-111111111111";

const event: EventWithVenue = {
  id: EVENT_ID,
  name: "Public show",
  description_es: "Full Spanish description",
  description_en: null,
  description_display_es: "Full Spanish description",
  description_display_en: null,
  description_summary_es: "Un show",
  description_summary_en: null,
  starts_at: "2026-08-27T20:00:00Z",
  ends_at: null,
  is_all_day: false,
  time_tba: false,
  venue_id: "22222222-2222-4222-8222-222222222222",
  categories: ["music"],
  price: 100,
  is_free: false,
  min_age: null,
  image_url: null,
  link: "https://source.test/event",
  ticket_url: "https://tickets.test/event",
  source: "internal-source",
  external_id: "secret-external-id",
  status: "scheduled",
  location_hidden: false,
  location_tba: false,
  description_unavailable: false,
  enrichment_status: "completed",
  enrichment_error: null,
  enriched_at: null,
  facets: EMPTY_FACETS,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  venue_name: "Club",
  venue_neighborhood: "Palermo",
  venue_address: "Secret 123",
  embedding: [1],
};

const ctx = {} as Parameters<ReturnType<typeof createWorkerHandler>>[2];

function env(outcome: { success: boolean } = { success: true }): McpWorkerEnv {
  return { MCP_RATE_LIMIT: { limit: vi.fn(async () => outcome) } };
}

function rpcRequest(
  method: string,
  params: object,
  id = 1,
  origin = "https://chatgpt.com",
  source?: string
) {
  return new Request("https://mcp.test/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      origin,
      ...(source ? { "X-BA-Eventos-Source": source } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

async function rpc(
  handler: ReturnType<typeof createWorkerHandler>,
  method: string,
  params: object,
  requestEnv: McpWorkerEnv = env()
) {
  const response = await handler(rpcRequest(method, params), requestEnv, ctx);
  const text = await response.text();
  const payload = text.startsWith("event:")
    ? text
        .split("\n")
        .find((line) => line.startsWith("data: "))
        ?.slice(6)
    : text;
  if (!payload) throw new Error("Missing JSON-RPC response");
  return { response, body: JSON.parse(payload) as Record<string, unknown> };
}

describe("public MCP boundary", () => {
  for (const tool of ["search_events", "get_event"] as const) {
    it(`${tool} cancels its reader and excludes late results when the HTTP caller stops`, async () => {
      const controller = new AbortController();
      let received: AbortSignal | undefined;
      let started!: () => void, release!: () => void;
      const began = new Promise<void>((resolve) => {
        started = resolve;
      });
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      const read = async (signal?: AbortSignal) => {
        received = signal;
        started();
        await pending;
      };
      const handler = createWorkerHandler({
        search: async (_input, signal) => {
          await read(signal);
          return { success: true, events: [event] };
        },
        get: async (_id, signal) => {
          await read(signal);
          return event;
        },
      });
      const request = new Request(
        rpcRequest("tools/call", {
          name: tool,
          arguments:
            tool === "get_event" ? { eventId: EVENT_ID } : { query: "music" },
        }),
        { signal: controller.signal }
      );
      const running = handler(request, env(), ctx);
      await began;
      controller.abort(new Error("Caller stopped"));
      release();
      const response = await running;
      expect(received?.aborted).toBe(true);
      expect(await response.text()).not.toContain("Public show");
    });

    it(`${tool} aborts its owned read at the deadline without retrying`, async () => {
      let received: AbortSignal | undefined,
        calls = 0;
      const read = (signal?: AbortSignal) => {
        received = signal;
        calls++;
        return new Promise<never>(() => {});
      };
      const handler = createWorkerHandler({
        toolTimeoutMs: 5,
        search: async (_input, signal) => read(signal),
        get: async (_id, signal) => read(signal),
      });
      const { body } = await rpc(handler, "tools/call", {
        name: tool,
        arguments:
          tool === "get_event" ? { eventId: EVENT_ID } : { query: "music" },
      });
      expect(received?.aborted).toBe(true);
      expect(calls).toBe(1);
      expect((body.result as { isError: boolean }).isError).toBe(true);
    });
  }

  it("lists all three public tools including send_feedback", async () => {
    const handler = createWorkerHandler();
    const { response, body } = await rpc(handler, "tools/list", {});
    const result = body.result as { tools: Array<{ name: string }> };

    expect(response.status).toBe(200);
    expect(result.tools.map((tool) => tool.name)).toEqual([
      "search_events",
      "get_event",
      "send_feedback",
    ]);
  });

  it("calls search_events through the protocol, returns whitelisted fields and nextActions", async () => {
    const search = vi.fn(async () => ({ success: true, events: [event] }));
    const handler = createWorkerHandler({ search });
    const { response, body } = await rpc(handler, "tools/call", {
      name: "search_events",
      arguments: { query: "music", limit: 1 },
    });
    const result = body.result as {
      structuredContent: {
        events: Array<Record<string, unknown>>;
        nextActions?: Array<{ tool: string; label: string }>;
      };
    };

    expect(response.status).toBe(200);
    expect(search).toHaveBeenCalledOnce();
    expect(result.structuredContent.events[0]).toEqual(
      expect.objectContaining({ id: EVENT_ID, name: "Public show" })
    );
    expect(result.structuredContent.nextActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tool: "get_event" }),
        expect.objectContaining({ tool: "send_feedback" }),
      ])
    );
    expect(JSON.stringify(result)).not.toContain("embedding");
    expect(JSON.stringify(result)).not.toContain("external_id");
    expect(JSON.stringify(result)).not.toContain("enrichment");
  });

  it("Law 3: separates genuine not_found from timeout and backend failure on get_event", async () => {
    const notFoundHandler = createWorkerHandler({
      get: async () => null,
    });
    const notFoundRes = await rpc(notFoundHandler, "tools/call", {
      name: "get_event",
      arguments: { eventId: EVENT_ID },
    });
    const notFoundResult = notFoundRes.body.result as {
      isError: boolean;
      structuredContent: { error: string; errorCode: string };
    };
    expect(notFoundResult.isError).toBe(true);
    expect(notFoundResult.structuredContent.errorCode).toBe("not_found");
    expect(notFoundResult.structuredContent.error).toContain("not found");

    const timeoutHandler = createWorkerHandler({
      toolTimeoutMs: 5,
      get: async () => new Promise<never>(() => {}),
    });
    const timeoutRes = await rpc(timeoutHandler, "tools/call", {
      name: "get_event",
      arguments: { eventId: EVENT_ID },
    });
    const timeoutResult = timeoutRes.body.result as {
      isError: boolean;
      structuredContent: { error: string; errorCode: string };
    };
    expect(timeoutResult.isError).toBe(true);
    expect(timeoutResult.structuredContent.errorCode).toBe("timeout");
    expect(timeoutResult.structuredContent.error.toLowerCase()).not.toContain(
      "not found"
    );

    const unavailableHandler = createWorkerHandler({
      get: async () => {
        throw new Error("D1 connection reset");
      },
    });
    const unavailableRes = await rpc(unavailableHandler, "tools/call", {
      name: "get_event",
      arguments: { eventId: EVENT_ID },
    });
    const unavailableResult = unavailableRes.body.result as {
      isError: boolean;
      structuredContent: { error: string; errorCode: string };
    };
    expect(unavailableResult.isError).toBe(true);
    expect(unavailableResult.structuredContent.errorCode).toBe("unavailable");
    expect(
      unavailableResult.structuredContent.error.toLowerCase()
    ).not.toContain("not found");
  });

  it("Law 3: distinguishes valid empty search from timeout and backend unavailability", async () => {
    const emptyHandler = createWorkerHandler({
      search: async () => ({ success: true, events: [] }),
    });
    const emptyRes = await rpc(emptyHandler, "tools/call", {
      name: "search_events",
      arguments: { query: "obscure" },
    });
    const emptyResult = emptyRes.body.result as {
      isError?: boolean;
      structuredContent: {
        count: number;
        errorCode?: string;
        nextActions?: Array<{ tool: string }>;
      };
    };
    expect(emptyResult.isError).toBeUndefined();
    expect(emptyResult.structuredContent.count).toBe(0);
    expect(emptyResult.structuredContent.errorCode).toBeUndefined();
    expect(emptyResult.structuredContent.nextActions?.length).toBeGreaterThan(
      0
    );

    const failedHandler = createWorkerHandler({
      search: async () => {
        throw new Error("Vectorize unavailable");
      },
    });
    const failedRes = await rpc(failedHandler, "tools/call", {
      name: "search_events",
      arguments: { query: "music" },
    });
    const failedResult = failedRes.body.result as {
      isError: boolean;
      structuredContent: { errorCode: string };
    };
    expect(failedResult.isError).toBe(true);
    expect(failedResult.structuredContent.errorCode).toBe("unavailable");
  });

  it("records agent feedback via send_feedback and handles read-only failures cleanly", async () => {
    const submitFeedback = vi.fn(async () => ({ id: "fb-1" }));
    const handler = createWorkerHandler({ submitFeedback });
    const okRes = await rpc(handler, "tools/call", {
      name: "send_feedback",
      arguments: {
        message: "Concert start time changed to 22:00",
        category: "wrong_info",
        eventId: EVENT_ID,
        client: "claude-desktop",
      },
    });
    const okResult = okRes.body.result as {
      isError?: boolean;
      structuredContent: { ok: boolean; id: string };
    };
    expect(okResult.isError).toBeUndefined();
    expect(okResult.structuredContent.ok).toBe(true);
    expect(okResult.structuredContent.id).toBe("fb-1");
    expect(submitFeedback).toHaveBeenCalledOnce();

    const readOnlyHandler = createWorkerHandler({
      submitFeedback: async () => {
        throw new FeedbackUnavailableError({ reason: "read_only" });
      },
    });
    const readOnlyRes = await rpc(readOnlyHandler, "tools/call", {
      name: "send_feedback",
      arguments: { message: "Missing show" },
    });
    const readOnlyResult = readOnlyRes.body.result as {
      isError: boolean;
      structuredContent: { ok: boolean; errorCode: string; error: string };
    };
    expect(readOnlyResult.isError).toBe(true);
    expect(readOnlyResult.structuredContent.ok).toBe(false);
    expect(readOnlyResult.structuredContent.errorCode).toBe("unavailable");
    expect(readOnlyResult.structuredContent.error).toContain("read-only");
  });

  it("rejects invalid search input before execution", async () => {
    const search = vi.fn(async () => ({ success: true, events: [] }));
    const handler = createWorkerHandler({ search });
    const { body } = await rpc(handler, "tools/call", {
      name: "search_events",
      arguments: { venueIds: ["secret"], limit: 6 },
    });

    expect(search).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).toMatch(/invalid/i);
  });

  it("preserves a model-readable note for an unknown venue", async () => {
    const handler = createWorkerHandler({
      search: async () => ({
        success: true,
        events: [],
        note: "unknown venue: Missing Club",
      }),
    });
    const { body } = await rpc(handler, "tools/call", {
      name: "search_events",
      arguments: { venueName: "Missing Club" },
    });
    const result = body.result as { structuredContent: { note: string } };

    expect(result.structuredContent.note).toBe("unknown venue: Missing Club");
  });

  it("returns a protocol error for an unknown tool", async () => {
    const handler = createWorkerHandler();
    const { body } = await rpc(handler, "tools/call", {
      name: "missing_tool",
      arguments: {},
    });
    expect(JSON.stringify(body)).toMatch(/not found/i);
  });

  it("redacts hidden and TBA locations and rejects non-displayable details", async () => {
    expect(toPublicEvent({ ...event, location_hidden: true }).venue).toEqual({
      name: null,
      neighborhood: null,
    });
    expect(toPublicEvent({ ...event, location_tba: true }).venue).toEqual({
      name: null,
      neighborhood: null,
    });
    expect(toPublicEvent(event).venue).toEqual({
      name: "Club",
      neighborhood: "Palermo",
      address: "Secret 123",
    });

    const handler = createWorkerHandler({
      get: async () => ({ ...event, status: "canceled" }),
    });
    const { body } = await rpc(handler, "tools/call", {
      name: "get_event",
      arguments: { eventId: EVENT_ID },
    });
    const result = body.result as {
      isError: boolean;
      structuredContent: { error: string };
    };

    expect(result.isError).toBe(true);
    expect(result.structuredContent.error).toContain("not publicly available");
  });

  it("rejects disallowed browser origins", async () => {
    const handler = createWorkerHandler();
    const response = await handler(
      rpcRequest("tools/list", {}, 1, "https://evil.example"),
      env(),
      ctx
    );
    expect(response.status).toBe(403);
  });

  it("rate limits and fails closed before MCP handling", async () => {
    const handler = createWorkerHandler();
    const request = () =>
      rpcRequest("tools/call", { name: "missing_tool", arguments: {} });
    const limited = await handler(request(), env({ success: false }), ctx);
    const unavailable = await handler(
      request(),
      {
        MCP_RATE_LIMIT: {
          limit: vi.fn(async () => {
            throw new Error("down");
          }),
        },
      },
      ctx
    );

    expect(limited.status).toBe(429);
    expect(unavailable.status).toBe(429);
  });

  it("does not spend tool quota on protocol discovery", async () => {
    const limiter = vi.fn(async () => ({ success: true }));
    const handler = createWorkerHandler();

    await handler(
      rpcRequest("tools/list", {}),
      { MCP_RATE_LIMIT: { limit: limiter } },
      ctx
    );

    expect(limiter).not.toHaveBeenCalled();
  });

  it("marks only explicitly tagged calls as dogfood", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const handler = createWorkerHandler({
      search: async () => ({ success: true, events: [] }),
    });

    const tagged = await handler(
      rpcRequest(
        "tools/call",
        { name: "search_events", arguments: {} },
        1,
        "https://chatgpt.com",
        "dogfood"
      ),
      env(),
      ctx
    );
    await tagged.text();
    const untagged = await handler(
      rpcRequest("tools/call", { name: "search_events", arguments: {} }),
      env(),
      ctx
    );
    await untagged.text();

    const calls = log.mock.calls
      .map(
        ([entry]) =>
          JSON.parse(String(entry)) as { event?: string; audience?: string }
      )
      .filter((entry) => entry.event === "mcp_tool_call");
    expect(calls.map((entry) => entry.audience)).toEqual([
      "dogfood",
      "external",
    ]);
    log.mockRestore();
  });

  it("keeps the public search schema bounded", () => {
    expect(
      Schema.decodeExit(publicSearchInputSchema)({
        categories: ["music"],
        neighborhoods: ["Palermo"],
        limit: 5,
      })._tag
    ).toBe("Success");
    expect(
      Schema.decodeUnknownExit(publicSearchInputSchema)({
        categories: ["unknown"],
      })._tag
    ).toBe("Failure");
    expect(
      Schema.decodeExit(publicSearchInputSchema)({
        dateFrom: "2026-08-28",
        dateTo: "2026-08-27",
      })._tag
    ).toBe("Failure");
  });
});
