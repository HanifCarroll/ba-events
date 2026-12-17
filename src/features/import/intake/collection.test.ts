import { describe, expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";

import { ImportOperationError } from "../core/effect-utils.ts";
import {
  computeNextPoll,
  fetchInstagramImage,
  RETAIN_CONCURRENCY,
  retainPostsEffect,
  retainProfilesEffect,
  retryMissingMediaEffect,
  signedUrlExpiry,
  sourceCoverage,
} from "./collection.ts";
import type { CollectionStore } from "./store.ts";

function memoryDb() {
  const seen: string[] = [];
  const observations: Array<
    Parameters<CollectionStore["upsertObservation"]>[0] & { id: string }
  > = [];
  const db = {
    latestObservation: (postId) =>
      Effect.succeed(
        observations.findLast((item) => item.post_id === postId) ?? null
      ),
    touchObservation: (id) =>
      Effect.sync(() => {
        seen.push(id);
      }),
    upsertObservation: (row) =>
      Effect.sync(() => {
        const saved = { ...row, id: `obs-${observations.length}` };
        observations.push(saved);
        return saved;
      }),
    mediaPositions: () => Effect.succeed([]),
  } satisfies Partial<CollectionStore>;
  return { db: db as unknown as CollectionStore, observations, seen };
}
const post = (id: string, owner = "synthetic_venue") => ({
  id,
  shortCode: `sc${id}`,
  ownerUsername: owner,
  caption: `Synthetic ${id}`,
  timestamp: "2026-11-12T12:00:00Z",
});
const noItems = (name: string) => ({
  url: `https://www.instagram.com/${name}`,
  inputUrl: `https://www.instagram.com/${name}`,
  error: "no_items",
  errorDescription: "Empty or private data for provided input",
});

describe("incremental Instagram collection", () => {
  it.live(
    "treats posts re-fetched in the overlap margin as unchanged, not new observations",
    () =>
      Effect.gen(function* () {
        const { db, observations } = memoryDb();
        const first = yield* retainPostsEffect(
          db,
          "run-1",
          [post("1"), post("2")],
          ["synthetic_venue"],
          20
        );
        const second = yield* retainPostsEffect(
          db,
          "run-2",
          [post("2"), post("3")],
          ["synthetic_venue"],
          20
        );
        expect(first).toMatchObject({ changed: 2, unchanged: 0 });
        expect(second).toMatchObject({ changed: 1, unchanged: 1 });
        expect(observations.map((item) => item.post_id)).toEqual([
          "1",
          "2",
          "3",
        ]);
      })
  );

  it.live(
    "lists first-attempt image failures separately from other failures",
    () =>
      Effect.gen(function* () {
        const { db } = memoryDb();
        const result = yield* retainPostsEffect(
          db,
          "run",
          [
            {
              ...post("8"),
              displayUrl: "https://scontent.cdninstagram.com/v/a.jpg?oe=1",
            },
          ],
          ["synthetic_venue"],
          20,
          async () => {
            throw new Error("offline");
          }
        );
        expect(result).toMatchObject({
          failures: [],
          mediaFailed: [
            { observation_id: "obs-0", position: 0, reason: "offline" },
          ],
        });
      })
  );

  it.live(
    "marks a re-fetched carousel seen even when its signed image URLs and CDN edge hostnames changed",
    () =>
      Effect.gen(function* () {
        const { db, observations, seen } = memoryDb();
        const carousel = (host: string, sig: string) => ({
          ...post("7"),
          childPosts: [
            {
              displayUrl: `https://${host}.cdninstagram.com/v/slide1.jpg?oh=${sig}&oe=1`,
            },
            {
              displayUrl: `https://${host}.cdninstagram.com/v/slide2.jpg?oh=${sig}&oe=1`,
            },
          ],
        });
        yield* retainPostsEffect(
          db,
          "run-1",
          [carousel("scontent-waw2-1", "first")],
          ["synthetic_venue"],
          20,
          async () => {
            throw new Error("offline");
          }
        );
        const second = yield* retainPostsEffect(
          db,
          "run-2",
          [carousel("scontent-ssn1-1", "second")],
          ["synthetic_venue"],
          20,
          async () => {
            throw new Error("offline");
          }
        );
        expect(second).toMatchObject({ changed: 0, unchanged: 1 });
        expect(observations).toHaveLength(1);
        expect(seen).toEqual(["obs-0"]);
      })
  );

  it("computes adaptive poll intervals from observed 7-day posting rate, overflow, and dead profiles", () => {
    const t0 = new Date("2026-12-06T12:00:00.000Z");
    const ts = (count: number, daysAgo = 1) =>
      Array.from({ length: count }, (_, i) =>
        new Date(t0.getTime() - daysAgo * 86_400_000 - i * 60_000).toISOString()
      );
    expect(
      computeNextPoll({ username: "v", now: t0, timestamps: ts(22) })
        .poll_interval_days
    ).toBe(1);
    expect(
      computeNextPoll({ username: "v", now: t0, timestamps: ts(12) })
        .poll_interval_days
    ).toBe(2);
    expect(
      computeNextPoll({ username: "v", now: t0, timestamps: ts(6) })
        .poll_interval_days
    ).toBe(3);
    expect(
      computeNextPoll({ username: "v", now: t0, timestamps: ts(2) })
        .poll_interval_days
    ).toBe(5);
    expect(
      computeNextPoll({ username: "v", now: t0, timestamps: ts(1, 10) })
        .poll_interval_days
    ).toBe(7);
    expect(
      computeNextPoll({
        username: "v",
        now: t0,
        timestamps: [],
        prev: {
          username: "v",
          poll_interval_days: 7,
          last_polled_at: null,
          last_post_at: null,
          consecutive_empty_polls: 3,
        },
      })
    ).toMatchObject({
      poll_interval_days: 14,
      consecutive_empty_polls: 4,
    });
    expect(
      computeNextPoll({
        username: "v",
        now: t0,
        timestamps: ts(5),
        prev: {
          username: "v",
          poll_interval_days: 4,
          last_polled_at: null,
          last_post_at: null,
          consecutive_empty_polls: 0,
        },
        overflowed: true,
      }).poll_interval_days
    ).toBe(2);
    expect(
      computeNextPoll({ username: "v", now: t0, timestamps: [], dead: true })
        .poll_interval_days
    ).toBe(14);
  });

  it.live(
    "retains profile-scraper datasets with carousel slides, parent-profile collab attribution, overflow detection, and uncovered preservation",
    () =>
      Effect.gen(function* () {
        const { db, observations } = memoryDb();
        const t0 = new Date("2026-12-06T12:00:00.000Z");
        const isoAgo = (hours: number) =>
          new Date(t0.getTime() - hours * 3_600_000).toISOString();
        const dataset = [
          {
            username: "venue_a",
            latestPosts: [
              // Collab post whose ownerUsername is an external artist without coauthorProducers — attributed to parent profile venue_a!
              {
                id: "p-collab",
                shortCode: "scCollab",
                ownerUsername: "guest_artist",
                caption: "Synthetic collab",
                timestamp: isoAgo(12),
                childPosts: [
                  { displayUrl: "https://scontent-a.cdninstagram.com/v/1.jpg" },
                  { displayUrl: "https://scontent-a.cdninstagram.com/v/2.jpg" },
                ],
              },
              // Older than venue_a's watermark (24h ago minus 2h margin = 26h ago) — skipped!
              {
                id: "p-old",
                shortCode: "scOld",
                ownerUsername: "venue_a",
                caption: "Old post",
                timestamp: isoAgo(48),
              },
            ],
          },
          {
            username: "venue_overflow",
            latestPosts: Array.from({ length: 12 }, (_, i) => ({
              id: `ov-${i}`,
              shortCode: `scOv${i}`,
              ownerUsername: "venue_overflow",
              caption: `Show ${i}`,
              timestamp: isoAgo(i + 1),
            })),
          },
          { username: "venue_private", private: true, latestPosts: [] },
          {
            username: "venue_gone",
            error: "not_found",
            errorDescription: "Profile does not exist",
          },
        ];
        const states = [
          {
            username: "venue_a",
            poll_interval_days: 3,
            last_polled_at: isoAgo(24),
            last_post_at: isoAgo(24),
            consecutive_empty_polls: 0,
          },
          {
            username: "venue_overflow",
            poll_interval_days: 4,
            last_polled_at: isoAgo(36),
            last_post_at: isoAgo(36),
            consecutive_empty_polls: 0,
          },
        ];
        const store: CollectionStore = {
          ...db,
          retainImage: () => Effect.void,
        };
        const result = yield* retainProfilesEffect(
          store,
          "run-p",
          dataset,
          [
            "venue_a",
            "venue_overflow",
            "venue_private",
            "venue_gone",
            "venue_uncovered",
          ],
          states,
          image,
          t0
        );
        expect(observations.map((o) => o.post_id)).toContain("p-collab");
        expect(observations.map((o) => o.post_id)).not.toContain("p-old");
        expect(
          observations.find((o) => o.post_id === "p-collab")?.source_username
        ).toBe("venue_a");
        expect(result.coverage).toMatchObject({
          charged_rows: 4,
          at_ceiling_sources: ["venue_overflow"],
          uncovered_sources: ["venue_uncovered"],
          dead_sources: [
            {
              username: "venue_private",
              reason: "restricted: Private profile",
            },
            {
              username: "venue_gone",
              reason: "not_found: Profile does not exist",
            },
          ],
        });
        // Uncovered sources must NOT get a pollUpdate so they remain due on the next run!
        expect(result.pollUpdates.map((u) => u.username).sort()).toEqual([
          "venue_a",
          "venue_gone",
          "venue_overflow",
          "venue_private",
        ]);
        expect(
          result.pollUpdates.find((u) => u.username === "venue_overflow")
            ?.poll_interval_days
        ).toBe(2);
        expect(
          result.pollUpdates.find((u) => u.username === "venue_private")
            ?.poll_interval_days
        ).toBe(14);
      })
  );

  it.live(
    "skips billed error rows without failing and names dead, quiet and uncovered sources",
    () =>
      Effect.gen(function* () {
        const { db, observations } = memoryDb();
        const rows = [
          post("1"),
          noItems("quiet_one"),
          {
            url: "https://www.instagram.com/gone_one",
            username: "gone_one",
            error: "not_found",
            errorDescription: "Profile does not exist",
          },
          {
            url: "https://www.instagram.com/adults_only",
            inputUrl: "https://www.instagram.com/adults_only",
            error: "restricted",
            errorDescription: "Restricted profile",
          },
        ];
        const result = yield* retainPostsEffect(
          db,
          "run",
          rows,
          [
            "synthetic_venue",
            "quiet_one",
            "gone_one",
            "adults_only",
            "never_reached",
          ],
          20
        );
        expect(observations).toHaveLength(1);
        expect(result.coverage).toEqual({
          charged_rows: 4,
          quiet_sources: ["quiet_one"],
          dead_sources: [
            {
              username: "gone_one",
              reason: "not_found: Profile does not exist",
            },
            {
              username: "adults_only",
              reason: "restricted: Restricted profile",
            },
          ],
          errored_sources: [],
          at_ceiling_sources: [],
          uncovered_sources: ["never_reached"],
        });
        expect(result.failures).toEqual([
          "Sources not found or restricted (consider disabling): gone_one, adults_only",
          expect.stringContaining("Run stopped before covering 1 sources"),
        ]);
      })
  );

  it.live(
    "attributes collab posts to a configured coauthor and keeps one observation per post",
    () =>
      Effect.gen(function* () {
        const { db, observations } = memoryDb();
        // Shaped like a real 0.0.679 row: owner is an unconfigured co-poster, no inputUrl.
        const collab = {
          id: "9",
          shortCode: "sc9",
          ownerUsername: "synthetic_artist",
          caption: "Synthetic collab",
          timestamp: "2026-11-12T12:00:00Z",
          url: "https://www.instagram.com/p/sc9/",
          coauthorProducers: [
            {
              username: "unrelated_brand",
              is_verified: false,
              profile_pic_url: "https://scontent.cdninstagram.com/a.jpg",
              id: "1",
            },
            {
              username: "Synthetic_Venue",
              is_verified: false,
              profile_pic_url: "https://scontent.cdninstagram.com/b.jpg",
              id: "2",
            },
            {
              username: "synthetic_club",
              is_verified: true,
              profile_pic_url: "https://scontent.cdninstagram.com/c.jpg",
              id: "3",
            },
          ],
        };
        const stranger = {
          ...post("10", "synthetic_artist"),
          coauthorProducers: [{ username: "unrelated_brand" }],
        };
        const usernames = ["synthetic_venue", "synthetic_club"];
        const result = yield* retainPostsEffect(
          db,
          "run",
          [collab, collab, stranger],
          usernames,
          20
        );
        expect(observations.map((item) => item.source_username)).toEqual([
          "synthetic_venue",
        ]);
        expect(result).toMatchObject({
          changed: 1,
          failures: [
            expect.stringContaining("covering 1 sources"),
            "A post owner did not match the configured source",
          ],
        });
        expect(result.coverage.uncovered_sources).toEqual(["synthetic_club"]);
        expect(sourceCoverage([collab], ["synthetic_venue"], 1)).toMatchObject({
          uncovered_sources: [],
          at_ceiling_sources: ["synthetic_venue"],
        });
      })
  );

  it.live(
    "saves posts concurrently, never more than RETAIN_CONCURRENCY at once",
    () =>
      Effect.gen(function* () {
        const { db, observations } = memoryDb();
        let inFlight = 0;
        let peak = 0;
        const fetcher = async (url: string) => {
          inFlight++;
          peak = Math.max(peak, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inFlight--;
          return image(url);
        };
        const store: CollectionStore = {
          ...db,
          retainImage: () => Effect.void,
        };
        const posts = Array.from({ length: 20 }, (_, index) => ({
          ...post(String(index)),
          displayUrl: `https://scontent.cdninstagram.com/v/${index}.jpg`,
        }));
        const result = yield* retainPostsEffect(
          store,
          "run",
          posts,
          ["synthetic_venue"],
          50,
          fetcher
        );
        expect(result).toMatchObject({
          posts: 20,
          changed: 20,
          unchanged: 0,
          mediaFailed: [],
        });
        expect(observations).toHaveLength(20);
        expect(peak).toBeGreaterThan(1);
        expect(peak).toBeLessThanOrEqual(RETAIN_CONCURRENCY);
      })
  );

  it.live(
    "counts a mixed batch of new, unchanged, duplicate and failing-image posts as the sequential version did",
    () =>
      Effect.gen(function* () {
        const { db, observations } = memoryDb();
        const withImage = (id: string) => ({
          ...post(id),
          displayUrl: `https://scontent.cdninstagram.com/v/${id}.jpg`,
        });
        const store: CollectionStore = {
          ...db,
          retainImage: () => Effect.void,
        };
        const fetcher = async (url: string) => {
          if (url.includes("/3.jpg")) throw new Error("offline");
          return image(url);
        };
        yield* retainPostsEffect(
          store,
          "run-1",
          [withImage("1")],
          ["synthetic_venue"],
          20,
          fetcher
        );
        const result = yield* retainPostsEffect(
          store,
          "run-2",
          [
            withImage("1"),
            withImage("2"),
            withImage("2"),
            withImage("3"),
            noItems("quiet_one"),
          ],
          ["synthetic_venue", "quiet_one"],
          20,
          fetcher
        );
        expect(result).toMatchObject({
          posts: 3,
          changed: 2,
          unchanged: 1,
          failures: [],
          mediaFailed: [{ observation_id: "obs-2", position: 0 }],
        });
        expect([...result.observationIds].sort()).toEqual([
          "obs-0",
          "obs-1",
          "obs-2",
        ]);
        expect(observations.map((item) => item.post_id)).toEqual([
          "1",
          "2",
          "3",
        ]);
      })
  );

  it("flags accounts that reached the per-run ceiling", () => {
    expect(
      sourceCoverage(
        [post("1"), post("2"), post("3", "other")],
        ["synthetic_venue", "other"],
        2
      ).at_ceiling_sources
    ).toEqual(["synthetic_venue"]);
  });
});

/** The collection store's two media calls the retry makes, over in-memory observations and saved media. */
function mediaDb(
  observations: Array<{
    id: string;
    media_urls: string[];
    reviewed_at?: string;
  }>,
  media: Array<{ observation_id: string; position: number }>
) {
  const unreviewedMedia = Effect.sync(() =>
    observations
      .filter((item) => !item.reviewed_at)
      .map((item) => ({
        id: item.id,
        media_urls: item.media_urls,
        positions: media
          .filter((row) => row.observation_id === item.id)
          .map((row) => row.position),
      }))
      .filter((item) => item.positions.length < item.media_urls.length)
  );
  const retainImage = (observation_id: string, position: number) =>
    Effect.sync(() => {
      media.push({ observation_id, position });
    });
  const db = { unreviewedMedia, retainImage } satisfies Pick<
    CollectionStore,
    "unreviewedMedia" | "retainImage"
  >;
  return { db: db as unknown as CollectionStore, media };
}
const now = new Date("2026-11-16T12:00:00Z");
const signed = (name: string, expiry: Date) =>
  `https://scontent.cdninstagram.com/v/${name}.jpg?oh=sig&oe=${Math.floor(expiry.getTime() / 1000).toString(16)}`;
const image = async (url: string) => ({
  bytes: new Uint8Array([1]),
  content_type: "image/jpeg",
  sha256: "a".repeat(64),
  object_key: `${url.length}.jpg`,
});

describe("retrying missing images of unreviewed observations", () => {
  const later = new Date("2026-11-19T12:00:00Z"),
    earlier = new Date("2026-11-15T12:00:00Z");

  it.live(
    "saves a previously failed position, never refetches a saved one, and skips and reports an expired URL",
    () =>
      Effect.gen(function* () {
        const observations = [
          {
            id: "colon",
            media_urls: [
              signed("slide0", later),
              signed("slide1", later),
              signed("slide2", later),
            ],
          },
          { id: "old", media_urls: [signed("gone", earlier)] },
          {
            id: "done",
            media_urls: [signed("reviewed", later)],
            reviewed_at: "2026-11-15T13:00:00Z",
          },
        ];
        const { db, media } = mediaDb(observations, [
          { observation_id: "colon", position: 1 },
        ]);
        const fetched: string[] = [];
        const result = yield* retryMissingMediaEffect(db, {
          now,
          fetcher: async (url) => {
            fetched.push(url);
            return image(url);
          },
        });
        expect(fetched).toEqual([
          signed("slide0", later),
          signed("slide2", later),
        ]);
        expect(media).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ observation_id: "colon", position: 0 }),
            expect.objectContaining({ observation_id: "colon", position: 2 }),
          ])
        );
        expect(result).toEqual({
          attempted: 2,
          retained: 2,
          failed: [],
          deferred: [],
          expired: [
            {
              observation_id: "old",
              position: 0,
              expired_at: "2026-11-15T12:00:00.000Z",
            },
          ],
          serverFetched: [],
        });

        fetched.length = 0;
        const again = yield* retryMissingMediaEffect(db, {
          now,
          fetcher: async (url) => {
            fetched.push(url);
            return image(url);
          },
        });
        expect(fetched).toEqual([]);
        expect(again).toMatchObject({
          attempted: 0,
          retained: 0,
          expired: [{ observation_id: "old" }],
        });
      })
  );

  it.live(
    "reports a retry that fails again, skips observations collected this run, and caps downloads per run",
    () =>
      Effect.gen(function* () {
        const { db } = mediaDb(
          [
            { id: "flaky", media_urls: [signed("a", later)] },
            { id: "today", media_urls: [signed("b", later)] },
            {
              id: "big",
              media_urls: [
                signed("c", later),
                signed("d", later),
                signed("e", later),
              ],
            },
          ],
          []
        );
        const fetched: string[] = [];
        const result = yield* retryMissingMediaEffect(db, {
          now,
          cap: 2,
          skip: new Set(["today"]),
          fetcher: async (url) => {
            fetched.push(url);
            if (url.includes("/a.jpg")) throw new Error("offline");
            return image(url);
          },
        });
        expect(fetched).toEqual([signed("a", later), signed("c", later)]);
        expect(result).toEqual({
          attempted: 2,
          retained: 1,
          expired: [],
          failed: [{ observation_id: "flaky", position: 0, reason: "offline" }],
          deferred: [
            { observation_id: "big", position: 1 },
            { observation_id: "big", position: 2 },
          ],
          serverFetched: [],
        });
      })
  );

  it.live(
    "ends the pass on a storage failure, names it, and downloads nothing after it",
    () =>
      Effect.gen(function* () {
        const { db } = mediaDb(
          [
            {
              id: "first",
              media_urls: [signed("a", later), signed("b", later)],
            },
            { id: "second", media_urls: [signed("c", later)] },
          ],
          []
        );
        const store = {
          ...db,
          retainImage: () =>
            Effect.fail(
              new ImportOperationError({
                operation: "intake.store-image",
                message: "Intake API answered 503",
              })
            ),
        } as unknown as CollectionStore;
        const fetched: string[] = [];
        const result = yield* retryMissingMediaEffect(store, {
          now,
          fetcher: async (url) => {
            fetched.push(url);
            return image(url);
          },
        });
        expect(fetched).toEqual([signed("a", later)]);
        expect(result).toMatchObject({
          attempted: 1,
          retained: 0,
          failed: [],
          error:
            "Media retry stopped early: Intake API answered 503 (in intake.store-image); the next collect retries",
        });
      })
  );

  it.live("stops at its deadline, keeps what it saved, and says so", () =>
    Effect.gen(function* () {
      const { db, media } = mediaDb(
        [
          {
            id: "slow",
            media_urls: [signed("fast", later), signed("stuck", later)],
          },
        ],
        []
      );
      const result = yield* retryMissingMediaEffect(db, {
        now,
        deadlineMs: 50,
        fetcher: (url) =>
          url.includes("stuck") ? new Promise(() => {}) : image(url),
      });
      expect(media).toEqual([
        expect.objectContaining({ observation_id: "slow", position: 0 }),
      ]);
      expect(result).toMatchObject({
        attempted: 2,
        retained: 1,
        error: expect.stringContaining("deadline"),
      });
    })
  );

  it.live(
    "asks the Worker for connection failures and timeouts before headers, never for HTTP responses, body failures, or expiry",
    () =>
      Effect.gen(function* () {
        const missing = [
          signed("refused", later),
          signed("unreachable", later),
          signed("403", later),
          signed("503", later),
          signed("redirect", later),
          signed("bad-bytes", later),
          signed("broken-body", later),
          signed("timeout", later),
          signed("node-headers-timeout", later),
          signed("body-timeout", later),
          signed("expired", earlier),
        ];
        const { db } = mediaDb([{ id: "post", media_urls: missing }], []);
        const socketError = Object.assign(new Error("connection refused"), {
          code: "ConnectionRefused",
        });
        const upstream = async (url: string | URL | Request) => {
          switch (new URL(String(url)).pathname) {
            case "/v/refused.jpg":
              throw socketError;
            case "/v/unreachable.jpg":
              throw new TypeError("fetch failed", {
                cause: Object.assign(new Error("no route"), {
                  code: "ENETUNREACH",
                }),
              });
            case "/v/403.jpg":
              return new Response(null, { status: 403 });
            case "/v/503.jpg":
              return new Response(null, { status: 503 });
            case "/v/redirect.jpg":
              return new Response(null, { status: 302 });
            case "/v/bad-bytes.jpg":
              return new Response("not an image");
            case "/v/broken-body.jpg":
              return new Response(
                new ReadableStream({
                  pull: (controller) => controller.error(socketError),
                })
              );
            case "/v/timeout.jpg":
              throw new DOMException("deadline", "TimeoutError");
            case "/v/node-headers-timeout.jpg":
              throw new TypeError("fetch failed", {
                cause: Object.assign(new Error("headers timeout"), {
                  code: "UND_ERR_HEADERS_TIMEOUT",
                }),
              });
            case "/v/body-timeout.jpg":
              return new Response(
                new ReadableStream({
                  pull: (controller) =>
                    controller.error(
                      new DOMException("deadline", "TimeoutError")
                    ),
                })
              );
            default:
              throw new Error("Unexpected fetch");
          }
        };
        const network = vi.fn(upstream);
        const fetchAndRetainImage = vi.fn((_id: string, _position: number) =>
          Effect.succeed(null)
        );
        const result = yield* retryMissingMediaEffect(
          { ...db, fetchAndRetainImage },
          {
            now,
            fetcher: (url) => fetchInstagramImage(url, network as typeof fetch),
          }
        );
        const recovered = [0, 1, 7, 8];
        expect(fetchAndRetainImage.mock.calls).toEqual(
          recovered.map((position) => ["post", position])
        );
        expect(network.mock.calls.map(([url]) => url)).not.toContain(
          missing[10]
        );
        expect(result).toMatchObject({
          attempted: 10,
          retained: 4,
          serverFetched: recovered.map((position) => ({
            observation_id: "post",
            position,
          })),
          expired: [{ observation_id: "post", position: 10 }],
          failed: [
            { position: 2, reason: "answered 403" },
            { position: 3, reason: "answered 503" },
            { position: 4, reason: "redirected" },
            { position: 5, reason: expect.stringContaining("not an image") },
            {
              position: 6,
              reason: expect.stringContaining("connection refused"),
            },
            { position: 9, reason: "timed out after 15 s" },
          ],
        });
      })
  );

  it.live.each([
    "ConnectionClosed",
    "SocketClosed",
    "ERR_SOCKET_CLOSED",
    "UND_ERR_SOCKET",
    "ECONNRESET",
  ])("falls back on %s only before receiving headers", (code) =>
    Effect.gen(function* () {
      const { db } = mediaDb(
        [
          {
            id: "post",
            media_urls: [signed("headers", later), signed("body", later)],
          },
        ],
        []
      );
      const socket = Object.assign(new Error("connection closed"), { code });
      const error =
        code === "UND_ERR_SOCKET"
          ? new TypeError("fetch failed", { cause: socket })
          : socket;
      const network: typeof fetch = async (url) => {
        if (new URL(String(url)).pathname === "/v/headers.jpg") throw error;
        return new Response(
          new ReadableStream({ pull: (controller) => controller.error(error) })
        );
      };
      const fetchAndRetainImage = vi.fn((_id: string, _position: number) =>
        Effect.succeed(null)
      );
      const result = yield* retryMissingMediaEffect(
        { ...db, fetchAndRetainImage },
        {
          now,
          fetcher: (url) => fetchInstagramImage(url, network),
        }
      );
      expect(fetchAndRetainImage.mock.calls).toEqual([["post", 0]]);
      expect(result).toMatchObject({
        retained: 1,
        serverFetched: [{ observation_id: "post", position: 0 }],
        failed: [
          {
            observation_id: "post",
            position: 1,
            reason: expect.stringContaining(code),
          },
        ],
      });
    })
  );

  it("reads the hex expiry from a signed Instagram URL", () => {
    expect(
      signedUrlExpiry(
        "https://scontent.cdninstagram.com/v/x.jpg?oe=691E1234"
      )?.toISOString()
    ).toBe("2025-11-19T18:53:40.000Z");
    expect(
      signedUrlExpiry("https://scontent.cdninstagram.com/v/x.jpg")
    ).toBeNull();
    expect(signedUrlExpiry("not a url")).toBeNull();
  });
});
