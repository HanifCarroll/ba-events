import type { D1Database } from "@cloudflare/workers-types";
import { Html, type HtmlServer } from "@effect/ui/html";
import { Context, Effect, Layer, Logger, Schema } from "effect";
import { HttpRouter } from "effect/http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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

const id = "00000000-0000-4000-8000-000000000017";
const privateId = "00000000-0000-4000-8000-000000000018";
const missingId = "00000000-0000-4000-8000-000000000019";
const paths = (eventId: string) => [
  `/events/${eventId}`,
  `/api/events/${eventId}`,
  `/api/discovery/event/${eventId}`,
];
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
  await fixture.db
    .prepare(`INSERT INTO events (id, name, source, starts_at, status, scope)
    VALUES (?, 'Fixture Recital', 'luma', '2027-01-08T23:00:00.000Z', 'scheduled', 'in'),
           (?, 'Private Fixture', 'luma', '2027-01-08T23:00:00.000Z', 'pending_review', 'in')`)
    .bind(id, privateId)
    .run();
}, 60_000);
afterAll(async () => {
  await live.dispose();
  await fixture?.dispose();
});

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
  it.each([missingId, privateId])(
    "returns 404 for missing or non-public event %s",
    async (eventId) => {
      const responses = await Promise.all(
        paths(eventId).map((path) => getWithD1(path, fixture.db))
      );
      expect(responses.map((r) => r.status)).toEqual([404, 404, 404]);
      expect(await responses[0]?.text()).toContain(
        "No encontramos ese evento."
      );
    }
  );

  it("isolates overlapping healthy, failed, and unbound reads and logs each failure once", async () => {
    expect(readFailureLogs).toHaveLength(0);
    const broken = {
      prepare: () => {
        throw new Error("D1_ERROR: private fixture value");
      },
      batch: () => {
        throw new Error("Unexpected fixture write");
      },
    } as unknown as D1Database;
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
      readFailureLogs.filter((log) => log.includes("D1_ERROR"))
    ).toHaveLength(3);
    expect(readFailureLogs.join("\n")).not.toContain("private fixture value");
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
          )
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
