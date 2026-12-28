import type { D1Database } from "@cloudflare/workers-types";
import { Html, type HtmlServer } from "@effect/ui/html";
import { Context, Effect, Layer, Logger, Schema } from "effect";
import { HttpRouter } from "effect/http";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { EVENT_STATUSES } from "#shared/domain/event-status.ts";

import { freshD1 } from "../../tests/support/d1.ts";
import server, { PagesLayer } from "./entry.server.ts";
import {
  BaEventosBackend,
  BaEventosServerRoutes,
} from "./server/BaEventosServerLive.ts";
import { BaEventosWorkerEnv } from "./worker-env.ts";

vi.mock("virtual:@effect/ui/document", () => ({
  document: (rendered: HtmlServer.Rendered<unknown>) =>
    `<html><head>${rendered.head}</head><body>${rendered.html}</body></html>`,
}));

vi.mock("./pages/StaticPages.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pages/StaticPages.ts")>()),
  PrivacyPage: Html.component({
    name: "BrokenPrivacyPage",
    props: Schema.Struct({ locale: Schema.Literals(["es", "en"]) }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: () => {
      throw new Error("Synthetic render failure");
    },
  }),
}));

const eventIdFor = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const eventCases = EVENT_STATUSES.map((status, index) => ({
  status,
  eventId: eventIdFor(index),
}));
const id = eventIdFor(EVENT_STATUSES.indexOf("scheduled"));
const missingId = "00000000-0000-4000-8000-000000000019";
const eventResponses = {
  scheduled: { httpStatus: 200 },
  past: { httpStatus: 200 },
  canceled: { httpStatus: 200, schemaStatus: "EventCancelled" },
  postponed: { httpStatus: 200, schemaStatus: "EventPostponed" },
  pending_review: { httpStatus: 404 },
} satisfies Record<
  (typeof EVENT_STATUSES)[number],
  { httpStatus: number; schemaStatus?: string }
>;
const paths = (eventId: string) =>
  [
    `/events/${eventId}`,
    `/api/events/${eventId}`,
    `/api/discovery/event/${eventId}`,
  ] as const;
const getAllDetails = (eventId: string) => {
  const [page, api, discovery] = paths(eventId);
  return Promise.all([
    getWithD1(page, fixture.db),
    getWithD1(api, fixture.db),
    getWithD1(discovery, fixture.db),
  ]);
};
const origin = "https://baeventos.com";
const makeRequest = (path: string, locale = "es") =>
  new Request(new URL(path, origin), {
    headers: { "accept-language": locale },
  });
const readFailureLogs: string[] = [];
const captureLogs = Logger.layer([
  Logger.make(({ message }) => {
    if (Array.isArray(message) && message[0] === "Public event read failed") {
      readFailureLogs.push(JSON.stringify(message));
    }
  }),
]);
const live = HttpRouter.toWebHandler(
  server.pipe(Layer.provideMerge(captureLogs)),
  {
    disableLogger: true,
  }
);
let fixture: Awaited<ReturnType<typeof freshD1>>;

beforeAll(async () => {
  fixture = await freshD1();
  await fixture.db.batch(
    eventCases.map(({ status, eventId }) =>
      fixture.db
        .prepare(`INSERT INTO events (id, name, source, starts_at, status, scope)
          VALUES (?, 'Fixture Recital', 'luma', '2027-01-08T23:00:00.000Z', ?, 'in')`)
        .bind(eventId, status)
    )
  );
}, 60_000);
afterAll(async () => {
  await live.dispose();
  await fixture?.dispose();
});
beforeEach(() => {
  readFailureLogs.length = 0;
});

function failingD1(error: unknown) {
  return {
    prepare: () => {
      throw error;
    },
    batch: () => {
      throw new Error("Unexpected fixture write");
    },
  } as unknown as D1Database;
}

function getWithD1(path: string, DB?: D1Database) {
  return live.handler(
    makeRequest(path),
    Context.make(BaEventosWorkerEnv, DB ? { DB } : {})
  );
}

async function expectUnavailable(
  response: Response,
  isPage: boolean,
  locale = "es"
) {
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("retry-after")).toBe("30");
  if (isPage) {
    const html = await response.text();
    expect(html).toContain(
      locale === "en"
        ? "Try again in a moment."
        : "Probá de nuevo en un momento."
    );
    expect(html).not.toMatch(
      /noindex|No encontramos ese evento|Event not found/
    );
  } else {
    expect(await response.json()).toMatchObject({
      error: "Event temporarily unavailable",
    });
  }
}

