import type { D1Database } from "@cloudflare/workers-types";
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
import { reconcileCatalog } from "#shared/lib/db/vector-sync.ts";

import {
  bun,
  createStoreD1Harness,
  fails,
  run,
} from "../../../../tests/support/store-d1-fixture.ts";
import type { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import { d1Catalog } from "../core/catalog-store-d1.ts";
import { commitPlanEffect } from "./service.ts";
import type { IntakeStore } from "./store.ts";

const harness = createStoreD1Harness();
const { id, source, venue, observation } = harness;
let db: D1Database;
let store: IntakeStore;
let vectors: ReturnType<typeof fakeVectorize>;

beforeAll(() => harness.setup(), 60_000);
afterAll(() => harness.teardown());
beforeEach(async () => {
  if (bun) return;
  ({ db, store, vectors } = await harness.reset());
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
