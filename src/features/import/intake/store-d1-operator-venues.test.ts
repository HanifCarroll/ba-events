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
import { readOfficialPage } from "./official-page.ts";
import {
  commitPlanEffect,
  previewCandidateEffect,
  submitCandidateEffect,
} from "./service.ts";
import type { IntakeStore } from "./store.ts";
import { decodeVenueRequest, resolveIntakeVenueEffect } from "./venues.ts";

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

describe.skipIf(bun)("the operator flow on D1 (venues & corrections)", () => {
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
