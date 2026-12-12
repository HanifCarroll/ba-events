/** Executes background_lookup_cache reads, TTLs, pruning, and read-only guards against Miniflare D1. */
import type { D1Database } from "@cloudflare/workers-types";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { freshD1 } from "../../../../tests/support/d1.ts";
import {
  CONFIRMED_TTL_MS,
  UNVERIFIED_TTL_MS,
  buildBackgroundCacheKey,
  readBackgroundCache,
  writeBackgroundCache,
} from "./cache.server.ts";
import type { BackgroundLookupData, BackgroundQueryContext } from "./types.ts";

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  ({ db, dispose } = await freshD1());
}, 60_000);
afterAll(async () => {
  await dispose();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const baseCtx: BackgroundQueryContext = {
  subject: "Los inútiles",
  kind: "work",
  workType: "film",
  creator: null,
  locale: "en",
  venueName: "Cine Cosmos UBA",
  ticketUrl: null,
  websiteUrl: null,
};

function sampleData(
  matchConfidence: "confirmed" | "unverified_title"
): BackgroundLookupData {
  return {
    subject: "Los inútiles",
    kind: "work",
    workType: "film",
    matchConfidence,
    untrustedBackgroundOnly: true,
    disclaimer: "Untrusted background context only.",
    snippets: [
      {
        sourceTitle: "I Vitelloni",
        sourceDomain: "themoviedb.org",
        sourceUrl: "https://www.themoviedb.org/movie/10347",
        excerpt: "1953 film directed by Federico Fellini.",
      },
    ],
  };
}

describe("background_lookup_cache on D1", () => {
  it("distinguishes cache keys by locale, creator, workType, and venue", () => {
    const k1 = buildBackgroundCacheKey(baseCtx);
    const k2 = buildBackgroundCacheKey({ ...baseCtx, locale: "es" });
    const k3 = buildBackgroundCacheKey({
      ...baseCtx,
      creator: "Federico Fellini",
    });
    const k4 = buildBackgroundCacheKey({ ...baseCtx, workType: "theater" });
    const k5 = buildBackgroundCacheKey({
      ...baseCtx,
      venueName: "Cine Gaumont",
    });
    expect(new Set([k1, k2, k3, k4, k5]).size).toBe(5);
    expect(k1).toBe(
      buildBackgroundCacheKey({ ...baseCtx, subject: "  los   inutiles " })
    );
  });

  it("writes and reads cached payloads with distinct TTLs for confirmed vs unverified_title", async () => {
    const t0 = Date.UTC(2026, 11, 8, 15, 0, 0);
    const unverifiedKey = buildBackgroundCacheKey(baseCtx);
    const confirmedKey = buildBackgroundCacheKey({
      ...baseCtx,
      creator: "Federico Fellini",
    });

    await writeBackgroundCache(
      db,
      unverifiedKey,
      sampleData("unverified_title"),
      t0
    );
    await writeBackgroundCache(db, confirmedKey, sampleData("confirmed"), t0);

    expect(
      await readBackgroundCache(db, unverifiedKey, t0 + 1_000)
    ).toMatchObject({
      matchConfidence: "unverified_title",
    });
    expect(
      await readBackgroundCache(db, unverifiedKey, t0 + UNVERIFIED_TTL_MS + 1)
    ).toBeNull();
    expect(
      await readBackgroundCache(db, confirmedKey, t0 + UNVERIFIED_TTL_MS + 1)
    ).toMatchObject({
      matchConfidence: "confirmed",
    });
    expect(
      await readBackgroundCache(db, confirmedKey, t0 + CONFIRMED_TTL_MS + 1)
    ).toBeNull();
  });

  it("prunes expired rows on write and skips writes when DB_READ_ONLY=1", async () => {
    const t0 = Date.UTC(2026, 11, 8, 16, 0, 0);
    const expiredKey = buildBackgroundCacheKey({
      ...baseCtx,
      subject: "Old Film",
    });
    await writeBackgroundCache(
      db,
      expiredKey,
      sampleData("unverified_title"),
      t0
    );

    const tLater = t0 + UNVERIFIED_TTL_MS + 10_000;
    const freshKey = buildBackgroundCacheKey({
      ...baseCtx,
      subject: "Fresh Film",
    });
    await writeBackgroundCache(db, freshKey, sampleData("confirmed"), tLater);

    const remainingExpired = await db
      .prepare(
        "SELECT count(*) AS n FROM background_lookup_cache WHERE cache_key = ?"
      )
      .bind(expiredKey)
      .first<number>("n");
    expect(remainingExpired).toBe(0);

    vi.stubEnv("DB_READ_ONLY", "1");
    const roKey = buildBackgroundCacheKey({
      ...baseCtx,
      subject: "Read Only Film",
    });
    await writeBackgroundCache(db, roKey, sampleData("confirmed"), tLater);
    expect(await readBackgroundCache(db, roKey, tLater + 100)).toBeNull();
  });
});
