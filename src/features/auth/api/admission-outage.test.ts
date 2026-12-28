import { describe, expect, it } from "vitest";

import { runJsonFixture } from "../../../../tests/support/run-fixture.ts";

describe("real feedback/report route admission", () => {
  it("returns 503 without external network calls when database/limiter bindings are unavailable", () => {
    const result = runJsonFixture<{
      networkCalls: number;
      results: Array<{ name: string; status: number }>;
    }>(
      new URL("./admission-outage.fixture.ts", import.meta.url),
      [],
      {},
      10_000
    );
    expect(result.networkCalls).toBe(0);
    expect(
      result.results.map((row: { name: string; status: number }) => [
        row.name,
        row.status,
      ])
    ).toEqual([
      ["feedback", 503],
      ["report-issue", 503],
    ]);
  });
});
