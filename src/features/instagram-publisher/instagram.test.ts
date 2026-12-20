import { describe, expect, it, vi } from "vitest";

import { FakeInstagram } from "./fake-instagram.ts";
import { CARD, LAYOUT_VERSION } from "./html.ts";
import {
  InstagramError,
  emptyPublishState,
  footerTag,
  instagramApi,
  publish,
  type InstagramApi,
  type PublishDeps,
  type PublishJob,
  type PublishState,
} from "./instagram.ts";

const carousel: PublishJob = {
  kind: "carousel",
  igUserId: "17841",
  caption: "Seis planes independientes para este finde en Buenos Aires:",
  slides: [
    { url: "https://img.example/1.jpg", tag: null },
    {
      url: "https://img.example/2.jpg",
      tag: { username: "salalucida", x: 0.17, y: 0.93 },
    },
    { url: "https://img.example/3.jpg", tag: null },
  ],
};

const story: PublishJob = { ...carousel, kind: "story", caption: null };

function harness(
  api: FakeInstagram,
  beforeWrite: () => Promise<void> = async () => {}
) {
  const saved: string[] = [];
  const deps: PublishDeps = {
    api,
    save: (state) => {
      saved.push(JSON.stringify(state));
    },
    now: () => new Date(api.clock),
    sleep: async () => {},
    log: () => {},
    beforeWrite,
  };
  return { deps, saved };
}

const reload = (saved: string[]): PublishState => JSON.parse(saved.at(-1)!);
const writes = (api: FakeInstagram) =>
  api.calls.filter((call) => call.startsWith("POST"));

describe("carousel publishing", () => {
  it("creates tagged children, the carousel, checks the limit, and publishes once", async () => {
    const api = new FakeInstagram();
    const { deps } = harness(api);
    const permalink = await publish(
      carousel,
      emptyPublishState(carousel),
      deps
    );
    expect(api.published).toHaveLength(1);
    expect(permalink).toBe(`https://www.instagram.com/p/${api.media[0]!.id}/`);
    const children = [...api.containers.values()].filter(
      (c) => c.params.is_carousel_item === "true"
    );
    expect(children).toHaveLength(3);
    expect(JSON.parse(children[1]!.params.user_tags!)).toEqual([
      { username: "salalucida", x: 0.17, y: 0.93 },
    ]);
    const parent = [...api.containers.values()].find(
      (c) => c.params.media_type === "CAROUSEL"
    )!;
    expect(parent.params.children).toBe("c1,c2,c3");
    expect(parent.params.caption).toBe(carousel.caption);
    expect(
      api.calls.indexOf("GET 17841/content_publishing_limit")
    ).toBeLessThan(api.calls.indexOf("POST 17841/media_publish"));
  });

  it("reads the container after a timeout following media_publish and never posts again", async () => {
    const api = new FakeInstagram();
    api.publishFault = "after";
    const { deps, saved } = harness(api);
    await expect(
      publish(carousel, emptyPublishState(carousel), deps)
    ).rejects.toThrow(/no response/);
    const afterCrash = reload(saved);
    expect(afterCrash.units[0]!.pendingSince).not.toBeNull();

    api.calls = [];
    const permalink = await publish(carousel, afterCrash, deps);
    expect(api.published).toHaveLength(1);
    expect(api.calls[0]).toBe("GET c4");
    expect(writes(api)).toEqual([]);
    expect(permalink).toContain(api.media[0]!.id);
  });

  it("retries the same container when the timeout came before anything was posted", async () => {
    const api = new FakeInstagram();
    api.publishFault = "before";
    const { deps, saved } = harness(api);
    await expect(
      publish(carousel, emptyPublishState(carousel), deps)
    ).rejects.toThrow();
    const containersBefore = api.containers.size;
    await publish(carousel, reload(saved), deps);
    expect(api.published).toHaveLength(1);
    expect(api.containers.size).toBe(containersBefore);
  });

  it("refuses to publish when the 24-hour limit is used up", async () => {
    const api = new FakeInstagram();
    api.quotaUsage = 50;
    const { deps } = harness(api);
    await expect(
      publish(carousel, emptyPublishState(carousel), deps)
    ).rejects.toThrow(/publishing limit/);
    expect(api.media).toHaveLength(0);
  });

  it("reuses the children it already created after a crash mid-way", async () => {
    const api = new FakeInstagram();
    const { deps, saved } = harness(api);
    let posts = 0;
    const flaky: InstagramApi = {
      get: api.get.bind(api),
      post: async (path, params) => {
        if (++posts === 3)
          throw new InstagramError("POST media: HTTP 500", false);
        return api.post(path, params);
      },
    };
    await expect(
      publish(carousel, emptyPublishState(carousel), { ...deps, api: flaky })
    ).rejects.toThrow(/500/);
    expect(reload(saved).units[0]!.childIds).toEqual(["c1", "c2", null]);
    await publish(carousel, reload(saved), deps);
    expect(
      [...api.containers.values()].filter(
        (c) => c.params.is_carousel_item === "true"
      )
    ).toHaveLength(3);
  });

  it("asks before every write, and stops when told to", async () => {
    const api = new FakeInstagram();
    let asked = 0;
    const { deps } = harness(api, async () => {
      if (++asked === 3) throw new Error("withdrawn");
    });
    await expect(
      publish(carousel, emptyPublishState(carousel), deps)
    ).rejects.toThrow("withdrawn");
    expect(writes(api)).toHaveLength(2);
    expect(api.media).toHaveLength(0);
  });

  it("reconciles an unclear publish without asking, even after approval is gone", async () => {
    const api = new FakeInstagram();
    api.publishFault = "after";
    const first = harness(api);
    await expect(
      publish(carousel, emptyPublishState(carousel), first.deps)
    ).rejects.toThrow();
    const { deps } = harness(api, async () => {
      throw new Error("past the deadline");
    });
    await publish(carousel, reload(first.saved), deps);
    expect(api.published).toHaveLength(1);
  });
});

