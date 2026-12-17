// @vitest-environment happy-dom
/* oxlint-disable no-redeclare, effecttsgo/experimental-api-usage -- Effect UI test harness uses experimental SSR testing APIs and Schema value/type pairs */
import { Router } from "@effect/ui";
import { HtmlServer } from "@effect/ui/html";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { renderCloudflareBeaconTag } from "#shared/lib/cf-web-analytics.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import { App } from "./App.ts";
import { AppRoute } from "./routes.ts";
import { AuthFeed } from "./services/AuthClient.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";
import { ChatBackend } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

describe("Effect UI /chat canonical and Cloudflare Web Analytics beacon", () => {
  it.live("sets canonical link to /chat on the chat route", () =>
    Effect.gen(function* () {
      const rendered = yield* HtmlServer.renderToHtml(
        App,
        Router.props(AppRoute),
        { budget: "1000 millis" }
      ).pipe(
        Effect.provide(
          Layer.mergeAll(
            Router.static({ routes: AppRoute, url: "/chat" }),
            CatalogFeed.layerSample,
            AuthFeed.layerSample,
            ChatBackend.layerSample,
            GuestChatStore.layerSample,
            PwaController.layerSample
          )
        )
      );
      expect(rendered.head).toContain(
        `<link rel="canonical" href="${resolveSiteUrl("/chat")}"`
      );
    })
  );

  it("renders manual Cloudflare beacon tag only when token is configured", () => {
    expect(renderCloudflareBeaconTag(undefined)).toBe("");
    const tag = renderCloudflareBeaconTag("cf_tok_123");
    expect(tag).toContain(
      'src="https://static.cloudflareinsights.com/beacon.min.js"'
    );
    expect(tag).toContain("cf_tok_123");
  });
});
