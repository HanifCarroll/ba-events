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

import {
  buildSearchDocument,
  CURRENT_EMBEDDING_VERSION,
} from "#shared/lib/ai/embeddings.ts";
import { reconcileCatalog } from "#shared/lib/db/vector-sync.ts";

import {
  baToday,
  bun,
  candidateInput,
  createStoreD1Harness,
  fails,
  publishers,
  run,
  shiftDay,
} from "../../../../tests/support/store-d1-fixture.ts";
import type { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import { describeImage } from "./collection.ts";
import {
  commitPlanEffect,
  previewCandidateEffect,
  submitCandidateEffect,
} from "./service.ts";
import type { IntakeStore } from "./store.ts";
import { heldBacklogEffect } from "./venues.ts";

const harness = createStoreD1Harness();
const { id, source, venue, observation } = harness;
let db: D1Database;
let store: IntakeStore;
let evidence: R2Bucket & { objects: Map<string, Uint8Array> };
let artwork: R2Bucket & { objects: Map<string, Uint8Array> };
let vectors: ReturnType<typeof fakeVectorize>;

beforeAll(() => harness.setup(), 60_000);
afterAll(() => harness.teardown());
beforeEach(async () => {
  if (bun) return;
  ({ db, store, evidence, artwork, vectors } = await harness.reset());
});

describe.skipIf(bun)("the operator flow on D1", () => {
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
});
