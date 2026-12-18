import { describe, expect, it } from "@effect/vitest";

import {
  baCalendarDay,
  baClockTime,
  baDayEndIso,
  baDayStartIso,
  baDayStartLocalIso,
  baWallTimeToUtcIso,
} from "./ba-time.ts";

describe("shared Buenos Aires time helpers", () => {
  it("resolves BA calendar day and 24-hour clock across UTC midnight", () => {
    const instant = new Date("2026-12-19T01:30:00.000Z");
    expect(baCalendarDay(instant)).toBe("2026-12-18");
    expect(baClockTime(instant)).toBe("22:30");
  });

  it("converts BA day boundaries and wall times to canonical ISO strings", () => {
    expect(baDayStartLocalIso("2026-12-18")).toBe("2026-12-18T00:00:00-03:00");
    expect(baDayStartIso("2026-12-18")).toBe("2026-12-18T03:00:00.000Z");
    expect(baDayEndIso("2026-12-18")).toBe("2026-12-19T02:59:59.999Z");
    expect(baWallTimeToUtcIso("2026-12-18", "20:30")).toBe(
      "2026-12-18T23:30:00.000Z"
    );
    expect(baWallTimeToUtcIso("2026-11-31", "20:00")).toBeNull();
    expect(baWallTimeToUtcIso("2026-02-30", "20:00")).toBeNull();
    expect(baWallTimeToUtcIso("invalid", "99:99")).toBeNull();
  });
});
