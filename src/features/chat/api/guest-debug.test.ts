import { afterEach, expect, it, vi } from "vitest";

import { bindTestRequestBindings } from "#shared/lib/db/request-bindings.server.ts";

import {
  persistGuestChatDebug,
  recordGuestRequestStarted,
  recordGuestRequestTerminal,
} from "./guest-debug.server.ts";

function bindRun(run: () => Promise<unknown>) {
  bindTestRequestBindings({
    DB: {
      prepare: () => ({ bind: () => ({ first: async () => null, run }) }),
      batch: vi.fn(),
    },
  });
}
afterEach(() => {
  vi.useRealTimers();
  bindTestRequestBindings(undefined);
});

const transcript = () =>
  persistGuestChatDebug({
    conversationId: "guest-1",
    locale: "en",
    ip: "203.0.113.7",
    messages: [],
    lastUserText: null,
  });
const start = () =>
  recordGuestRequestStarted({ requestId: "req-1", conversationId: "guest-1" });
const terminal = () =>
  recordGuestRequestTerminal({
    requestId: "req-1",
    conversationId: "guest-1",
    status: "completed",
  });

for (const [name, persist] of Object.entries({ transcript, start, terminal })) {
  it(`awaits the ${name} write`, async () => {
    const gate = Promise.withResolvers<{ meta: { changes: number } }>();
    const run = vi.fn(() => gate.promise);
    bindRun(run);
    let settled = false;
    const pending = persist().then(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
    gate.resolve({ meta: { changes: 1 } });
    await pending;
    expect(settled).toBe(true);
  });

  it(`fails open when the ${name} write stalls`, async () => {
    vi.useFakeTimers();
    bindRun(() => new Promise(() => {}));
    const pending = persist();
    await vi.advanceTimersByTimeAsync(1500);
    await expect(pending).resolves.toBeUndefined();
  });
}

it("does not touch D1 without the relevant diagnostic identifier", async () => {
  const run = vi.fn();
  bindRun(run);
  await persistGuestChatDebug({
    conversationId: null,
    locale: "en",
    ip: "203.0.113.7",
    messages: [],
    lastUserText: null,
  });
  await recordGuestRequestStarted({ requestId: "", conversationId: "guest-1" });
  await recordGuestRequestTerminal({
    requestId: "",
    conversationId: "guest-1",
    status: "completed",
  });
  expect(run).not.toHaveBeenCalled();
});
