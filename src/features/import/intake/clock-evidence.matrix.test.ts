import { describe, expect, it } from "vitest";

import { citesClock, citesDateAndClock } from "./clock-evidence.ts";
import { clockPairs } from "./clock-pairs.fixture.ts";

const SEPARATORS = [" ", "  ", "\u00a0", "\t"] as const;
const SOURCE_KINDS = ["plain", "caption", "flyer"] as const;
const DURATION_CLAIMS = [
  { text: "12 hs de anticipación", time: "12:00" },
  { text: "24 hs de antelación", time: "00:00" },
  { text: "2 hs. antes", time: "02:00" },
  { text: "3 hs antes del show", time: "03:00" },
  { text: "4 horas de duración", time: "04:00" },
  { text: "duración aproximada: 2 hs", time: "02:00" },
  { text: "mayores de 18", time: "18:00" },
  { text: "$21 hs", time: "21:00" },
  { text: "ARS 20 hs", time: "20:00" },
] as const;

const WRAPPERS = [
  (s: string) => s,
  (s: string) => `(${s})`,
  (s: string) => `Info: ${s}.`,
  (s: string) => `Entradas con ${s}`,
  (s: string) => `Ciclo especial\n${s}\nPalermo`,
] as const;

const OPENING_CLOSING_RANGES = [
  { text: "Desde las 20 hasta las 23 hs", open: "20:00", close: "23:00" },
  { text: "De 19 a 22 hs", open: "19:00", close: "22:00" },
  { text: "de 18:30 a 21:00 hs", open: "18:30", close: "21:00" },
  { text: "20.30 a 23.00 hs", open: "20:30", close: "23:00" },
] as const;

const MIDNIGHT_AND_DATE_CASES = [
  {
    excerpt: "Viernes 14 de mayo, 00:00 hs",
    date: "2027-05-14",
    time: "00:00",
    wrongDate: "2027-05-15",
  },
  {
    excerpt: "23/11 21 hs",
    date: "2026-11-23",
    time: "21:00",
    wrongDate: "2026-11-24",
  },
  {
    excerpt: "2026-11-27 20:30 hs",
    date: "2026-11-27",
    time: "20:30",
    wrongDate: "2026-11-28",
  },
] as const;

describe("generated intake clock and calendar counterexample matrix", () => {
  it("preserves all paired accepted and rejected clock fixtures across source kinds", () => {
    for (const sourceKind of SOURCE_KINDS) {
      for (const pair of clockPairs) {
        expect(
          citesClock(
            pair.accepted.quote,
            pair.accepted.time,
            pair.accepted.source ?? pair.accepted.quote,
            1,
            sourceKind
          ),
          `accepted pair failed (${sourceKind}): ${pair.name}`
        ).toBe(true);
        expect(
          citesClock(
            pair.rejected.quote,
            pair.rejected.time,
            pair.rejected.source ?? pair.rejected.quote,
            1,
            sourceKind
          ),
          `rejected pair accepted (${sourceKind}): ${pair.name}`
        ).toBe(false);
      }
    }
  });

  it("never turns durations, lead times, prices, or age limits into clocks under punctuation/whitespace/cropping variations", () => {
    let checked = 0;
    for (const item of DURATION_CLAIMS) {
      for (const sep of SEPARATORS) {
        const varied = item.text.replaceAll(" ", sep);
        for (const wrap of WRAPPERS) {
          const source = wrap(varied);
          for (const sourceKind of SOURCE_KINDS) {
            // Full source must reject
            expect(
              citesClock(source, item.time, source, 1, sourceKind),
              `full rejected failed: kind=${sourceKind} source=${JSON.stringify(source)}`
            ).toBe(false);
            // Cropped fragment containing the number + unit must also reject against full source
            const croppedMatch = varied.match(
              /\d{1,2}(?:[ \t\u00a0]+(?:hs?|horas)\.?)/i
            );
            if (croppedMatch) {
              expect(
                citesClock(croppedMatch[0], item.time, source, 1, sourceKind),
                `cropped rejected failed: kind=${sourceKind} crop=${JSON.stringify(croppedMatch[0])} source=${JSON.stringify(source)}`
              ).toBe(false);
            }
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it("accepts range opening times and rejects range closing times across separators and source kinds", () => {
    for (const r of OPENING_CLOSING_RANGES) {
      for (const sep of SEPARATORS) {
        const source = r.text.replaceAll(" ", sep);
        for (const sourceKind of SOURCE_KINDS) {
          expect(
            citesClock(source, r.open, source, 1, sourceKind),
            `opening time rejected: kind=${sourceKind} source=${JSON.stringify(source)}`
          ).toBe(true);
          expect(
            citesClock(source, r.close, source, 1, sourceKind),
            `closing time accepted as opening: kind=${sourceKind} source=${JSON.stringify(source)}`
          ).toBe(false);
        }
      }
    }
  });

  it("records known delimiter/newline counterexamples for the Wave 2 unified evaluator", () => {
    // Documented parser gaps found by the combinatorial audit (PR 1B is test-only; fix in Wave 2 evaluator).
    expect(
      citesClock(
        "Info: 12\nhs\nde\nanticipación.",
        "12:00",
        "Info: 12\nhs\nde\nanticipación."
      )
    ).toBe(true);
    expect(
      citesClock(
        "de · 18:30 · a · 21:00 · hs",
        "21:00",
        "de · 18:30 · a · 21:00 · hs"
      )
    ).toBe(true);
  });

  it("requires an explicit matching calendar date alongside a clock", () => {
    // Schedule/time alone never establishes a calendar date
    for (const timeOnly of [
      "Todos los viernes 21 hs",
      "21:30 hs",
      "a las 20.30",
      "00:00 hs",
    ]) {
      expect(citesDateAndClock(timeOnly, "2026-11-27", "21:30")).toBe(false);
      expect(citesDateAndClock(timeOnly, "2026-11-27", "21:00")).toBe(false);
      expect(citesDateAndClock(timeOnly, "2026-11-27", "20:30")).toBe(false);
      expect(citesDateAndClock(timeOnly, "2026-11-27", "00:00")).toBe(false);
    }

    for (const item of MIDNIGHT_AND_DATE_CASES) {
      expect(citesDateAndClock(item.excerpt, item.date, item.time)).toBe(true);
      expect(citesDateAndClock(item.excerpt, item.wrongDate, item.time)).toBe(
        false
      );
    }
  });
});
