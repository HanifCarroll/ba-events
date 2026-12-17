import { expect, it, vi } from "vitest";

import { bindTestRequestBindings } from "#shared/lib/db/request-bindings.server.ts";

import {
  checkApiRateLimit,
  checkRateLimit,
  RateLimitUnavailableError,
} from "./rate-limit.server.ts";

for (const check of [checkRateLimit, checkApiRateLimit]) {
  it(`${check.name} fails closed at the deadline when D1 is stalled`, async () => {
    vi.useFakeTimers();
    const batch = vi.fn(() => new Promise(() => {}));
    const prepare = () => ({ bind: () => ({}) });
    bindTestRequestBindings({ DB: { prepare, batch } });
    try {
      const checkResult = check("203.0.113.1").catch((error) => error);
      expect(batch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(3000);
      expect(await checkResult).toBeInstanceOf(RateLimitUnavailableError);
    } finally {
      bindTestRequestBindings(undefined);
      vi.useRealTimers();
    }
  });
}

it("fails closed without a database binding", async () => {
  bindTestRequestBindings(undefined);
  await expect(checkApiRateLimit("203.0.113.1")).rejects.toBeInstanceOf(
    RateLimitUnavailableError
  );
});
