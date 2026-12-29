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
      throw new TypeError("private render message");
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
const malformedId = "00000000-0000-4000-8000-000000000020";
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
const renderFailureLogs: string[] = [];
const captureLogs = Logger.layer([
  Logger.make(({ message }) => {
    if (!Array.isArray(message)) return;
    if (message[0] === "Public event read failed") {
      readFailureLogs.push(JSON.stringify(message));
    } else if (message[0] === "Page render failed") {
      renderFailureLogs.push(JSON.stringify(message));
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
  renderFailureLogs.length = 0;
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
        ? "We couldn't load this page because of an issue on our side. Try reloading in a moment."
        : "No pudimos cargar esta página por un problema de nuestro lado. Probá recargar en un momento."
    );
    expect(html).not.toMatch(
      /noindex|No encontramos este evento|We couldn't find this event/
    );
  } else {
    expect(await response.json()).toMatchObject({
      error: "Event temporarily unavailable",
    });
  }
}

async function logFailedRead(error: unknown) {
  await expectUnavailable(
    await getWithD1(`/api/events/${id}`, failingD1(error)),
    false
  );
  expect(readFailureLogs).toHaveLength(1);
  const log = readFailureLogs[0] ?? "";
  expect(log).not.toMatch(/private/i);
  return log;
}

function loggedReadChain(log: string) {
  const [, { cause }] = JSON.parse(log);
  return JSON.parse(cause)[0].failure;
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
        expect(html).toContain("No encontramos este evento");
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
    expect(await responses[0].text()).toContain("No encontramos este evento");
  });

  it("isolates overlapping healthy, failed, and unbound reads and logs each failure once", async () => {
    const broken = failingD1(
      new Error(
        "D1_ERROR: private fixture value\n    at render (file:///app/private-second-fixture-value.ts:12:34)"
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
      "private-second-fixture-value"
    );
    expect(readFailureLogs.join("\n")).toContain("event-response.test.ts:");
  });

  it("retains allowlisted error codes for an unlisted D1 failure", async () => {
    const log = await logFailedRead(
      new Error("D1_ERROR: no such column: private_value: SQLITE_ERROR")
    );
    expect(loggedReadChain(log)).toEqual([
      expect.objectContaining({
        reason: "unrecognized",
        type: "Error",
        codes: ["D1_ERROR", "SQLITE_ERROR"],
      }),
    ]);
    expect(log).toContain("event-response.test.ts:");
  });

  it("reports the syntax error when stored performers JSON cannot be parsed", async () => {
    // Bypass the CHECK only in this synthetic D1 batch to simulate a corrupt row.
    await fixture.db.batch([
      fixture.db.prepare("PRAGMA ignore_check_constraints = ON"),
      fixture.db
        .prepare(`INSERT INTO events (id, name, source, starts_at, status, scope, performers)
        VALUES (?, 'Malformed Fixture', 'luma', '2027-01-08T23:00:00.000Z', 'scheduled', 'in', ?)`)
        .bind(malformedId, "private-performers-value"),
      fixture.db.prepare("PRAGMA ignore_check_constraints = OFF"),
    ]);
    await expectUnavailable(
      await getWithD1(`/api/events/${malformedId}`, fixture.db),
      false
    );
    expect(readFailureLogs).toHaveLength(1);
    const log = readFailureLogs[0] ?? "";
    expect(loggedReadChain(log)).toEqual([
      expect.objectContaining({ type: "SyntaxError", reason: "unrecognized" }),
    ]);
    expect(log).not.toContain("private-performers-value");
  });

  it("does not log a custom error name or a lookalike SQLite code", async () => {
    const error = new Error(
      "SQLITE_PRIVATE_COLUMN, SQLITE_BUSY, SQLITE_CONSTRAINT, SQLITE_BUSY, SQLITE_IOERR_READ, SQLITE_IOERR"
    );
    error.name = "PrivateErrorName";
    const log = await logFailedRead(error);
    expect(loggedReadChain(log)).toEqual([
      expect.objectContaining({
        type: "other",
        codes: ["SQLITE_BUSY", "SQLITE_CONSTRAINT", "SQLITE_IOERR_READ"],
      }),
    ]);
  });

  it("drops frames when the stack does not start with the exact error header", async () => {
    const error = new Error("private message");
    error.stack =
      "Different header\n    at render (file:///app/private-frame.ts:12:34)";
    const log = await logFailedRead(error);
    expect(loggedReadChain(log)).toEqual([
      { type: "Error", reason: "unrecognized" },
    ]);
  });

  it("logs at most six source locations, without function names or directories", async () => {
    const error = new Error("private message");
    error.stack = [
      "Error: private message",
      "    at eval (eval at wrapped (app.js:1:2), private-source:3:4)",
      ...Array.from(
        { length: 8 },
        (_, i) =>
          `    at privateFunction (file:///private-directory/worker.js:${i + 1}:2)`
      ),
    ].join("\n");
    const [entry] = loggedReadChain(await logFailedRead(error));
    expect(entry.frames).toEqual(
      Array.from({ length: 6 }, (_, i) => `worker.js:${i + 1}:2`)
    );
  });

  it("reads a DOMException message and a nested cause exposed by a prototype getter", async () => {
    const prototype = Object.create(Error.prototype, {
      cause: {
        get: () =>
          new DOMException(
            "Network connection lost. private DOM message",
            "NetworkError"
          ),
      },
    });
    const error = Object.setPrototypeOf(
      new Error("private wrapper message"),
      prototype
    );
    expect(loggedReadChain(await logFailedRead(error))).toMatchObject([
      { type: "Error", reason: "unrecognized" },
      { type: "DOMException", reason: "connection_lost" },
    ]);
  });

  it("logs and returns 503 when reading error properties throws", async () => {
    const error = new TypeError("private original message");
    const throws = () => {
      throw new Error("private accessor message");
    };
    Object.defineProperties(error, {
      message: { get: throws },
      cause: { get: throws },
    });
    expect(loggedReadChain(await logFailedRead(error))).toEqual([
      { type: "TypeError", reason: "unrecognized" },
    ]);
  });

  it.each<readonly [string, Error | string]>([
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
    ...(
      [
        ["invalid_statement", "No SQL statements detected."],
        [
          "account_storage_limit",
          "Your account has exceeded D1's maximum account storage limit, please contact Cloudflare to raise your limit",
        ],
        ["database_size_limit", "Exceeded maximum DB size."],
        [
          "daily_read_limit",
          "Your account has exceeded D1's free tier daily row read limit.",
        ],
        [
          "daily_write_limit",
          "Your account has exceeded D1's free tier daily row write limit.",
        ],
        [
          "remote_node_unavailable",
          "Cannot resolve D1 DB due to transient issue on remote node.",
        ],
        [
          "client_disconnected",
          "Can't read from request stream because client disconnected.",
        ],
        [
          "memory_limit_reset",
          "D1 DB's isolate exceeded its memory limit and was reset.",
        ],
        ["cpu_limit_reset", "D1 DB exceeded its CPU time limit and was reset."],
        [
          "response_size_limit",
          "D1 query result exceeded the maximum response size limit of 50 MB",
        ],
      ] as const
    ).map(
      ([reason, message]) =>
        [
          reason,
          new Error(`D1_ERROR: ${message} private provider detail`),
        ] as const
    ),
  ])("logs %s for a failed D1 read", async (reason, error) => {
    expect(await logFailedRead(error)).toContain(
      `\\"reason\\":\\"${reason}\\"`
    );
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
        if (kind === "timeout") {
          expect(
            readFailureLogs.every((log) =>
              log.includes(`\\"type\\":\\"TimeoutError\\"`)
            )
          ).toBe(true);
        }
      } finally {
        await app.dispose();
      }
    }
  );

  it("returns 503 for a non-event render failure and keeps unknown routes at 404", async () => {
    await expectUnavailable(await getWithD1("/privacy"), true);
    expect(renderFailureLogs).toHaveLength(1);
    const log = renderFailureLogs[0] ?? "";
    expect(log).toContain(`\\"type\\":\\"TypeError\\"`);
    expect(log).toContain("event-response.test.ts:");
    expect(log).not.toContain("private render message");
    expect((await getWithD1("/this-url-does-not-exist")).status).toBe(404);
  });
});