describe("story publishing", () => {
  it("publishes each frame as a STORIES container with a mention and no coordinates", async () => {
    const api = new FakeInstagram();
    const { deps } = harness(api);
    await publish(story, emptyPublishState(story), deps);
    expect(api.published).toHaveLength(3);
    const frames = [...api.containers.values()];
    expect(frames.every((frame) => frame.params.media_type === "STORIES")).toBe(
      true
    );
    expect(JSON.parse(frames[1]!.params.user_tags!)).toEqual([
      { username: "salalucida" },
    ]);
  });

  it("after a lost response on frame 2, ties it to its container and goes on to frame 3", async () => {
    const api = new FakeInstagram();
    const { deps, saved } = harness(api);
    let publishes = 0;
    const lossy: InstagramApi = {
      get: api.get.bind(api),
      post: async (path, params) => {
        if (path.endsWith("media_publish") && ++publishes === 2)
          api.publishFault = "after";
        return api.post(path, params);
      },
    };
    await expect(
      publish(story, emptyPublishState(story), { ...deps, api: lossy })
    ).rejects.toThrow();
    await publish(story, reload(saved), deps);
    expect(api.published).toHaveLength(3);
    expect(reload(saved).units.every((unit) => unit.published)).toBe(true);
  });

  it("doesn't adopt an unrelated story posted around a failed attempt", async () => {
    const api = new FakeInstagram();
    api.publishFault = "before";
    const { deps, saved } = harness(api);
    await expect(
      publish(story, emptyPublishState(story), deps)
    ).rejects.toThrow();
    api.postStoryByHand();
    await publish(story, reload(saved), deps);
    // Frame 1 was retried from its own container rather than taken to be the hand-posted story.
    expect(api.published).toHaveLength(3);
    expect(reload(saved).units.map((unit) => unit.mediaId)).not.toContain(
      api.media.find((media) => media.container === null)!.id
    );
  });

  it("holds instead of reposting when the container state is unknown", async () => {
    const api = new FakeInstagram();
    api.publishFault = "after";
    const { deps, saved } = harness(api);
    await expect(
      publish(story, emptyPublishState(story), deps)
    ).rejects.toThrow();
    api.containers.get("c1")!.status = "IN_PROGRESS";
    api.calls = [];
    await expect(publish(story, reload(saved), deps)).rejects.toThrow(
      /holding/
    );
    expect(writes(api)).toEqual([]);
  });
});

describe("tag position", () => {
  it("points at the footer handle, on the card's solid panel", () => {
    const tag = footerTag("salalucida", 1350, "@salalucida", LAYOUT_VERSION)!;
    expect(tag.x).toBeGreaterThan(0.07);
    expect(tag.x).toBeLessThan(0.3);
    expect(tag.y).toBeCloseTo(CARD.carousel.footer.centerY / 1350, 3);
    expect(tag.y * 1350).toBeGreaterThan(CARD.carousel.seam);
    expect(
      footerTag("salalucida", 1350, "Vía @salalucida", LAYOUT_VERSION)!.x
    ).toBeGreaterThan(tag.x);
  });

  it("keeps the earlier footer position for a draft rendered before layout versions", () => {
    expect(footerTag("salalucida", 1350)).toEqual({
      username: "salalucida",
      x: 0.15,
      y: 0.933,
    });
    expect(footerTag("salalucida", 1920)).toEqual({
      username: "salalucida",
      x: 0.15,
      y: 0.953,
    });
    expect(
      footerTag("salalucida", 1350, "@salalucida", LAYOUT_VERSION)!.y
    ).not.toBe(0.933);
  });
});

