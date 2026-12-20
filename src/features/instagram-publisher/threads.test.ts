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

import { addDays, baInstant, priceLabel } from "./format.ts";
import { parseDraftId } from "./formats.ts";
import { readConfig } from "./runtime.ts";
import type { PostEvent } from "./select.ts";
import { threadsApi } from "./threads-api.ts";
import {
  isThreadsFormat,
  threadsPreview,
  threadsText,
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
  it("uses the saved price labels, removes emoji and hashtag sigils, and gives only the start time", () => {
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
    const text = threadsText("hoy", events);
    expect(text).toBe(
      `Hoy en Buenos Aires, 4 planes de cultura independiente:\n\n19:30 · Cine del barrio · La Linterna, Boedo · Gratis\n\n19:30 · Cine del barrio · La Linterna, Boedo · $12.000\n\n19:30 · Cine del barrio · La Linterna, Boedo · A la gorra\n\n19:30 · Cine del barrio · La Linterna, Boedo\n\nToda la agenda de hoy: baeventos.com`
    );
    expect(threadsText("gratis", events)).not.toContain(" · Gratis");
  });

  it("counts Unicode code points, not UTF-16 units, including the entire footer", () => {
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
    expect(atLimit.endsWith("Toda la agenda de hoy: baeventos.com")).toBe(true);
  });

  it("trims six weekend picks to four without losing a day or reordering the post", () => {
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
    expect(text).toContain("4 planes");
    expect(Array.from(text).length).toBeLessThanOrEqual(500);
    expect(text.match(/^(Vie|Sáb|Dom) \d\d:\d\d · Muestra \d/gm)).toEqual([
      "Vie 19:00 · Muestra 1",
      "Vie 20:00 · Muestra 2",
      "Sáb 19:00 · Muestra 3",
      "Dom 19:00 · Muestra 5",
    ]);
  });

  it.each([
    { venue: pick.venue, remaining: 5 },
    { venue: "Patio Cultural del Barrio Sur", remaining: 4 },
  ])(
    "shortens titles before cutting any of five distinct days (keeps $remaining)",
    ({ venue, remaining }) => {
      const picks = Array.from({ length: 5 }, (_, i) => {
        const date = addDays("2026-11-23", i);
        return {
          ...pick,
          date,
          startsAt: baInstant(date, 19).toISOString(),
          venue,
          title: `Muestra ${i + 1}: ${"Una noche de teatro, música y lecturas. ".repeat(3)}`,
        };
      });
      const text = threadsText("gratis", picks)!;
      expect(Array.from(text).length).toBeLessThanOrEqual(500);
      expect(text).toContain(`${remaining} planes`);
      const titles = Array.from(
        text.matchAll(/^[^·]+ · (Muestra .*?…) · /gm),
        (match) => match[1]!
      );
      expect(titles).toEqual(
        picks
          .slice(0, remaining)
          .map(({ title }) => `${title.slice(0, 39).trimEnd()}…`)
      );
    }
  );

  it("removes a matching dash suffix and title-cases an all-caps venue in Threads only", () => {
    const venue = "CAFE ROCK LA VE";
    const events = [
      { ...pick, venue, title: "Bufosa - Cafe Rock la VE" },
      { ...pick, venue, title: "Lecturas – Café Rock La V.E." },
      { ...pick, venue, title: "Cine – Sala distinta" },
    ];
    const text = threadsText("hoy", events);
    expect(text).toContain("Bufosa · Cafe Rock la Ve, Boedo");
    expect(text).toContain("Lecturas · Cafe Rock la Ve, Boedo");
    expect(text).toContain("Cine – Sala distinta · Cafe Rock la Ve, Boedo");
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
      "laba.arg invita a (vecinas) y cine · Club Laba, Boedo"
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

  it("includes the Spanish event kind after the time when present", () => {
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
      "Vie 19:30 · Teatro · Ruth · Dumont 4040, Chacarita · $15.000"
    );
    expect(text).toContain(
      "Vie 19:30 · Música · Trío · La Linterna, Boedo · Gratis"
    );
    expect(text).toContain(
      "Vie 19:30 · Feria · Cine del barrio · La Linterna, Boedo"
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
    ["hoy-2026-11-30", "/agenda/hoy"],
    ["finde-2026-11-28", "/agenda/fin-de-semana"],
    ["gratis-2026-11-30", "/agenda/gratis"],
  ])(
    "sends a tagged link card for %s to %s without changing its text (AC 3)",
    async (draftId, expectedPath) => {
      const { format, from } = parseDraftId(draftId);
      if (!isThreadsFormat(format)) throw new Error("Not a Threads format");
      const window = threadsWindow(format, from);
      const text = "Cine en Boedo\n\nMás planes en baeventos.com";
      const draft = newThreadsDraft(text, true);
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
        );
      await advanceThreads(draftId, draft, window, {
        api: () => threadsApi("synthetic", fetcher),
        now: () => window.publishAt,
        sleep: async () => {},
        save: () => {},
        reactions: async () => ({ approved: true, rejected: false }),
        enabled: () => true,
        auto: () => true,
        checkEvents: async () => {},
        log: () => {},
      });
      expect(draft.state).toBe("published");
      const create = fetcher.mock.calls.find(
        ([url, init]) =>
          new URL(String(url)).pathname === "/v1.0/42/threads" &&
          init?.method === "POST"
      );
      expect(
        Object.fromEntries(new URLSearchParams(create?.[1]?.body?.toString()))
      ).toEqual({
        media_type: "TEXT",
        text,
        topic_tag: "Buenos Aires",
        link_attachment: `https://baeventos.com${expectedPath}?utm_source=threads&utm_medium=social&utm_campaign=${draftId}`,
      });
    }
  );

  it("uses the required text, topic, attachment, quota, publish, and insights endpoints", async () => {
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
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    const api = await threadsApi("synthetic", fetcher);
    expect(await api.create("Cine en Boedo", "hoy-2026-11-30")).toBe("123");
    expect(await api.status("123")).toBe("FINISHED");
    await api.checkLimit();
    expect(await api.publish("123")).toBe("456");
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
      "GET /v1.0/me/threads",
      "GET /v1.0/456/insights",
      "GET /v1.0/42/threads_insights",
    ]);
    const body = new URLSearchParams(calls[1]![1]?.body?.toString());
    const { origin, pathname } = new URL(body.get("link_attachment")!);
    body.set("link_attachment", pathname === "/" ? origin : origin + pathname);
    expect(body.toString()).toBe(
      "media_type=TEXT&text=Cine+en+Boedo&topic_tag=Buenos+Aires&link_attachment=https%3A%2F%2Fbaeventos.com%2Fagenda%2Fhoy"
    );
    expect(calls[4]![1]?.body?.toString()).toBe("creation_id=123");
    expect(calls[1]![1]?.headers).toEqual({
      Authorization: "Bearer synthetic",
    });
    expect(calls[2]![0].searchParams.get("fields")).toBe(
      "status,error_message"
    );
    expect(calls[5]![0].searchParams.get("fields")).toBe(
      "id,text,permalink,timestamp"
    );
    expect(calls[6]![0].searchParams.get("metric")).toBe(
      "views,likes,replies,reposts,quotes"
    );
    expect(calls[7]![0].searchParams.get("metric")).toBe(
      "views,followers_count"
    );
  });
});
