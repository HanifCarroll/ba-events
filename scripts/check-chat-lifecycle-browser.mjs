import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";

// Bun + Chromium. Bundles the real Effect UI App/ChatPage and real guest IndexedDB store; HTTP requests are intercepted.
const root = resolve(import.meta.dirname, "..");
const temp = await mkdtemp(resolve(root, ".tmp-chat-browser-"));
const { chromium } = await import(Bun.resolveSync("playwright", root));

await Bun.write(
  `${temp}/entry.ts`,
  `import { Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { App } from "${root}/src/effect-ui/App.ts";
import { AppRoute } from "${root}/src/effect-ui/routes.ts";
import { AuthFeed } from "${root}/src/effect-ui/services/AuthClient.ts";
import { CatalogFeed } from "${root}/src/effect-ui/services/CatalogFeed.ts";
import { ChatBackend, streamSseDelivery } from "${root}/src/effect-ui/services/ChatRuntime.ts";
import { GuestChatStore } from "${root}/src/effect-ui/services/GuestChatStore.ts";
import { PwaController } from "${root}/src/effect-ui/services/PwaInstall.ts";
import { getGuestConversationWithMessages } from "${root}/src/shared/lib/client-db/guest-conversations.ts";

(window as any).analytics = [];
(window as any).getStored = getGuestConversationWithMessages;

const container = document.createElement("div");
container.id = "app";
document.body.appendChild(container);

const ChatLayer = Layer.mergeAll(
  BrowserRouter.layer({ routes: AppRoute }),
  CatalogFeed.layerSample,
  AuthFeed.layerSample,
  GuestChatStore.layerBrowser,
  PwaController.layerSample,
  Layer.succeed(
    ChatBackend,
    ChatBackend.of({
      listConversations: () => Effect.succeed([]),
      searchConversations: () => Effect.succeed([]),
      getConversation: () => Effect.succeed(null),
      createConversation: () => Effect.die("guest only"),
      updateConversation: () => Effect.die("guest only"),
      deleteConversation: () => Effect.succeed(true),
      addMessage: () => Effect.die("guest only"),
      generateTitle: () => Effect.succeed("Title"),
      bootstrapTurn: ({ conversationId, turnId }) =>
        Effect.succeed({
          turnId,
          attemptId: crypto.randomUUID(),
          token: "a".repeat(64),
          conversationId,
        }),
      stopTurn: ({ turnId }) =>
        Effect.tryPromise({
          try: () => fetch(\`/api/chat/\${turnId}/stop\`, { method: "POST" }).then(() => undefined),
          catch: () => new Error("stop failed"),
        }).pipe(Effect.orDie),
      streamTurn: (input) => streamSseDelivery(input),
    })
  )
);

const Main = BrowserHost.mount(App, Router.props(AppRoute), container).pipe(
  Layer.provide(ChatLayer)
);

Effect.runFork(Layer.launch(Main));
`
);

const output = await Bun.build({
  entrypoints: [`${temp}/entry.ts`],
  target: "browser",
  minify: false,
});
if (!output.success) {
  console.error(output.logs);
  process.exit(1);
}
const script = await output.outputs[0].text();
await Bun.write(`${temp}/bundle.js`, script);

const { adaptStoredMessageToCanonical } = await import(
  `${root}/src/shared/contracts/canonical-chat.ts`
);
const canonical = adaptStoredMessageToCanonical({
  id: "reply",
  content: "Verified browser reply",
});
const sseResponse = (error = false) =>
  [
    { type: "start", messageId: crypto.randomUUID() },
    ...(error
      ? [{ type: "error", errorText: "Simulated failure" }]
      : [
          { type: "text-start", id: "text" },
          { type: "text-delta", id: "text", delta: canonical.text },
          { type: "text-end", id: "text" },
          { type: "data-response", data: canonical },
        ]),
    { type: "finish", finishReason: error ? "error" : "stop" },
  ]
    .map((chunk, idx) => `id: ${idx}\ndata: ${JSON.stringify(chunk)}\n\n`)
    .join("") + "data: [DONE]\n\n";

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? {} : { channel: "chrome" }),
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => {
    console.log("PAGEERROR", String(error));
    errors.push(String(error));
  });
  const requests = [];
  let holdNext = false;
  let pendingRoute;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (/^\/api\/chat\/[^/]+\/stop$/.test(url.pathname)) {
      return route.fulfill({ status: 204 });
    }
    if (url.pathname === "/api/chat") {
      requests.push(route.request().postDataJSON());
      if (holdNext) {
        holdNext = false;
        pendingRoute = route;
        return;
      }
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sseResponse(false),
      });
    }
    if (url.pathname === "/bundle.js") {
      return route.fulfill({
        contentType: "application/javascript",
        body: script,
      });
    }
    if (url.pathname.startsWith("/chat")) {
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html><body><script type="module" src="/bundle.js"></script></body></html>',
      });
    }
    await route.abort();
  });

  await page.goto("https://chat-lifecycle.test/chat?lang=en");
  const textbox = page.getByRole("textbox").first();
  await textbox.waitFor();
  await textbox.fill("First question");
  await textbox.press("Enter");
  await page.getByText("Verified browser reply", { exact: true }).waitFor();
  await page.waitForURL(/\/chat\/[0-9a-f-]+/i);

  const convId = new URL(page.url()).pathname.split("/").pop();
  const stored = await page.evaluate((id) => window.getStored(id), convId);
  assert.ok(stored && stored.messages.length >= 2);
  console.log(
    "PASS Effect UI guest first submission, URL adoption, IndexedDB persistence, and visible reply"
  );

  holdNext = true;
  await textbox.fill("Stop this request");
  await textbox.press("Enter");
  const stopBtn = page.getByRole("button", { name: /Stop|Detener/i }).first();
  await stopBtn.waitFor();
  for (let i = 0; !pendingRoute && i < 100; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(pendingRoute);
  await stopBtn.click();
  await pendingRoute.abort().catch(() => {});
  await page
    .getByRole("button", { name: /Retry|Reintentar/i })
    .first()
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS Effect UI stop in-flight response and zero console/page errors"
  );

  if (process.argv.includes("--live")) {
    const { dogfoodChatDelivery } = await import("./dogfood-chat-delivery.mjs");
    await dogfoodChatDelivery({
      browser,
      script,
      temp,
      root,
      live: true,
    });
  }
} finally {
  await browser.close();
  await rm(temp, { recursive: true, force: true });
}
