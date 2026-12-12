import { cloudflare } from "@anomaly/tear-cloudflare";
import { effect } from "@anomaly/tear/host/effect";
import {
  assert,
  choice,
  expect,
  knownBug,
  test,
  type Choice,
} from "@anomaly/tear/mbt";

import { telegramInboxDurableObject } from "./telegram-inbox-host.ts";

const WEBHOOK_SECRET = "tear-telegram-webhook-secret-0123456789";
const IDENTITY_SECRET = "tear-telegram-identity-secret-0123456789abcdef";
const CHAT_ID = 9001;
const USER_ID = 42001;

type StoredInboxItem = {
  updateId: string;
  attempts: number;
  phase?: "pending" | "acknowledging";
};

type ObservedInbox = {
  items: { key: string; item: StoredInboxItem }[];
  seen: string[];
  alarmNs: string | null;
  asleep: boolean;
  nowMs: number;
};

type ObservedWorker = {
  quotaCount: number;
  updates: {
    update_id: number;
    status: string;
    attempt_count: number;
    conversation_id: string | null;
  }[];
  nowMs: number;
};

const cf = cloudflare({
  worker: "cf",
  wrangler: new URL("./wrangler.telegram-inbox.toml", import.meta.url),
  runtime: effect({ patchBuiltins: true }),
  durableObjects: { TelegramInbox: telegramInboxDurableObject },
  env: ({ urls }) => ({
    TELEGRAM_BOT_TOKEN: "12345:tear-bot-token",
    TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
    TELEGRAM_ID_HASH_SECRET: IDENTITY_SECRET,
    DEEPSEEK_API_KEY: "tear-unused",
    OPENAI_API_KEY: "tear-unused",
    VOYAGE_API_KEY: "tear-unused",
    TELEGRAM_SERVICE_URL: urls.telegram,
  }),
  observe: (node, observer): ObservedInbox | ObservedWorker => {
    if (node === "cf") {
      try {
        const quotaRows = observer.d1<{ total: number }>(
          "DB",
          "SELECT COALESCE(SUM(request_count), 0) AS total FROM rate_limit_windows"
        );
        const updates = observer.d1<{
          update_id: number;
          status: string;
          attempt_count: number;
          conversation_id: string | null;
        }>(
          "DB",
          "SELECT update_id, status, attempt_count, conversation_id FROM telegram_updates ORDER BY update_id"
        );
        return {
          quotaCount: Number(quotaRows[0]?.total ?? 0),
          updates,
          nowMs: observer.nowMs(),
        };
      } catch {
        return {
          quotaCount: 0,
          updates: [],
          nowMs: observer.nowMs(),
        };
      }
    }
    const file = observer.storageFile(node);
    const alarm = file.alarm();
    const items: { key: string; item: StoredInboxItem }[] = [];
    for (const [key, value] of file.list("item:")) {
      if (key.startsWith("item:")) {
        items.push({ key, item: value as StoredInboxItem });
      }
    }
    const seen: string[] = [];
    for (const [key] of file.list("seen:")) {
      if (key.startsWith("seen:")) seen.push(key.slice("seen:".length));
    }
    return {
      items,
      seen,
      alarmNs: alarm ? alarm.alarmNs.toString() : null,
      asleep: observer.asleep(node),
      nowMs: observer.nowMs(),
    };
  },
});

type CfOp = { op: "webhook"; updateId: number; text: string };
type TgOp =
  | { op: "tg-ok"; callId: string; updateId: string }
  | { op: "tg-retry-after"; callId: string; retryAfterSec: number }
  | { op: "tg-drop"; callId: string };
type EnvOp = { kind: "advance"; ms: number } | { kind: "evict"; node: string };

type Act = { cf: CfOp } | { telegram: TgOp } | { env: EnvOp };

interface State {
  nextUpdateId: number;
  sentUpdateIds: number[];
  completedUpdateIds: string[];
  minExpectedAlarmMs: Record<string, number | undefined>;
  evictions: number;
  concurrentWebhookRace: boolean;
}

function webhookBody(updateId: number, text: string): string {
  return JSON.stringify({
    update_id: updateId,
    message: {
      message_id: updateId,
      from: {
        id: USER_ID,
        is_bot: false,
        first_name: "Ana",
        language_code: "es",
      },
      chat: { id: CHAT_ID, type: "private" },
      date: 1767225600,
      text,
    },
  });
}

