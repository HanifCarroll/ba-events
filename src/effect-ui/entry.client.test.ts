// @vitest-environment happy-dom
import { HtmlHydrate } from "@effect/ui/html";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@effect/ui/html", async (importOriginal) => {
  const html = await importOriginal<typeof import("@effect/ui/html")>();
  return {
    ...html,
    HtmlHydrate: {
      ...html.HtmlHydrate,
      hydrateEffect: vi.fn(() => Effect.succeed({ adopted: Effect.void })),
    },
  };
});

const path = "/events/test-event";
const retryKey = `ba-preload-reload:${path}`;
const chunk = "./pages/EventDetailPage.ts";
const originalPushState = history.pushState;
const originalReplaceState = history.replaceState;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  history.replaceState(null, "", path);
  document.head.innerHTML = `
    <title>Fixture event | BA Eventos</title>
    <link rel="canonical" href="https://baeventos.com${path}">
    <link rel="alternate" hreflang="es" href="https://baeventos.com${path}">
    <meta name="robots" content="noindex, follow">
    <script type="application/ld+json">{"@type":"Event","name":"Fixture event"}</script>`;
  document.body.innerHTML = `
    <div id="app"><main><h1>Fixture event</h1></main></div>
    <script id="state" type="application/json">{}</script>`;
});

afterEach(() => {
  vi.doUnmock(chunk);
  vi.restoreAllMocks();
  history.pushState = originalPushState;
  history.replaceState = originalReplaceState;
  sessionStorage.clear();
  document.head.replaceChildren();
  document.body.replaceChildren();
});

test.each(["available", "already tried", "unavailable"])(
  "keeps the server body and head when the page chunk fails and retry storage is %s",
  async (storage) => {
    const reload = vi
      .spyOn(window.location, "reload")
      .mockImplementation(() => {});
    if (storage === "already tried") sessionStorage.setItem(retryKey, "1");
    if (storage === "unavailable") {
      vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
        throw new DOMException("Storage unavailable", "SecurityError");
      });
    }
    const importPage = vi.fn(() => {
      throw new Error("Page chunk was not found");
    });
    vi.doMock(chunk, importPage);
    const body = document.body.innerHTML;
    const head = document.head.innerHTML;

    await import("./entry.client.ts");
    await vi.dynamicImportSettled();

    expect(importPage).toHaveBeenCalledOnce();
    expect(HtmlHydrate.hydrateEffect).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toBe(body);
    expect(document.head.innerHTML).toBe(head);
    expect(reload).toHaveBeenCalledTimes(storage === "available" ? 1 : 0);
    if (storage !== "unavailable")
      expect(sessionStorage.getItem(retryKey)).toBe("1");
  }
);

test("hydrates after importing the initial page and re-enables recovery", async () => {
  sessionStorage.setItem(retryKey, "1");
  const importPage = vi.fn(() =>
    vi.importActual<typeof import("./pages/EventDetailPage.ts")>(
      "./pages/EventDetailPage.ts"
    )
  );
  vi.doMock(chunk, importPage);

  await import("./entry.client.ts");
  await vi.dynamicImportSettled();

  expect(importPage).toHaveBeenCalledOnce();
  await expect(importPage.mock.results[0]?.value).resolves.toHaveProperty(
    "EventDetailPage"
  );
  await vi.waitFor(() =>
    expect(HtmlHydrate.hydrateEffect).toHaveBeenCalledOnce()
  );
  expect(sessionStorage.getItem(retryKey)).toBeNull();
  expect(importPage).toHaveBeenCalledBefore(
    vi.mocked(HtmlHydrate.hydrateEffect)
  );
});

test("can import every lazy page registered by the app", async () => {
  const { preloadLazyRoutesForTest } = await import("./App.ts");
  await expect(preloadLazyRoutesForTest()).resolves.toBeDefined();
});
