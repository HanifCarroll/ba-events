import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type { LocalOutboxItem } from "#shared/lib/client-db/local-outbox.ts";
import {
  addOutboxItem,
  deleteOutboxItem,
  getOutboxItemByClientMessageId,
  listDueOutboxItems,
  updateOutboxItem,
} from "#shared/lib/client-db/local-outbox.ts";
import { CHAT_CONTRACT_VERSION } from "#shared/lib/types.ts";

import {
  flushMessagePersistenceOutbox,
  getConversationTerminalFailures,
  MAX_OUTBOX_ATTEMPTS,
  persistMessageWithOutbox,
} from "./persistence-outbox.ts";

vi.mock("#shared/lib/client-db/local-outbox.ts", () => ({
  addOutboxItem: vi.fn(),
  deleteOutboxItem: vi.fn(),
  getOutboxItemByClientMessageId: vi.fn(),
  listDueOutboxItems: vi.fn(),
  updateOutboxItem: vi.fn(),
}));

// The mocked module exports ARE the mock fns; cast only for typing
// (bun test does not provide vi.mocked).
const mockedAddOutboxItem = addOutboxItem as unknown as Mock;
const mockedDeleteOutboxItem = deleteOutboxItem as unknown as Mock;
const mockedGetOutboxItemByClientMessageId =
  getOutboxItemByClientMessageId as unknown as Mock;
const mockedListDueOutboxItems = listDueOutboxItems as unknown as Mock;
const mockedUpdateOutboxItem = updateOutboxItem as unknown as Mock;

function makeOutboxItem(
  overrides: Partial<LocalOutboxItem> = {}
): LocalOutboxItem {
  return {
    id: "outbox-1",
    conversation_id: "conv-1",
    client_message_id: "client-1",
    parent_message_id: null,
    role: "assistant",
    content: "Hello",
    visible_content: "Hello",
    execution_trace: [],
    response_contract_version: 2,
    attached_data: {},
    attempt_count: 0,
    next_retry_at: "2026-02-13T10:00:00.000Z",
    status: "pending",
    last_error: null,
    created_at: "2026-02-13T10:00:00.000Z",
    updated_at: "2026-02-13T10:00:00.000Z",
    ...overrides,
  };
}