function findDoNode(snapshots: Record<string, unknown>): string | null {
  for (const key of Object.keys(snapshots)) {
    if (key.startsWith("do:TelegramInbox/")) return key;
  }
  return null;
}

function extractCallUpdateId(body: unknown): string {
  if (body && typeof body === "object") {
    if ("updateId" in body) {
      return String((body as { updateId: unknown }).updateId ?? "");
    }
    if (
      "text" in body &&
      typeof (body as { text: unknown }).text === "string"
    ) {
      try {
        const parsed = JSON.parse((body as { text: string }).text) as {
          updateId?: unknown;
        };
        return String(parsed.updateId ?? "");
      } catch {
        return "";
      }
    }
  }
  return "";
}

export default test<Act, State, { cf: typeof cf }, readonly ["telegram"]>({
  id: "telegram-inbox-do",
  maxSteps: 16,
  allowPending: true,
  services: ["telegram"],
  links: {
    cf: ["do:TelegramInbox/*"],
    "do:TelegramInbox/*": ["telegram"],
  },
  horizonMs: 0,
  hosts: { cf },
  state: () => ({
    nextUpdateId: 100,
    sentUpdateIds: [],
    completedUpdateIds: [],
    minExpectedAlarmMs: {},
    evictions: 0,
    concurrentWebhookRace: false,
  }),
  choices(w): Choice<Act>[] {
    const snapshots = w.snapshots as Record<string, unknown>;
    const doNode = findDoNode(snapshots);
    const doSnap = doNode
      ? (snapshots[doNode] as ObservedInbox | undefined)
      : undefined;
    const list: Choice<Act>[] = [];

    list.push(
      choice(
        {
          cf: {
            op: "webhook",
            updateId: w.state.nextUpdateId,
            text: `Eventos hoy ${w.state.nextUpdateId}`,
          },
        },
        3
      )
    );

    if (w.state.sentUpdateIds.length > 0) {
      const dupId = w.state.sentUpdateIds[w.state.sentUpdateIds.length - 1]!;
      list.push(
        choice(
          {
            cf: {
              op: "webhook",
              updateId: dupId,
              text: `Eventos hoy ${dupId}`,
            },
          },
          3
        )
      );
      if (w.state.sentUpdateIds.length > 1) {
        list.push(
          choice(
            {
              cf: {
                op: "webhook",
                updateId: w.state.sentUpdateIds[0]!,
                text: `Eventos hoy ${w.state.sentUpdateIds[0]!}`,
              },
            },
            2
          )
        );
      }
    }

    for (const call of w.calls) {
      if (call.service !== "telegram") continue;
      const updateId = extractCallUpdateId(call.body);
      list.push(
        choice({ telegram: { op: "tg-ok", callId: call.id, updateId } }, 3)
      );
      list.push(
        choice(
          {
            telegram: {
              op: "tg-retry-after",
              callId: call.id,
              retryAfterSec: 5,
            },
          },
          2
        )
      );
      list.push(choice({ telegram: { op: "tg-drop", callId: call.id } }, 1));
    }

    list.push(choice({ env: { kind: "advance", ms: 1_000 } }, 2));
    list.push(choice({ env: { kind: "advance", ms: 5_000 } }, 2));
    if (doNode && doSnap && !doSnap.asleep) {
      list.push(choice({ env: { kind: "evict", node: doNode } }, 2));
    }

    return list;
  },
  act(w, a) {
    if ("cf" in a) {
      const uid = a.cf.updateId;
      if (
        w.calls.some((c) => c.service === "telegram") ||
        Object.values(w.state.minExpectedAlarmMs).some((v) => v !== undefined)
      ) {
        w.state.concurrentWebhookRace = true;
      }
      if (!w.state.sentUpdateIds.includes(uid)) {
        w.state.sentUpdateIds.push(uid);
        if (uid >= w.state.nextUpdateId) {
          w.state.nextUpdateId = uid + 1;
        }
      }
      w.hosts.cf.send({
        method: "POST",
        path: "/api/telegram",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
        },
        body: webhookBody(uid, a.cf.text),
      });
      return;
    }

    if ("telegram" in a) {
      const call = w.calls.find((c) => c.id === a.telegram.callId);
      if (!call) return;
      switch (a.telegram.op) {
        case "tg-ok":
          if (a.telegram.updateId) {
            if (w.state.completedUpdateIds.includes(a.telegram.updateId)) {
              if (w.state.concurrentWebhookRace) {
                knownBug("telegram-inbox-concurrent-webhook-alarm-race");
              }
              assert(
                false,
                "no-duplicate-telegram-send",
                `Update ${a.telegram.updateId} was already completed`
              );
            }
            w.state.completedUpdateIds.push(a.telegram.updateId);
          }
          w.services.telegram.reply(call.id, {
            status: 200,
            json: { ok: true, result: { message_id: 1 } },
          });
          return;
        case "tg-retry-after": {
          const cfSnap = (
            w.snapshots as Record<string, ObservedWorker | undefined>
          ).cf;
          const nowMs = cfSnap?.nowMs ?? Number(w.nowNs / 1_000_000n);
          const doNode = findDoNode(w.snapshots as Record<string, unknown>);
          const doSnap = doNode
            ? ((w.snapshots as Record<string, unknown>)[doNode] as
                | ObservedInbox
                | undefined)
            : undefined;
          const headAttempts = doSnap?.items[0]?.item.attempts ?? 0;
          if (doNode && headAttempts < 2) {
            w.state.minExpectedAlarmMs[doNode] =
              nowMs + a.telegram.retryAfterSec * 1_000;
          }
          w.services.telegram.reply(call.id, {
            status: 429,
            json: {
              ok: false,
              error_code: 429,
              description: "Too Many Requests",
              parameters: { retry_after: a.telegram.retryAfterSec },
            },
          });
          return;
        }
        case "tg-drop":
          w.services.telegram.reply(call.id, { kind: "cut" });
          return;
      }
    }

    if ("env" in a) {
      if (a.env.kind === "advance") {
        const cfSnap = (
          w.snapshots as Record<string, ObservedWorker | undefined>
        ).cf;
        const targetNow = (cfSnap?.nowMs ?? 0) + a.env.ms;
        for (const [node, expectedMs] of Object.entries(
          w.state.minExpectedAlarmMs
        )) {
          if (targetNow >= expectedMs) {
            w.state.minExpectedAlarmMs[node] = undefined;
          }
        }
        w.env.advance(a.env.ms);
        return;
      }
      w.state.evictions += 1;
      w.env.evict(a.env.node);
    }
  },
  check(w) {
    const snapshots = w.snapshots as Record<string, unknown>;
    const cfSnap = snapshots.cf as ObservedWorker | undefined;
    if (cfSnap) {
      assert(
        cfSnap.quotaCount <= cfSnap.updates.length,
        "no-duplicate-quota-deduction",
        `Quota count ${cfSnap.quotaCount} exceeded distinct updates ${cfSnap.updates.length}`
      );
      expect(cfSnap.quotaCount, "quota-matches-distinct-updates").toEqual(
        cfSnap.updates.length
      );
    }

    const doNode = findDoNode(snapshots);
    if (!doNode) return;
    const doSnap = snapshots[doNode] as ObservedInbox;

    const itemUpdateIds = doSnap.items.map((x) => x.item.updateId);
    const uniqueItemIds = new Set(itemUpdateIds);
    expect(itemUpdateIds.length, "no-duplicate-inbox-items").toEqual(
      uniqueItemIds.size
    );

    const expectedAlarmMs = w.state.minExpectedAlarmMs[doNode];
    if (expectedAlarmMs !== undefined && doSnap.items.length > 0) {
      assert(
        doSnap.alarmNs !== null,
        "retry-after-alarm-persisted",
        "Expected retry_after alarm to be persisted across eviction"
      );
      const actualAlarmMs = Number(BigInt(doSnap.alarmNs!) / 1_000_000n);
      if (actualAlarmMs < expectedAlarmMs) {
        if (w.state.concurrentWebhookRace) {
          knownBug("telegram-inbox-concurrent-webhook-alarm-race");
        }
        assert(
          actualAlarmMs >= expectedAlarmMs,
          "retry-after-alarm-respected",
          `Alarm ${actualAlarmMs}ms scheduled earlier than retry_after ${expectedAlarmMs}ms`
        );
      }
    }
  },
});
