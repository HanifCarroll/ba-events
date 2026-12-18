import type { D1Database } from "@cloudflare/workers-types";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { BaEventosBackendLive } from "#effect-ui/server/backend-live.ts";
import { BaEventosBackend } from "#effect-ui/server/backend-types.ts";
import { upsertEventBackground } from "#shared/lib/background/store.server.ts";
import { withRequestBindingsEffect } from "#shared/lib/db/request-bindings.server.ts";

import { freshD1 } from "../../../../../tests/support/d1.ts";
import { getEventDetailsTool } from "../tools/get-event-details.ts";
import { searchEventsTool } from "../tools/search-events.ts";
import { getEventDetailsForUserEffect } from "../user-tools.server.ts";
import { orchestrateEffect } from "./orchestrate.ts";

let db: D1Database;
let dispose: (() => Promise<void>) | undefined;

const VENUE_ID = "33333333-3333-4333-8333-333333333333";
const HIDDEN_EVENT_ID = "44444444-4444-4444-8444-444444444444";
const TBA_EVENT_ID = "55555555-5555-4555-8555-555555555555";
const USER_ID = "user-privacy-1";

beforeAll(async () => {
  ({ db, dispose } = await freshD1());
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, email, name, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
      )
      .bind(USER_ID, "privacy@example.test", "Privacy Test"),
    db
      .prepare(
        `INSERT INTO venues (id, name, neighborhood, address, instagram_handle, created_at)
         VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00Z')`
      )
      .bind(
        VENUE_ID,
        "Casa Privada Secreta",
        "Palermo",
        "Thames 9999",
        "casaprivada"
      ),
    db
      .prepare(
        `INSERT INTO events (
           id, name, starts_at, venue_id, status, scope, location_hidden, location_tba,
           categories, is_free, source, created_at, updated_at
         ) VALUES (?, ?, '2027-06-01T23:00:00.000Z', ?, 'scheduled', 'in', 1, 0, '["music"]', 0, 'instagram', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
      )
      .bind(HIDDEN_EVENT_ID, "Concierto Secreto", VENUE_ID),
    db
      .prepare(
        `INSERT INTO events (
           id, name, starts_at, venue_id, status, scope, location_hidden, location_tba,
           categories, is_free, source, created_at, updated_at
         ) VALUES (?, ?, '2027-06-02T23:00:00.000Z', ?, 'scheduled', 'in', 0, 1, '["music"]', 0, 'instagram', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
      )
      .bind(TBA_EVENT_ID, "Concierto Sin Lugar", VENUE_ID),
    db
      .prepare(
        `INSERT INTO saved_events (id, user_id, event_id, created_at)
         VALUES ('save-1', ?, ?, '2026-01-02T00:00:00Z'),
                ('save-2', ?, ?, '2026-01-03T00:00:00Z')`
      )
      .bind(USER_ID, HIDDEN_EVENT_ID, USER_ID, TBA_EVENT_ID),
  ]);

  for (const eventId of [HIDDEN_EVENT_ID, TBA_EVENT_ID]) {
    await upsertEventBackground(db, {
      eventId,
      status: "completed",
      matchConfidence: "confirmed",
      entityKey: `entity-${eventId}`,
      contextEs: "Show grabado en Casa Privada Secreta (Thames 9999).",
      contextEn: "Recorded at Casa Privada Secreta (Thames 9999).",
      structuredFacts: { canonicalTitle: "Concierto Secreto" },
      sources: [
        {
          title: "Casa Privada Secreta",
          domain: "casaprivada.example",
          url: "https://casaprivada.example/thames-9999",
        },
      ],
      searchText: "Casa Privada Secreta",
      sourceFingerprint: "fp-1",
      enrichmentVersion: 1,
    });
  }
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

