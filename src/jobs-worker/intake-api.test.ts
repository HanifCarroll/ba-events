/**
 * The intake API on real Miniflare D1: the bearer token, strict inputs, the 404 without D1 that keeps production
 * unchanged, and `collect` running through the CLI's HTTP client (Apify stubbed) against the handler.
 */
import type { D1Database } from "@cloudflare/workers-types";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "@effect/vitest";
import { Effect } from "effect";

import { intakeApi, remoteCollection } from "#features/import/intake/client.ts";
import {
  collectInstagramEffect,
  describeImage,
  fetchInstagramImage,
  retainPostsEffect,
  retryMissingMediaEffect,
  type ApifyRequest,
} from "#features/import/intake/collection.ts";

import { freshD1 } from "../../tests/support/d1.ts";
import { fakeR2 } from "../../tests/support/r2.ts";
import { fakeVectorize } from "../../tests/support/vectorize.ts";
import {
  bearerMatches,
  handleIntakeRequest,
  type IntakeApiEnv,
} from "./intake-api.ts";

const TOKEN = "synthetic-intake-token-0123456789abcdef";
let db: D1Database;
let dispose: () => Promise<void>;
let env: IntakeApiEnv & { INTAKE_EVIDENCE: ReturnType<typeof fakeR2> };
beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);
afterAll(async () => {
  await dispose?.();
});
afterEach(() => {
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  await db.batch(
    [
      "event_freshness_queue",
      "event_liveness_checks",
      "events",
      "intake_media",
      "intake_observations",
      "intake_runs",
      "instagram_sources",
    ].map((table) => db.prepare(`DELETE FROM ${table}`))
  );
  await db
    .prepare(
      "UPDATE intake_policy SET collection_enabled = 1, publishing_enabled = 0"
    )
    .run();
  env = {
    DB: db,
    VECTORIZE: fakeVectorize().index,
    INTAKE_EVIDENCE: fakeR2(),
    INTAKE_ARTWORK: fakeR2(),
    INTAKE_API_TOKEN: TOKEN,
  };
});

