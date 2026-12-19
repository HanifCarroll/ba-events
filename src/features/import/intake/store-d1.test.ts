/**
 * The intake on real Miniflare D1: transactional intake operations and the
 * operator flow (submit, preview, commit, venue, held) through `d1Intake`. Grants to anon/authenticated are not ported:
 * D1 has no roles, and the intake API's bearer token replaces them (intake-api.test.ts).
 */
import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "@effect/vitest";
import { Effect } from "effect";

import { applyCatalogFix } from "#features/instagram-publisher/catalog-fix.ts";
import {
  buildSearchDocument,
  CURRENT_EMBEDDING_VERSION,
} from "#shared/lib/ai/embeddings.ts";
import { reconcileCatalog } from "#shared/lib/db/vector-sync.ts";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { fakeR2 } from "../../../../tests/support/r2.ts";
import { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import { d1Catalog } from "../core/catalog-store-d1.ts";
import { describeImage } from "./collection.ts";
import { readOfficialPage } from "./official-page.ts";
import {
  commitPlanEffect,
  previewCandidateEffect,
  submitCandidateEffect,
} from "./service.ts";
import { d1Intake, importSourcesEffect } from "./store-d1.ts";
import type { IntakeStore } from "./store.ts";
import {
  heldBacklogEffect,
  resolveIntakeVenueEffect,
  decodeVenueRequest,
} from "./venues.ts";

let db: D1Database;
let dispose: () => Promise<void>;
let store: IntakeStore;
let evidence: R2Bucket & { objects: Map<string, Uint8Array> };
let artwork: R2Bucket & { objects: Map<string, Uint8Array> };
let vectors: ReturnType<typeof fakeVectorize>;
// Vitest only: under `bun test` these files' Miniflare work reliably tripped Bun's intermittent spawn failure (`connect
// ENOENT` on workerd's control pipe), which failed d1-schema.test.ts after them. Vitest runs them in every gate.
// shortcut: drop the skip once Bun's child_process extra-stdio bug is fixed or tests/support/d1.ts retries the start.
const bun = "Bun" in globalThis;
beforeAll(async () => {
  if (bun) return;
  ({ db, dispose } = await freshD1());
}, 60_000);
afterAll(async () => {
  if (bun) return;
  await dispose();
});

const TABLES = [
  "publisher_catalog_fixes",
  "vector_sync",
  "event_intake_protection",
  "event_source_evidence",
  "intake_plans",
  "intake_candidate_revisions",
  "intake_candidates",
  "intake_media",
  "intake_observations",
  "intake_runs",
  "instagram_sources",
  "venue_review_queue",
  "events",
  "venues",
];
beforeEach(async () => {
  if (bun) return;
  await db.batch([
    ...TABLES.map((table) => db.prepare(`DELETE FROM ${table}`)),
    db.prepare(`UPDATE intake_policy SET collection_enabled = 1, publishing_enabled = 1, data_detail_level = 'detailedData',
      run_cap_usd = 1.5, monthly_cap_usd = 18, posts_per_source = 20, collector_actor = 'apify~instagram-profile-scraper',
      profile_actor_build = '0.0.695', max_sources_per_run = 250`),
  ]);
  evidence = fakeR2();
  artwork = fakeR2();
  vectors = fakeVectorize();
  store = d1Intake({ db, evidence, artwork, vectors: vectors.index });
});

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const run = <A, E>(effect: Effect.Effect<A, E>) => effect;
const fails = <A>(effect: Effect.Effect<A, { message: string }>) =>
  Effect.map(Effect.flip(effect), (error) => error.message);
const HOUR = 3_600_000,
  DAY = 24 * HOUR;
const utc = (ms: number) =>
  new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const baToday = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date());
const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);

async function source(
  username = "synthetic_venue",
  authority = "venue",
  enabled = 1
) {
  await db
    .prepare(
      "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES (?, ?, ?, 'Synthetic fixture')"
    )
    .bind(username, authority, enabled)
    .run();
}
async function pastRun(daysAgo: number, state: string, createdAgoMs: number) {
  await db
    .prepare(
      "INSERT INTO intake_runs (id, local_date, state, reserved_usd, input, created_at) VALUES (?, ?, ?, 0.01, '{}', ?)"
    )
    .bind(
      id(),
      shiftDay(baToday(), -daysAgo),
      state,
      new Date(Date.now() - createdAgoMs).toISOString()
    )
    .run();
}
async function venue(
  name = "Synthetic Venue",
  neighborhood: string | null = "Palermo",
  address: string | null = "Ficticia 1234"
) {
  const venueId = id();
  await db
    .prepare(
      "INSERT INTO venues (id, name, neighborhood, address) VALUES (?, ?, ?, ?)"
    )
    .bind(venueId, name, neighborhood, address)
    .run();
  return venueId;
}
function observation(
  runId: string,
  caption = "Synthetic Jazz 20/11 21:00 Synthetic Venue",
  postId = "synthetic-post",
  username = "synthetic_venue",
  mediaUrls: string[] = []
) {
  return Effect.map(
    store.upsertObservation({
      run_id: runId,
      post_id: postId,
      source_username: username,
      post_url: "https://www.instagram.com/p/synthetic/",
      caption,
      published_at: null,
      content_hash: (caption.length.toString(16) + postId)
        .padEnd(64, "a")
        .slice(0, 64)
        .replace(/[^0-9a-f]/g, "a"),
      media_urls: mediaUrls,
    }),
    (row) => row.id
  );
}

