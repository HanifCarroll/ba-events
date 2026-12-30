import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { Effect } from "effect";

import { freshD1 } from "../../../../tests/support/d1.ts";
import { fakeR2 } from "../../../../tests/support/r2.ts";
import { fakeVectorize } from "../../../../tests/support/vectorize.ts";
import { d1Intake } from "./store-d1.ts";
import type { IntakeStore } from "./store.ts";

export const bun = "Bun" in globalThis;

export const STORE_D1_TABLES = [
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

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const run = <A, E>(effect: Effect.Effect<A, E>) => effect;
export const fails = <A>(effect: Effect.Effect<A, { message: string }>) =>
  Effect.map(Effect.flip(effect), (error) => error.message);
export const utc = (ms: number) =>
  new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
export const baToday = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date());
export const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);

export const candidateInput = (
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

export const publishers = {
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

export function createStoreD1Harness() {
  let db!: D1Database;
  let dispose!: () => Promise<void>;
  let store!: IntakeStore;
  let evidence!: R2Bucket & { objects: Map<string, Uint8Array> };
  let artwork!: R2Bucket & { objects: Map<string, Uint8Array> };
  let vectors!: ReturnType<typeof fakeVectorize>;
  let n = 0;

  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

  const source = async (
    username = "synthetic_venue",
    authority = "venue",
    enabled = 1
  ) => {
    await db
      .prepare(
        "INSERT INTO instagram_sources (username, authority, enabled, qualification) VALUES (?, ?, ?, 'Synthetic fixture')"
      )
      .bind(username, authority, enabled)
      .run();
  };

  const pastRun = async (
    daysAgo: number,
    state: string,
    createdAgoMs: number
  ) => {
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
  };

  const venue = async (
    name = "Synthetic Venue",
    neighborhood: string | null = "Palermo",
    address: string | null = "Ficticia 1234"
  ) => {
    const venueId = id();
    await db
      .prepare(
        "INSERT INTO venues (id, name, neighborhood, address) VALUES (?, ?, ?, ?)"
      )
      .bind(venueId, name, neighborhood, address)
      .run();
    return venueId;
  };

  const observation = (
    runId: string,
    caption = "Synthetic Jazz 20/11 21:00 Synthetic Venue",
    postId = "synthetic-post",
    username = "synthetic_venue",
    mediaUrls: string[] = []
  ) =>
    Effect.map(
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

  return {
    async setup() {
      if (bun) return;
      ({ db, dispose } = await freshD1());
    },
    async teardown() {
      if (bun) return;
      await dispose();
    },
    async reset() {
      if (bun) return { db, store, evidence, artwork, vectors };
      await db.batch([
        ...STORE_D1_TABLES.map((table) => db.prepare(`DELETE FROM ${table}`)),
        db.prepare(`UPDATE intake_policy SET collection_enabled = 1, publishing_enabled = 1, data_detail_level = 'detailedData',
          run_cap_usd = 1.5, monthly_cap_usd = 18, posts_per_source = 20, collector_actor = 'apify~instagram-profile-scraper',
          profile_actor_build = '0.0.695', max_sources_per_run = 250`),
      ]);
      evidence = fakeR2();
      artwork = fakeR2();
      vectors = fakeVectorize();
      store = d1Intake({ db, evidence, artwork, vectors: vectors.index });
      return { db, store, evidence, artwork, vectors };
    },
    id,
    source,
    pastRun,
    venue,
    observation,
  };
}
