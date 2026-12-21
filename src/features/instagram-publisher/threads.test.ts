import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { FakeThreads } from "./fake-threads.ts";
import { addDays, baInstant, priceLabel } from "./format.ts";
import { parseDraftId } from "./formats.ts";
import { readConfig } from "./runtime.ts";
import type { PostEvent } from "./select.ts";
import { threadsApi } from "./threads-api.ts";
import {
  isThreadsFormat,
  threadsLinkReply,
  threadsPreview,
  threadsText,
  threadsTopicTag,
  threadsWindow,
} from "./threads-copy.ts";
import { advanceThreads, newThreadsDraft } from "./threads-publish.ts";
import { loadThreadsToken, readThreadsToken } from "./threads-token.ts";

const dirs: string[] = [];
const temporaryFile = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), "threads-test-"));
  dirs.push(dir);
  return join(dir, name);
};
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const pick = {
  id: "sample",
  date: "2026-11-20",
  startsAt: "2026-11-20T22:30:00.000Z",
  title: "Cine del barrio",
  time: "19:30 a 21:30",
  description: null,
  artworkRef: null,
  venue: "La Linterna",
  barrio: "Boedo",
  price: null,
  handle: null,
  via: false,
} satisfies PostEvent;

describe("Threads text fitting", () => {
  it("uses conversational framing without links, preserves price labels, removes emoji/hashtag sigils, and uses start time only", () => {
    const prices = [
      priceLabel({ isFree: true, price: 0, payWhatYouWant: false }),
      priceLabel({ isFree: false, price: 12000, payWhatYouWant: false }),
      priceLabel({ isFree: false, price: null, payWhatYouWant: true }),
      priceLabel({ isFree: false, price: null, payWhatYouWant: false }),
    ];
    const events = prices.map((price) => ({
      ...pick,
      title: "Cine 🎞️ del #barrio",
      price,
    }));
    const text = threadsText("hoy", events)!;
    // Day 20 -> 20 % 3 === 2
    expect(text).toBe(
      `Planes independientes para esta noche en CABA:\n\n• 19:30 · Cine del barrio — La Linterna (Boedo, Gratis)\n• 19:30 · Cine del barrio — La Linterna (Boedo, $12.000)\n\n¿Qué otro plan recomiendan hoy?`
    );
    expect(text).not.toContain("baeventos.com");
    expect(threadsText("gratis", events)).not.toContain("Gratis)");
  });

  it("counts Unicode code points, not UTF-16 units, including the question footer", () => {
    const sample = { ...pick, title: "Cine 𠮷" };
    const short = threadsText("hoy", [sample, sample])!;
    const atLimit = threadsText("hoy", [
      {
        ...sample,
        title: sample.title + "𠮷".repeat(500 - Array.from(short).length),
      },
      sample,
    ])!;
    expect(Array.from(atLimit)).toHaveLength(500);
    expect(atLimit.length).toBeGreaterThan(500);
    expect(atLimit).not.toContain("…");
    expect(atLimit.endsWith("¿Qué otro plan recomiendan hoy?")).toBe(true);
  });

  it("picks up to 3 weekend events across distinct days and keeps the post under 500 code points", () => {
    const picks = Array.from({ length: 6 }, (_, i) => {
      const date = addDays(pick.date, Math.floor(i / 2));
      return {
        ...pick,
        date,
        startsAt: baInstant(date, 19 + (i % 2)).toISOString(),
        title: `Muestra ${i + 1}: Una noche de teatro, música y lecturas`,
      };
    });
    const text = threadsText("finde", picks)!;
    expect(Array.from(text).length).toBeLessThanOrEqual(500);
    expect(text.match(/^• (Vie|Sáb|Dom) \d\d:\d\d · Muestra \d/gm)).toEqual([
      "• Vie 19:00 · Muestra 1",
      "• Sáb 19:00 · Muestra 3",
      "• Dom 19:00 · Muestra 5",
    ]);
  });

  it("shortens long titles cleanly to stay within 500 code points across 3 distinct days", () => {
    const picks = Array.from({ length: 5 }, (_, i) => {
      const date = addDays("2026-11-23", i);
      return {
        ...pick,
        date,
        startsAt: baInstant(date, 19).toISOString(),
        venue: "Patio Cultural del Barrio Sur",
        title: `Muestra ${i + 1}: ${"Una noche de teatro, música y lecturas. ".repeat(3)}`,
      };
    });
    const text = threadsText("gratis", picks)!;
    expect(Array.from(text).length).toBeLessThanOrEqual(500);
    const titles = Array.from(
      text.matchAll(/^• [^·]+ · (Muestra .*?…) — /gm),
      (match) => match[1]!
    );
    expect(titles).toEqual(
      picks.slice(0, 3).map(({ title }) => `${title.slice(0, 39).trimEnd()}…`)
    );
  });

  it("removes a matching dash suffix and title-cases an all-caps venue in Threads only", () => {
    const venue = "CAFE ROCK LA VE";
    const events = [
      { ...pick, venue, title: "Bufosa - Cafe Rock la VE" },
      { ...pick, venue, title: "Lecturas – Café Rock La V.E." },
      { ...pick, venue, title: "Cine – Sala distinta" },
    ];
    const text = threadsText("finde", events)!;
    expect(text).toContain("Bufosa — Cafe Rock la Ve (Boedo)");
    expect(text).toContain("Lecturas — Cafe Rock la Ve (Boedo)");
    expect(text).toContain("Cine – Sala distinta — Cafe Rock la Ve (Boedo)");
    expect(events[0]).toMatchObject({
      venue,
      title: "Bufosa - Cafe Rock la VE",
    });
  });

  it("removes leading @ from words in the title, venue, and barrio", () => {
    const event = {
      ...pick,
      title: "@laba.arg invita a (@vecinas) y @cine",
      venue: "Club @Laba",
      barrio: "@Boedo",
    };
    const text = threadsText("hoy", [event, pick])!;
    expect(text).toContain(
      "laba.arg invita a (vecinas) y cine — Club Laba (Boedo)"
    );
    expect(text).not.toContain("@");
    expect(event.title).toBe("@laba.arg invita a (@vecinas) y @cine");
  });

  it("shows styling delimiters literally without a Slack blockquote or a second copy", () => {
    const text = "Cine *en* _el_ ~patio~ `de noche` & <cine>";
    expect(threadsPreview(text)).toBe(
      "*Threads post*\n```\nCine *en* _el_ ~patio~ `de noche` &amp; &lt;cine&gt;\n```"
    );
  });

  it("refuses to cut venue or barrio names if even the minimum list cannot fit", () => {
    const hugeVenue = { ...pick, venue: "Centro Cultural del Sur ".repeat(20) };
    expect(threadsText("hoy", [hugeVenue, hugeVenue])).toBeNull();
  });

  it("includes the Spanish event kind after the time when present and rotates topic tags + reply text", () => {
    const theater = {
      ...pick,
      title: "Ruth",
      venue: "Dumont 4040",
      barrio: "Chacarita",
      kind: "theater" as const,
      price: "$15.000",
    };
    const music = {
      ...pick,
      title: "Trío",
      kind: "music" as const,
      price: "Gratis",
    };
    const text = threadsText("finde", [
      theater,
      music,
      { ...pick, kind: "fair" as const },
    ])!;
    expect(text).toContain(
      "• Vie 19:30 · Teatro · Ruth — Dumont 4040 (Chacarita, $15.000)"
    );
    expect(text).toContain(
      "• Vie 19:30 · Música · Trío — La Linterna (Boedo, Gratis)"
    );
    expect(text).toContain(
      "• Vie 19:30 · Feria · Cine del barrio — La Linterna (Boedo)"
    );
    expect(threadsTopicTag("finde", [theater, music])).toBe(
      "Teatro Independiente"
    );
    expect(threadsTopicTag("hoy", [music])).toBe("Música en Vivo");
    expect(threadsTopicTag("gratis", [pick])).toBe("Cultura Buenos Aires");
    expect(threadsLinkReply("hoy", 2, 18)).toBe(
      "Hay 16 planes más para hoy en Buenos Aires: baeventos.com/agenda/hoy"
    );
    expect(threadsLinkReply("finde", 3, 30)).toBe(
      "Hay 27 planes más para este finde en Buenos Aires: baeventos.com/agenda/fin-de-semana"
    );
    expect(threadsLinkReply("gratis", 3)).toBe(
      "Lista completa de planes gratis de esta semana: baeventos.com/agenda/gratis"
    );
  });
});

