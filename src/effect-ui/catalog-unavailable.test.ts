import type { HtmlServer } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { describe, expect, it, vi } from "vitest";

import { PagesLayer } from "./entry.server.ts";
import { t } from "./i18n.ts";
import {
  BaEventosBackend,
  BaEventosServerRoutes,
} from "./server/BaEventosServerLive.ts";
import { CatalogUnavailableError } from "./services/CatalogFeed.ts";

vi.mock("virtual:@effect/ui/document", () => ({
  document: (rendered: HtmlServer.Rendered<unknown>) =>
    `<html><head>${rendered.head}</head><body>${rendered.html}</body></html>`,
}));

describe("catalog read error propagation", () => {
  it("returns 503 with Reload on catalog read failures while keeping 404 for confirmed missing pages", async () => {
    const unavailableApp = HttpRouter.toWebHandler(
      Layer.merge(PagesLayer, BaEventosServerRoutes).pipe(
        Layer.provide(
          BaEventosBackend.testLayer({
            getHappeningSoon: Effect.fail(
              new CatalogUnavailableError({ message: "db error" })
            ),
            getDiscoveryAgenda: () =>
              Effect.fail(new CatalogUnavailableError({ message: "db error" })),
            getAboutPage: () =>
              Effect.fail(new CatalogUnavailableError({ message: "db error" })),
          })
        )
      ),
      { disableLogger: true }
    );
    const missingApp = HttpRouter.toWebHandler(
      Layer.merge(PagesLayer, BaEventosServerRoutes).pipe(
        Layer.provide(
          BaEventosBackend.testLayer({
            getDiscoveryAgenda: () => Effect.succeed(null),
          })
        )
      ),
      { disableLogger: true }
    );

    try {
      const apiRes = await unavailableApp.handler(
        new Request("https://baeventos.com/api/events/happening-soon")
      );
      expect(apiRes.status).toBe(503);

      const agendaRes = await unavailableApp.handler(
        new Request("https://baeventos.com/agenda/hoy")
      );
      expect(agendaRes.status).toBe(503);
      const agendaHtml = await agendaRes.text();
      expect(agendaHtml).toContain(t("es", "page_unavailable"));
      expect(agendaHtml).toContain(t("es", "app_reload"));

      const aboutRes = await unavailableApp.handler(
        new Request("https://baeventos.com/en/about")
      );
      expect(aboutRes.status).toBe(503);
      const aboutHtml = await aboutRes.text();
      expect(aboutHtml).toContain(t("en", "page_unavailable"));
      expect(aboutHtml).toContain(t("en", "app_reload"));
      expect(aboutHtml).not.toContain("Qué es BA Eventos");

      const searchRes = await unavailableApp.handler(
        new Request("https://baeventos.com/events?q=jazz&lang=en")
      );
      expect(searchRes.status).toBe(503);
      const searchHtml = await searchRes.text();
      expect(searchHtml).toContain(t("en", "home_empty_feed"));
      expect(searchHtml).toContain(t("en", "app_reload"));

      const missingRes = await missingApp.handler(
        new Request("https://baeventos.com/agenda/no-existe")
      );
      expect(missingRes.status).toBe(404);
    } finally {
      await unavailableApp.dispose();
      await missingApp.dispose();
    }
  });
});