describe("public event read responses", () => {
  it.each(eventCases)(
    "handles $status on all three detail routes",
    async ({ status, eventId }) => {
      const expected = eventResponses[status];
      const [page, api, discovery] = await getAllDetails(eventId);
      expect([page.status, api.status, discovery.status]).toEqual([
        expected.httpStatus,
        expected.httpStatus,
        expected.httpStatus,
      ]);
      const html = await page.text();
      if (expected.httpStatus === 404) {
        expect(html).toContain("No encontramos ese evento.");
      } else {
        expect(html).toContain("Fixture Recital");
      }
      if ("schemaStatus" in expected) {
        const jsonLd = Array.from(
          html.matchAll(
            /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g
          ),
          ([, json]) => JSON.parse(json ?? "null")
        );
        expect(jsonLd).toContainEqual(
          expect.objectContaining({
            eventStatus: `https://schema.org/${expected.schemaStatus}`,
          })
        );
      }
    }
  );

  it("returns 404 for a missing event on all three detail routes", async () => {
    const responses = await getAllDetails(missingId);
    expect(responses.map((r) => r.status)).toEqual([404, 404, 404]);
    expect(await responses[0].text()).toContain("No encontramos ese evento.");
  });

  it("isolates overlapping healthy, failed, and unbound reads and logs each failure once", async () => {
    const broken = failingD1(
      new Error(
        "D1_ERROR: private fixture value\n    at private second fixture value"
      )
    );
    await Promise.all(
      paths(id).map(async (path, index) => {
        const [healthy, failed, unbound] = await Promise.all([
          getWithD1(path, fixture.db),
          getWithD1(path, broken),
          getWithD1(path),
        ]);
        expect(healthy.status).toBe(200);
        expect(await healthy.text()).toContain("Fixture Recital");
        await expectUnavailable(failed, index === 0);
        await expectUnavailable(unbound, index === 0);
      })
    );
    expect(readFailureLogs).toHaveLength(6);
    expect(
      readFailureLogs.filter((log) => log.includes("unrecognized"))
    ).toHaveLength(3);
    expect(
      readFailureLogs.filter((log) => log.includes("missing_binding"))
    ).toHaveLength(3);
    expect(readFailureLogs.join("\n")).not.toContain("private fixture value");
    expect(readFailureLogs.join("\n")).not.toContain(
      "private second fixture value"
    );
  });

  it.each([
    [
      "overloaded",
      new Error("D1_ERROR: D1 DB is overloaded. Requests queued for too long."),
    ],
    ["connection_lost", new Error("D1_ERROR: Network connection lost.")],
    [
      "storage_reset",
      new Error(
        "D1_ERROR: Internal error in D1 DB storage caused object to be reset."
      ),
    ],
    [
      "cross_request_io",
      new Error(
        "Cannot perform I/O on behalf of a different request. I/O objects cannot be reused."
      ),
    ],
    [
      "timeout",
      new Error(
        "D1_ERROR: D1 DB storage operation exceeded timeout which caused object to be reset."
      ),
    ],
    [
      "connection_lost",
      new Error("D1_ERROR", { cause: new Error("Network connection lost.") }),
    ],
    ["non_error", "private thrown fixture value"],
  ])("logs %s for a failed D1 read", async (reason, error) => {
    const response = await getWithD1(`/api/events/${id}`, failingD1(error));
    await expectUnavailable(response, false);
    expect(readFailureLogs).toHaveLength(1);
    expect(readFailureLogs[0]).toContain(`\\"reason\\":\\"${reason}\\"`);
    expect(readFailureLogs[0]).not.toContain("private thrown fixture value");
  });

  it("stops at a cycle or the depth limit in the error cause chain", async () => {
    const cyclic = new Error("Outer error");
    cyclic.cause = cyclic;
    let deep = new Error("Network connection lost.");
    for (let i = 0; i < 20; i++) deep = new Error("Wrapper", { cause: deep });
    for (const error of [cyclic, deep]) {
      const response = await getWithD1(`/api/events/${id}`, failingD1(error));
      await expectUnavailable(response, false);
    }
    expect(readFailureLogs).toHaveLength(2);
    expect(readFailureLogs[0]).toContain("cause_cycle");
    expect(readFailureLogs[1]).toContain("cause_depth_limit");
    expect(readFailureLogs[1]).not.toContain("connection_lost");
  });

  it.each(["defect", "timeout"] as const)(
    "returns 503 for a read %s on every surface",
    async (kind) => {
      const read = () =>
        kind === "defect"
          ? Effect.die(new Error("Synthetic defect"))
          : Effect.never;
      const app = HttpRouter.toWebHandler(
        Layer.merge(PagesLayer, BaEventosServerRoutes).pipe(
          Layer.provide(
            BaEventosBackend.testLayer({
              getEventById: read,
              getFullEventDetail: read,
            })
          ),
          Layer.provideMerge(captureLogs)
        ),
        { disableLogger: true }
      );
      try {
        await Promise.all(
          paths(id).map(async (path, index) => {
            await expectUnavailable(
              await app.handler(makeRequest(path, "en")),
              index === 0,
              "en"
            );
          })
        );
        expect(readFailureLogs).toHaveLength(3);
        expect(
          readFailureLogs.every((log) =>
            log.includes(
              `\\"reason\\":\\"${kind === "timeout" ? "timeout" : "unrecognized"}\\"`
            )
          )
        ).toBe(true);
      } finally {
        await app.dispose();
      }
    }
  );

  it("returns 503 for a non-event render failure and keeps unknown routes at 404", async () => {
    await expectUnavailable(await getWithD1("/privacy"), true);
    expect((await getWithD1("/this-url-does-not-exist")).status).toBe(404);
  });
});
