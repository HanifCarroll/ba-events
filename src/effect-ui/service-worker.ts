/**
 * BA Eventos PWA Service Worker (Effect UI build).
 *
 * Precaches static brand/icon assets and runtime-caches Google Fonts
 * (StaleWhileRevalidate, 1 year, 20 entries). SSR navigation documents are NOT
 * cached because locale varies by cookie and Accept-Language.
 */
const SW_CACHE_VERSION = "ba-events-effect-ui-v1";
const PRECACHE_ASSETS = [
  "/manifest.json",
  "/favicon.ico?v=2",
  "/favicon.svg?v=2",
  "/apple-touch-icon.png?v=2",
  "/icon-192.png?v=2",
  "/icon-512.png?v=2",
  "/logo.svg",
];
const PRECACHE_PATHS = new Set(PRECACHE_ASSETS);
const FONT_CACHE = "google-fonts";
const FONT_MAX_ENTRIES = 20;
const FONT_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

interface SwExtendableEvent {
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwMessageEvent {
  readonly data?: { readonly type?: unknown } | null;
}

interface SwFetchEvent extends SwExtendableEvent {
  readonly request: Request;
  respondWith: (response: Promise<Response> | Response) => void;
}

interface SwGlobal {
  addEventListener(
    type: "install" | "activate",
    listener: (event: SwExtendableEvent) => void
  ): void;
  addEventListener(
    type: "message",
    listener: (event: SwMessageEvent) => void
  ): void;
  addEventListener(
    type: "fetch",
    listener: (event: SwFetchEvent) => void
  ): void;
  skipWaiting: () => Promise<void>;
  clients: { claim: () => Promise<void> };
}

const sw = globalThis as unknown as SwGlobal;

sw.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SW_CACHE_VERSION).then((cache) => cache.addAll(PRECACHE_ASSETS))
  );
  event.waitUntil(sw.skipWaiting());
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SW_CACHE_VERSION && key !== FONT_CACHE)
            .map((key) => caches.delete(key))
        )
      )
  );
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener("message", (event) => {
  if (event?.data?.type === "SKIP_WAITING") {
    void sw.skipWaiting();
  }
});

sw.addEventListener("fetch", (event) => {
  const request: Request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (
    url.origin === "https://fonts.googleapis.com" ||
    url.origin === "https://fonts.gstatic.com"
  ) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  const key = url.pathname + url.search;
  if (PRECACHE_PATHS.has(key) || PRECACHE_PATHS.has(url.pathname)) {
    event.respondWith(
      caches.open(SW_CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        return cached ?? fetch(request);
      })
    );
  }
});

const staleWhileRevalidate = async (request: Request): Promise<Response> => {
  const cache = await caches.open(FONT_CACHE);
  const cached = await cache.match(request);

  if (cached) {
    const date = cached.headers.get("Date");
    const ageSeconds = date
      ? (Date.now() - new Date(date).getTime()) / 1000
      : 0;
    if (ageSeconds > FONT_MAX_AGE_SECONDS) {
      await cache.delete(request);
    } else {
      fetch(request)
        .then(async (response) => {
          if (response && response.status === 200) {
            await cache.put(request, response.clone());
            await trimFontCache(cache);
          }
        })
        .catch(() => {});
      return cached;
    }
  }

  try {
    const response = await fetch(request);
    if (response && response.status === 200) {
      await cache.put(request, response.clone());
      await trimFontCache(cache);
    }
    return response;
  } catch {
    if (cached) return cached;
    return Response.error();
  }
};

const trimFontCache = async (cache: Cache): Promise<void> => {
  const keys = await cache.keys();
  if (keys.length <= FONT_MAX_ENTRIES) return;
  const excess = keys.length - FONT_MAX_ENTRIES;
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
};