describe.skipIf(bun)("reserve_instagram_collection on D1", () => {
  it.live(
    "computes the incremental window from the last succeeded run in legacy post-scraper mode: 2 hours before it, 7 days with none, never past 30 days",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE intake_policy SET collector_actor = 'apify~instagram-post-scraper'"
            )
            .run()
        );
        yield* Effect.promise(() => source());
        const window = Effect.fnUntraced(function* () {
          const reserved = yield* store.reserveCollection;
          yield* Effect.promise(() =>
            db
              .prepare("DELETE FROM intake_runs WHERE id = ?")
              .bind(reserved.id)
              .run()
          );
          return reserved.input.onlyPostsNewerThan as string;
        });
        const near = (expected: number, actual: string) =>
          expect(Math.abs(Date.parse(actual) - expected)).toBeLessThan(5_000);
        near(Date.now() - 7 * DAY, yield* window());
        yield* Effect.promise(() => pastRun(3, "succeeded", 27 * HOUR));
        yield* Effect.promise(() => pastRun(2, "failed", 3 * HOUR));
        yield* Effect.promise(() => pastRun(5, "succeeded", 5 * DAY));
        near(Date.now() - 29 * HOUR, yield* window());
        yield* Effect.promise(() =>
          db.prepare("DELETE FROM intake_runs").run()
        );
        yield* Effect.promise(() => pastRun(12, "succeeded", 12 * DAY));
        near(Date.now() - 12 * DAY - 2 * HOUR, yield* window());
        yield* Effect.promise(() =>
          db.prepare("DELETE FROM intake_runs").run()
        );
        yield* Effect.promise(() => pastRun(30, "succeeded", 30 * DAY - HOUR));
        near(Date.now() - 30 * DAY, yield* window());
        expect(yield* window()).toMatch(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
        );
      })
  );

  it.live(
    "selects only due enabled sources oldest-due first, bounds by max_sources_per_run, and returns no_due_sources when none are due",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source("never_polled"));
        yield* Effect.promise(() => source("overdue_venue"));
        yield* Effect.promise(() => source("future_venue"));
        yield* Effect.promise(() => source("disabled_venue", "venue", 0));
        const past = new Date(Date.now() - 6 * HOUR).toISOString();
        const future = new Date(Date.now() + 2 * DAY).toISOString();
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE instagram_sources SET next_poll_at = ?, last_polled_at = ? WHERE username = 'overdue_venue'"
            )
            .bind(past, new Date(Date.now() - 3 * DAY).toISOString())
            .run()
        );
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE instagram_sources SET next_poll_at = ?, last_polled_at = ? WHERE username = 'future_venue'"
            )
            .bind(future, new Date(Date.now() - HOUR).toISOString())
            .run()
        );
        yield* Effect.promise(() =>
          db.prepare("UPDATE intake_policy SET max_sources_per_run = 2").run()
        );

        const first = yield* run(store.reserveCollection);
        expect(first).toMatchObject({
          fresh: true,
          actor: "apify~instagram-profile-scraper",
          actor_build: "0.0.695",
          local_date: baToday(),
          state: "reserved",
          reserved_usd: 1.5,
          input: {
            usernames: ["never_polled", "overdue_venue"],
            includeAboutSection: false,
          },
        });
        expect(first.source_states?.map((s) => s.username)).toEqual(
          expect.arrayContaining(["never_polled", "overdue_venue"])
        );

        // Record poll schedules pushing both into the future, then clear today's run: next reserve should report no_due_sources.
        yield* run(
          store.recordSourcePolls!([
            {
              username: "never_polled",
              poll_interval_days: 5,
              last_polled_at: new Date().toISOString(),
              last_post_at: new Date(Date.now() - HOUR).toISOString(),
              next_poll_at: future,
              consecutive_empty_polls: 0,
            },
            {
              username: "overdue_venue",
              poll_interval_days: 7,
              last_polled_at: new Date().toISOString(),
              last_post_at: null,
              next_poll_at: future,
              consecutive_empty_polls: 1,
            },
          ])
        );
        yield* Effect.promise(() =>
          db.prepare("DELETE FROM intake_runs").run()
        );
        const noneDue = yield* run(store.reserveCollection);
        expect(noneDue).toMatchObject({
          no_due_sources: true,
          fresh: false,
          reserved_usd: 0,
          input: { usernames: [] },
        });
        expect(
          (yield* Effect.promise(() =>
            db
              .prepare("SELECT count(*) AS n FROM intake_runs")
              .first<{ n: number }>()
          ))!.n
        ).toBe(0);
      })
  );

  it.live(
    "takes the ceiling and detail level from the policy in legacy post-scraper mode and reserves one paid run per Buenos Aires date",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE intake_policy SET collector_actor = 'apify~instagram-post-scraper', data_detail_level = 'basicData'"
            )
            .run()
        );
        yield* Effect.promise(() => source());
        yield* Effect.promise(() => source("synthetic_off", "venue", 0));
        yield* Effect.promise(() => source("another_venue"));
        const first = yield* run(store.reserveCollection);
        expect(first).toMatchObject({
          fresh: true,
          actor: "apify~instagram-post-scraper",
          actor_build: "0.0.679",
          local_date: baToday(),
          state: "reserved",
          reserved_usd: 1.5,
          input: {
            username: ["another_venue", "synthetic_venue"],
            resultsLimit: 20,
            dataDetailLevel: "basicData",
            skipPinnedPosts: false,
            includeMusicData: false,
          },
        });
        const second = yield* run(store.reserveCollection);
        expect(second).toMatchObject({ fresh: false, id: first.id });
        expect(
          (yield* Effect.promise(() =>
            db
              .prepare("SELECT count(*) AS n FROM intake_runs")
              .first<{ n: number }>()
          ))!.n
        ).toBe(1);
      })
  );

  it.live(
    "reports reservation spend with each unmeasured run at its own reserved amount",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const completed = yield* run(store.reserveCollection);
        const { local_date: day } = completed;
        if (typeof day !== "string")
          throw new Error("Reservation did not return a local date");
        const month = day.slice(0, 7);
        const [unmeasured, released] = ["01", "02", "03"]
          .map((ordinal) => `${month}-${ordinal}`)
          .filter((date) => date !== day);
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO intake_runs (id, local_date, state, reserved_usd, charged_usd, input)
      VALUES (?, ?, 'failed', 2, NULL, '{}'), (?, ?, 'failed', 3, 0, '{}')`)
            .bind(id(), unmeasured, id(), released)
            .run()
        );
        expect(
          yield* run(
            store.updateRun(completed.id, {
              state: "succeeded",
              charged_usd: 0.5,
              completed_at: utc(Date.now()),
            })
          )
        ).toEqual({
          charged_usd: 0.5,
          unmeasured_runs: 1,
          reserved_or_charged_usd: 2.5,
        });
      })
  );

  it.live(
    "lets only one concurrent retry reclaim a released day and refuses a stale release",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const first = yield* run(store.reserveCollection);
        yield* run(store.releaseCollection(first.id, first.created_at));
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE intake_policy SET run_cap_usd = 2, monthly_cap_usd = 2, max_sources_per_run = 10"
            )
            .run()
        );

        const retries = yield* Effect.all(
          [store.reserveCollection, store.reserveCollection],
          { concurrency: "unbounded" }
        );
        expect(retries.filter((row) => row.fresh)).toHaveLength(1);
        const winner = retries.find((row) => row.fresh)!;
        expect(winner).toMatchObject({
          id: first.id,
          state: "reserved",
          reserved_usd: 2,
          charged_usd: null,
          completed_at: null,
          input: { usernames: ["synthetic_venue"], includeAboutSection: false },
        });
        expect(winner.created_at > first.created_at).toBe(true);
        expect(retries.find((row) => !row.fresh)).toMatchObject({
          id: first.id,
          created_at: winner.created_at,
        });
        expect(
          yield* fails(store.releaseCollection(first.id, first.created_at))
        ).toBe("Collection reservation is no longer eligible for release");
        expect(yield* run(store.reserveCollection)).toMatchObject({
          id: first.id,
          state: "reserved",
          fresh: false,
          charged_usd: null,
        });
      })
  );

  it.live(
    "rechecks the calendar-month cap before renewing a released day",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const first = yield* run(store.reserveCollection);
        yield* run(store.releaseCollection(first.id, first.created_at));
        yield* Effect.promise(() =>
          db.prepare("UPDATE intake_policy SET monthly_cap_usd = 1").run()
        );
        expect(yield* fails(store.reserveCollection)).toBe(
          "Monthly collection budget exhausted"
        );
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT id, state, charged_usd FROM intake_runs").first()
          )
        ).toEqual({ id: first.id, state: "failed", charged_usd: 0 });
      })
  );

  it.live(
    "does not release or reclaim a paid run even if Apify reported zero charges",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const first = yield* run(store.reserveCollection);
        yield* run(
          store.updateRun(first.id, {
            state: "started",
            apify_run_id: "paid-run",
            dataset_id: "dataset",
          })
        );
        expect(
          yield* fails(store.releaseCollection(first.id, first.created_at))
        ).toBe("Collection reservation is no longer eligible for release");
        yield* run(
          store.updateRun(first.id, { state: "failed", charged_usd: 0 })
        );
        expect(yield* run(store.reserveCollection)).toMatchObject({
          id: first.id,
          state: "failed",
          fresh: false,
          apify_run_id: "paid-run",
        });
      })
  );

  it.live(
    "refuses a disabled switch, an exhausted month, and an empty or oversized watchlist",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          db.prepare("UPDATE intake_policy SET collection_enabled = 0").run()
        );
        expect(yield* fails(store.reserveCollection)).toBe(
          "Instagram collection is not enabled"
        );
        yield* Effect.promise(() =>
          db.prepare("UPDATE intake_policy SET collection_enabled = 1").run()
        );
        expect(yield* fails(store.reserveCollection)).toBe(
          "Source watchlist exceeds policy or is empty"
        );
        yield* Effect.promise(() => source());
        yield* Effect.promise(() => source("second_venue"));
        yield* Effect.promise(() =>
          db.prepare("UPDATE intake_policy SET max_sources = 1").run()
        );
        expect(yield* fails(store.reserveCollection)).toBe(
          "Source watchlist exceeds policy or is empty"
        );
        yield* Effect.promise(() =>
          db.prepare("UPDATE intake_policy SET max_sources = 200").run()
        );
        const today = baToday();
        if (today.slice(8) !== "01") {
          // a run earlier this month
          yield* Effect.promise(() =>
            db
              .prepare(
                "INSERT INTO intake_runs (id, local_date, state, reserved_usd, charged_usd, input) VALUES (?, ?, 'succeeded', 5, 17, '{}')"
              )
              .bind(id(), `${today.slice(0, 8)}01`)
              .run()
          );
          expect(yield* fails(store.reserveCollection)).toBe(
            "Monthly collection budget exhausted"
          );
        }
      })
  );
});

describe.skipIf(bun)("submit_intake_candidate on D1", () => {
  it.live(
    "keeps the revision for a repeated payload, refuses a stale revision, and records every revision",
    () =>
      Effect.gen(function* () {
        const candidate = id();
        expect(
          yield* run(
            store.submitCandidate(candidate, 0, {
              name: "Synthetic candidate",
            } as never)
          )
        ).toMatchObject({ revision: 1 });
        expect(
          yield* run(
            store.submitCandidate(candidate, 0, {
              name: "Synthetic candidate",
            } as never)
          )
        ).toMatchObject({ revision: 1 });
        expect(
          yield* fails(
            store.submitCandidate(candidate, 0, {
              name: "Changed candidate",
            } as never)
          )
        ).toBe("Candidate revision conflict");
        expect(
          yield* run(
            store.submitCandidate(candidate, 1, {
              name: "Changed candidate",
            } as never)
          )
        ).toMatchObject({
          revision: 2,
          payload: { name: "Changed candidate" },
        });
        const revisions = (yield* Effect.promise(() =>
          db
            .prepare(
              "SELECT revision FROM intake_candidate_revisions WHERE candidate_id = ? ORDER BY revision"
            )
            .bind(candidate)
            .all()
        )).results;
        expect(revisions).toEqual([{ revision: 1 }, { revision: 2 }]);
      })
  );
});

describe.skipIf(bun)("commit_intake_plan on D1", () => {
  const body = (venueId: string, fields: Record<string, unknown> = {}) => ({
    name: "Synthetic Jazz",
    starts_at: "2026-11-21T00:00:00Z",
    time_tba: false,
    venue_id: venueId,
    categories: ["music"],
    source: "instagram",
    status: "scheduled",
    is_free: false,
    embedding: new Array(1536).fill(0.1),
    search_document: "Synthetic Jazz",
    embedding_version: 2,
    enrichment_status: "skipped",
    description_unavailable: true,
    ...fields,
  });
  const plan = Effect.fnUntraced(function* (
    candidate: string,
    revision: number,
    action: "create" | "update" | "link",
    eventId: string,
    payload: object,
    evidence: object[]
  ) {
    const expected =
      action === "create"
        ? null
        : (yield* Effect.promise(() =>
            db
              .prepare("SELECT updated_at FROM events WHERE id = ?")
              .bind(eventId)
              .first<{ updated_at: string }>()
          ))!.updated_at;
    const inserted = yield* store.insertPlan({
      candidate_id: candidate,
      revision,
      action,
      event_id: eventId,
      expected_event_updated_at: expected,
      payload: payload as never,
      artwork_media_id: null,
      evidence: evidence as never,
      reasons: [],
    });
    return inserted.id;
  });

  it.live(
    "is idempotent, keeps one identity across a reschedule, protects the correction, and rejects stale evidence without a receipt",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(runId);
        const candidate = id(),
          event = id();
        yield* run(
          store.submitCandidate(candidate, 0, {
            name: "Synthetic candidate",
          } as never)
        );
        const created = yield* plan(
          candidate,
          1,
          "create",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        const first = yield* run(store.commitPlan(created));
        const second = yield* run(store.commitPlan(created));
        expect(second).toEqual(first);
        expect(first).toMatchObject({
          action: "create",
          event_id: event,
          previous_event: null,
        });
        expect(
          (yield* Effect.promise(() =>
            db
              .prepare("SELECT count(*) AS n FROM events")
              .first<{ n: number }>()
          ))!.n
        ).toBe(1);
        expect(vectors.vectors.get(event)).toMatchObject({
          metadata: {
            status: "scheduled",
            starts_at: Date.parse("2026-11-21T00:00:00Z"),
          },
        });

        yield* run(
          store.submitCandidate(candidate, 1, { name: "Rescheduled" } as never)
        );
        const revised = yield* plan(
          candidate,
          2,
          "update",
          event,
          body(venueId, {
            starts_at: "2026-12-02T00:00:00Z",
            status: "canceled",
            embedding: undefined,
          }),
          [{ observation_id: post, fields: ["date", "time", "status"] }]
        );
        expect(yield* run(store.commitPlan(revised))).toMatchObject({
          action: "update",
          previous_event: { id: event, status: "scheduled" },
        });
        expect(vectors.vectors.get(event)?.metadata).toEqual({
          status: "canceled",
          starts_at: Date.parse("2026-12-02T00:00:00Z"),
          ends_at: 0,
          scope: "unknown",
        });
        expect(vectors.vectors.get(event)?.values[0]).toBeCloseTo(0.1);

        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE events SET starts_at = '2026-11-21T00:00:00.000Z', status = 'scheduled', name = 'Stale platform name', search_document = 'Stale' WHERE id = ?"
            )
            .bind(event)
            .run()
        );
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT name, status, starts_at, search_document FROM events WHERE id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual({
          name: "Synthetic Jazz",
          status: "canceled",
          starts_at: "2026-12-02T00:00:00.000Z",
          search_document: "Synthetic Jazz",
        });
        expect(
          (yield* Effect.promise(() =>
            db
              .prepare("SELECT count(*) AS n FROM events")
              .first<{ n: number }>()
          ))!.n
        ).toBe(1);
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT count(*) AS n FROM write_context").first()
          )
        ).toEqual({ n: 0 });

        yield* run(
          store.submitCandidate(candidate, 2, { name: "Correction" } as never)
        );
        const stale = yield* plan(
          candidate,
          3,
          "update",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO intake_observations (id, run_id, post_id, source_username, post_url, caption, content_hash, observed_at)
      VALUES (?, ?, 'synthetic-post', 'synthetic_venue', 'https://www.instagram.com/p/synthetic/', 'Changed evidence', ?, ?)`)
            .bind(
              id(),
              runId,
              "b".repeat(64),
              new Date(Date.now() + 1000).toISOString()
            )
            .run()
        );
        expect(yield* fails(store.commitPlan(stale))).toBe(
          "Source changed after review"
        );
        expect((yield* run(store.plan(stale))).receipt).toBeNull();
      })
  );

  it.live(
    "refuses new and previously prepared venue text for a hidden-location target",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue("PrivateVenueToken"));
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const candidate = id(),
          event = id();
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id, name, starts_at, source, location_hidden, search_document)
      VALUES (?, 'Synthetic Jazz', '2026-11-21T00:00:00.000Z', 'luma', 1, 'Synthetic Jazz')`)
            .bind(event)
            .run()
        );
        const metadata = {
          status: "scheduled",
          starts_at: Date.parse("2026-11-21T00:00:00Z"),
        };
        vectors.vectors.set(event, { id: event, values: [0.1], metadata });
        yield* run(
          store.submitCandidate(candidate, 0, {
            name: "Synthetic Jazz",
          } as never)
        );
        const cited = [{ observation_id: post, fields: ["venue"] }];
        const unprepared = yield* plan(
          candidate,
          1,
          "update",
          event,
          body(venueId, { embedding: undefined, search_document: undefined }),
          cited
        );
        const embed = vi.fn(async () => ({
          searchDocument: "Synthetic Jazz. Venue: PrivateVenueToken",
          embedding: new Array(1536).fill(0.9),
        }));
        const presentation = vi.fn(async () => ({
          description_display_es: null,
          description_display_en: null,
          description_summary_es: null,
          description_summary_en: null,
        }));
        const reason =
          "Intake cannot attach a venue to a hidden-location event";
        expect(
          yield* fails(
            commitPlanEffect(store, unprepared, { embed, presentation })
          )
        ).toBe(reason);
        expect(embed).not.toHaveBeenCalled();
        expect((yield* run(store.plan(unprepared))).receipt).toBeNull();

        const prepared = yield* plan(
          candidate,
          1,
          "update",
          event,
          body(venueId, {
            search_document: "Synthetic Jazz. Venue: PrivateVenueToken",
          }),
          cited
        );
        expect(yield* fails(store.commitPlan(prepared))).toBe(reason);
        expect((yield* run(store.plan(prepared))).receipt).toBeNull();
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT venue_id, search_document FROM events WHERE id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual({ venue_id: null, search_document: "Synthetic Jazz" });
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT count(*) AS n FROM events_fts WHERE events_fts MATCH 'PrivateVenueToken'"
              )
              .first("n")
          )
        ).toBe(0);
        expect(vectors.vectors.get(event)).toEqual({
          id: event,
          values: [0.1],
          metadata,
        });
        expect(
          yield* Effect.promise(() =>
            db
              .prepare("SELECT event_id FROM vector_sync WHERE event_id = ?")
              .bind(event)
              .first()
          )
        ).toBeNull();
      }),
    15_000
  );

  it.live(
    "keeps a publisher correction against fresh direct intake evidence and an importer update",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const candidate = id(),
          event = id();
        yield* run(
          store.submitCandidate(candidate, 0, { name: "Original" } as never)
        );
        const created = yield* plan(
          candidate,
          1,
          "create",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        const original = yield* run(store.commitPlan(created));
        yield* run(
          store.submitCandidate(candidate, 1, {
            name: "Confirmed by venue",
          } as never)
        );
        const payload = body(venueId, {
          name: "Confirmed by venue",
          search_document: "Confirmed by venue",
        });
        const cited = [{ observation_id: post, fields: ["name"] }];
        const stale = yield* plan(
          candidate,
          2,
          "update",
          event,
          payload,
          cited
        );
        const authority = yield* Effect.promise(() =>
          db
            .prepare("SELECT * FROM event_intake_protection WHERE event_id = ?")
            .bind(event)
            .first()
        );
        const query = async (sql: string, params: string[]) =>
          (
            await db
              .prepare(sql)
              .bind(...params)
              .all()
          ).results;
        yield* Effect.promise(() =>
          applyCatalogFix(
            query,
            {
              id: event,
              field: "name",
              from: "Synthetic Jazz",
              to: "Publisher correction",
              allOccurrences: false,
              evidence: "Synthetic program",
            },
            id
          )
        );
        expect(
          yield* Effect.promise(() =>
            db
              .prepare("SELECT name FROM events WHERE id = ?")
              .bind(event)
              .first("name")
          )
        ).toBe("Publisher correction");
        expect(
          yield* Effect.promise(() =>
            db
              .prepare("SELECT event_id FROM vector_sync WHERE event_id = ?")
              .bind(event)
              .first("event_id")
          )
        ).toBe(event);
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT * FROM event_intake_protection WHERE event_id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual(authority);
        expect(yield* fails(store.commitPlan(stale))).toBe(
          "Catalog changed after preview"
        );
        expect((yield* run(store.plan(stale))).receipt).toBeNull();
        expect(yield* run(commitPlanEffect(store, created))).toEqual(original);
        expect(
          yield* Effect.promise(() =>
            db
              .prepare("SELECT event_id FROM vector_sync WHERE event_id = ?")
              .bind(event)
              .first("event_id")
          )
        ).toBe(event);

        const readback = () =>
          db
            .prepare(
              "SELECT name, image_url, min_age, search_document, embedding_version FROM events WHERE id = ?"
            )
            .bind(event)
            .first();
        const before = yield* Effect.promise(() => readback());
        const newer = yield* observation(
          (yield* run(store.reserveCollection)).id,
          "Confirmed by venue",
          "newer-post"
        );
        const fresh = yield* plan(
          candidate,
          2,
          "update",
          event,
          {
            ...payload,
            embedding: undefined,
            image_url: "https://example.test/artwork.jpg",
          },
          [{ observation_id: newer, fields: ["name"] }]
        );
        const embed = vi.fn(async () => {
          throw new Error(
            "A refused name must not reach the embedding provider"
          );
        });
        const presentation = async () => {
          throw new Error(
            "A name-only correction does not change descriptions"
          );
        };
        const receipt = yield* run(
          commitPlanEffect(store, fresh, { embed, presentation })
        );
        expect(embed).not.toHaveBeenCalled();
        expect(receipt).toMatchObject({
          previous_event: { name: "Publisher correction" },
          kept: ["name"],
        });
        const afterIntake = yield* Effect.promise(() => readback());
        expect(afterIntake).toEqual({
          ...before,
          image_url: "https://example.test/artwork.jpg",
        });
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT plan_id FROM event_intake_protection WHERE event_id = ?"
              )
              .bind(event)
              .first("plan_id")
          )
        ).toBe(fresh);

        const catalog = d1Catalog(db, vectors.index);
        const importer = yield* Effect.promise(() =>
          catalog.updateEvent(event, {
            name: "Importer conflict",
            search_document: "Importer conflict",
            embedding: [0.9],
            min_age: 18,
          })
        );
        expect(importer).toEqual({
          applied: ["min_age"],
          kept: ["name", "search_document"],
          vectorUpdated: false,
        });
        const afterImporter = yield* Effect.promise(() => readback());
        expect(afterImporter).toEqual({ ...afterIntake, min_age: 18 });
        expect(vectors.vectors.get(event)?.values[0]).toBeCloseTo(0.1);
        if (process.env.SHOW_PUBLISHER_PRECEDENCE_PROOF === "1") {
          console.log(
            JSON.stringify(
              {
                before,
                intake: { kept: receipt.kept, after: afterIntake },
                importer: { ...importer, after: afterImporter },
              },
              null,
              2
            )
          );
        }

        yield* Effect.promise(() =>
          applyCatalogFix(
            query,
            {
              id: event,
              field: "name",
              from: "Publisher correction",
              to: "Second publisher correction",
              allOccurrences: false,
              evidence: "Updated synthetic program",
            },
            id
          )
        );
        expect(yield* Effect.promise(() => readback())).toMatchObject({
          name: "Second publisher correction",
        });
      }),
    15_000
  );

  it.live(
    "refuses held, expired and superseded plans, curator corrections, and a duplicate that appeared after preview",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        yield* Effect.promise(() => source("synthetic_curator", "curator"));
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(runId);
        const curated = yield* observation(
          runId,
          "Repost",
          "curator-post",
          "synthetic_curator"
        );
        const candidate = id(),
          event = id();
        yield* run(store.submitCandidate(candidate, 0, { name: "A" } as never));
        const held = (yield* run(
          store.insertPlan({
            candidate_id: candidate,
            revision: 1,
            action: "held",
            event_id: event,
            expected_event_updated_at: null,
            payload: body(venueId) as never,
            artwork_media_id: null,
            evidence: [{ observation_id: post }] as never,
            reasons: ["Held"],
          })
        )).id;
        expect(yield* fails(store.commitPlan(held))).toBe(
          "Plan is held or expired"
        );
        const expired = yield* plan(
          candidate,
          1,
          "create",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE intake_plans SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?"
            )
            .bind(expired)
            .run()
        );
        expect(yield* fails(store.commitPlan(expired))).toBe(
          "Plan is held or expired"
        );
        const superseded = yield* plan(
          candidate,
          1,
          "create",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        yield* run(store.submitCandidate(candidate, 1, { name: "B" } as never));
        expect(yield* fails(store.commitPlan(superseded))).toBe(
          "Candidate changed after preview"
        );

        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO events (id, name, starts_at, venue_id, source) VALUES (?, 'SYNTHETIC JAZZ', '2026-11-21T00:00:00.000Z', ?, 'luma')"
            )
            .bind(id(), venueId)
            .run()
        );
        const duplicate = yield* plan(
          candidate,
          2,
          "create",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        expect(yield* fails(store.commitPlan(duplicate))).toBe(
          "A matching event appeared after preview"
        );

        const listed = id();
        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO events (id, name, starts_at, venue_id, source) VALUES (?, 'Listed', '2026-11-22T00:00:00.000Z', ?, 'luma')"
            )
            .bind(listed, venueId)
            .run()
        );
        const correction = yield* plan(
          candidate,
          2,
          "update",
          listed,
          body(venueId, { status: "canceled" }),
          [{ observation_id: curated, fields: ["status"] }]
        );
        expect(yield* fails(store.commitPlan(correction))).toBe(
          "Correction needs current organizer or venue evidence"
        );
        const unsupported = yield* plan(
          candidate,
          2,
          "update",
          listed,
          body(venueId, { status: "canceled" }),
          [{ observation_id: post, fields: ["name"] }]
        );
        expect(yield* fails(store.commitPlan(unsupported))).toBe(
          "Correction field lacks current direct evidence: status"
        );
        yield* Effect.promise(() =>
          db.prepare("UPDATE intake_policy SET publishing_enabled = 0").run()
        );
        expect(yield* fails(store.checkPlan(unsupported))).toBe(
          "Publishing is not enabled"
        );
        expect(
          (yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT count(*) AS n FROM intake_plans WHERE receipt IS NOT NULL"
              )
              .first<{ n: number }>()
          ))!.n
        ).toBe(0);
      })
  );

  it.live(
    "restores a missed vector when a committed plan is committed again",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(runId);
        const candidate = id(),
          event = id();
        yield* run(store.submitCandidate(candidate, 0, { name: "A" } as never));
        const created = yield* plan(
          candidate,
          1,
          "create",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        vectors.failUpserts(1);
        expect(yield* fails(store.commitPlan(created))).toContain(
          "Vectorize unavailable"
        );
        expect((yield* run(store.plan(created))).receipt).not.toBeNull();
        expect(vectors.vectors.has(event)).toBe(false);
        // Left queued for the nightly reconcile until the vector lands.
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT count(*) AS n FROM vector_sync WHERE event_id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual({ n: 1 });
        expect(yield* run(commitPlanEffect(store, created))).toMatchObject({
          event_id: event,
        });
        expect(vectors.vectors.has(event)).toBe(true);
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT count(*) AS n FROM vector_sync").first()
          )
        ).toEqual({ n: 0 });
      })
  );

  it.live.each([false, true])(
    "queues a search repair after a reschedule reads stale vector values (earlier upsert succeeded: %s)",
    (succeeded) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const candidate = id(),
          event = id();
        yield* run(store.submitCandidate(candidate, 0, { name: "A" } as never));
        const createdPlan = yield* plan(
          candidate,
          1,
          "create",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        yield* run(store.commitPlan(createdPlan));

        yield* run(store.submitCandidate(candidate, 1, { name: "B" } as never));
        const corrected = {
          name: "New Title",
          search_document: "New search document",
        };
        const titlePlan = yield* plan(
          candidate,
          2,
          "update",
          event,
          body(venueId, { ...corrected, embedding: new Array(1536).fill(0.4) }),
          [{ observation_id: post }]
        );
        if (succeeded) {
          const stale = yield* Effect.promise(() =>
            vectors.index.getByIds([event])
          );
          expect(yield* run(store.commitPlan(titlePlan))).toMatchObject({
            action: "update",
          });
          expect(vectors.vectors.get(event)?.values[0]).toBeCloseTo(0.4);
          expect(
            yield* Effect.promise(() =>
              db.prepare("SELECT event_id FROM vector_sync").first()
            )
          ).toBeNull();
          vi.spyOn(vectors.index, "getByIds").mockResolvedValueOnce(stale);
        } else {
          vectors.failUpserts(1);
          expect(yield* fails(store.commitPlan(titlePlan))).toContain(
            "Vectorize unavailable"
          );
        }

        yield* run(store.submitCandidate(candidate, 2, { name: "C" } as never));
        const starts_at = "2026-12-02T00:00:00Z";
        const reschedule = yield* plan(
          candidate,
          3,
          "update",
          event,
          body(venueId, { ...corrected, starts_at, embedding: undefined }),
          [{ observation_id: post, fields: ["date", "time"] }]
        );
        expect(yield* run(store.commitPlan(reschedule))).toMatchObject({
          action: "update",
        });
        expect(vectors.vectors.get(event)).toMatchObject({
          metadata: { status: "scheduled", starts_at: Date.parse(starts_at) },
        });
        expect(vectors.vectors.get(event)?.values[0]).toBeCloseTo(0.1);
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT event_id FROM vector_sync").first()
          )
        ).toEqual({ event_id: event });
      })
  );

  it.live(
    "does not replay a prepared vector superseded by nightly search repair",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const candidate = id(),
          event = id();
        yield* run(store.submitCandidate(candidate, 0, { name: "A" } as never));
        const created = yield* plan(
          candidate,
          1,
          "create",
          event,
          body(venueId, { embedding_version: 1 }),
          [{ observation_id: post }]
        );
        const receipt = yield* run(commitPlanEffect(store, created));
        expect(
          yield* Effect.promise(() =>
            reconcileCatalog(db, vectors.index, {
              embed: async () => ({
                embedding: [0.5],
                searchDocument: "Rebuilt Jazz",
              }),
            })
          )
        ).toMatchObject({ reembedded: 1 });
        // A later repair can still be pending even though the old plan is this event's latest accepted intake plan.
        yield* Effect.promise(() =>
          db
            .prepare("INSERT INTO vector_sync (event_id) VALUES (?)")
            .bind(event)
            .run()
        );
        expect(yield* run(commitPlanEffect(store, created))).toEqual(receipt);
        expect(vectors.vectors.get(event)?.values).toEqual([0.5]);
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT event_id FROM vector_sync").first()
          )
        ).toEqual({ event_id: event });
      })
  );

  it.live(
    "never replaces a later correction's vector when an older plan is committed again",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(runId);
        const candidate = id(),
          event = id();
        yield* run(store.submitCandidate(candidate, 0, { name: "A" } as never));
        const first = yield* plan(
          candidate,
          1,
          "create",
          event,
          body(venueId),
          [{ observation_id: post }]
        );
        yield* run(store.commitPlan(first));
        yield* run(store.submitCandidate(candidate, 1, { name: "B" } as never));
        const correction = yield* plan(
          candidate,
          2,
          "update",
          event,
          body(venueId, {
            name: "Synthetic Jazz Corrected",
            search_document: "Synthetic Jazz Corrected",
            embedding: new Array(1536).fill(0.3),
          }),
          [{ observation_id: post }]
        );
        yield* run(store.commitPlan(correction));
        expect(vectors.vectors.get(event)?.values[0]).toBeCloseTo(0.3);
        expect(yield* run(commitPlanEffect(store, first))).toMatchObject({
          plan_id: first,
          event_id: event,
        });
        expect(vectors.vectors.get(event)?.values[0]).toBeCloseTo(0.3);
      })
  );
});

describe.skipIf(bun)("the operator flow on D1", () => {
  const candidateInput = (
    candidate: string,
    post: string,
    venueId: string | null,
    fields: Record<string, unknown> = {}
  ) => ({
    id: candidate,
    expected_revision: 0,
    intent: "create",
    target_event_id: null,
    name: "Synthetic Jazz",
    date: shiftDay(baToday(), 5),
    time: "21:00",
    venue_name: "Synthetic Venue",
    venue_id: venueId,
    description_es: null,
    description_en: null,
    categories: ["music"],
    status: "scheduled",
    price_kind: "unknown",
    price_ars: null,
    price_note: null,
    ticket_url: null,
    artwork_media_id: null,
    artwork_note: "No suitable retained image",
    issues: [],
    notes: "",
    evidence: [
      {
        observation_id: post,
        fields: ["name", "date", "time", "venue"],
        excerpt: "Synthetic Jazz 20/11 21:00 Synthetic Venue",
        media_id: null,
      },
    ],
    ...fields,
  });
  const publishers = {
    embed: async () => ({
      embedding: new Array(1536).fill(0.2),
      searchDocument: "Synthetic Jazz | Synthetic Venue",
    }),
    presentation: async () => ({
      description_display_es: null,
      description_display_en: null,
      description_summary_es: null,
      description_summary_en: null,
    }),
  };

  it.live(
    "keeps the end and original doors when a locked start refuses the proposed schedule",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue()),
          event = id(),
          day = shiftDay(baToday(), 4),
          proposedDay = shiftDay(day, 2);
        const at = (date: string, time: string) =>
          new Date(`${date}T${time}:00-03:00`).toISOString();
        const startsAt = at(day, "21:00"),
          endsAt = at(day, "23:00"),
          doorsAt = at(day, "19:00");
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id,name,starts_at,ends_at,doors_at,venue_id,categories,source,search_document)
      VALUES (?, 'Synthetic Jazz', ?, ?, ?, ?, '["music"]', 'luma', 'Original search')`)
            .bind(event, at(day, "20:00"), endsAt, doorsAt, venueId)
            .run()
        );
        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO publisher_catalog_fixes (operation, field, changes) VALUES ('start', 'starts_at', ?)"
            )
            .bind(
              JSON.stringify([
                {
                  id: event,
                  to: startsAt,
                  document: "Original search",
                  version: 2,
                },
              ])
            )
            .run()
        );
        const excerpt = "Synthetic Jazz at Synthetic Venue";
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id,
          excerpt
        );
        const candidate = id();
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              intent: "update",
              target_event_id: event,
              date: proposedDay,
              time: null,
              doors_time: "20:00",
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "venue"],
                  excerpt,
                  media_id: null,
                },
              ],
            })
          )
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        expect(preview).toMatchObject({
          action: "update",
          reasons: [],
          payload: { starts_at: at(proposedDay, "00:00"), ends_at: endsAt },
        });
        expect(
          yield* run(commitPlanEffect(store, preview.id, publishers))
        ).toMatchObject({ kept: ["starts_at"] });
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT starts_at, ends_at, time_tba, doors_at FROM events WHERE id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual({
          starts_at: startsAt,
          ends_at: endsAt,
          time_tba: 0,
          doors_at: doorsAt,
        });
      }),
    15_000
  );

  it.live(
    "skips evidence for kept admission and status so independently sourced credits can commit",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue()),
          event = id(),
          date = shiftDay(baToday(), 5);
        const startsAt = new Date(`${date}T21:00:00-03:00`).toISOString();
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id,name,starts_at,venue_id,categories,source,search_document)
      VALUES (?, 'Synthetic Jazz', ?, ?, '["music"]', 'luma', 'Original search')`)
            .bind(event, startsAt, venueId)
            .run()
        );
        yield* Effect.promise(() =>
          db.batch(
            (
              [
                ["price", 1500],
                ["status", "scheduled"],
              ] as const
            ).map(([field, to]) =>
              db
                .prepare(
                  "INSERT INTO publisher_catalog_fixes (operation, field, changes) VALUES (?, ?, ?)"
                )
                .bind(
                  field,
                  field,
                  JSON.stringify([
                    { id: event, to, document: "Original search", version: 2 },
                  ])
                )
            )
          )
        );
        const excerpt =
          "Synthetic Jazz 21:00 en Synthetic Venue, organiza Nube";
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id,
          excerpt
        );
        const candidate = id();
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              intent: "update",
              target_event_id: event,
              date,
              status: "canceled",
              price_kind: "free",
              organizer: { name: "Nube" },
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "date", "time", "venue", "organizer"],
                  excerpt,
                  media_id: null,
                },
                {
                  kind: "official_page",
                  fields: ["price"],
                  excerpt: "Entrada libre",
                  url: "https://example.test/admission",
                },
              ],
            })
          )
        );
        const readPage = vi.fn(async () => {
          throw new Error(
            "A page cited only for a refused price must not be read"
          );
        });
        const preview = yield* run(
          previewCandidateEffect(store, candidate, new Date(), readPage)
        );
        expect(preview).toMatchObject({ action: "update", reasons: [] });
        const embed = vi.fn(async () => {
          throw new Error("Refused admission must not be embedded");
        });
        const receipt = yield* run(
          commitPlanEffect(store, preview.id, {
            ...publishers,
            readPage,
            embed,
          })
        );
        expect(readPage).not.toHaveBeenCalled();
        expect(embed).not.toHaveBeenCalled();
        expect(receipt).toMatchObject({ kept: ["price", "is_free", "status"] });
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT price, is_free, status, organizer_name, search_document FROM events WHERE id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual({
          price: 1500,
          is_free: 0,
          status: "scheduled",
          organizer_name: "Nube",
          search_document: "Original search",
        });
      }),
    15_000
  );

  it.live.each(["current", "legacy"])(
    "commits selected artwork as a reference from a %s preview and lists the held backlog",
    (format) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(
          runId,
          undefined,
          undefined,
          undefined,
          ["https://scontent.cdninstagram.com/v/flyer.jpg"]
        );
        const image = yield* Effect.promise(() =>
          describeImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))
        );
        expect(yield* run(store.unreviewedMedia)).toEqual([
          {
            id: post,
            media_urls: ["https://scontent.cdninstagram.com/v/flyer.jpg"],
            positions: [],
          },
        ]);
        yield* run(store.retainImage(post, 0, image));
        expect(evidence.objects.has(image.object_key)).toBe(true);
        expect(yield* run(store.unreviewedMedia)).toEqual([]);
        const media = yield* run(store.mediaFor(post));
        const candidate = id();
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              artwork_media_id: media[0].id,
            })
          )
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        const image_url = `r2:image/jpeg:${image.object_key}`;
        expect(preview).toMatchObject({
          action: "create",
          reasons: [],
          venue_name: "Synthetic Venue",
          payload: { image_url, venue_id: venueId },
        });
        if (format === "legacy") {
          yield* run(
            store.preparePlan(preview.id, {
              ...preview.payload,
              image_url: `https://baeventos.com/api/event-artwork/${preview.event_id}/${image.object_key}`,
            })
          );
        }
        expect(artwork.objects.has(image.object_key)).toBe(false);
        const receipt = yield* run(
          commitPlanEffect(store, preview.id, publishers)
        );
        expect(receipt).toMatchObject({
          action: "create",
          event_id: preview.event_id,
        });
        expect(artwork.objects.has(image.object_key)).toBe(true);
        expect(evidence.objects.has(image.object_key)).toBe(true);
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT source, external_id, search_document, embedding_version, time_tba, is_free, image_url FROM events WHERE id = ?"
              )
              .bind(preview.event_id)
              .first()
          )
        ).toEqual({
          source: "instagram",
          external_id: candidate,
          search_document: "Synthetic Jazz | Synthetic Venue",
          embedding_version: 2,
          time_tba: 0,
          is_free: 0,
          image_url,
        });
        const indexed = vectors.vectors.get(preview.event_id);
        expect(indexed).toMatchObject({
          id: preview.event_id,
          metadata: {
            status: "scheduled",
            starts_at: Date.parse(preview.payload.starts_at),
          },
        });
        expect(indexed?.values[0]).toBeCloseTo(0.2);
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT event_id FROM vector_sync").first()
          )
        ).toBeNull();

        // A second candidate held for its venue, with a hint from the importers' matcher.
        const other = id();
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(other, post, null, {
              venue_name: "Synthetic Venue Club",
              name: "Other night",
            })
          )
        );
        const held = yield* run(previewCandidateEffect(store, other));
        expect(held.action).toBe("held");
        expect(held.reasons).toContain(
          "Venue must be resolved before publishing"
        );
        const backlog = yield* run(heldBacklogEffect(store));
        expect(backlog).toMatchObject({
          held: 1,
          groups: [
            { venue_name: "Synthetic Venue Club", candidates: [{ id: other }] },
          ],
        });
      })
  );

  it.live(
    "holds an undecided artwork choice and persists the reason with a publishable plan",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const candidate = id(),
          venueId = yield* Effect.promise(() => venue());
        const input = candidateInput(candidate, post, venueId, {
          artwork_note: "   ",
        });
        yield* run(submitCandidateEffect(store, input));
        expect(
          yield* run(previewCandidateEffect(store, candidate))
        ).toMatchObject({
          action: "held",
          reasons: ["Select retained artwork or give a reason in artwork_note"],
        });
        const artwork_note =
          "The only retained image is a schedule for several shows.";
        yield* run(
          submitCandidateEffect(store, {
            ...input,
            expected_revision: 1,
            artwork_note,
          })
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        expect(preview).toMatchObject({
          action: "create",
          artwork_note,
          payload: { image_url: null },
        });
        expect(yield* run(store.plan(preview.id))).toMatchObject({
          artwork_note,
        });
        expect(
          yield* run(commitPlanEffect(store, preview.id, publishers))
        ).toMatchObject({ action: "create" });
      })
  );

  it.live.each([
    { search: "Old search document  ", version: 1 },
    { search: null, version: CURRENT_EMBEDDING_VERSION },
    {
      search: "Synthetic Jazz. Venue: Former Venue",
      version: CURRENT_EMBEDDING_VERSION,
    },
  ])(
    "preserves search during an artwork-only update and repairs it once at night ($search)",
    ({ search, version }) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(
          runId,
          undefined,
          undefined,
          undefined,
          ["https://scontent.cdninstagram.com/v/flyer.jpg"]
        );
        const image = yield* Effect.promise(() =>
          describeImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]))
        );
        yield* run(store.retainImage(post, 0, image));
        const [{ id: artwork_media_id }] = yield* run(store.mediaFor(post));
        const candidate = id(),
          event = id();
        const at = new Date(
          `${shiftDay(baToday(), 5)}T21:00:37-03:00`
        ).toISOString();
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id, name, starts_at, venue_id, source, categories, description_es, description_en,
      description_display_es, description_display_en, description_summary_es, description_summary_en, search_document, embedding_version, enrichment_status)
      VALUES (?, 'Synthetic Jazz', ?, ?, 'luma', '["music"]', 'Texto original', 'Original text', 'Texto visible', 'Visible text',
      'Resumen guardado', 'Stored summary', ?, ?, 'pending')`)
            .bind(event, at, venueId, search, version)
            .run()
        );
        const read = () =>
          db
            .prepare(`SELECT starts_at, description_es, description_en, description_display_es, description_display_en,
      description_summary_es, description_summary_en, search_document, embedding_version, enrichment_status, image_url FROM events WHERE id = ?`)
            .bind(event)
            .first();
        const { image_url: _, ...before } = (yield* Effect.promise(() =>
          read()
        ))!;
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              intent: "update",
              target_event_id: event,
              artwork_media_id,
            })
          )
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        const image_url = `r2:image/jpeg:${image.object_key}`;
        expect(preview).toMatchObject({
          action: "update",
          reasons: [],
          payload: { ...before, image_url },
        });
        const unexpected = async () => {
          throw new Error("An artwork-only update must not call providers");
        };
        expect(
          yield* run(
            commitPlanEffect(store, preview.id, {
              embed: unexpected,
              presentation: unexpected,
            })
          )
        ).toMatchObject({ action: "update", event_id: event });
        expect(yield* Effect.promise(() => read())).toEqual({
          ...before,
          image_url,
        });
        expect(artwork.objects.has(image.object_key)).toBe(true);
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT count(*) AS n FROM vector_sync").first()
          )
        ).toEqual({ n: 0 });

        const repaired = buildSearchDocument({
          name: "Synthetic Jazz",
          description_es: "Texto original",
          description_en: "Original text",
          categories: ["music"],
          venue_name: "Synthetic Venue",
          venue_neighborhood: "Palermo",
        });
        const embed = vi.fn(
          async (input: Parameters<typeof buildSearchDocument>[0]) => ({
            embedding: [0.5],
            searchDocument: buildSearchDocument(input),
          })
        );
        const options = { embed, embedText: unexpected };
        expect(
          yield* Effect.promise(() =>
            reconcileCatalog(db, vectors.index, options)
          )
        ).toMatchObject({
          reembedded: 1,
          resynced: 0,
          restored: 0,
        });
        expect(yield* Effect.promise(() => read())).toEqual({
          ...before,
          image_url,
          search_document: repaired,
          embedding_version: CURRENT_EMBEDDING_VERSION,
        });
        expect(vectors.vectors.get(event)?.values[0]).toBe(0.5);
        expect(
          yield* Effect.promise(() =>
            reconcileCatalog(db, vectors.index, options)
          )
        ).toMatchObject({
          reembedded: 0,
          resynced: 0,
          restored: 0,
          metadataUpdated: 0,
        });
        expect(embed).toHaveBeenCalledTimes(1);

        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE events SET name = 'Unaccepted name', search_document = 'Unaccepted search text', embedding_version = 1 WHERE id = ?"
            )
            .bind(event)
            .run()
        );
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT name, search_document, embedding_version FROM events WHERE id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual({
          name: "Synthetic Jazz",
          search_document: repaired,
          embedding_version: CURRENT_EMBEDDING_VERSION,
        });
      })
  );

  it.live(
    "re-embeds changed search inputs without regenerating unchanged description presentation",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const candidate = id(),
          venueId = yield* Effect.promise(() => venue()),
          event = id();
        const startsAt = new Date(
          `${shiftDay(baToday(), 5)}T21:00:00-03:00`
        ).toISOString();
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id, name, starts_at, venue_id, source, categories, description_es, description_summary_es, search_document)
      VALUES (?, 'Old title', ?, ?, 'luma', '["music"]', 'Texto original', 'Resumen guardado', 'Old document')`)
            .bind(event, startsAt, venueId)
            .run()
        );
        const input = candidateInput(candidate, post, venueId, {
          intent: "update",
          target_event_id: event,
        });
        yield* run(submitCandidateEffect(store, input));
        const preview = yield* run(previewCandidateEffect(store, candidate));
        yield* run(
          commitPlanEffect(store, preview.id, {
            ...publishers,
            presentation: async () => {
              throw new Error("Unchanged description");
            },
          })
        );
        const result = () =>
          db
            .prepare(
              "SELECT description_summary_es, search_document FROM events WHERE id = ?"
            )
            .bind(event)
            .first();
        expect(yield* Effect.promise(() => result())).toEqual({
          description_summary_es: "Resumen guardado",
          search_document: "Synthetic Jazz | Synthetic Venue",
        });

        const revised = {
          ...input,
          expected_revision: 1,
          description_es: "Texto nuevo",
          evidence: [
            {
              ...input.evidence[0],
              fields: [...input.evidence[0].fields, "description"],
            },
          ],
        };
        yield* run(submitCandidateEffect(store, revised));
        const next = yield* run(previewCandidateEffect(store, candidate));
        yield* run(
          commitPlanEffect(store, next.id, {
            embed: async ({ description_es }) => ({
              embedding: new Array(1536).fill(0.3),
              searchDocument: `${description_es} | Synthetic Venue`,
            }),
            presentation: async ({ description_es }) => ({
              description_summary_es: `${description_es} resumido`,
              description_summary_en: null,
              description_display_es: description_es ?? null,
              description_display_en: null,
            }),
          })
        );
        expect(yield* Effect.promise(() => result())).toEqual({
          description_summary_es: "Texto nuevo resumido",
          search_document: "Texto nuevo | Synthetic Venue",
        });
      })
  );

  it.live(
    "names the path and options when an evidence field uses a catalog column name",
    () =>
      Effect.gen(function* () {
        const obs = {
          observation_id: id(),
          fields: ["name"],
          excerpt: "Synthetic Jazz",
          media_id: null,
        };
        const evidence = [
          obs,
          obs,
          {
            kind: "official_page",
            fields: ["ticket_url"],
            excerpt: "Entradas disponibles",
            url: "https://example.org/show",
          },
        ];
        expect(
          yield* fails(
            submitCandidateEffect(
              store,
              candidateInput(id(), obs.observation_id, null, { evidence })
            )
          )
        ).toBe(
          'Invalid candidate: evidence[2].fields[0]: expected one of name, date, time, venue, price, status, description, ticket, organizer, performers, offers_valid_from, doors_time; got "ticket_url"'
        );
      })
  );

  it.live.each([true, false])(
    "requires direct price evidence to change the advance qualifier from %s at the same amount",
    (initialAdvance) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        yield* Effect.promise(() => source("synthetic_curator", "curator"));
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id();
        const initialPrice = initialAdvance
          ? "Anticipada $10.000"
          : "Entrada general $10.000";
        const changedPrice = initialAdvance
          ? "Entrada general $10.000"
          : "Anticipada $10.000";
        const originalExcerpt = `Synthetic Jazz 20/11 21:00 Synthetic Venue. ${initialPrice}`;
        const identityExcerpt = "Synthetic Jazz 20/11 21:00 Synthetic Venue";
        const directExcerpt = `${identityExcerpt}. ${changedPrice}`;
        const original = yield* observation(runId, originalExcerpt);
        const identity = yield* observation(
          runId,
          identityExcerpt,
          "synthetic-identity"
        );
        const curator = yield* observation(
          runId,
          changedPrice,
          "synthetic-repost",
          "synthetic_curator"
        );
        const direct = yield* observation(
          runId,
          directExcerpt,
          "synthetic-direct"
        );
        const base = candidateInput(candidate, original, venueId, {
          price_kind: "fixed",
          price_ars: 10_000,
        });
        const cite = (
          observation_id: string,
          excerpt: string,
          fields: string[]
        ) => ({ observation_id, excerpt, fields, media_id: null });
        const identityFields = ["name", "date", "time", "venue"];
        yield* run(
          submitCandidateEffect(store, {
            ...base,
            price_advance: initialAdvance || undefined,
            evidence: [
              cite(original, originalExcerpt, [...identityFields, "price"]),
            ],
          })
        );
        const create = yield* run(previewCandidateEffect(store, candidate));
        expect(create).toMatchObject({ action: "create", reasons: [] });
        yield* run(commitPlanEffect(store, create.id, publishers));

        const correction = {
          ...base,
          expected_revision: 1,
          intent: "update",
          target_event_id: create.event_id,
          price_advance: !initialAdvance || undefined,
          evidence: [
            cite(identity, identityExcerpt, identityFields),
            cite(curator, changedPrice, ["price"]),
          ],
        };
        yield* run(submitCandidateEffect(store, correction));
        const preview = yield* run(previewCandidateEffect(store, candidate));
        expect.soft(preview).toMatchObject({
          action: "held",
          reasons: [
            "Correction of price needs direct organizer or venue evidence",
          ],
        });
        const bypass = yield* run(
          store.insertPlan({ ...preview, action: "update" })
        );
        expect
          .soft(yield* fails(store.commitPlan(bypass.id)))
          .toContain("Correction field lacks current direct evidence: price");

        yield* run(
          submitCandidateEffect(store, {
            ...correction,
            expected_revision: 2,
            evidence: [
              cite(direct, directExcerpt, [...identityFields, "price"]),
            ],
          })
        );
        const approved = yield* run(previewCandidateEffect(store, candidate));
        expect(approved).toMatchObject({
          action: "update",
          reasons: [],
          payload: { price: 10_000 },
        });
        expect(
          yield* commitPlanEffect(store, approved.id, publishers)
        ).toMatchObject({ action: "update", event_id: create.event_id });
        expect(yield* run(store.eventsByIds([create.event_id]))).toMatchObject([
          { price: 10_000, price_advance: Number(!initialAdvance) },
        ]);
      }),
    15_000
  );

  it.live(
    "publishes credited people, then adds next-day doors to an existing event without inventing a start",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue());
        const ticket = "https://tickets.example/first";
        const excerpt = `Synthetic Jazz — organiza Nube, toca Trío Sol. Entradas a la venta desde el 20/11 a las 15:00: ${ticket}\nPuerta: 00.30 hs.`;
        const runId = (yield* run(store.reserveCollection)).id;
        const post = yield* observation(runId, excerpt);
        const candidate = id(),
          day = shiftDay(baToday(), 5),
          doorsDate = shiftDay(day, 1);
        const evidence = (fields: string[]) => [
          {
            observation_id: post,
            fields: ["name", "date", "venue", ...fields],
            excerpt,
            media_id: null,
          },
        ];
        const base = { date: day, time: null };
        const validFrom = "2026-11-20T18:00:00.000Z";
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              ...base,
              organizer: { name: "Nube" },
              performers: [{ name: "Trío Sol" }],
              offers_valid_from: validFrom,
              evidence: evidence([
                "organizer",
                "performers",
                "offers_valid_from",
              ]),
            })
          )
        );
        const create = yield* run(previewCandidateEffect(store, candidate));
        expect(create).toMatchObject({ action: "create", reasons: [] });
        yield* run(commitPlanEffect(store, create.id, publishers));

        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              ...base,
              expected_revision: 1,
              intent: "update",
              target_event_id: create.event_id,
              doors_time: "00:30",
              doors_date: doorsDate,
              ticket_url: ticket,
              evidence: evidence(["doors_time", "ticket"]),
            })
          )
        );
        const correction = yield* run(previewCandidateEffect(store, candidate));
        expect(correction).toMatchObject({
          action: "update",
          reasons: [],
          event_id: create.event_id,
        });
        yield* run(commitPlanEffect(store, correction.id, publishers));
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE events SET doors_at = NULL, organizer_name = NULL WHERE id = ?"
            )
            .bind(create.event_id)
            .run()
        );
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT starts_at, time_tba, doors_at, organizer_name, performers, offers_valid_from, ticket_url FROM events WHERE id = ?"
              )
              .bind(create.event_id)
              .first()
          )
        ).toEqual({
          starts_at: `${day}T03:00:00.000Z`,
          time_tba: 1,
          doors_at: `${doorsDate}T03:30:00.000Z`,
          organizer_name: "Nube",
          performers: JSON.stringify([{ name: "Trío Sol" }]),
          offers_valid_from: validFrom,
          ticket_url: ticket,
        });

        const newDate = shiftDay(day, 7),
          newTicket = "https://tickets.example/replacement";
        const updateExcerpt = `Synthetic Jazz, reprogramado al ${newDate}. Nueva reserva: ${newTicket}`;
        const updatePost = yield* observation(
          runId,
          updateExcerpt,
          "synthetic-reschedule"
        );
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, updatePost, venueId, {
              ...base,
              date: newDate,
              expected_revision: 2,
              intent: "update",
              target_event_id: create.event_id,
              ticket_url: newTicket,
              evidence: [
                {
                  observation_id: updatePost,
                  fields: ["name", "date", "venue", "ticket"],
                  excerpt: updateExcerpt,
                  media_id: null,
                },
              ],
            })
          )
        );
        const reschedule = yield* run(previewCandidateEffect(store, candidate));
        expect(reschedule).toMatchObject({ action: "update", reasons: [] });
        yield* run(commitPlanEffect(store, reschedule.id, publishers));
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT starts_at, ticket_url, offers_valid_from, doors_at, organizer_name FROM events WHERE id = ?"
              )
              .bind(create.event_id)
              .first()
          )
        ).toEqual({
          starts_at: `${newDate}T03:00:00.000Z`,
          ticket_url: newTicket,
          offers_valid_from: null,
          doors_at: null,
          organizer_name: "Nube",
        });
      }),
    15_000
  ); // Three real D1 preview/commit cycles share this budget.

  it.live.each(["20:00", "21:00", "22:00"])(
    "checks doors at %s against a kept verified start and end",
    (doors_time) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id(),
          event = id(),
          date = shiftDay(baToday(), 5);
        const starts_at = new Date(`${date}T21:00:37-03:00`).toISOString();
        const ends_at = new Date(`${date}T23:30:00-03:00`).toISOString();
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id, name, starts_at, ends_at, venue_id, source, categories, search_document) VALUES
      (?, 'Synthetic Jazz', ?, ?, ?, 'instagram', '["music"]', 'Existing search')`)
            .bind(event, starts_at, ends_at, venueId)
            .run()
        );
        const excerpt = `Synthetic Jazz — Puerta ${doors_time}`;
        const post = yield* observation(runId, excerpt);
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              intent: "update",
              target_event_id: event,
              date,
              time: null,
              doors_time,
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "date", "venue", "doors_time"],
                  excerpt,
                  media_id: null,
                },
              ],
            })
          )
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        if (doors_time === "22:00") {
          expect(preview).toMatchObject({
            action: "held",
            reasons: ["Doors cannot follow the known start time"],
          });
        } else if (doors_time === "21:00") {
          expect(preview).toMatchObject({
            action: "held",
            reasons: [
              "Equal doors and start times need two separate clocks in the doors excerpt",
            ],
          });
        } else {
          expect(preview).toMatchObject({
            action: "update",
            payload: { starts_at, ends_at, time_tba: false },
          });
          const noProvider = async () => {
            throw new Error("A doors-only update must not call a provider");
          };
          yield* run(
            commitPlanEffect(store, preview.id, {
              embed: noProvider,
              presentation: noProvider,
            })
          );
        }
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT starts_at, ends_at, time_tba, doors_at FROM events WHERE id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual({
          starts_at,
          ends_at,
          time_tba: 0,
          doors_at:
            doors_time === "20:00"
              ? new Date(`${date}T20:00:00-03:00`).toISOString()
              : null,
        });
      })
  );

  it.live.each([false, true])(
    "checks a new start against retained doors (two clocks quoted: %s)",
    (both) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id(),
          event = id(),
          date = shiftDay(baToday(), 5);
        const oldStart = new Date(`${date}T00:00:00-03:00`).toISOString();
        const doors = new Date(`${date}T21:00:00-03:00`).toISOString();
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id, name, starts_at, time_tba, doors_at, venue_id, source, categories)
      VALUES (?, 'Synthetic Jazz', ?, 1, ?, ?, 'instagram', '["music"]')`)
            .bind(event, oldStart, doors, venueId)
            .run()
        );
        // An explicit entry label would already be rejected as a start before the retained-doors check runs.
        const excerpt = both
          ? "Synthetic Jazz — Puertas 21 hs. Show 21 hs."
          : "Synthetic Jazz — 21 hs.";
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id,
          excerpt
        );
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              intent: "update",
              target_event_id: event,
              date,
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "date", "time", "venue"],
                  excerpt,
                  media_id: null,
                },
              ],
            })
          )
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        if (both) {
          expect(preview).toMatchObject({ action: "update", reasons: [] });
          yield* run(commitPlanEffect(store, preview.id, publishers));
        } else {
          const reason =
            "Equal retained doors and start times need two separate clocks in one excerpt";
          expect(preview).toMatchObject({ action: "held", reasons: [reason] });
          const expectedUpdatedAt = (yield* Effect.promise(() =>
            db
              .prepare("SELECT updated_at FROM events WHERE id = ?")
              .bind(event)
              .first<string>("updated_at")
          ))!;
          const bypass = yield* run(
            store.insertPlan({
              candidate_id: candidate,
              revision: 1,
              action: "update",
              event_id: event,
              expected_event_updated_at: expectedUpdatedAt,
              payload: preview.payload,
              artwork_media_id: null,
              artwork_note: "No retained image",
              reasons: [],
              evidence: [
                ...preview.evidence,
                {
                  kind: "official_page",
                  url: "https://sala.example.org/show",
                  fields: ["time"],
                  excerpt: `${date} 21:00 - 21:00`,
                },
              ],
            })
          );
          expect(yield* fails(store.commitPlan(bypass.id))).toContain(reason);
        }
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT starts_at, time_tba, doors_at FROM events WHERE id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual({
          starts_at: both ? doors : oldStart,
          time_tba: both ? 0 : 1,
          doors_at: doors,
        });
      })
  );

  it.live(
    "refuses a prepared ticket replacement without direct ticket evidence and keeps the protected opening time",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id(),
          date = shiftDay(baToday(), 5);
        const ticket_url = "https://tickets.example/original",
          offers_valid_from = "2026-11-20T18:00:00.000Z";
        const excerpt = `Synthetic Jazz. Entradas a la venta desde el 20/11 a las 15:00: ${ticket_url}`;
        const post = yield* observation(runId, excerpt);
        const evidence = [
          {
            observation_id: post,
            fields: ["name", "date", "venue", "ticket", "offers_valid_from"],
            excerpt,
            media_id: null,
          },
        ];
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              date,
              time: null,
              ticket_url,
              offers_valid_from,
              evidence,
            })
          )
        );
        const create = yield* run(previewCandidateEffect(store, candidate));
        yield* run(commitPlanEffect(store, create.id, publishers));
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              date,
              time: null,
              expected_revision: 1,
              intent: "update",
              target_event_id: create.event_id,
              evidence: [{ ...evidence[0], fields: ["name", "date", "venue"] }],
            })
          )
        );
        const update = yield* run(previewCandidateEffect(store, candidate));
        expect(update.action).toBe("update");
        yield* run(
          store.preparePlan(update.id, {
            ...update.payload,
            ticket_url: "https://tickets.example/unsupported",
          })
        );
        expect(yield* fails(store.commitPlan(update.id))).toContain(
          "Correction field lacks current direct evidence: ticket"
        );
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT ticket_url, offers_valid_from FROM events WHERE id = ?"
              )
              .bind(create.event_id)
              .first()
          )
        ).toEqual({ ticket_url, offers_valid_from });
      }),
    15_000
  );

  it.live.each([
    [
      "http://www.tickets.example/replacement/?utm_source=instagram&fbclid=synthetic",
      "https://tickets.example/replacement",
      true,
      null,
    ],
    [
      "https://tickets.example/original",
      "https://tickets.example/replacement",
      false,
      null,
    ],
    [
      "https://tickets.example/replacement-extra",
      "https://tickets.example/replacement",
      false,
      null,
    ],
    [
      "https://tickets.example/replacement-extra",
      "https://tickets.example/replacement",
      false,
      "https://tickets.example/replacement",
    ],
    [
      "https://tickets.example/replacement?id=2",
      "https://tickets.example/replacement?id=1",
      false,
      null,
    ],
    [
      "https://tickets.example/replacement",
      "https://tickets.example/original",
      false,
      null,
    ],
  ])(
    "requires the exact destination in %s when writing %s (%s, quote %s)",
    ([citedUrl, proposedUrl, supported, ticketQuote]) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id(),
          event = id(),
          date = shiftDay(baToday(), 5);
        const starts_at = new Date(`${date}T00:00:00-03:00`).toISOString();
        const ticket_url = "https://tickets.example/original",
          offers_valid_from = "2026-11-20T18:00:00.000Z";
        const replacementOpening = "2026-11-21T18:00:00.000Z";
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id, name, venue_id, starts_at, time_tba, ticket_url, offers_valid_from, source, categories)
      VALUES (?, 'Synthetic Jazz', ?, ?, 1, ?, ?, 'instagram', '["music"]')`)
            .bind(event, venueId, starts_at, ticket_url, offers_valid_from)
            .run()
        );
        const excerpt = `Synthetic Jazz. Entradas a la venta desde el 21/11 a las 15:00: ${citedUrl}.`;
        const post = yield* observation(runId, excerpt);
        const evidence = [
          {
            observation_id: post,
            fields: ["name", "date", "venue", "offers_valid_from"],
            excerpt,
            media_id: null,
          },
          {
            observation_id: post,
            fields: ["ticket"],
            excerpt: ticketQuote ?? excerpt,
            media_id: null,
          },
        ];
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              date,
              time: null,
              intent: "update",
              target_event_id: event,
              ticket_url: proposedUrl,
              offers_valid_from: replacementOpening,
              evidence,
            })
          )
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        if (supported) {
          expect(preview.action).toBe("update");
          yield* run(commitPlanEffect(store, preview.id, publishers));
        } else {
          expect(preview.action).toBe("held");
          // Even a prepared update with a direct ticket tag cannot bypass the destination check.
          const expectedUpdatedAt = (yield* Effect.promise(() =>
            db
              .prepare("SELECT updated_at FROM events WHERE id = ?")
              .bind(event)
              .first<string>("updated_at")
          ))!;
          const bypass = yield* run(
            store.insertPlan({
              candidate_id: candidate,
              revision: 1,
              action: "update",
              event_id: event,
              expected_event_updated_at: expectedUpdatedAt,
              payload: { ...preview.payload, starts_at },
              artwork_media_id: null,
              artwork_note: "No retained image",
              evidence: preview.evidence,
              reasons: [],
            })
          );
          expect(yield* fails(store.commitPlan(bypass.id))).toContain(
            "Correction field lacks current direct evidence: ticket"
          );
        }
        expect(
          yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT ticket_url, offers_valid_from FROM events WHERE id = ?"
              )
              .bind(event)
              .first()
          )
        ).toEqual(
          supported
            ? { ticket_url: proposedUrl, offers_valid_from: replacementOpening }
            : { ticket_url, offers_valid_from }
        );
      })
  );

  it.live.each([
    [
      "www.passline.com/evento/sintetico",
      "https://passline.com/evento/sintetico",
    ],
    ["passline.com/evento/sintetico", "https://passline.com/evento/sintetico"],
    ["link en bio", null],
  ])("creates from a caption with %s and stores %s", ([text, ticket_url]) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => source());
      const venueId = yield* Effect.promise(() => venue()),
        candidate = id();
      const excerpt = `Synthetic Jazz. Entradas: ${text}`;
      const post = yield* observation(
        (yield* run(store.reserveCollection)).id,
        excerpt
      );
      yield* run(
        submitCandidateEffect(
          store,
          candidateInput(candidate, post, venueId, {
            time: null,
            ticket_url,
            evidence: [
              {
                observation_id: post,
                fields: [
                  "name",
                  "date",
                  "venue",
                  ...(ticket_url ? ["ticket"] : []),
                ],
                excerpt,
                media_id: null,
              },
            ],
          })
        )
      );
      const preview = yield* run(previewCandidateEffect(store, candidate));
      expect(preview).toMatchObject({ action: "create", reasons: [] });
      yield* run(commitPlanEffect(store, preview.id, publishers));
      expect(
        yield* Effect.promise(() =>
          db
            .prepare("SELECT ticket_url FROM events WHERE id = ?")
            .bind(preview.event_id)
            .first()
        )
      ).toEqual({ ticket_url });
    })
  );

  it.live.each([true, false])(
    "requires a verified official ticket page to match the create destination (matches: %s)",
    (matches) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id();
        const excerpt = "Synthetic Jazz en Synthetic Venue",
          pageExcerpt = "Reservas para Synthetic Jazz";
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id,
          excerpt
        );
        const url = "https://passline.com/evento/sintetico";
        const ticket_url = matches
          ? "https://www.passline.com/evento/sintetico/"
          : `${url}-otro`;
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              time: null,
              ticket_url,
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "date", "venue"],
                  excerpt,
                  media_id: null,
                },
                {
                  kind: "official_page",
                  url,
                  fields: ["ticket"],
                  excerpt: pageExcerpt,
                },
              ],
            })
          )
        );
        const readPage = async () => ({
          visible: pageExcerpt,
          h1: "Synthetic Jazz",
          title: null,
        });
        const preview = yield* run(
          previewCandidateEffect(store, candidate, new Date(), readPage)
        );
        if (matches) {
          expect(preview).toMatchObject({ action: "create", reasons: [] });
          const unverifiedPage = async () => ({
            visible: "Otras reservas",
            h1: "Synthetic Jazz",
            title: null,
          });
          expect(
            yield* fails(
              commitPlanEffect(store, preview.id, {
                ...publishers,
                readPage: unverifiedPage,
              })
            )
          ).toContain("must be an excerpt of the page's visible text");
          yield* run(
            commitPlanEffect(store, preview.id, { ...publishers, readPage })
          );
          expect(
            yield* Effect.promise(() =>
              db
                .prepare("SELECT ticket_url FROM events WHERE id = ?")
                .bind(preview.event_id)
                .first()
            )
          ).toEqual({ ticket_url });
        } else {
          expect(preview).toMatchObject({
            action: "held",
            reasons: [
              "Ticket evidence must quote the complete destination URL",
            ],
          });
        }
      })
  );

  it.live.each([
    {
      scenario: "rejects a tag-only unrelated host",
      ticketUrl: "https://unrelated.example/sintetico",
      allowed: false,
    },
    {
      scenario: "accepts a quoted whole seller link",
      ticketUrl: "https://passline.com/evento/sintetico",
      quote: "www.passline.com/evento/sintetico",
      allowed: true,
    },
    {
      scenario: "accepts an unquoted known seller",
      ticketUrl: "https://passline.com/evento/sintetico",
      allowed: true,
    },
    {
      scenario: "accepts an unquoted venue site",
      ticketUrl: "https://sala.example.org/sintetico",
      website: "https://www.sala.example.org",
      allowed: true,
    },
  ])(
    "$scenario in preview and commit",
    ({ ticketUrl: ticket_url, quote = "link en bio", website, allowed }) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id();
        if (website)
          yield* Effect.promise(() =>
            db
              .prepare("UPDATE venues SET website = ? WHERE id = ?")
              .bind(website, venueId)
              .run()
          );
        const showExcerpt = "Synthetic Jazz en Synthetic Venue",
          pageExcerpt = "Reservas para Synthetic Jazz";
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id,
          `${showExcerpt}\n${quote}`
        );
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              time: null,
              ticket_url,
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "date", "venue"],
                  excerpt: showExcerpt,
                  media_id: null,
                },
                {
                  observation_id: post,
                  fields: ["ticket"],
                  excerpt: quote,
                  media_id: null,
                },
                {
                  kind: "official_page",
                  url: ticket_url,
                  fields: ["ticket"],
                  excerpt: pageExcerpt,
                },
              ],
            })
          )
        );
        const readPage = vi.fn(async () => ({
          visible: pageExcerpt,
          h1: "Synthetic Jazz",
          title: null,
        }));
        const preview = yield* run(
          previewCandidateEffect(store, candidate, new Date(), readPage)
        );
        if (allowed) {
          expect(preview).toMatchObject({ action: "create", reasons: [] });
          yield* run(
            commitPlanEffect(store, preview.id, { ...publishers, readPage })
          );
          expect(readPage).toHaveBeenCalledTimes(2);
          expect(
            yield* Effect.promise(() =>
              db
                .prepare("SELECT ticket_url FROM events WHERE id = ?")
                .bind(preview.event_id)
                .first()
            )
          ).toEqual({ ticket_url });
        } else {
          const reason = "Official page must be on the venue's website";
          expect.soft(preview).toMatchObject({
            action: "held",
            reasons: [expect.stringContaining(reason)],
          });
          // Commit must reject a prepared plan independently of the preview outcome.
          const bypass = yield* run(
            store.insertPlan({
              candidate_id: candidate,
              revision: 1,
              action: "create",
              event_id: preview.event_id,
              expected_event_updated_at: null,
              payload: preview.payload,
              artwork_media_id: null,
              evidence: preview.evidence,
              reasons: [],
            })
          );
          expect(
            yield* Effect.map(
              Effect.flip(
                run(
                  commitPlanEffect(store, bypass.id, {
                    ...publishers,
                    readPage,
                  })
                )
              ),
              (error) =>
                error instanceof Error ? error.message : String(error)
            )
          ).toMatch(reason);
          expect(readPage).not.toHaveBeenCalled();
          expect(
            yield* Effect.promise(() =>
              db
                .prepare("SELECT id FROM events WHERE id = ?")
                .bind(preview.event_id)
                .first()
            )
          ).toBeNull();
        }
      })
  );

  it.live(
    "holds a new ticket link when its caption excerpt cuts the URL short",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id();
        const ticket_url = "https://tickets.example/replacement";
        const caption = `Synthetic Jazz. Entradas: ${ticket_url}-extra`;
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id,
          caption
        );
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              time: null,
              ticket_url,
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "date", "venue"],
                  excerpt: caption,
                  media_id: null,
                },
                {
                  observation_id: post,
                  fields: ["ticket"],
                  excerpt: ticket_url,
                  media_id: null,
                },
              ],
            })
          )
        );
        expect(
          yield* run(previewCandidateEffect(store, candidate))
        ).toMatchObject({
          action: "held",
          reasons: ["Ticket evidence must quote the complete destination URL"],
        });
      })
  );

  it.live(
    "preserves the sale opening when rewriting only the www prefix on a ticket",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id(),
          event = id(),
          date = shiftDay(baToday(), 5);
        const startsAt = new Date(`${date}T21:00:00-03:00`).toISOString();
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const opening = "2026-11-20T18:00:00.000Z";
        yield* Effect.promise(() =>
          db
            .prepare(`INSERT INTO events (id, name, starts_at, venue_id, source, categories, ticket_url, offers_valid_from)
      VALUES (?, 'Synthetic Jazz', ?, ?, 'instagram', '["music"]', 'https://tickets.example/original', ?)`)
            .bind(event, startsAt, venueId, opening)
            .run()
        );
        const input = candidateInput(candidate, post, venueId, {
          intent: "update",
          target_event_id: event,
          date,
          ticket_url: "https://www.tickets.example/original",
        });
        yield* run(
          submitCandidateEffect(store, {
            ...input,
            evidence: [
              {
                ...input.evidence[0],
                fields: [...input.evidence[0].fields, "ticket"],
              },
            ],
          })
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        expect(preview.action).toBe("update");
        yield* run(commitPlanEffect(store, preview.id, publishers));
        expect(
          yield* Effect.promise(() =>
            db
              .prepare("SELECT offers_valid_from FROM events WHERE id = ?")
              .bind(event)
              .first("offers_valid_from")
          )
        ).toBe(opening);
      })
  );

  it.live(
    "holds a venue credit using the looked-up venue name even when the candidate omits it",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const venueId = yield* Effect.promise(() => venue()),
          candidate = id();
        const excerpt = "Synthetic Jazz — presenta Synthetic Venue";
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id,
          excerpt
        );
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              venue_name: null,
              time: null,
              organizer: { name: "Synthetic Venue" },
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "date", "venue", "organizer"],
                  excerpt,
                  media_id: null,
                },
              ],
            })
          )
        );
        expect(
          yield* run(previewCandidateEffect(store, candidate))
        ).toMatchObject({
          action: "held",
          reasons: [
            "A ticket seller or the venue itself cannot be credited as organizer: Synthetic Venue",
          ],
        });
      })
  );

  it.live(
    "refuses a candidate whose venue_id or target_event_id is not in the catalog, naming the ID, and stores nothing",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const missing = id(),
          candidate = id();
        expect(
          yield* fails(
            submitCandidateEffect(
              store,
              candidateInput(candidate, post, missing)
            )
          )
        ).toBe(
          `venue_id ${missing} is not a catalog venue; copy the ID from lookup`
        );
        const existingVenueId = yield* Effect.promise(() => venue());
        expect(
          yield* fails(
            submitCandidateEffect(
              store,
              candidateInput(candidate, post, existingVenueId, {
                intent: "update",
                target_event_id: missing,
              })
            )
          )
        ).toBe(
          `target_event_id ${missing} is not a catalog event; copy the ID from lookup`
        );
        expect(
          yield* Effect.promise(() =>
            db.prepare("SELECT count(*) AS n FROM intake_candidates").first()
          )
        ).toEqual({ n: 0 });
      })
  );

  it.live(
    "names the IDs in preview reasons for a deleted venue and for evidence pointing at two events",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const post = yield* observation(
          (yield* run(store.reserveCollection)).id
        );
        const venueId = yield* Effect.promise(() => venue());
        const at = new Date(
          `${shiftDay(baToday(), 5)}T21:00:00-03:00`
        ).toISOString();
        const linked = id(),
          target = id(),
          candidate = id();
        yield* Effect.promise(() =>
          db.batch(
            [linked, target].map((eventId) =>
              db
                .prepare(
                  "INSERT INTO events (id, name, starts_at, venue_id, source) VALUES (?, 'Synthetic Jazz', ?, ?, 'luma')"
                )
                .bind(eventId, at, venueId)
            )
          )
        );
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              intent: "link",
              target_event_id: target,
            })
          )
        );
        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO event_source_evidence (event_id, candidate_id, observation_id, revision) VALUES (?, ?, ?, 1)"
            )
            .bind(linked, candidate, post)
            .run()
        );
        expect(
          (yield* run(previewCandidateEffect(store, candidate))).reasons
        ).toEqual([
          `Evidence points to multiple catalog events: ${linked}, ${target} (already linked: ${linked}; target_event_id: ${target})`,
        ]);

        yield* Effect.promise(() =>
          db.prepare("PRAGMA foreign_keys = OFF").run()
        );
        yield* Effect.promise(() =>
          db.prepare("DELETE FROM venues WHERE id = ?").bind(venueId).run()
        );
        expect(
          (yield* run(previewCandidateEffect(store, candidate))).reasons
        ).toContain(`Selected venue does not exist: ${venueId}`);
      })
  );

  it.live(
    "previews a same-day event at the venue as a link and commits it without a new event or vector",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue());
        const post = yield* observation(runId);
        const day = shiftDay(baToday(), 5);
        const listed = id();
        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO events (id, name, starts_at, venue_id, source) VALUES (?, 'SYNTHETIC JAZZ', ?, ?, 'luma')"
            )
            .bind(
              listed,
              new Date(`${day}T21:00:00-03:00`).toISOString(),
              venueId
            )
            .run()
        );
        const candidate = id();
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              artwork_note: undefined,
            })
          )
        );
        const preview = yield* run(previewCandidateEffect(store, candidate));
        expect(preview).toMatchObject({ action: "link", event_id: listed });
        expect(
          yield* run(commitPlanEffect(store, preview.id, publishers))
        ).toMatchObject({ action: "link", event_id: listed });
        expect(
          (yield* Effect.promise(() =>
            db
              .prepare("SELECT count(*) AS n FROM events")
              .first<{ n: number }>()
          ))!.n
        ).toBe(1);
        expect(vectors.vectors.size).toBe(0);
        expect(
          yield* Effect.promise(() =>
            db
              .prepare("SELECT count(*) AS n FROM event_intake_protection")
              .first()
          )
        ).toEqual({ n: 0 });
      })
  );

  it.live(
    "publishes a date and time that only the official page states, and refuses it once the page drops them",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source());
        const runId = (yield* run(store.reserveCollection)).id;
        const venueId = yield* Effect.promise(() => venue());
        yield* Effect.promise(() =>
          db
            .prepare(
              "UPDATE venues SET website = 'https://www.teatro.example.org' WHERE id = ?"
            )
            .bind(venueId)
            .run()
        );
        const post = yield* observation(
          runId,
          "Synthetic Jazz en Synthetic Venue, entradas en la web"
        );
        const day = shiftDay(baToday(), 5);
        const url = "https://teatro.example.org/obra/synthetic-jazz/";
        const shell =
          '<html><body><h1>Synthetic Jazz</h1><div id="performances"></div></body></html>';
        let html = shell;
        let rendered = `Synthetic Jazz\n${day} 21:00`;
        let renders = 0;
        const readPage = async (
          requested: string,
          sites: ReadonlySet<string>
        ) => {
          expect(requested).toBe(url);
          expect(sites.has("example.org")).toBe(true);
          return readOfficialPage(
            requested,
            sites,
            (async () =>
              new Response(html, {
                headers: { "Content-Type": "text/html" },
              })) as typeof fetch
          );
        };
        const candidate = id();
        yield* run(
          submitCandidateEffect(
            store,
            candidateInput(candidate, post, venueId, {
              evidence: [
                {
                  observation_id: post,
                  fields: ["name", "venue"],
                  excerpt: "Synthetic Jazz en Synthetic Venue",
                  media_id: null,
                },
                {
                  kind: "official_page",
                  url,
                  fields: ["date", "time"],
                  excerpt: `${day} 21:00`,
                },
              ],
            })
          )
        );
        const renderPage = async () => {
          renders++;
          return { visible: rendered, title: null, h1: "Synthetic Jazz", url };
        };
        const preview = yield* run(
          previewCandidateEffect(
            store,
            candidate,
            new Date(),
            readPage,
            renderPage
          )
        );
        expect(preview).toMatchObject({ action: "create", reasons: [] });
        expect(renders).toBe(1);

        rendered = "Funciones agotadas";
        expect(
          yield* fails(
            commitPlanEffect(
              store,
              preview.id,
              { ...publishers, readPage },
              renderPage
            )
          )
        ).toBe(
          `Official page evidence must be an excerpt of the page's visible text: ${url}`
        );
        expect(renders).toBe(2);
        html = `<html><body><h1>Agenda</h1><p>Synthetic Jazz: ${day} 21:00</p></body></html>`;
        expect(
          yield* fails(
            commitPlanEffect(store, preview.id, { ...publishers, readPage })
          )
        ).toBe(
          `Official page does not name "Synthetic Jazz" (H1: "Agenda"): ${url}`
        );
        html = `<html><head><title>Synthetic Jazz</title></head><body><p>${day} 21:00</p></body></html>`;
        const receipt = yield* run(
          commitPlanEffect(store, preview.id, { ...publishers, readPage })
        );
        expect(receipt).toMatchObject({
          action: "create",
          event_id: preview.event_id,
        });
        expect(
          (yield* Effect.promise(() =>
            db.prepare("SELECT observation_id FROM event_source_evidence").all()
          )).results
        ).toEqual([{ observation_id: post }]);
      })
  );

  it.live(
    "resolves venues: creates with evidence, finds it again, fills an empty barrio, and stops on a lookalike",
    () =>
      Effect.gen(function* () {
        const geocode = (address: string) =>
          Effect.succeed({
            lat: "0",
            lon: "0",
            display_name: "synthetic",
            address: {
              state: "Ciudad Autónoma de Buenos Aires",
              suburb: "Almagro",
              country_code: "ar",
              ...(address === "Calle Otra 55"
                ? { road: "Calle Otra", house_number: "55" }
                : { road: "Avenida Ficticia", house_number: "1234" }),
            },
          });
        const request = (fields: Record<string, unknown> = {}) =>
          decodeVenueRequest({
            name: "Sala Sintética",
            address: "Av. Ficticia 1234",
            neighborhood: "Almagro",
            evidence: [
              {
                url: "https://example.org/sala",
                confirms: "name and address on the official site",
              },
            ],
            ...fields,
          });
        const created = yield* run(
          resolveIntakeVenueEffect(store, request(), { geocode })
        );
        expect(created).toMatchObject({
          outcome: "created",
          venue: {
            name: "Sala Sintética",
            neighborhood: "Almagro",
            address: "Av. Ficticia 1234",
          },
        });
        expect(
          yield* run(resolveIntakeVenueEffect(store, request(), { geocode }))
        ).toMatchObject({ outcome: "existing" });
        const log = yield* Effect.promise(() =>
          db
            .prepare(
              "SELECT source, status, final_venue_id FROM venue_review_queue"
            )
            .all()
        );
        expect(log.results).toEqual([
          {
            source: "instagram-intake",
            status: "approved",
            final_venue_id: (created as { venue: { id: string } }).venue.id,
          },
        ]);

        const empty = yield* Effect.promise(() =>
          venue("Teatro Vacío", null, null)
        );
        expect(
          yield* run(
            resolveIntakeVenueEffect(
              store,
              request({ name: "Teatro Vacío", address: "Calle Otra 55" }),
              { geocode }
            )
          )
        ).toMatchObject({
          outcome: "existing",
          venue: {
            id: empty,
            neighborhood: "Almagro",
            address: "Calle Otra 55",
          },
          completed: ["address", "neighborhood"],
        });
        expect(
          yield* run(
            resolveIntakeVenueEffect(
              store,
              request({ name: "Sala Sintetica 2", address: "Lejana 900" }),
              { geocode }
            )
          )
        ).toMatchObject({ outcome: "ambiguous" });
      })
  );

  it.live("corrects a stored barrio only while it is still the old value", () =>
    Effect.gen(function* () {
      const venueId = yield* Effect.promise(() =>
        venue("Club Social Sintético", "Almagro", "Defensa 1179")
      );
      expect(
        yield* run(
          store.correctVenueNeighborhood(venueId, "Palermo", "San Telmo")
        )
      ).toEqual([]);
      expect(
        yield* run(
          store.correctVenueNeighborhood(venueId, "Almagro", "San Telmo")
        )
      ).toEqual([
        {
          id: venueId,
          name: "Club Social Sintético",
          address: "Defensa 1179",
          neighborhood: "San Telmo",
          website: null,
          instagram_handle: null,
        },
      ]);
    })
  );

  it.live(
    "completes empty website/instagram_handle (including blank strings), replaces unnumbered addresses optimistically, and resolves by venue_id on D1",
    () =>
      Effect.gen(function* () {
        const venueId = id();
        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO venues (id, name, neighborhood, address, website, instagram_handle) VALUES (?, 'Museo Sintético', 'Balvanera', 'Museo Sintético', '', NULL)"
            )
            .bind(venueId)
            .run()
        );
        yield* Effect.promise(() => venue("Museo Sintético Alias", null, null));

        expect(
          yield* run(
            store.replaceVenueAddress(venueId, "Otra Dirección", "Riobamba 750")
          )
        ).toEqual([]);
        expect(
          yield* run(
            store.completeVenue(venueId, {
              website: "https://museo.example.org",
              instagram_handle: "museosintetico",
            })
          )
        ).toEqual([
          {
            id: venueId,
            name: "Museo Sintético",
            address: "Museo Sintético",
            neighborhood: "Balvanera",
            website: "https://museo.example.org",
            instagram_handle: "museosintetico",
          },
        ]);
        // Populated website cannot be overwritten by completeVenue.
        expect(
          yield* run(
            store.completeVenue(venueId, {
              website: "https://other.example.org",
            })
          )
        ).toEqual([]);

        const targetId = id();
        yield* Effect.promise(() =>
          db
            .prepare(
              "INSERT INTO venues (id, name, neighborhood, address, website, instagram_handle) VALUES (?, 'Museo del Agua', 'Balvanera', 'Museo del Agua y de la Historia Sanitaria', '', NULL)"
            )
            .bind(targetId)
            .run()
        );
        const geocode = () =>
          Effect.succeed({
            lat: "0",
            lon: "0",
            display_name: "synthetic",
            address: {
              state: "Ciudad Autónoma de Buenos Aires",
              suburb: "Balvanera",
              road: "Riobamba",
              house_number: "750",
              country_code: "ar",
            },
          });
        const req = decodeVenueRequest({
          venue_id: targetId,
          name: "Museo del Agua",
          address: "Riobamba 750",
          neighborhood: "Balvanera",
          website: "https://aysa.example.org/museo",
          evidence: [
            {
              url: "https://aysa.example.org/museo",
              confirms: "official address and website",
            },
          ],
        });
        expect(
          yield* run(resolveIntakeVenueEffect(store, req, { geocode }))
        ).toMatchObject({
          outcome: "existing",
          match: "venue_id",
          venue: {
            id: targetId,
            address: "Riobamba 750",
            neighborhood: "Balvanera",
            website: "https://aysa.example.org/museo",
          },
          completed: ["website"],
          corrected: {
            address: {
              from: "Museo del Agua y de la Historia Sanitaria",
              to: "Riobamba 750",
            },
          },
        });
      })
  );

  it.live("finds venues and events by an accented fragment in any case", () =>
    Effect.gen(function* () {
      const venueId = yield* Effect.promise(() => venue("CASA GÓMEZ"));
      yield* Effect.promise(() =>
        db
          .prepare(
            "INSERT INTO events (id, name, starts_at, venue_id, source) VALUES (?, 'Noche en Casa Gómez', '2026-11-21T00:00:00.000Z', ?, 'luma')"
          )
          .bind(id(), venueId)
          .run()
      );
      const venues = yield* run(store.lookupVenues("casa gómez"));
      const events = yield* run(store.lookupEvents("casa gómez"));
      expect(venues.map((row) => row.id)).toEqual([venueId]);
      expect(events).toHaveLength(1);
    })
  );
});

describe.skipIf(bun)("source import on D1", () => {
  it.live(
    "inserts new sources disabled and leaves existing ones untouched",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => source("synthetic_venue", "organizer", 1));
        const result = yield* run(
          importSourcesEffect(db, [
            {
              username: "synthetic_venue",
              authority: "curator",
              qualification: "Changed",
            },
            {
              username: "new_venue",
              authority: "venue",
              qualification: "Synthetic qualification",
            },
          ])
        );
        expect(result).toEqual({
          received: 2,
          inserted: 1,
          already_present: 1,
          inserted_usernames: ["new_venue"],
          total_sources: 2,
          enabled_sources: 1,
        });
        expect(
          (yield* Effect.promise(() =>
            db
              .prepare(
                "SELECT username, authority, enabled, qualification FROM instagram_sources ORDER BY username"
              )
              .all()
          )).results
        ).toEqual([
          {
            username: "new_venue",
            authority: "venue",
            enabled: 0,
            qualification: "Synthetic qualification",
          },
          {
            username: "synthetic_venue",
            authority: "organizer",
            enabled: 1,
            qualification: "Synthetic fixture",
          },
        ]);
      })
  );
});