describe("Threads config and token", () => {
  const old = {
    access_token: "old-synthetic",
    account: "baeventos.app",
    app_id: "app-1",
    obtained: "2026-11-01T12:00:00.000Z",
  };
  const fileWithToken = () => {
    const file = temporaryFile("threads-token.json");
    writeFileSync(file, JSON.stringify(old), { mode: 0o600 });
    return file;
  };

  it("defaults to disabled with all the auto flags off", () => {
    const file = temporaryFile("config.json");
    expect(readConfig(file).threads).toEqual({
      enabled: false,
      auto: { hoy: false, finde: false, gratis: false },
    });
    writeFileSync(
      file,
      JSON.stringify({
        threads: {
          enabled: true,
          auto: { gratis: true, finde: "true", reel: true },
        },
      })
    );
    expect(readConfig(file).threads).toEqual({
      enabled: true,
      auto: { hoy: false, finde: false, gratis: true },
    });
  });

  it("refreshes an old token and writes it back atomically with mode 600", async () => {
    const file = fileWithToken();
    const before = statSync(file);
    const now = new Date("2026-11-09T12:00:00.000Z");
    const refresh = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ access_token: "new-synthetic", expires_in: 5184000 })
      );
    expect(await loadThreadsToken(now, refresh, file)).toEqual({
      accessToken: "new-synthetic",
      warning: null,
    });
    const url = new URL(String(refresh.mock.calls[0]![0]));
    expect(url.origin + url.pathname).toBe(
      "https://graph.threads.net/refresh_access_token"
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      grant_type: "th_refresh_token",
      access_token: old.access_token,
    });
    expect(readThreadsToken(file)).toEqual({
      ...old,
      access_token: "new-synthetic",
      obtained: now.toISOString(),
    });
    const after = statSync(file);
    expect(after.ino).not.toBe(before.ino);
    expect(after.mode & 0o777).toBe(0o600);
  });

  it("does not refresh a fresh token or reveal an error that echoes a token, and warns at ten days", async () => {
    const file = fileWithToken();
    const refresh = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error(`request leaked ${old.access_token}`));
    expect(
      await loadThreadsToken(
        new Date("2026-11-08T12:00:00.000Z"),
        refresh,
        file
      )
    ).toEqual({ accessToken: old.access_token, warning: null });
    expect(refresh).not.toHaveBeenCalled();
    const result = await loadThreadsToken(
      new Date("2026-12-21T12:00:00.000Z"),
      refresh,
      file
    );
    expect(result.warning).toContain("Could not refresh");
    expect(result.warning).toContain("10 days left");
    expect(result.warning).not.toContain(old.access_token);
    expect(readFileSync(file, "utf8")).toBe(JSON.stringify(old));
    expect(
      (
        await loadThreadsToken(
          new Date("2026-12-31T12:00:00.000Z"),
          refresh,
          file
        )
      ).accessToken
    ).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("Threads Graph requests", () => {
  it("refuses a wrong account before posting", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ id: "42", username: "other.account" })
      );
    await expect(threadsApi("synthetic", fetcher)).rejects.toThrow(
      "la cuenta no es @baeventos.app"
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetcher.mock.calls[0]![0]));
    expect(url.href).toBe(
      "https://graph.threads.net/v1.0/me?fields=id%2Cusername"
    );
  });

  it.each([
    [{ code: 100 }, true],
    [{ code: 190, error_subcode: 463 }, true],
    [{ code: 1 }, false],
    [{ code: 100, error_subcode: 9_999 }, false],
    [{ code: 190, is_transient: true }, false],
  ] as const)(
    "classifies only specific pre-dispatch Graph rejections (%j)",
    async (error, definitive) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({ id: "42", username: "baeventos.app" })
        )
        .mockResolvedValueOnce(Response.json({ error }, { status: 400 }));
      const client = await threadsApi("synthetic", fetcher);
      await expect(client.publish("123")).rejects.toMatchObject({ definitive });
    }
  );

  it.each([
    ["hoy-2026-11-30", "/agenda/hoy", "Música en Vivo"],
    ["finde-2026-11-28", "/agenda/fin-de-semana", "Teatro Independiente"],
    ["gratis-2026-11-30", "/agenda/gratis", "Cultura Buenos Aires"],
  ])(
    "publishes an IMAGE root post without a link and follows up with a self-reply link card to %s for %s",
    async (draftId, expectedPath, topicTag) => {
      const { format, from } = parseDraftId(draftId);
      if (!isThreadsFormat(format)) throw new Error("Not a Threads format");
      const window = threadsWindow(format, from);
      const text = "Cine en Boedo\n\n¿Vas esta noche?";
      const replyText = `Toda la agenda: baeventos.com${expectedPath}`;
      const draft = newThreadsDraft(text, true, { topicTag, replyText });
      const limit = {
        data: [{ quota_usage: 1, config: { quota_total: 250 } }],
      };
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({ id: "42", username: "baeventos.app" })
        )
        .mockResolvedValueOnce(Response.json(limit))
        .mockResolvedValueOnce(Response.json({ id: "123" }))
        .mockResolvedValueOnce(Response.json({ status: "FINISHED" }))
        .mockResolvedValueOnce(Response.json(limit))
        .mockResolvedValueOnce(Response.json({ data: [] }))
        .mockResolvedValueOnce(Response.json({ id: "456" }))
        .mockResolvedValueOnce(
          Response.json({
            permalink: "https://www.threads.net/@baeventos.app/post/456",
          })
        )
        .mockResolvedValueOnce(Response.json({ id: "789" }))
        .mockResolvedValueOnce(Response.json({ status: "FINISHED" }))
        .mockResolvedValueOnce(Response.json({ id: "999" }));
      await advanceThreads(draftId, draft, window, {
        api: () => threadsApi("synthetic", fetcher),
        now: () => window.publishAt,
        sleep: async () => {},
        save: () => {},
        reactions: async () => ({ approved: true, rejected: false }),
        enabled: () => true,
        auto: () => true,
        checkEvents: async () => {},
        imageUrl: async () =>
          "https://ig-media.baeventos.com/threads/sample/card-1.jpg",
        log: () => {},
      });
      expect(draft.state).toBe("published");
      expect(draft.replyDone).toBe(true);
      expect(draft.replyMediaId).toBe("999");
      const posts = fetcher.mock.calls.filter(
        ([url, init]) =>
          new URL(String(url)).pathname === "/v1.0/42/threads" &&
          init?.method === "POST"
      );
      expect(posts).toHaveLength(2);
      expect(
        Object.fromEntries(new URLSearchParams(posts[0]![1]?.body?.toString()))
      ).toEqual({
        media_type: "IMAGE",
        image_url: "https://ig-media.baeventos.com/threads/sample/card-1.jpg",
        text,
        topic_tag: topicTag,
      });
      expect(
        Object.fromEntries(new URLSearchParams(posts[1]![1]?.body?.toString()))
      ).toEqual({
        media_type: "TEXT",
        text: replyText,
        reply_to_id: "456",
        link_attachment: `https://baeventos.com${expectedPath}?utm_source=threads&utm_medium=social&utm_campaign=${draftId}`,
      });
    }
  );

  it("uses the required text, topic, reply attachment, quota, publish, and insights endpoints", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ id: "42", username: "baeventos.app" })
      )
      .mockResolvedValueOnce(Response.json({ id: "123" }))
      .mockResolvedValueOnce(Response.json({ status: "FINISHED" }))
      .mockResolvedValueOnce(
        Response.json({
          data: [{ quota_usage: 1, config: { quota_total: 250 } }],
        })
      )
      .mockResolvedValueOnce(Response.json({ id: "456" }))
      .mockResolvedValueOnce(Response.json({ id: "789" }))
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    const api = await threadsApi("synthetic", fetcher);
    expect(await api.create("Cine en Boedo", "hoy-2026-11-30")).toBe("123");
    expect(await api.status("123")).toBe("FINISHED");
    await api.checkLimit();
    expect(await api.publish("123")).toBe("456");
    expect(
      await api.createReply("456", "Toda la agenda", "hoy-2026-11-30")
    ).toBe("789");
    await api.recent();
    await api.mediaInsights("456");
    await api.accountInsights();
    const calls = fetcher.mock.calls.map(
      ([url, init]) => [new URL(String(url)), init] as const
    );
    expect(
      calls.map(([url, init]) => `${init?.method} ${url.pathname}`)
    ).toEqual([
      "GET /v1.0/me",
      "POST /v1.0/42/threads",
      "GET /v1.0/123",
      "GET /v1.0/me/threads_publishing_limit",
      "POST /v1.0/42/threads_publish",
      "POST /v1.0/42/threads",
      "GET /v1.0/me/threads",
      "GET /v1.0/456/insights",
      "GET /v1.0/42/threads_insights",
    ]);
    expect(calls[1]![1]?.body?.toString()).toBe(
      "media_type=TEXT&text=Cine+en+Boedo&topic_tag=Buenos+Aires"
    );
    const replyBody = new URLSearchParams(calls[5]![1]?.body?.toString());
    const { origin, pathname } = new URL(replyBody.get("link_attachment")!);
    replyBody.set(
      "link_attachment",
      pathname === "/" ? origin : origin + pathname
    );
    expect(replyBody.toString()).toBe(
      "media_type=TEXT&text=Toda+la+agenda&reply_to_id=456&link_attachment=https%3A%2F%2Fbaeventos.com%2Fagenda%2Fhoy"
    );
    expect(calls[4]![1]?.body?.toString()).toBe("creation_id=123");
    expect(calls[1]![1]?.headers).toEqual({
      Authorization: "Bearer synthetic",
    });
    expect(calls[2]![0].searchParams.get("fields")).toBe(
      "status,error_message"
    );
    expect(calls[6]![0].searchParams.get("fields")).toBe(
      "id,text,permalink,timestamp"
    );
    expect(calls[7]![0].searchParams.get("metric")).toBe(
      "views,likes,replies,reposts,quotes"
    );
    expect(calls[8]![0].searchParams.get("metric")).toBe(
      "views,followers_count"
    );
  });

  it("logs and falls back to TEXT when imageUrl fails, and skips self-reply if disabled right after root publish", async () => {
    const window = threadsWindow("hoy", "2026-11-30");
    const draft = newThreadsDraft("Cine en Boedo\n\n¿Vas?", true, {
      topicTag: "Cine Independiente",
      replyText:
        "Toda la agenda de hoy en Buenos Aires: baeventos.com/agenda/hoy",
    });
    const logs: string[] = [];
    let enabled = true;
    const api = new FakeThreads();
    const basePermalink = api.permalink.bind(api);
    api.permalink = async (id: string) => {
      enabled = false;
      return basePermalink(id);
    };
    await advanceThreads("hoy-2026-11-30", draft, window, {
      api: async () => api,
      now: () => window.publishAt,
      sleep: async () => {},
      save: () => {},
      reactions: async () => ({ approved: true, rejected: false }),
      enabled: () => enabled,
      auto: () => true,
      checkEvents: async () => {},
      imageUrl: async () => {
        throw new Error("R2 down");
      },
      log: (line) => logs.push(line),
    });
    expect(draft.state).toBe("published");
    expect(draft.replyDone).toBeUndefined();
    expect(api.posts).toHaveLength(1);
    expect(api.replyPosts).toHaveLength(0);
    expect(logs.some((line) => line.includes("R2 down"))).toBe(true);
    expect(
      threadsLinkReply("finde", 6, {
        total: 8,
        extra: 3,
        allShownVisible: false,
      })
    ).toBe(
      "Hay 3 planes más para este finde en Buenos Aires: baeventos.com/agenda/fin-de-semana"
    );
  });

  it("abandons only the self-reply when Hanif vetoes during permalink or reply polling, leaving the root published", async () => {
    // Case 1: veto arrives while permalink() is pending -> createReply is never called.
    const w1 = threadsWindow("hoy", "2026-11-30");
    const d1 = newThreadsDraft("Cine en Boedo\n\n¿Vas?", true, {
      topicTag: "Cine Independiente",
      replyText:
        "Toda la agenda de hoy en Buenos Aires: baeventos.com/agenda/hoy",
    });
    let rejected1 = false;
    const api1 = new FakeThreads();
    const basePermalink1 = api1.permalink.bind(api1);
    api1.permalink = async (id: string) => {
      rejected1 = true;
      return basePermalink1(id);
    };
    await advanceThreads("hoy-2026-11-30", d1, w1, {
      api: async () => api1,
      now: () => w1.publishAt,
      sleep: async () => {},
      save: () => {},
      reactions: async () => ({ approved: true, rejected: rejected1 }),
      enabled: () => true,
      auto: () => true,
      checkEvents: async () => {},
      log: () => {},
    });
    expect(d1.state).toBe("published");
    expect(d1.replyContainerId).toBeUndefined();
    expect(api1.replyPosts).toHaveLength(0);

    // Case 2: veto arrives while reply container polls -> reply publish is never called.
    const w2 = threadsWindow("hoy", "2026-11-30");
    const d2 = newThreadsDraft("Teatro en Almagro\n\n¿Vas?", true, {
      topicTag: "Teatro Independiente",
      replyText:
        "Toda la agenda de hoy en Buenos Aires: baeventos.com/agenda/hoy",
    });
    let rejected2 = false;
    const api2 = new FakeThreads();
    const baseStatus2 = api2.status.bind(api2);
    api2.status = async (id: string) => {
      const st = await baseStatus2(id);
      if (d2.replyContainerId === id) rejected2 = true;
      return st;
    };
    await advanceThreads("hoy-2026-11-30", d2, w2, {
      api: async () => api2,
      now: () => w2.publishAt,
      sleep: async () => {},
      save: () => {},
      reactions: async () => ({ approved: true, rejected: rejected2 }),
      enabled: () => true,
      auto: () => true,
      checkEvents: async () => {},
      log: () => {},
    });
    expect(d2.state).toBe("published");
    expect(d2.replyContainerId).toBeTruthy();
    expect(d2.replyDone).toBeUndefined();
    expect(api2.replyPosts).toHaveLength(0);
  });

  it("falls back to TEXT on retry after an IMAGE container reports ERROR", async () => {
    const window = threadsWindow("hoy", "2026-11-30");
    const draft = newThreadsDraft("Música en Palermo\n\n¿Vas?", true, {
      topicTag: "Música en Vivo",
    });
    const api = new FakeThreads();
    let firstStatus = true;
    const baseStatus = api.status.bind(api);
    api.status = async (id: string) => {
      if (firstStatus) {
        firstStatus = false;
        return "ERROR";
      }
      return baseStatus(id);
    };
    const services = {
      api: async () => api,
      now: () => window.publishAt,
      sleep: async () => {},
      save: () => {},
      reactions: async () => ({ approved: true, rejected: false }),
      enabled: () => true,
      auto: () => true,
      checkEvents: async () => {},
      imageUrl: async () =>
        "https://ig-media.baeventos.com/threads/sample/card-1.jpg",
      log: () => {},
    };
    await advanceThreads("hoy-2026-11-30", draft, window, services);
    expect(draft.imageFallback).toBe(true);
    expect(draft.state).toBe("publishing");
    await advanceThreads("hoy-2026-11-30", draft, window, services);
    expect(draft.state).toBe("published");
    expect(api.createdOptions.get("c1")?.imageUrl).toBe(
      "https://ig-media.baeventos.com/threads/sample/card-1.jpg"
    );
    expect(api.createdOptions.get("c2")?.imageUrl).toBeNull();
  });

  it("abandons the self-reply when cutoff passes or Threads is disabled during the reply approval read", async () => {
    // Case 1: clock crosses cutoff while reactions() resolves before createReply.
    const w1 = threadsWindow("hoy", "2026-11-30");
    const d1 = newThreadsDraft("Cine en Boedo\n\n¿Vas?", true, {
      topicTag: "Cine Independiente",
      replyText:
        "Toda la agenda de hoy en Buenos Aires: baeventos.com/agenda/hoy",
    });
    const api1 = new FakeThreads();
    let now1 = new Date(w1.cutoff.getTime() - 1_000);
    let rootPublished1 = false;
    const basePublish1 = api1.publish.bind(api1);
    api1.publish = async (id: string) => {
      const res = await basePublish1(id);
      rootPublished1 = true;
      return res;
    };
    await advanceThreads("hoy-2026-11-30", d1, w1, {
      api: async () => api1,
      now: () => now1,
      sleep: async () => {},
      save: () => {},
      reactions: async () => {
        if (rootPublished1) now1 = new Date(w1.cutoff);
        return { approved: true, rejected: false };
      },
      enabled: () => true,
      auto: () => true,
      checkEvents: async () => {},
      log: () => {},
    });
    expect(d1.state).toBe("published");
    expect(d1.replyContainerId).toBeUndefined();
    expect(api1.replyPosts).toHaveLength(0);

    // Case 2: Threads is disabled while reactions() resolves before reply publish.
    const w2 = threadsWindow("hoy", "2026-11-30");
    const d2 = newThreadsDraft("Teatro en Almagro\n\n¿Vas?", true, {
      topicTag: "Teatro Independiente",
      replyText:
        "Toda la agenda de hoy en Buenos Aires: baeventos.com/agenda/hoy",
    });
    const api2 = new FakeThreads();
    let enabled2 = true;
    await advanceThreads("hoy-2026-11-30", d2, w2, {
      api: async () => api2,
      now: () => w2.publishAt,
      sleep: async () => {},
      save: () => {},
      reactions: async () => {
        if (d2.replyContainerId) enabled2 = false;
        return { approved: true, rejected: false };
      },
      enabled: () => enabled2,
      auto: () => true,
      checkEvents: async () => {},
      log: () => {},
    });
    expect(d2.state).toBe("published");
    expect(d2.replyContainerId).toBeTruthy();
    expect(d2.replyDone).toBeUndefined();
    expect(api2.replyPosts).toHaveLength(0);
  });
});