describe("Reel publishing", () => {
  const reel: PublishJob = {
    kind: "reel",
    igUserId: "17841",
    caption: "Seis planes",
    slides: [],
    video: {
      url: "https://img.example/reel.mp4",
      coverUrl: "https://img.example/cover.jpg",
    },
  };

  it("creates one REELS container, keeps polling a processing video in later calls without creating another, then publishes once", async () => {
    const api = new FakeInstagram();
    api.reelStatus = "IN_PROGRESS";
    const { deps, saved } = harness(api);
    await expect(publish(reel, emptyPublishState(reel), deps)).rejects.toThrow(
      /still processing/
    );
    const state = reload(saved);
    expect(state.units[0]!.containerId).toBe("c1");
    api.finishReels();
    await publish(reel, state, deps);
    expect(writes(api)).toEqual([
      "POST 17841/media",
      "POST 17841/media_publish",
    ]);
    expect(api.containers.get("c1")!.params).toEqual({
      media_type: "REELS",
      video_url: reel.video!.url,
      cover_url: reel.video!.coverUrl,
      caption: "Seis planes",
      share_to_feed: "true",
    });
  });

  it("reads the container after a lost media_publish answer and records the post", async () => {
    const api = new FakeInstagram();
    api.publishFault = "after";
    const { deps, saved } = harness(api);
    await expect(publish(reel, emptyPublishState(reel), deps)).rejects.toThrow(
      /no response/
    );
    const permalink = await publish(reel, reload(saved), deps);
    expect(api.published).toHaveLength(1);
    expect(permalink).toBe(`https://www.instagram.com/p/${api.media[0]!.id}/`);
  });
});

describe("caption lookup after an unclear publish only adopts the same kind of post", () => {
  const reel: PublishJob = {
    kind: "reel",
    igUserId: "17841",
    caption: "Seis planes",
    slides: [],
    video: {
      url: "https://img.example/reel.mp4",
      coverUrl: "https://img.example/cover.jpg",
    },
  };
  const sameCaption: PublishJob = { ...carousel, caption: "Seis planes" };

  it("a Reel never adopts a carousel with the same caption", async () => {
    const api = new FakeInstagram();
    api.publishFault = "before"; // the Reel's media_publish is lost without posting
    const { deps, saved } = harness(api);
    await expect(publish(reel, emptyPublishState(reel), deps)).rejects.toThrow(
      /no response/
    );
    await publish(
      sameCaption,
      emptyPublishState(sameCaption),
      harness(api).deps
    ); // the carousel goes out meanwhile
    await publish(reel, reload(saved), deps);
    const kinds = api.published.map((media) => media.media_product_type);
    expect(kinds.sort()).toEqual(["FEED", "REELS"]);
  });

  it("a carousel never adopts a Reel with the same caption", async () => {
    const api = new FakeInstagram();
    api.publishFault = "before";
    const { deps, saved } = harness(api);
    await expect(
      publish(sameCaption, emptyPublishState(sameCaption), deps)
    ).rejects.toThrow(/no response/);
    await publish(reel, emptyPublishState(reel), harness(api).deps);
    await publish(sameCaption, reload(saved), deps);
    expect(api.published.map((media) => media.media_type).sort()).toEqual([
      "CAROUSEL_ALBUM",
      "VIDEO",
    ]);
  });
});

