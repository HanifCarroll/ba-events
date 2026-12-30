import type { D1Database } from "@cloudflare/workers-types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "@effect/vitest";
import { Effect } from "effect";

import {
  baToday,
  bun,
  createStoreD1Harness,
  DAY,
  fails,
  HOUR,
  run,
  utc,
} from "../../../../tests/support/store-d1-fixture.ts";
import { importSourcesEffect } from "./store-d1.ts";
import type { IntakeStore } from "./store.ts";

const harness = createStoreD1Harness();
const { id, source, pastRun } = harness;
let db: D1Database;
let store: IntakeStore;

beforeAll(() => harness.setup(), 60_000);
afterAll(() => harness.teardown());
beforeEach(async () => {
  if (bun) return;
  ({ db, store } = await harness.reset());
});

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
