import { describe, expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";

import type { IntakeStore } from "./store.ts";
import {
  canAutoSkip,
  preCheckKeepReason,
  triagePendingEffect,
  type TriageClassifier,
  type TriageObservation,
} from "./triage.ts";

const obs = (
  overrides: Partial<TriageObservation> = {}
): TriageObservation => ({
  id: "00000000-0000-4000-8000-000000000001",
  source_username: "synthetic_venue",
  caption:
    "Gracias a todos los que vinieron anoche a compartir una noche increíble en el centro cultural. ¡Nos vemos muy pronto en la próxima edición!",
  published_at: "2026-12-05T15:00:00.000Z",
  media_count: 1,
  ...overrides,
});

describe("caption-first triage guardrails", () => {
  it("keeps short captions, cancellations/reschedules, and carousel schedule announcements for full review", () => {
    expect(preCheckKeepReason(obs({ caption: "Este viernes 21 hs!" }))).toBe(
      "short caption"
    );
    expect(
      preCheckKeepReason(
        obs({
          caption:
            "Atención público: informamos que la función programada para este sábado fue reprogramada para el próximo mes por razones climáticas.",
        })
      )
    ).toBe("possible correction or cancellation");
    expect(
      preCheckKeepReason(
        obs({
          media_count: 4,
          caption:
            "Ya salió nuestra programación de esta semana en la sala: mirá las placas para ver todos los conciertos, teatro y cine independiente.",
        })
      )
    ).toBe("carousel schedule cue");
    expect(preCheckKeepReason(obs())).toBeNull();
  });

  it.each([
    ["alternativa.ar", false],
    ["www.alternativa.ar", false],
    ["other.alternativa.ar", true],
    ["alternativa.ar.example.org", true],
  ] as const)(
    "checks %s against the exact Alternativa ticket hosts",
    (host, canSkip) => {
      const recap = {
        decision: "skip" as const,
        confidence: "high" as const,
        category: "recap_or_past" as const,
        reason: "Recap",
      };
      expect(
        canAutoSkip(
          obs({
            caption: `${obs().caption} https://${host}/entradas1-funcion-sintetica`,
          }),
          recap
        )
      ).toBe(canSkip);
    }
  );

  it("refuses auto-skip on low/medium confidence, carousel non-events, and ticket links on non-event/recap skips", () => {
    const highRecap = {
      decision: "skip" as const,
      confidence: "high" as const,
      category: "recap_or_past" as const,
      reason: "Post-event thank you recap",
    };
    expect(canAutoSkip(obs(), highRecap)).toBe(true);
    expect(canAutoSkip(obs(), { ...highRecap, confidence: "medium" })).toBe(
      false
    );
    expect(canAutoSkip(obs(), { ...highRecap, decision: "review" })).toBe(
      false
    );
    // Carousel non_event is refused (flyers might live on slide 2+)
    expect(
      canAutoSkip(obs({ media_count: 3 }), {
        decision: "skip",
        confidence: "high",
        category: "non_event",
        reason: "General promo",
      })
    ).toBe(false);
    // Carousel pure recap with no schedule cues is allowed
    expect(canAutoSkip(obs({ media_count: 3 }), highRecap)).toBe(true);
    // Ticket link blocks recap/non_event skip, but still allows out_of_scope skip
    const withTicket = obs({
      caption:
        "Conseguí tus entradas en passline.com/eventos/noche-especial para la gran fiesta de electrónica con DJ invitados toda la madrugada.",
    });
    expect(
      canAutoSkip(withTicket, {
        decision: "skip",
        confidence: "high",
        category: "non_event",
        reason: "Promo",
      })
    ).toBe(false);
    expect(
      canAutoSkip(withTicket, {
        decision: "skip",
        confidence: "high",
        category: "out_of_scope_party",
        reason: "DJ party night",
      })
    ).toBe(true);
    for (const host of [
      "entradasba.buenosaires.gob.ar",
      "buenosaires.gob.ar",
      "entradasba.buenosaires.gob.ar.example.org",
    ]) {
      const announcement = obs({
        caption: `${obs().caption} https://${host}/evento/sintetico`,
      });
      expect(canAutoSkip(announcement, highRecap), host).toBe(
        host !== "entradasba.buenosaires.gob.ar"
      );
    }
  });
});

describe("triagePendingEffect", () => {
  it.live(
    "marks high-confidence skips reviewed, fails open on errors, and paginates with a cursor without re-evaluating kept rows",
    () =>
      Effect.gen(function* () {
        const rows = [
          {
            id: "00000000-0000-4000-8000-000000000001",
            observed_at: "2026-12-06T10:00:00.000Z",
            source_username: "venue_a",
            caption: "Short",
            published_at: "2026-12-06T09:00:00.000Z",
            media_urls: ["https://a.jpg"],
          },
          {
            id: "00000000-0000-4000-8000-000000000002",
            observed_at: "2026-12-06T10:01:00.000Z",
            source_username: "venue_b",
            caption:
              "Gracias a todo el público que llenó la sala ayer por la noche, compartimos algunas fotos del encuentro que vivimos juntos.",
            published_at: "2026-12-06T09:00:00.000Z",
            media_urls: ["https://b.jpg"],
          },
          {
            id: "00000000-0000-4000-8000-000000000003",
            observed_at: "2026-12-06T10:02:00.000Z",
            source_username: "venue_c",
            caption:
              "Este viernes 12 de diciembre a las 21 hs presentamos un concierto acústico de folklore independiente en nuestra sala principal.",
            published_at: "2026-12-06T09:00:00.000Z",
            media_urls: ["https://c.jpg"],
          },
          {
            id: "00000000-0000-4000-8000-000000000004",
            observed_at: "2026-12-06T10:03:00.000Z",
            source_username: "venue_d",
            caption:
              "Una noche más de fiesta en el boliche con DJ set de cachengue y electrónica hasta las 6 am, barra libre toda la noche.",
            published_at: "2026-12-06T09:00:00.000Z",
            media_urls: ["https://d.jpg"],
          },
        ];
        const reviewed = new Map<string, string>();
        const store = {
          unreviewedObservations: Effect.sync(() =>
            rows.filter((r) => !reviewed.has(r.id))
          ),
          reviewObservation: (id: string, note: string) =>
            Effect.sync(() => {
              reviewed.set(id, note);
              return { id, reviewed_at: "2026-12-06T12:00:00.000Z" };
            }),
        } as unknown as IntakeStore;

        const seen: string[] = [];
        const classifier: TriageClassifier = vi.fn<TriageClassifier>(
          async ({ observation }) => {
            seen.push(observation.id);
            if (observation.id.endsWith("2"))
              return {
                decision: "skip",
                confidence: "high",
                category: "recap_or_past",
                reason: "Thank-you recap from yesterday",
              };
            if (observation.id.endsWith("3"))
              throw new Error("Transient model timeout");
            return {
              decision: "skip",
              confidence: "high",
              category: "out_of_scope_party",
              reason: "Boliche DJ night",
            };
          }
        );

        const page1 = yield* triagePendingEffect(store, {
          limit: 2,
          today: "2026-12-06",
          classifier,
        });
        expect(page1).toEqual({
          evaluated: 1,
          skipped: 1,
          kept: 0,
          bypassed_guardrail: 1,
          errors: 0,
          by_category: { recap_or_past: 1 },
          skipped_ids: ["00000000-0000-4000-8000-000000000002"],
          next_cursor: {
            observed_at: "2026-12-06T10:01:00.000Z",
            id: "00000000-0000-4000-8000-000000000002",
          },
        });

        const page2 = yield* triagePendingEffect(store, {
          limit: 2,
          after: page1.next_cursor!,
          today: "2026-12-06",
          classifier,
        });
        expect(page2).toEqual({
          evaluated: 2,
          skipped: 1,
          kept: 0,
          bypassed_guardrail: 0,
          errors: 1,
          by_category: { out_of_scope_party: 1 },
          skipped_ids: ["00000000-0000-4000-8000-000000000004"],
          next_cursor: null,
        });
        expect(seen).toEqual([
          "00000000-0000-4000-8000-000000000002",
          "00000000-0000-4000-8000-000000000003",
          "00000000-0000-4000-8000-000000000004",
        ]);
        expect(reviewed.get("00000000-0000-4000-8000-000000000002")).toBe(
          "auto-triage: recap_or_past: Thank-you recap from yesterday"
        );
        expect(reviewed.has("00000000-0000-4000-8000-000000000003")).toBe(
          false
        );
        expect(reviewed.get("00000000-0000-4000-8000-000000000004")).toBe(
          "auto-triage: out_of_scope_party: Boliche DJ night"
        );
      })
  );
});
