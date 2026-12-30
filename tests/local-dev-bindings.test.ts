import { createHash } from "node:crypto";
import { cp, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  createLocalDevBindings,
  LOCAL_DEV_FEATURED_EVENT_ID,
} from "../scripts/local-dev-bindings.ts";
import { decodeArtworkRef } from "../src/shared/lib/artwork-ref.ts";

const repoMigrationsDir = resolve(import.meta.dirname, "../migrations");

describe("local dev bindings", () => {
  it("seeds synthetic events, venues, and valid PNG artwork idempotently and supports reset", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ba-local-dev-test-"));
    try {
      const first = await createLocalDevBindings({ stateDir });
      try {
        expect(first.stats.events).toBeGreaterThanOrEqual(30);
        expect(first.stats.venues).toBe(4);
        expect(first.stats.artworkFiles).toBeGreaterThan(0);

        const featured = await first.db
          .prepare("SELECT name, image_url FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ name: string; image_url: string | null }>();
        expect(featured?.name).toBe("Jam de la Esquina");
        const ref = decodeArtworkRef(
          featured?.image_url,
          LOCAL_DEV_FEATURED_EVENT_ID
        );
        expect(ref?.kind).toBe("stored");
        if (ref?.kind !== "stored") return;

        const object = await first.env.ARTWORK!.get(ref.key);
        expect(object?.httpMetadata?.contentType).toBe("image/png");
        const bytes = new Uint8Array(
          await new Response(object!.body).arrayBuffer()
        );
        // PNG magic bytes: 89 50 4E 47
        expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

        expect(await first.env.ARTWORK!.get("../secret.png")).toBeNull();
        expect(await first.env.ARTWORK!.get("missing.png")).toBeNull();

        await first.db
          .prepare("UPDATE events SET name = 'Custom Local Name' WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .run();
      } finally {
        await first.dispose();
      }

      const second = await createLocalDevBindings({ stateDir });
      try {
        expect(second.stats.artworkFiles).toBe(0);
        const kept = await second.db
          .prepare("SELECT name FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ name: string }>();
        expect(kept?.name).toBe("Custom Local Name");
      } finally {
        await second.dispose();
      }

      const resetRun = await createLocalDevBindings({ stateDir, reset: true });
      try {
        expect(resetRun.stats.artworkFiles).toBeGreaterThan(0);
        const restored = await resetRun.db
          .prepare("SELECT name FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ name: string }>();
        expect(restored?.name).toBe("Jam de la Esquina");
      } finally {
        await resetRun.dispose();
      }
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("recreates an aged seed when reopened on a later Buenos Aires date", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ba-local-dev-aged-"));
    try {
      const oldDate = new Date("2026-12-10T15:00:00Z");
      const newDate = new Date("2026-12-21T15:00:00Z");

      const first = await createLocalDevBindings({ stateDir, now: oldDate });
      try {
        const oldRow = await first.db
          .prepare("SELECT starts_at FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ starts_at: string }>();
        expect(oldRow?.starts_at.startsWith("2026-12-10")).toBe(true);
      } finally {
        await first.dispose();
      }

      const second = await createLocalDevBindings({ stateDir, now: newDate });
      try {
        const upcomingRow = await second.db
          .prepare(
            "SELECT count(*) AS n FROM events WHERE starts_at >= '2026-12-21T00:00:00Z'"
          )
          .first<{ n: number }>();
        expect(Number(upcomingRow?.n ?? 0)).toBeGreaterThan(20);
        const newRow = await second.db
          .prepare("SELECT starts_at FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ starts_at: string }>();
        expect(newRow?.starts_at.startsWith("2026-12-21")).toBe(true);
      } finally {
        await second.dispose();
      }
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("recreates the local database when a new migration file appears", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ba-local-dev-mig-"));
    const migrationsDir = await mkdtemp(join(tmpdir(), "ba-local-mig-dir-"));
    try {
      await cp(repoMigrationsDir, migrationsDir, { recursive: true });
      const files = (await readdir(migrationsDir))
        .filter((name) => name.endsWith(".sql"))
        .sort();
      expect(files.length).toBeGreaterThan(1);
      const addedFile = "9999_local_dev_test_probe.sql";
      const first = await createLocalDevBindings({ stateDir, migrationsDir });
      try {
        const missing = await first.db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'local_dev_migration_probe'"
          )
          .first<{ name: string }>();
        expect(missing).toBeNull();
      } finally {
        await first.dispose();
      }

      await writeFile(
        join(migrationsDir, addedFile),
        "CREATE TABLE local_dev_migration_probe (id TEXT PRIMARY KEY);\n",
        "utf8"
      );

      const second = await createLocalDevBindings({ stateDir, migrationsDir });
      try {
        const present = await second.db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'local_dev_migration_probe'"
          )
          .first<{ name: string }>();
        expect(present?.name).toBe("local_dev_migration_probe");
      } finally {
        await second.dispose();
      }
    } finally {
      await rm(stateDir, { recursive: true, force: true });
      await rm(migrationsDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("recreates an interrupted or partial seed that lacks a completion stamp", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ba-local-dev-partial-"));
    try {
      const first = await createLocalDevBindings({ stateDir });
      try {
        await first.db
          .prepare(
            "DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id LIMIT 5)"
          )
          .run();
        const partialCount = await first.db
          .prepare("SELECT count(*) AS n FROM events")
          .first<{ n: number }>();
        expect(Number(partialCount?.n ?? 0)).toBe(5);
      } finally {
        await first.dispose();
      }

      await rm(join(stateDir, "local-dev-seed.json"), { force: true });

      const second = await createLocalDevBindings({ stateDir });
      try {
        expect(second.stats.events).toBe(35);
        const restoredCount = await second.db
          .prepare("SELECT count(*) AS n FROM events")
          .first<{ n: number }>();
        expect(Number(restoredCount?.n ?? 0)).toBe(35);
      } finally {
        await second.dispose();
      }
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("repairs missing synthetic PNG artwork without overwriting local event edits", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ba-local-dev-art-"));
    try {
      let featuredKey = "";
      const first = await createLocalDevBindings({ stateDir });
      try {
        const featured = await first.db
          .prepare("SELECT image_url FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ image_url: string | null }>();
        const ref = decodeArtworkRef(
          featured?.image_url,
          LOCAL_DEV_FEATURED_EVENT_ID
        );
        expect(ref?.kind).toBe("stored");
        if (ref?.kind !== "stored") return;
        featuredKey = ref.key;

        await first.db
          .prepare("UPDATE events SET name = 'Custom Local Name' WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .run();
      } finally {
        await first.dispose();
      }

      await rm(join(stateDir, "local-dev-artwork", featuredKey), {
        force: true,
      });

      const second = await createLocalDevBindings({ stateDir });
      try {
        expect(second.stats.artworkFiles).toBe(1);
        const kept = await second.db
          .prepare("SELECT name FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ name: string }>();
        expect(kept?.name).toBe("Custom Local Name");

        const repaired = await second.env.ARTWORK!.get(featuredKey);
        expect(repaired?.httpMetadata?.contentType).toBe("image/png");
        const bytes = new Uint8Array(
          await new Response(repaired!.body).arrayBuffer()
        );
        expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
      } finally {
        await second.dispose();
      }
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  }, 60_000);

  it("repairs truncated poster PNGs on both interrupted-seed recreate and warm restart", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ba-local-dev-corrupt-"));
    try {
      let featuredKey = "";
      const first = await createLocalDevBindings({ stateDir });
      try {
        const featured = await first.db
          .prepare("SELECT image_url FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ image_url: string | null }>();
        const ref = decodeArtworkRef(
          featured?.image_url,
          LOCAL_DEV_FEATURED_EVENT_ID
        );
        expect(ref?.kind).toBe("stored");
        if (ref?.kind !== "stored") return;
        featuredKey = ref.key;
      } finally {
        await first.dispose();
      }

      const posterPath = join(stateDir, "local-dev-artwork", featuredKey);
      const truncated = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      await writeFile(posterPath, truncated);
      await rm(join(stateDir, "local-dev-seed.json"), { force: true });

      const recreated = await createLocalDevBindings({ stateDir });
      try {
        expect(recreated.stats.artworkFiles).toBe(1);
        const obj = await recreated.env.ARTWORK!.get(featuredKey);
        const bytes = Buffer.from(await new Response(obj!.body).arrayBuffer());
        expect(`${createHash("sha256").update(bytes).digest("hex")}.png`).toBe(
          featuredKey
        );
        const meta = await sharp(bytes).metadata();
        expect(meta.width).toBe(640);
        expect(meta.height).toBe(800);

        await recreated.db
          .prepare("UPDATE events SET name = 'Custom Local Name' WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .run();
      } finally {
        await recreated.dispose();
      }

      await writeFile(posterPath, truncated);
      const warmed = await createLocalDevBindings({ stateDir });
      try {
        expect(warmed.stats.artworkFiles).toBe(1);
        const kept = await warmed.db
          .prepare("SELECT name FROM events WHERE id = ?")
          .bind(LOCAL_DEV_FEATURED_EVENT_ID)
          .first<{ name: string }>();
        expect(kept?.name).toBe("Custom Local Name");

        const obj = await warmed.env.ARTWORK!.get(featuredKey);
        const bytes = Buffer.from(await new Response(obj!.body).arrayBuffer());
        expect(`${createHash("sha256").update(bytes).digest("hex")}.png`).toBe(
          featuredKey
        );
        const meta = await sharp(bytes).metadata();
        expect(meta.format).toBe("png");
      } finally {
        await warmed.dispose();
      }
    } finally {
      await rm(stateDir, { recursive: true, force: true });
    }
  }, 60_000);
});
