import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  createLocalDevBindings,
  LOCAL_DEV_FEATURED_EVENT_ID,
} from "../scripts/local-dev-bindings.ts";
import { decodeArtworkRef } from "../src/shared/lib/artwork-ref.ts";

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
});