describe("Instagram error classification and rate-limit reconciliation", () => {
  it.each([
    [400, { message: "Application request limit reached", code: 4 }, false],
    [
      429,
      { message: "Calls to this api have exceeded the rate limit", code: 613 },
      false,
    ],
    [
      400,
      { message: "Transient OAuth error", code: 190, is_transient: true },
      false,
    ],
    [400, { message: "Media error", code: 100, error_subcode: 2207026 }, false],
    [
      400,
      { message: "Expired OAuth token", code: 190, error_subcode: 463 },
      false,
    ],
    [401, { message: "Session subcode", code: 102, error_subcode: 467 }, false],
    [400, { message: "Unexpected error", code: 2 }, false],
    [400, { message: "Invalid OAuth access token", code: 190 }, true],
    [401, { message: "Session key invalid", code: 102 }, true],
    [400, { message: "Invalid parameter", code: 100 }, true],
  ] as const)(
    "classifies HTTP %i %j as definite=%s",
    async (status, error, definite) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ error }, { status }));
      const client = instagramApi("synthetic-token", fetcher);
      await expect(
        client.post("17841/media_publish", { creation_id: "c1" })
      ).rejects.toMatchObject({ definite });
    }
  );

  it("reconciles instead of reposting when media_publish returns rate limit after publishing", async () => {
    const api = new FakeInstagram();
    const { deps, saved } = harness(api);
    const rateLimited: InstagramApi = {
      get: api.get.bind(api),
      post: async (path, params) => {
        if (path.endsWith("/media_publish")) {
          // Simulate Meta publishing the post but answering with code 4 rate-limit error.
          await api.post(path, params);
          const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
            Response.json(
              {
                error: {
                  message: "Application request limit reached",
                  code: 4,
                },
              },
              { status: 400 }
            )
          );
          return instagramApi("synthetic", fetcher).post(path, params);
        }
        return api.post(path, params);
      },
    };
    await expect(
      publish(carousel, emptyPublishState(carousel), {
        ...deps,
        api: rateLimited,
      })
    ).rejects.toThrow(/Application request limit reached/);
    const afterFailure = reload(saved);
    expect(afterFailure.units[0]!.pendingSince).not.toBeNull();

    api.calls = [];
    const permalink = await publish(carousel, afterFailure, deps);
    expect(api.published).toHaveLength(1);
    expect(writes(api)).toEqual([]);
    expect(permalink).toContain(api.media[0]!.id);
  });

  it("checks recent media before rebuilding when an unclear publish container later reads EXPIRED or ERROR", async () => {
    const api = new FakeInstagram();
    api.publishFault = "after";
    const { deps, saved } = harness(api);
    await expect(
      publish(carousel, emptyPublishState(carousel), deps)
    ).rejects.toThrow(/no response/);
    api.containers.get("c4")!.status = "EXPIRED";

    api.calls = [];
    const permalink = await publish(carousel, reload(saved), deps);
    expect(api.published).toHaveLength(1);
    expect(writes(api)).toEqual([]);
    expect(permalink).toContain(api.media[0]!.id);
  });

  it("holds instead of rebuilding when multiple matching posts already exist since pendingSince", async () => {
    const api = new FakeInstagram();
    api.publishFault = "after";
    const { deps, saved } = harness(api);
    await expect(
      publish(carousel, emptyPublishState(carousel), deps)
    ).rejects.toThrow(/no response/);
    // Add a second matching post with the same caption & kind in the same window.
    api.media.unshift({
      ...api.media[0]!,
      id: "m99",
    });
    api.containers.get("c4")!.status = "FINISHED";

    api.calls = [];
    await expect(publish(carousel, reload(saved), deps)).rejects.toThrow(
      /multiple matching/
    );
    expect(writes(api)).toEqual([]);
  });

  it("holds before marking published when container reads PUBLISHED and multiple matching posts exist", async () => {
    const api = new FakeInstagram();
    api.publishFault = "after";
    const { deps, saved } = harness(api);
    await expect(
      publish(carousel, emptyPublishState(carousel), deps)
    ).rejects.toThrow(/no response/);
    api.media.unshift({
      ...api.media[0]!,
      id: "m99",
    });
    // Container status stays PUBLISHED (no override to FINISHED).
    api.calls = [];
    await expect(publish(carousel, reload(saved), deps)).rejects.toThrow(
      /multiple matching/
    );
    const state = reload(saved);
    expect(state.units[0]!.published).toBeUndefined();
    expect(state.units[0]!.pendingSince).not.toBeNull();
    expect(writes(api)).toEqual([]);
  });

  it("checks recent media before rebuilding for ERROR containers and EXPIRED Reel containers", async () => {
    const apiErr = new FakeInstagram();
    apiErr.publishFault = "after";
    const errH = harness(apiErr);
    await expect(
      publish(carousel, emptyPublishState(carousel), errH.deps)
    ).rejects.toThrow(/no response/);
    apiErr.containers.get("c4")!.status = "ERROR";
    apiErr.calls = [];
    const errPermalink = await publish(carousel, reload(errH.saved), errH.deps);
    expect(apiErr.published).toHaveLength(1);
    expect(writes(apiErr)).toEqual([]);
    expect(errPermalink).toContain(apiErr.media[0]!.id);

    const reelJob: PublishJob = {
      kind: "reel",
      igUserId: "17841",
      caption: "Seis planes",
      slides: [],
      video: {
        url: "https://img.example/reel.mp4",
        coverUrl: "https://img.example/cover.jpg",
      },
    };
    const apiReel = new FakeInstagram();
    apiReel.publishFault = "after";
    const reelH = harness(apiReel);
    await expect(
      publish(reelJob, emptyPublishState(reelJob), reelH.deps)
    ).rejects.toThrow(/no response/);
    apiReel.containers.get("c1")!.status = "EXPIRED";
    apiReel.calls = [];
    const reelPermalink = await publish(
      reelJob,
      reload(reelH.saved),
      reelH.deps
    );
    expect(apiReel.published).toHaveLength(1);
    expect(writes(apiReel)).toEqual([]);
    expect(reelPermalink).toContain(apiReel.media[0]!.id);
  });
});