describe("persistence outbox", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns persisted when persistence succeeds", async () => {
    mockedGetOutboxItemByClientMessageId.mockResolvedValue(undefined);

    const persistMessage = vi.fn().mockResolvedValue(undefined);
    const result = await persistMessageWithOutbox(persistMessage, {
      conversationId: "conv-1",
      clientMessageId: "client-1",
      role: "user",
      content: "Hi",
    });

    expect(result.status).toBe("persisted");
    expect(mockedAddOutboxItem).not.toHaveBeenCalled();
  });

  it("queues message when persistence fails", async () => {
    mockedGetOutboxItemByClientMessageId.mockResolvedValue(undefined);

    const persistMessage = vi.fn().mockRejectedValue(new Error("network down"));
    const result = await persistMessageWithOutbox(persistMessage, {
      conversationId: "conv-1",
      clientMessageId: "client-1",
      role: "user",
      content: "Hi",
    });

    expect(result.status).toBe("queued");
    expect(mockedAddOutboxItem).toHaveBeenCalledTimes(1);
  });

  it("defaults outbox response_contract_version to v5", async () => {
    mockedGetOutboxItemByClientMessageId.mockResolvedValue(undefined);

    const persistMessage = vi.fn().mockRejectedValue(new Error("network down"));
    await persistMessageWithOutbox(persistMessage, {
      conversationId: "conv-1",
      clientMessageId: "client-1",
      role: "assistant",
      content: "Hi",
    });

    expect(mockedAddOutboxItem).toHaveBeenCalledWith(
      expect.objectContaining({
        response_contract_version: CHAT_CONTRACT_VERSION,
      })
    );
  });

  it("retries due outbox items with backoff on transient failure", async () => {
    mockedListDueOutboxItems.mockResolvedValue([
      makeOutboxItem({ attempt_count: 1 }),
    ]);

    const persistMessage = vi
      .fn()
      .mockRejectedValue(new Error("temporary failure"));
    const result = await flushMessagePersistenceOutbox(persistMessage);

    expect(result.persisted).toBe(0);
    expect(result.terminalFailures).toHaveLength(0);
    expect(mockedUpdateOutboxItem).toHaveBeenCalledTimes(1);
    expect(mockedUpdateOutboxItem).toHaveBeenCalledWith(
      "outbox-1",
      expect.objectContaining({
        status: "pending",
        attempt_count: 2,
        last_error: "temporary failure",
      })
    );
  });

  it("marks item as failed after max retry attempts", async () => {
    mockedListDueOutboxItems.mockResolvedValue([
      makeOutboxItem({ attempt_count: MAX_OUTBOX_ATTEMPTS - 1 }),
    ]);

    const persistMessage = vi
      .fn()
      .mockRejectedValue(new Error("permanent failure"));
    const result = await flushMessagePersistenceOutbox(persistMessage);

    expect(result.terminalFailures).toHaveLength(1);
    expect(mockedUpdateOutboxItem).toHaveBeenCalledWith(
      "outbox-1",
      expect.objectContaining({
        status: "failed",
        attempt_count: MAX_OUTBOX_ATTEMPTS,
        last_error: "permanent failure",
      })
    );
  });

  it("only surfaces terminal failures for the visible conversation", () => {
    const visible = makeOutboxItem({ conversation_id: "visible" });
    const other = makeOutboxItem({ id: "outbox-2", conversation_id: "other" });

    expect(getConversationTerminalFailures([visible, other], null)).toEqual([]);
    expect(
      getConversationTerminalFailures([visible, other], "visible")
    ).toEqual([visible]);
  });

  it("deletes outbox item after successful flush persistence", async () => {
    mockedListDueOutboxItems.mockResolvedValue([makeOutboxItem()]);

    const persistMessage = vi.fn().mockResolvedValue(undefined);
    const result = await flushMessagePersistenceOutbox(persistMessage);

    expect(result.persisted).toBe(1);
    expect(mockedDeleteOutboxItem).toHaveBeenCalledWith("outbox-1");
  });

  it("records a remote success before cleanup and never spends the retry budget on deletion", async () => {
    mockedListDueOutboxItems.mockResolvedValue([
      makeOutboxItem({ attempt_count: MAX_OUTBOX_ATTEMPTS - 1 }),
    ]);
    mockedDeleteOutboxItem.mockRejectedValue(
      new Error("IndexedDB unavailable")
    );
    const persistMessage = vi.fn().mockResolvedValue(undefined);
    const result = await flushMessagePersistenceOutbox(persistMessage);
    expect(result.persisted).toBe(1);
    expect(result.terminalFailures).toEqual([]);
    expect(mockedUpdateOutboxItem).toHaveBeenCalledWith("outbox-1", {
      status: "persisted",
      last_error: null,
    });

    mockedListDueOutboxItems.mockResolvedValue([
      makeOutboxItem({ status: "persisted" }),
    ]);
    mockedDeleteOutboxItem.mockResolvedValue(undefined);
    await flushMessagePersistenceOutbox(persistMessage);
    expect(persistMessage).toHaveBeenCalledTimes(1);
  });

  it("reports direct remote persistence accurately when local receipt cleanup fails", async () => {
    mockedGetOutboxItemByClientMessageId.mockRejectedValue(
      new Error("Local read failed")
    );
    const result = await persistMessageWithOutbox(
      async () => ({ id: "stored-message" }),
      {
        conversationId: "conv-1",
        clientMessageId: "client-1",
        role: "user",
        content: "Hi",
      }
    );
    expect(result).toEqual({
      status: "persisted",
      messageId: "stored-message",
    });
    expect(mockedAddOutboxItem).not.toHaveBeenCalled();
  });

  it("shares concurrent flushes rather than sending the same due row twice", async () => {
    mockedListDueOutboxItems.mockResolvedValue([makeOutboxItem()]);
    let resolve!: () => void;
    const persistMessage = vi.fn(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        })
    );
    const first = flushMessagePersistenceOutbox(persistMessage);
    const second = flushMessagePersistenceOutbox(persistMessage);
    await new Promise((done) => setTimeout(done, 0));
    resolve();
    await Promise.all([first, second]);
    expect(persistMessage).toHaveBeenCalledTimes(1);
  });
});
