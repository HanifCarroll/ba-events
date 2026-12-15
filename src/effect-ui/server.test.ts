import { Context, Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { afterAll, describe, expect, it } from "vitest";

import { testHttpClientLayer } from "#shared/lib/effect/http.ts";

import { BaEventosRpc } from "./api/BaEventosRpc.ts";
import {
  BaEventosBackend,
  BaEventosBackendLive,
  BaEventosSecurityMiddleware,
  BaEventosServerRoutes,
  type SessionActor,
} from "./server/BaEventosServerLive.ts";
import { EFFECT_UI_CSP } from "./server/security.ts";
import { BaEventosWorkerEnv } from "./worker-env.ts";

const testActor: SessionActor = {
  id: "user-1",
  name: "Lucia",
  email: "lucia@baeventos.com",
  image: null,
  locale: "es",
  isAdmin: false,
};

function makeTestWebApp(actor: SessionActor | null = testActor) {
  const saved = new Set<string>(["evt-1"]);
  const conversations = new Map<
    string,
    { id: string; title: string | null; updated_at: string }
  >();
  const layer = Layer.mergeAll(
    BaEventosServerRoutes,
    BaEventosSecurityMiddleware
  ).pipe(
    Layer.provide(
      BaEventosBackend.testLayer({
        currentSession: () => Effect.succeed(actor),
        getHappeningSoon: Effect.succeed([
          {
            id: "evt-1",
            title: "Milonga en San Telmo",
            venueName: "La Viruta",
            neighborhood: "San Telmo",
            startsAt: "2026-12-12T23:00:00.000Z",
            category: "danza",
            isFree: false,
            artworkUrl: null,
          },
        ]),
        getEventById: (id) =>
          Effect.succeed(
            id === "evt-1"
              ? {
                  id: "evt-1",
                  title: "Milonga en San Telmo",
                  description: "Clase y milonga",
                  venueName: "La Viruta",
                  neighborhood: "San Telmo",
                  address: "Armenia 1366",
                  startsAt: "2026-12-12T23:00:00.000Z",
                  endsAt: null,
                  category: "danza",
                  isFree: false,
                  ticketUrl: null,
                  artworkUrl: null,
                }
              : null
          ),
        listSaved: () =>
          Effect.succeed({
            events: [...saved].map((id) => ({
              id,
              title: "Milonga en San Telmo",
              venueName: "La Viruta",
              neighborhood: "San Telmo",
              startsAt: "2026-12-12T23:00:00.000Z",
              category: "danza",
              isFree: false,
              artworkUrl: null,
            })),
          }),
        saveEvent: (_userId, eventId) => {
          if (eventId === "missing") return Effect.succeed("event_not_found");
          saved.add(eventId);
          return Effect.succeed("saved");
        },
        unsaveEvent: (_userId, eventId) => {
          saved.delete(eventId);
          return Effect.void;
        },
        createConversation: (user, input) => {
          const id = input.id ?? "conv-created";
          const now = new Date(0).toISOString();
          conversations.set(id, {
            id,
            title: input.title ?? null,
            updated_at: now,
          });
          return Effect.succeed({
            id,
            user_id: user.id,
            title: input.title ?? null,
            created_at: now,
            updated_at: now,
          });
        },
        listConversations: () => Effect.succeed([...conversations.values()]),
      })
    )
  );
  return HttpRouter.toWebHandler(layer, { disableLogger: true });
}

describe("Effect HttpApi, RpcServer, and security middleware", () => {
  const handlers: Array<() => Promise<void>> = [];

  afterAll(async () => {
    await Promise.all(handlers.map((dispose) => dispose()));
  });

  it("serves HttpApi health and events endpoints with strict CSP headers", async () => {
    const app = makeTestWebApp();
    handlers.push(app.dispose);
    await app.ready();

    const health = await app.handler(
      new Request("https://baeventos.com/api/health")
    );
    expect(health.status).toBe(200);
    expect(health.headers.get("content-security-policy")).toBe(EFFECT_UI_CSP);
    expect(health.headers.get("content-security-policy")).not.toContain(
      "script-src 'self' 'unsafe-inline'"
    );
    expect(await health.json()).toEqual({
      ok: true,
      runtime: "effect-ui",
      readOnly: false,
    });

    const feed = await app.handler(
      new Request("https://baeventos.com/api/events/happening-soon")
    );
    expect(feed.status).toBe(200);
    const feedJson = (await feed.json()) as {
      success: boolean;
      data: Array<{ id: string }>;
    };
    expect(feedJson.success).toBe(true);
    expect(feedJson.data[0]?.id).toBe("evt-1");

    const missing = await app.handler(
      new Request("https://baeventos.com/api/events/nope")
    );
    expect(missing.status).toBe(404);
  });

  it("preserves session auth and rejects cross-origin CSRF mutations on HttpApi and RpcServer", async () => {
    const anonApp = makeTestWebApp(null);
    handlers.push(anonApp.dispose);
    await anonApp.ready();

    const unauthSaved = await anonApp.handler(
      new Request("https://baeventos.com/api/saved")
    );
    expect(unauthSaved.status).toBe(401);

    const authedApp = makeTestWebApp(testActor);
    handlers.push(authedApp.dispose);
    await authedApp.ready();

    const mismatch = await authedApp.handler(
      new Request("https://baeventos.com/api/saved?expectedUserId=other-user")
    );
    expect(mismatch.status).toBe(409);

    const crossOriginPost = await authedApp.handler(
      new Request("https://baeventos.com/api/saved", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
        },
        body: JSON.stringify({ eventId: "evt-2" }),
      })
    );
    expect(crossOriginPost.status).toBe(403);

    const crossOriginRpc = await authedApp.handler(
      new Request("https://baeventos.com/api/rpc", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sec-fetch-site": "cross-site",
        },
        body: "{}",
      })
    );
    expect(crossOriginRpc.status).toBe(403);

    const sameOriginSave = await authedApp.handler(
      new Request("https://baeventos.com/api/saved", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://baeventos.com",
        },
        body: JSON.stringify({ eventId: "evt-2" }),
      })
    );
    expect(sameOriginSave.status).toBe(200);
    expect(await sameOriginSave.json()).toEqual({ saved: true });
  });

  it("executes typed Effect RpcClient roundtrips against RpcServer over /api/rpc", async () => {
    const app = makeTestWebApp(testActor);
    handlers.push(app.dispose);
    await app.ready();

    const rpcClientLayer = RpcClient.layerProtocolHttp({
      url: "https://baeventos.com/api/rpc",
    }).pipe(
      Layer.provide([
        testHttpClientLayer((httpRequest, url) => {
          const headers = new Headers(httpRequest.headers);
          headers.set("origin", "https://baeventos.com");
          return app.handler(
            new Request(url.toString(), {
              method: httpRequest.method,
              headers,
              ...(httpRequest.body._tag === "Uint8Array"
                ? { body: new Uint8Array(httpRequest.body.body) }
                : httpRequest.body._tag === "Stream"
                  ? {}
                  : {}),
            })
          );
        }),
        RpcSerialization.layerJson,
      ])
    );

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const client = yield* RpcClient.make(BaEventosRpc);
          const profile = yield* client.getProfile({});
          const created = yield* client.createConversation({
            id: "conv-rpc-1",
            title: "Jazz tonight",
          });
          const list = yield* client.listConversations({});
          return { profile, created, list };
        }).pipe(Effect.provide(rpcClientLayer))
      )
    );

    expect(result.profile?.email).toBe("lucia@baeventos.com");
    expect(result.created.id).toBe("conv-rpc-1");
    expect(result.list[0]?.title).toBe("Jazz tonight");
  });

  it("propagates BaEventosWorkerEnv bindings per request via Context and passes BarrioIndex schema", async () => {
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({ results: [], success: true }),
          first: async () => null,
          run: async () => ({ success: true }),
        }),
        all: async () => ({ results: [], success: true }),
        first: async () => null,
        run: async () => ({ success: true }),
      }),
      batch: async () => [],
      exec: async () => ({ count: 0, duration: 0 }),
    };

    const liveLayer = Layer.mergeAll(
      BaEventosServerRoutes,
      BaEventosSecurityMiddleware
    ).pipe(Layer.provide(BaEventosBackendLive));

    const { handler, dispose } = HttpRouter.toWebHandler(liveLayer);
    try {
      const ctx = Context.make(BaEventosWorkerEnv, {
        DB: mockDb,
        DB_READ_ONLY: "1",
        PUBLIC_CF_BEACON_TOKEN: "test-beacon",
        PUBLIC_POSTHOG_KEY: "test-ph-key",
      });
      const barriosRes = await handler(
        new Request("https://baeventos.com/api/discovery/barrios?lang=en"),
        ctx
      );
      expect(barriosRes.status).toBe(200);
      const barriosJson = (await barriosRes.json()) as {
        barrios: Array<{ kinds: unknown[]; sampleVenues: unknown[] }>;
      };
      expect(barriosJson.barrios.length).toBeGreaterThan(0);
      expect(Array.isArray(barriosJson.barrios[0]?.kinds)).toBe(true);
      expect(Array.isArray(barriosJson.barrios[0]?.sampleVenues)).toBe(true);
    } finally {
      await dispose();
    }
  });

  it("redirects HTTP and non-canonical hostnames permanently while allowing localhost and custom CANONICAL_HOST", async () => {
    const app = makeTestWebApp(null);
    handlers.push(app.dispose);
    await app.ready();

    for (const url of [
      "http://baeventos.com/agenda/hoy?x=1",
      "https://www.baeventos.com/agenda/hoy?x=1",
      "https://baeventos.app/agenda/hoy?x=1",
      "https://salidasba.com/agenda/hoy?x=1",
      "https://www.salidasba.com/agenda/hoy?x=1",
    ]) {
      const res = await app.handler(new Request(url));
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe(
        "https://baeventos.com/agenda/hoy?x=1"
      );
    }

    const postRedirect = await app.handler(
      new Request("http://salidasba.com/api/saved", { method: "POST" })
    );
    expect(postRedirect.status).toBe(308);
    expect(postRedirect.headers.get("location")).toBe(
      "https://baeventos.com/api/saved"
    );

    const localHealth = await app.handler(
      new Request("http://localhost:3001/api/health")
    );
    expect(localHealth.status).toBe(200);

    const stagingCtx = Context.make(BaEventosWorkerEnv, {
      CANONICAL_HOST: "staging.baeventos.com",
    });
    const stagingRedirect = await app.handler(
      new Request("http://baeventos.com/api/health"),
      stagingCtx
    );
    expect(stagingRedirect.status).toBe(301);
    expect(stagingRedirect.headers.get("location")).toBe(
      "https://staging.baeventos.com/api/health"
    );
  });
});