const call = (
  path: string,
  init: RequestInit = {},
  target: IntakeApiEnv = env
) =>
  handleIntakeRequest(
    new Request(`https://jobs.example/intake/${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
      },
      ...(init.method === "GET" || init.method === "HEAD"
        ? {}
        : { body: "{}" }),
      ...init,
    }),
    target
  );
const body = (value: unknown) => ({ body: JSON.stringify(value) });
/** The CLI's client, with fetch going straight to the handler. */
const client = () =>
  intakeApi("https://jobs.example", TOKEN, ((
    input: RequestInfo | URL,
    init?: RequestInit
  ) => handleIntakeRequest(new Request(input, init), env)) as typeof fetch);

describe("intake API boundary", () => {
  it("stays a 404 everywhere without a D1 binding, as production is until the cutover", async () => {
    const { DB: _db, ...production } = env;
    expect((await call("preflight", {}, production)).status).toBe(404);
    expect(
      (await handleIntakeRequest(new Request("https://jobs.example/"), env))
        .status
    ).toBe(404);
  });

  it("serves only read operations while DB_READ_ONLY is set (the cutover freeze)", async () => {
    const frozen = { ...env, DB_READ_ONLY: "1" };
    expect((await call("preflight", {}, frozen)).status).toBe(200);
    expect((await call("pending", {}, frozen)).status).toBe(200);
    const refused = await call(
      "source",
      body({
        username: "synthetic",
        authority: "venue",
        enabled: false,
        qualification: "x",
      }),
      frozen
    );
    expect(refused.status).toBe(503);
    expect(
      await db.prepare("SELECT count(*) AS n FROM instagram_sources").first("n")
    ).toBe(0);
    expect((await call("collection/reserve", {}, frozen)).status).toBe(503);
    expect((await call("collection/release", {}, frozen)).status).toBe(503);
    expect(
      (
        await call(
          "preflight",
          {},
          {
            ...frozen,
            INTAKE_API_TOKEN: "wrong-token-0123456789abcdef0123456789",
          }
        )
      ).status
    ).toBe(401);
  });

  it("requires the bearer token and refuses a short configured token", async () => {
    expect(
      (
        await call("preflight", {
          headers: { "content-type": "application/json" },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await call("preflight", {
          headers: {
            authorization: `Bearer ${TOKEN}x`,
            "content-type": "application/json",
          },
        })
      ).status
    ).toBe(401);
    expect(
      (await call("preflight", {}, { ...env, INTAKE_API_TOKEN: undefined }))
        .status
    ).toBe(401);
    expect(bearerMatches("Bearer short", "short")).toBe(false);
    expect((await call("preflight")).status).toBe(200);
  });

  it("decodes every input strictly", async () => {
    const error = async (response: Response) => ({
      status: response.status,
      ...((await response.json()) as object),
    });
    expect(
      await error(await call("preflight", body({ extra: 1 })))
    ).toMatchObject({ status: 400 });
    expect(
      await error(await call("preview", body({ id: "not-a-uuid" })))
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        await call(
          "source",
          body({
            username: "Bad Name",
            authority: "venue",
            enabled: false,
            qualification: "x",
          })
        )
      )
    ).toMatchObject({ status: 400 });
    expect(await error(await call("submit", body({ id: "x" })))).toMatchObject({
      status: 400,
      error: expect.stringMatching(/^Invalid candidate: id:/),
    });
    expect(
      await error(await call("lookup", body({ name: "50%" })))
    ).toMatchObject({ status: 400, error: "Use a plain name fragment" });
    expect(
      await error(
        await call(
          "review",
          body({ observation_id: crypto.randomUUID(), note: "" })
        )
      )
    ).toMatchObject({ status: 400 });
    expect(
      await error(await call("preflight", { body: "not json" }))
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        await call("preflight", {
          headers: { authorization: `Bearer ${TOKEN}` },
          body: "{}",
        })
      )
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        await call(
          "collection/run",
          body({
            id: crypto.randomUUID(),
            patch: { state: "succeeded", charged_usd: -1, completed_at: "x" },
          })
        )
      )
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        await call(
          "collection/release",
          body({ id: crypto.randomUUID(), created_at: "invalid" })
        )
      )
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        await call(
          "collection/release",
          body({
            id: crypto.randomUUID(),
            created_at: new Date().toISOString(),
            extra: true,
          })
        )
      )
    ).toMatchObject({ status: 400 });
    expect(await error(await call("nope"))).toMatchObject({ status: 404 });
    expect((await call("media/x.jpg", { method: "GET" })).status).toBe(400);
    expect(
      (
        await call(
          `collection/media?observation_id=${crypto.randomUUID()}&position=0`,
          { method: "PUT", body: "GIF89a" }
        )
      ).status
    ).toBe(400);
  });

  it.each([
    ["-1", "Expected a value greater than or equal to 0"],
    ["101", "Expected a value less than or equal to 100"],
    ["-1e309", "Expected a value greater than or equal to 0"],
    ["1e309", "Expected a value less than or equal to 100"],
    ['"invalid"', "Expected number | null"],
  ])(
    "keeps the collection charge error and field path for %s",
    async (value, message) => {
      const response = await call("collection/run", {
        body: `{"id":"${crypto.randomUUID()}","patch":{"state":"failed","charged_usd":${value}}}`,
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: `${message}\n  at ["patch"]["charged_usd"]`,
      });
    }
  );

  it("reports operator refusals as 409 with their message", async () => {
    await db.prepare("UPDATE intake_policy SET collection_enabled = 0").run();
    expect(await (await call("collection/reserve")).json()).toEqual({
      error: "Instagram collection is not enabled",
    });
    expect((await call("collection/reserve")).status).toBe(409);
  });

  it("imports sources insert-only and refuses duplicate usernames in one file", async () => {
    const sources = [
      {
        username: "synthetic_venue",
        authority: "venue",
        qualification: " Synthetic ",
      },
    ];
    expect(
      await (await call("sources", body({ sources }))).json()
    ).toMatchObject({ inserted: 1, inserted_usernames: ["synthetic_venue"] });
    expect(
      await (await call("sources", body({ sources }))).json()
    ).toMatchObject({ inserted: 0, already_present: 1 });
    expect(
      (await call("sources", body({ sources: [...sources, ...sources] })))
        .status
    ).toBe(400);
    expect(
      await db
        .prepare("SELECT enabled, qualification FROM instagram_sources")
        .first()
    ).toEqual({ enabled: 0, qualification: "Synthetic" });
  });
});

describe("Worker image fallback", () => {
  const flyer = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 5, 5, 5]);
  const mediaPath = "collection/fetch-media";
  const storedUrl =
    "https://instagram.synthetic.fna.fbcdn.net/flyer.jpg?oe=ffffffff";
  const enableSource = () =>
    db
      .prepare(
        "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('synthetic_venue', 'venue', 1, 'Synthetic')"
      )
      .run();
  const observe = Effect.fnUntraced(function* (urls: string[]) {
    yield* Effect.promise(() => enableSource());
    const store = remoteCollection(client());
    const run = yield* store.reserveCollection;
    const saved = yield* store.upsertObservation({
      run_id: run.id,
      post_id: "p1",
      source_username: "synthetic_venue",
      post_url: "https://www.instagram.com/p/sc1/",
      caption: "",
      published_at: null,
      content_hash: "0".repeat(64),
      media_urls: urls,
    });
    return saved.id;
  });

  it.live(
    "takes only an observation and position and retains the image from the selected stored URL",
    () =>
      Effect.gen(function* () {
        const id = yield* observe([
          "https://scontent.cdninstagram.com/first.jpg",
          storedUrl,
        ]);
        const fetcher = vi.fn(
          async (_url: string, _init?: RequestInit) => new Response(flyer)
        );
        vi.stubGlobal("fetch", fetcher);
        const position = { observation_id: id, position: 1 };
        expect(
          (yield* Effect.promise(() =>
            call(
              mediaPath,
              body({
                ...position,
                url: "https://scontent.cdninstagram.com/not-stored.jpg",
              })
            )
          )).status
        ).toBe(400);
        expect(
          (yield* Effect.promise(() =>
            call(mediaPath, body({ observation_id: id, position: "1" }))
          )).status
        ).toBe(400);
        expect(
          (yield* Effect.promise(() =>
            call(mediaPath, body({ observation_id: id, position: 30 }))
          )).status
        ).toBe(400);
        expect(
          (yield* Effect.promise(() =>
            call(mediaPath, body({ observation_id: id, position: 2 }))
          )).status
        ).toBe(409);
        expect(
          (yield* Effect.promise(() =>
            call(
              mediaPath,
              body({ ...position, observation_id: crypto.randomUUID() })
            )
          )).status
        ).toBe(409);
        expect(
          (yield* Effect.promise(() =>
            call(mediaPath, body(position), { ...env, DB_READ_ONLY: "1" })
          )).status
        ).toBe(503);
        expect(fetcher).not.toHaveBeenCalled();
        const response = yield* Effect.promise(() =>
          call(mediaPath, body(position))
        );
        expect(response.status).toBe(200);
        const { object_key, sha256 } = yield* Effect.promise(() =>
          describeImage(flyer)
        );
        expect(yield* Effect.promise(() => response.json())).toEqual({
          object_key,
        });
        expect(fetcher).toHaveBeenCalledExactlyOnceWith(
          storedUrl,
          expect.objectContaining({ redirect: "manual" })
        );
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT observation_id, position, content_type, sha256 FROM intake_media"
              )
              .first()
          )
        ).toEqual({
          ...position,
          content_type: "image/jpeg",
          sha256,
        });
        expect(
          yield* Effect.promise(() => client().getMedia(object_key))
        ).toEqual(flyer);
      })
  );

  it.live(
    "never fetches an expired URL or an unsupported HTTPS host, scheme, or origin",
    () =>
      Effect.gen(function* () {
        const urls = [
          "https://127.0.0.1/flyer.jpg",
          "https://sub.fbcdn.net.example.org/a",
          "https://evenfbcdn.net/a",
          "https://fbcdn.net/a",
          "https://sub.cdninstagram.com@private.example.org/a",
          "https://user:password@sub.cdninstagram.com/a",
          "https://sub.cdninstagram.com:8443/a",
          "http://sub.fbcdn.net/a",
          "https://scontent.cdninstagram.com/a?oe=01",
        ];
        const id = yield* observe(urls);
        const fetcher = vi.fn(async () => new Response(flyer));
        vi.stubGlobal("fetch", fetcher);
        for (let position = 0; position < urls.length; position++) {
          expect(
            (yield* Effect.promise(() =>
              call(mediaPath, body({ observation_id: id, position }))
            )).status,
            urls[position]
          ).toBe(422);
        }
        expect(fetcher).not.toHaveBeenCalled();
        expect(env.INTAKE_EVIDENCE.objects.size).toBe(0);
      })
  );

  it.live(
    "refuses redirects, non-images, and oversized streams without retaining anything",
    () =>
      Effect.gen(function* () {
        const id = yield* observe([storedUrl]);
        const fetcher = vi.fn(async () => new Response(flyer));
        vi.stubGlobal("fetch", fetcher);
        for (const upstream of [
          new Response(null, {
            status: 302,
            headers: { location: "https://different.fbcdn.net/a" },
          }),
          new Response("<svg></svg>", {
            headers: { "content-type": "image/jpeg" },
          }),
          new Response(new Uint8Array(10_485_761)),
        ]) {
          fetcher.mockResolvedValueOnce(upstream);
          expect(
            (yield* Effect.promise(() =>
              call(mediaPath, body({ observation_id: id, position: 0 }))
            )).status
          ).toBe(422);
        }
        expect(fetcher).toHaveBeenCalledTimes(3);
        expect(env.INTAKE_EVIDENCE.objects.size).toBe(0);
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT count(*) AS n FROM intake_media").first("n")
          )
        ).toBe(0);
      })
  );

  it.live(
    "reports a CDN refusal from the fallback and retries the next position",
    () =>
      Effect.gen(function* () {
        const id = yield* observe([
          storedUrl,
          "https://scontent.cdninstagram.com/next.jpg",
        ]);
        const workerFetch = vi
          .fn(async () => new Response(flyer))
          .mockResolvedValueOnce(new Response(null, { status: 403 }));
        vi.stubGlobal("fetch", workerFetch);
        const directFetch: typeof fetch = async () => {
          throw Object.assign(new Error("unable to connect"), {
            code: "ConnectionRefused",
          });
        };
        const retry = yield* retryMissingMediaEffect(
          remoteCollection(client()),
          {
            fetcher: (url) => fetchInstagramImage(url, directFetch),
          }
        );
        expect(retry).toMatchObject({
          attempted: 2,
          retained: 1,
          failed: [
            {
              observation_id: id,
              position: 0,
              reason:
                "unable to connect (ConnectionRefused); Worker fallback: answered 403",
            },
          ],
          serverFetched: [{ observation_id: id, position: 1 }],
        });
        expect(retry.error).toBeUndefined();
      })
  );

  it.live(
    "reports Worker saves from first attempts and retries and does not upload those bytes from the CLI",
    () =>
      Effect.gen(function* () {
        const olderId = yield* observe([storedUrl]);
        const store = remoteCollection(client());
        const run = yield* store.reserveCollection;
        yield* store.updateRun(run.id, {
          state: "started",
          apify_run_id: "synthetic-run",
          dataset_id: "synthetic-dataset",
        });
        const newerUrl = "https://scontent.cdninstagram.com/another.jpg";
        const apify: ApifyRequest = async (_method, path) => {
          if (path === "actor-runs/synthetic-run")
            return {
              data: {
                id: "synthetic-run",
                status: "SUCCEEDED",
                defaultDatasetId: "synthetic-dataset",
              },
            };
          if (path === "datasets/synthetic-dataset/items")
            return [
              {
                username: "synthetic_venue",
                latestPosts: [
                  {
                    id: "p2",
                    shortCode: "sc2",
                    ownerUsername: "synthetic_venue",
                    timestamp: new Date().toISOString(),
                    displayUrl: newerUrl,
                  },
                ],
              },
            ];
          throw new Error(`Unexpected ${path}`);
        };
        const workerFetch = vi.fn(async (_url: string) => new Response(flyer));
        vi.stubGlobal("fetch", workerFetch);
        const directFetch = vi.fn<typeof fetch>(async () => {
          throw Object.assign(new Error("unable to connect"), {
            code: "FailedToOpenSocket",
          });
        });
        const upload = vi.spyOn(store, "retainImage");
        const result = yield* collectInstagramEffect(store, apify, (url) =>
          fetchInstagramImage(url, directFetch)
        );
        const newer = yield* store.latestObservation("p2");
        expect(result).toMatchObject({
          state: "succeeded",
          media: {
            first_attempt_failed: [],
            retried_failed: [],
            retry: { attempted: 1, retained: 1 },
            server_fetched: [
              { observation_id: newer?.id, position: 0 },
              { observation_id: olderId, position: 0 },
            ],
          },
        });
        expect(workerFetch.mock.calls.map(([url]) => url)).toEqual([
          newerUrl,
          storedUrl,
        ]);
        expect(directFetch).toHaveBeenCalledTimes(2);
        expect(upload).not.toHaveBeenCalled();
      })
  );
});

describe("collect through the CLI client", () => {
  it.live(
    "persists a zero-charge credit refusal through the API before returning the same error",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('synthetic_venue', 'venue', 1, 'Synthetic')"
            )
            .run()
        );
        const store = remoteCollection(client());
        const apify: ApifyRequest = async (method, path) => {
          if (method === "GET" && path === "users/me/limits")
            return {
              data: {
                limits: { maxMonthlyUsageUsd: 19 },
                current: { monthlyUsageUsd: 19 },
              },
            };
          throw new Error(`Unexpected ${method} ${path}`);
        };
        expect(
          yield* Effect.map(
            Effect.flip(collectInstagramEffect(store, apify)),
            (error) => (error instanceof Error ? error.message : String(error))
          )
        ).toMatch("Apify monthly usage limit reached; no run started");
        const released = yield* Effect.promise(() =>
          db
            .prepare(
              "SELECT id, state, charged_usd, completed_at FROM intake_runs"
            )
            .first()
        );
        expect(released).toMatchObject({
          state: "failed",
          charged_usd: 0,
          completed_at: expect.any(String),
        });
        expect(yield* store.reserveCollection).toMatchObject({
          id: released?.id,
          state: "reserved",
          fresh: true,
        });
      })
  );

  it.live(
    "reserves, retains posts and evidence images in R2, saves per-source poll schedules, and resumes without a second paid run",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('synthetic_venue', 'venue', 1, 'Synthetic')"
            )
            .run()
        );
        const flyer = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
        const recentTs = new Date(Date.now() - 3_600_000).toISOString();
        let limitsReads = 0;
        const apify: ApifyRequest = async (method, path) => {
          if (path === "users/me/limits") {
            if (++limitsReads === 3)
              throw new Error("Synthetic limits outage on the resumed run");
            return {
              data: {
                limits: { maxMonthlyUsageUsd: 19 },
                current: { monthlyUsageUsd: limitsReads === 1 ? 1 : 1.4 },
              },
            };
          }
          if (method === "POST")
            return {
              data: {
                id: "synthetic-run",
                status: "READY",
                defaultDatasetId: "synthetic-dataset",
              },
            };
          if (path === "actor-runs/synthetic-run")
            return {
              data: {
                id: "synthetic-run",
                status: "SUCCEEDED",
                defaultDatasetId: "synthetic-dataset",
                usageTotalUsd: 0.4,
              },
            };
          if (path === "datasets/synthetic-dataset/items")
            return [
              {
                username: "synthetic_venue",
                latestPosts: [
                  {
                    id: "p1",
                    shortCode: "sc1",
                    ownerUsername: "synthetic_venue",
                    caption: "Synthetic Jazz",
                    timestamp: recentTs,
                    displayUrl: "https://scontent.cdninstagram.com/v/flyer.jpg",
                  },
                ],
              },
            ];
          throw new Error(`Unexpected ${method} ${path}`);
        };
        const store = remoteCollection(client());
        const fetcher = async () => describeImage(flyer);
        const result = yield* collectInstagramEffect(store, apify, fetcher);
        expect(result).toMatchObject({
          state: "succeeded",
          run_id: "synthetic-run",
          posts: 1,
          changed: 1,
          failures: [],
          charged_usd: 0.4,
          run_cap_usd: 1.5,
          month: {
            charged_usd: 0.4,
            reserved_or_charged_usd: 0.4,
            unmeasured_runs: 0,
            cap_usd: 18,
          },
          apify_cycle: { usage_usd: 1.4, limit_usd: 19 },
        });
        const media = yield* Effect.promise(() =>
          db
            .prepare("SELECT object_key, content_type FROM intake_media")
            .all<{ object_key: string }>()
        );
        expect(media.results).toHaveLength(1);
        expect(
          env.INTAKE_EVIDENCE.objects.has(media.results[0].object_key)
        ).toBe(true);
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT state, apify_run_id, charged_usd FROM intake_runs"
              )
              .first()
          )
        ).toEqual({
          state: "succeeded",
          apify_run_id: "synthetic-run",
          charged_usd: 0.4,
        });
        const polledSource = yield* Effect.promise(() =>
          db
            .prepare(
              "SELECT poll_interval_days, last_polled_at, last_post_at, next_poll_at FROM instagram_sources WHERE username = 'synthetic_venue'"
            )
            .first()
        );
        expect(polledSource).toMatchObject({
          poll_interval_days: 5,
          last_polled_at: expect.any(String),
          last_post_at: recentTs,
          next_poll_at: expect.any(String),
        });
        const again = yield* collectInstagramEffect(store, apify, fetcher);
        expect(again).toMatchObject({
          state: "succeeded",
          changed: 0,
          unchanged: 1,
          charged_usd: 0.4,
          month: { charged_usd: 0.4, unmeasured_runs: 0 },
          apify_cycle: null,
        });
        expect(limitsReads).toBe(3); // Before and after the paid run; after only when resumed.
        expect(
          yield* Effect.promise(() =>
            client().getMedia(media.results[0].object_key)
          )
        ).toEqual(flyer);
      })
  );

  it("returns an empty triage summary when DEEPSEEK_API_KEY is unset and validates triage/source-polls inputs strictly", async () => {
    const res = await call("triage", body({ limit: 10 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      evaluated: 0,
      skipped: 0,
      kept: 0,
      bypassed_guardrail: 0,
      errors: 0,
      by_category: {},
      skipped_ids: [],
      next_cursor: null,
    });
    expect((await call("triage", body({ limit: 101 }))).status).toBe(400);
    expect(
      (
        await call(
          "collection/source-polls",
          body({
            updates: [
              {
                username: "Bad",
                poll_interval_days: 3,
                last_polled_at: new Date().toISOString(),
                last_post_at: null,
                next_poll_at: new Date().toISOString(),
                consecutive_empty_polls: 0,
              },
            ],
          })
        )
      ).status
    ).toBe(400);
  });

  it.live("retries a missing image through the API into R2", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        db
          .prepare(
            "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES ('synthetic_venue', 'venue', 1, 'Synthetic')"
          )
          .run()
      );
      const store = remoteCollection(client());
      const runId = (yield* store.reserveCollection).id;
      const flyer = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7]);
      const offline = async () => {
        throw new Error("offline");
      };
      const first = yield* retainPostsEffect(
        store,
        runId,
        [
          {
            id: "p2",
            shortCode: "sc2",
            ownerUsername: "synthetic_venue",
            displayUrl: "https://scontent.cdninstagram.com/v/later.jpg",
          },
        ],
        ["synthetic_venue"],
        20,
        offline
      );
      expect(first.mediaFailed).toHaveLength(1);
      const retry = yield* retryMissingMediaEffect(store, {
        fetcher: async () => describeImage(flyer),
      });
      expect(retry).toEqual({
        attempted: 1,
        retained: 1,
        failed: [],
        expired: [],
        deferred: [],
        serverFetched: [],
      });
      const saved = yield* Effect.promise(() =>
        db
          .prepare("SELECT object_key FROM intake_media")
          .first<{ object_key: string }>()
      );
      expect(env.INTAKE_EVIDENCE.objects.has(saved!.object_key)).toBe(true);
      expect(yield* store.unreviewedMedia).toEqual([]);
    })
  );

  it("validates freshness/pending and freshness/verify strictly, refuses DB_READ_ONLY, and completes blocked/404 round-trips", async () => {
    const eventId = crypto.randomUUID();
    const futureStart = new Date(Date.now() + 86_400_000).toISOString();
    await db
      .prepare(
        `INSERT INTO events (id, name, source, link, ticket_url, starts_at, status, scope)
         VALUES (?, 'Show Freshness API', 'instagram', 'https://www.instagram.com/p/FRESH/', 'https://www.passline.com/eventos/fresh-api', ?, 'scheduled', 'in')`
      )
      .bind(eventId, futureStart)
      .run();
    await db
      .prepare(
        `INSERT INTO event_freshness_queue (event_id, priority, reason, needs_tier1, requested_at, claimed_at, updated_at)
         VALUES (?, 'urgent', 'user_report', 1, ?, NULL, ?)`
      )
      .bind(eventId, new Date().toISOString(), new Date().toISOString())
      .run();

    // Strict input validation & DB_READ_ONLY 503
    expect((await call("freshness/pending", body({ limit: 31 }))).status).toBe(
      400
    );
    expect(
      (
        await call(
          "freshness/verify",
          body({
            event_id: "bad",
            checked_url: "https://x.test",
            http_status: 200,
            visible_text: "x",
          })
        )
      ).status
    ).toBe(400);
    expect(
      (await call("freshness/pending", {}, { ...env, DB_READ_ONLY: "1" }))
        .status
    ).toBe(503);
    expect(
      (
        await call(
          "freshness/verify",
          body({
            event_id: eventId,
            checked_url: "https://www.passline.com/eventos/fresh-api",
            http_status: 403,
            visible_text: "",
          }),
          { ...env, DB_READ_ONLY: "1" }
        )
      ).status
    ).toBe(503);

    // Claim + verify blocked (403) round-trip
    const claimedRes = await call("freshness/pending", body({ limit: 5 }));
    expect(claimedRes.status).toBe(200);
    const claimed = (await claimedRes.json()) as Array<{
      eventId: string;
      checkUrl: string;
    }>;
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({
      eventId,
      checkUrl: "https://www.passline.com/eventos/fresh-api",
    });

    const verifyBlocked = await call(
      "freshness/verify",
      body({
        event_id: eventId,
        checked_url: claimed[0].checkUrl,
        http_status: 403,
        page_title: "Forbidden",
        visible_text: "Access denied",
      })
    );
    expect(verifyBlocked.status).toBe(200);
    expect(await verifyBlocked.json()).toMatchObject({
      eventId,
      outcome: "blocked",
      llmCalled: false,
    });
    expect(
      await db
        .prepare(
          "SELECT count(*) AS n FROM event_freshness_queue WHERE event_id = ?"
        )
        .bind(eventId)
        .first("n")
    ).toBe(0);

    // 404 round-trip on generic page records not_found without canceling
    const verifyNotFound = await call(
      "freshness/verify",
      body({
        event_id: eventId,
        checked_url: "https://www.passline.com/eventos/fresh-api",
        http_status: 404,
        page_title: "Not found",
        visible_text: "No encontrado",
      })
    );
    expect(verifyNotFound.status).toBe(200);
    expect(await verifyNotFound.json()).toMatchObject({
      eventId,
      outcome: "not_found",
      statusApplied: false,
    });
    expect(
      (
        await db
          .prepare("SELECT status FROM events WHERE id = ?")
          .bind(eventId)
          .first<{ status: string }>()
      )?.status
    ).toBe("scheduled");
  });
});