describe("hidden and TBA location privacy regressions", () => {
  it.effect(
    "suppresses attached background on getEventDetailsForUserEffect and searchEventsTool for hidden and TBA events",
    () =>
      withRequestBindingsEffect(
        { DB: db },
        Effect.gen(function* () {
          for (const eventId of [HIDDEN_EVENT_ID, TBA_EVENT_ID]) {
            const result = yield* getEventDetailsForUserEffect(eventId);
            expect(result.success).toBe(true);
            if (result.success) {
              expect(result.event.venue_id).toBeNull();
              expect(result.event.venue_name).toBeNull();
              expect(result.event.venue_neighborhood).toBeNull();
              expect(result.event.venue_address).toBeNull();
              expect(result.event.background).toBeUndefined();
            }
          }

          const searched = yield* Effect.promise(() =>
            searchEventsTool.execute(
              { categories: ["music"], objective: "search", limit: 5 },
              {
                locale: "en",
                userContext: { userId: null, isAuthenticated: false },
                currentTime: new Date("2027-05-30T15:00:00.000Z"),
              }
            )
          );
          expect(searched.success).toBe(true);
          expect(searched.events?.length).toBeGreaterThanOrEqual(2);
          for (const item of searched.events ?? []) {
            expect(item.venue_id).toBeNull();
            expect(item.venue_name).toBeNull();
            expect(item.venue_neighborhood).toBeNull();
            expect(item.venue_address).toBeNull();
            expect(item.background).toBeUndefined();
          }
        })
      )
  );

  it.effect(
    "redacts hidden and TBA venue fields on backend listEvents and listSaved",
    () =>
      withRequestBindingsEffect(
        { DB: db },
        Effect.gen(function* () {
          const backend = yield* BaEventosBackend;
          const listed = yield* backend.listEvents({ limit: 10 });
          expect(listed.length).toBeGreaterThanOrEqual(2);
          for (const item of listed) {
            expect(item.venueName).toBeNull();
            expect(item.neighborhood).toBeNull();
          }
          const saved = yield* backend.listSaved({ userId: USER_ID });
          expect(saved.events).toHaveLength(2);
          for (const item of saved.events) {
            expect(item.venueName).toBeNull();
            expect(item.neighborhood).toBeNull();
          }
          for (const rich of saved.richEvents ?? []) {
            expect(rich.venue_id).toBeNull();
            expect(rich.venue_name).toBeNull();
            expect(rich.venue_neighborhood).toBeNull();
            expect(rich.venue_address).toBeNull();
            expect(rich.venue_instagram_handle).toBeNull();
          }
        }).pipe(Effect.provide(BaEventosBackendLive))
      )
  );

  it.effect(
    "skips stored event_background cache in lookup_background when event location is hidden or TBA",
    () =>
      withRequestBindingsEffect(
        { DB: db },
        Effect.gen(function* () {
          let fallbackCalled = 0;
          const result = yield* orchestrateEffect({
            requestId: "req-bg-privacy",
            originalQuery: "Tell me about Concierto Secreto",
            messages: [
              { role: "user", content: "Tell me about Concierto Secreto" },
            ],
            locale: "en",
            userContext: { userId: null, isAuthenticated: false },
            pinnedEvent: {
              id: HIDDEN_EVENT_ID,
              name: "Concierto Secreto",
              venue_id: null,
              venue_name: null,
              venue_neighborhood: null,
              categories: ["music"],
              description_summary_en: null,
              description_summary_es: null,
              description_en: null,
              description_es: null,
              status: "scheduled",
            },
            readExecutors: {
              eventDetails: async (value, ctx) =>
                (await getEventDetailsTool.execute(value, ctx)) as never,
              lookupBackground: async (input) => {
                fallbackCalled++;
                return {
                  success: true,
                  background: {
                    subject: input.subject,
                    kind: input.kind,
                    matchConfidence: "unverified_title",
                    untrustedBackgroundOnly: true,
                    disclaimer: "test",
                    snippets: [
                      {
                        sourceTitle: "Public Encyclopedia",
                        sourceDomain: "encyclopedia.example",
                        sourceUrl: "https://encyclopedia.example/work",
                        excerpt: "General background without venue.",
                      },
                    ],
                  },
                  formatted: "{}",
                };
              },
            },
            runAgentFn: async (input) => {
              const toolCallId = "tc-bg-1";
              const output = await input.tools.lookup_background.execute!(
                {
                  subject: "Concierto Secreto",
                  kind: "work",
                  eventRef: "pinned_event",
                },
                { toolCallId, messages: input.messages, context: undefined }
              );
              const serialized = JSON.stringify(output);
              expect(serialized).not.toContain("Casa Privada Secreta");
              expect(serialized).not.toContain("thames-9999");
              return {
                text: "Here is some general context about Concierto Secreto.",
                responseId: null,
                steps: [{ toolResults: [{ toolCallId, output }] }],
              };
            },
          });
          expect(result.canonical.text).toBeTruthy();
          expect(fallbackCalled).toBe(1);
        })
      )
  );
});
