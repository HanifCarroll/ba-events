// @vitest-environment happy-dom
import { Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay, ssr } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { vi } from "vitest";

import {
  EVENT_KIND_TOPIC_HREF,
  type EventKind,
} from "#shared/lib/event-kind.ts";

import { EventCard } from "./components/chat/EventCard.ts";
import { NewsletterSignupBox } from "./components/NewsletterSignupBox.ts";
import { t, type MessageKey } from "./i18n.ts";
import { AgendaPage } from "./pages/AgendaPage.ts";
import { EventDetailPage } from "./pages/EventDetailPage.ts";
import { NewsletterConfirmPage } from "./pages/NewsletterConfirmPage.ts";
import { AppRoute } from "./routes.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";
import { makeStoryEvent, makeStoryLayer } from "./stories/fixtures.ts";

const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));

vi.mock("posthog-js", () => ({
  default: { capture },
}));

function stubProductionBrowser(overrides?: {
  readonly share?: ((data: ShareData) => Promise<void>) | undefined;
  readonly writeText?: ((text: string) => Promise<void>) | undefined;
  readonly open?: ReturnType<typeof vi.fn>;
}) {
  const open = overrides?.open ?? vi.fn();
  vi.stubGlobal("window", {
    location: { hostname: "baeventos.com" },
    localStorage: { getItem: () => null, setItem: () => {} },
    open,
  });
  vi.stubGlobal("navigator", {
    doNotTrack: "0",
    globalPrivacyControl: false,
    webdriver: false,
    ...(overrides?.share ? { share: overrides.share } : {}),
    ...(overrides?.writeText
      ? { clipboard: { writeText: overrides.writeText } }
      : {}),
  });
  return { open };
}

const sampleEventDetail = {
  event: {
    id: "evt-replay-1",
    name: "Tributo de Ejemplo",
    source: "instagram",
    venue_id: "v-1",
    venue_name: "Bar Cultural Ejemplo",
    venue_neighborhood: "Villa Crespo",
    venue_address:
      "1200 Julián Álvarez, Buenos Aires, Cdad. Autónoma de Buenos Aires, C1414",
    venue_instagram_handle: "barcultural",
    starts_at: "2026-12-31T23:00:00.000Z",
    ends_at: "2027-01-01T01:00:00.000Z",
    is_all_day: false,
    time_tba: false,
    doors_at: null,
    status: "scheduled",
    scope: "in",
    is_free: false,
    price: 16000,
    priceAdvance: false,
    payWhatYouCan: false,
    location_hidden: false,
    location_tba: false,
    link: "https://www.instagram.com/p/demo/",
    ticket_url: null,
    image_url: "https://example.test/flyer.jpg",
    image_width: 1080,
    image_height: 1350,
    event_kind: "music",
    categories: ["music"],
    description_es: "Show de prueba.",
    description_en: "Test show.",
    description_display_es: "Show de prueba.",
    description_display_en: "Test show.",
    organizer_name: null,
    performers: [],
  },
  meta: {
    title: "Tributo de Ejemplo - BA Eventos",
    description: "Show de prueba.",
    imageUrl: "https://example.test/flyer.jpg",
    eventUrl: "https://baeventos.com/events/evt-replay-1",
    jsonLd: {},
  },
  agendaFollowUp: {
    href: "/agenda/barrio/villa-crespo",
    kind: "barrio" as const,
    ended: false,
  },
  relatedAgenda: null,
  background: null,
};

const sampleVenuePageData = {
  lang: "es" as const,
  path: "/lugares/sala-demo",
  canonical: "https://baeventos.com/lugares/sala-demo",
  title: "Sala Demo | BA Eventos",
  heading: "Sala Demo: próximos eventos",
  description: "Próximos eventos en Sala Demo.",
  updated: "Actualizado hoy",
  intro: "Sala Demo en Palermo.",
  day: "2026-12-30",
  info: [
    {
      label: "Instagram",
      value: "@salademo",
      href: "https://www.instagram.com/salademo/",
    },
    {
      label: "Sitio web",
      value: "demo.test",
      href: "https://demo.test/?ref=instagram.com",
    },
  ],
  venueProfile: null,
  sections: [],
  faq: [],
  jsonLd: {},
};

afterEach(() => {
  capture.mockReset();
  vi.unstubAllGlobals();
});

describe("mounted replay UX and analytics interactions", () => {
  it("maps every EVENT_KIND_TOPIC_HREF key to grammatical plural copy in both locales", () => {
    const keys: Record<string, MessageKey> = {
      music: "event_more_kind_music",
      theater: "event_more_kind_theater",
      exhibition: "event_more_kind_exhibition",
      fair: "event_more_kind_fair",
      literature: "event_more_kind_literature",
      film: "event_more_kind_film",
      dance: "event_more_kind_dance",
    };
    for (const kind of Object.keys(EVENT_KIND_TOPIC_HREF) as EventKind[]) {
      const copyKey = keys[kind];
      expect(copyKey).toBeDefined();
      if (!copyKey) continue;
      expect(t("es", copyKey)).toMatch(/^Más /);
      expect(t("en", copyKey)).toMatch(/^More /);
    }
    expect(t("es", "event_more_kind_exhibition")).toBe("Más muestras");
    expect(t("es", "event_more_kind_fair")).toBe("Más ferias");
    expect(t("en", "event_more_kind_exhibition")).toBe("More exhibitions");
    expect(t("en", "event_more_kind_fair")).toBe("More markets");
  });

  it.effect(
    "EventDetailPage opens flyer dialog, toggles 2x zoom, closes via button and Escape, and emits Maps, venue IG, and Share events",
    () =>
      Effect.gen(function* () {
        const writeText = vi.fn(async () => {});
        stubProductionBrowser({ writeText });

        const play = yield* HtmlPlay.make(EventDetailPage, {
          eventId: "evt-replay-1",
          locale: "es",
          user: null,
        });

        // 1. Open flyer dialog, toggle zoom, close with button
        yield* play.click(
          HtmlLocator.role("button", {
            name: "Ampliar el flyer de Tributo de Ejemplo",
          })
        );
        yield* play
          .expect(
            HtmlLocator.role("dialog", { name: "Flyer de Tributo de Ejemplo" })
          )
          .toExist();
        yield* play
          .expect(HtmlLocator.role("button", { name: "Acercar" }))
          .toExist();
        yield* play.expect(Locator.attr("aria-pressed", "false")).toBeAbsent();

        yield* play.click(HtmlLocator.role("button", { name: "Acercar" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Alejar" }))
          .toExist();
        yield* play.expect(Locator.attr("aria-pressed", "true")).toBeAbsent();

        yield* play.click(HtmlLocator.role("button", { name: "Cerrar" }));
        yield* play
          .expect(
            HtmlLocator.role("dialog", { name: "Flyer de Tributo de Ejemplo" })
          )
          .toBeAbsent();

        // 2. Reopen flyer dialog and dismiss with Escape
        yield* play.click(
          HtmlLocator.role("button", {
            name: "Ampliar el flyer de Tributo de Ejemplo",
          })
        );
        yield* play
          .expect(
            HtmlLocator.role("dialog", { name: "Flyer de Tributo de Ejemplo" })
          )
          .toExist();
        yield* play.keydown(
          HtmlLocator.role("dialog", { name: "Flyer de Tributo de Ejemplo" }),
          "Escape"
        );
        yield* play
          .expect(
            HtmlLocator.role("dialog", { name: "Flyer de Tributo de Ejemplo" })
          )
          .toBeAbsent();

        // 3. Maps click + Venue Instagram click + Clipboard Share
        yield* play.click(
          HtmlLocator.role("button", { name: "Abrir en Maps" })
        );
        yield* play.click(
          HtmlLocator.role("link", {
            name: "Instagram de Bar Cultural Ejemplo: @barcultural",
          })
        );
        yield* play.click(HtmlLocator.role("button", { name: "Compartir" }));

        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(capture).toHaveBeenCalledWith("event:link_clicked", {
              event_id: "evt-replay-1",
              link_type: "maps",
              surface: "event_detail",
              locale: "es",
            });
            expect(capture).toHaveBeenCalledWith("event:link_clicked", {
              event_id: "evt-replay-1",
              link_type: "venue_instagram",
              surface: "event_detail",
              locale: "es",
            });
            expect(capture).toHaveBeenCalledWith("event:shared", {
              event_id: "evt-replay-1",
              method: "clipboard",
              surface: "event_detail",
              locale: "es",
            });
          })
        );
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            Router.static({ routes: AppRoute, url: "/events/evt-replay-1" }),
            CatalogFeed.layerTest({
              getEventDetail: () => Effect.succeed(sampleEventDetail as never),
            })
          )
        )
      )
  );

  it.effect(
    "EventDetailPage emits web_share on completed native share and emits nothing on cancelled share or failed clipboard",
    () =>
      Effect.gen(function* () {
        const share = vi.fn(async () => {});
        stubProductionBrowser({ share });

        const play1 = yield* HtmlPlay.make(EventDetailPage, {
          eventId: "evt-replay-1",
          locale: "es",
          user: null,
        });
        yield* play1.click(HtmlLocator.role("button", { name: "Compartir" }));
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(capture).toHaveBeenCalledWith("event:shared", {
              event_id: "evt-replay-1",
              method: "web_share",
              surface: "event_detail",
              locale: "es",
            });
          })
        );

        capture.mockReset();
        stubProductionBrowser({
          share: vi.fn(async () => {
            throw new DOMException("Cancelled", "AbortError");
          }),
        });
        const play2 = yield* HtmlPlay.make(EventDetailPage, {
          eventId: "evt-replay-1",
          locale: "es",
          user: null,
        });
        yield* play2.click(HtmlLocator.role("button", { name: "Compartir" }));
        yield* Effect.promise(() => Promise.resolve());
        expect(capture).not.toHaveBeenCalled();

        capture.mockReset();
        stubProductionBrowser({
          writeText: vi.fn(async () => {
            throw new Error("Clipboard denied");
          }),
        });
        const play3 = yield* HtmlPlay.make(EventDetailPage, {
          eventId: "evt-replay-1",
          locale: "es",
          user: null,
        });
        yield* play3.click(HtmlLocator.role("button", { name: "Compartir" }));
        yield* Effect.promise(() => Promise.resolve());
        expect(capture).not.toHaveBeenCalled();
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            Router.static({ routes: AppRoute, url: "/events/evt-replay-1" }),
            CatalogFeed.layerTest({
              getEventDetail: () => Effect.succeed(sampleEventDetail as never),
            })
          )
        )
      )
  );

  it.effect(
    "NewsletterSignupBox tracks clean submissions without PII, suppresses honeypot submissions, and NewsletterConfirmPage tracks confirmed subscriptions",
    () =>
      Effect.gen(function* () {
        stubProductionBrowser();

        // 1. Clean submission emits newsletter:signup_submitted without email
        const cleanPlay = yield* HtmlPlay.make(NewsletterSignupBox, {
          locale: "es",
          signupPath: "/agenda/gratis",
          signupBarrio: "Palermo",
          variant: "band",
        });
        yield* cleanPlay.type(
          HtmlLocator.role("textbox", { name: /Email/i }),
          "persona@example.com"
        );
        yield* cleanPlay.click(
          HtmlLocator.role("button", { name: "Recibir los planes" })
        );
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(capture).toHaveBeenCalledExactlyOnceWith(
              "newsletter:signup_submitted",
              {
                signup_path: "/agenda/gratis",
                signup_barrio: "Palermo",
                locale: "es",
              }
            );
          })
        );
        expect(JSON.stringify(capture.mock.calls)).not.toContain(
          "persona@example.com"
        );

        // 2. Honeypot submission emits zero events
        capture.mockReset();
        const botPlay = yield* HtmlPlay.make(NewsletterSignupBox, {
          locale: "es",
          signupPath: "/agenda/gratis",
          variant: "band",
        });
        yield* botPlay.type(
          HtmlLocator.role("textbox", { name: /Email/i }),
          "bot@example.com"
        );
        yield* botPlay.type(
          Locator.attr("tabindex", "-1"),
          "https://spam.example"
        );
        yield* botPlay.click(
          HtmlLocator.role("button", { name: "Recibir los planes" })
        );
        yield* Effect.promise(() => Promise.resolve());
        expect(capture).not.toHaveBeenCalled();

        // 3. Double opt-in confirmation emits newsletter:confirmed without token
        capture.mockReset();
        const confirmPlay = yield* HtmlPlay.make(NewsletterConfirmPage, {
          token: "a".repeat(32),
          locale: "es",
        });
        yield* confirmPlay.click(
          HtmlLocator.role("button", { name: "Sí, quiero recibir los planes" })
        );
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(capture).toHaveBeenCalledExactlyOnceWith(
              "newsletter:confirmed",
              { locale: "es" }
            );
          })
        );
        expect(JSON.stringify(capture.mock.calls)).not.toContain(
          "a".repeat(32)
        );
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            CatalogFeed.layerTest({
              subscribeNewsletter: () => Effect.succeed({ ok: true as const }),
              confirmNewsletter: () =>
                Effect.succeed({
                  ok: true as const,
                  locale: "es" as const,
                  prefsToken: "p".repeat(32),
                  preferences: { barrios: [], kinds: [], preferFree: false },
                }),
            })
          )
        )
      )
  );

  it.effect(
    "AgendaPage venue links classify Instagram by hostname and never misclassify query substrings",
    () =>
      Effect.gen(function* () {
        stubProductionBrowser();

        const play = yield* HtmlPlay.make(AgendaPage, {
          kind: "venue",
          slug: "sala-demo",
          fallbackLocale: "es",
        });

        yield* play.click(HtmlLocator.role("link", { name: /@salademo/ }));
        yield* play.click(HtmlLocator.role("link", { name: /demo\.test/ }));

        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(capture.mock.calls).toEqual([
              [
                "event:link_clicked",
                {
                  venue_slug: "sala-demo",
                  link_type: "venue_instagram",
                  surface: "venue_page",
                  locale: "es",
                },
              ],
              [
                "event:link_clicked",
                {
                  venue_slug: "sala-demo",
                  link_type: "venue_website",
                  surface: "venue_page",
                  locale: "es",
                },
              ],
            ]);
          })
        );
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestHost.layer(),
            Router.static({ routes: AppRoute, url: "/lugares/sala-demo" }),
            CatalogFeed.layerTest({
              getDiscoveryAgenda: () =>
                Effect.succeed(sampleVenuePageData as never),
            })
          )
        )
      )
  );

  it.effect(
    "EventCard suppresses purchase prompts for past, canceled, and inactive saved events and formats raw venue names",
    () =>
      Effect.gen(function* () {
        const pastSavedPassline = makeStoryEvent({
          source: "instagram",
          price: 12000,
          is_free: false,
          status: "scheduled",
          starts_at: "2025-11-14T00:00:00Z",
          ends_at: "2025-11-14T03:00:00Z",
          link: "https://www.instagram.com/p/past-saved/",
          ticket_url: "https://www.passline.com/eventos/saved-demo",
          venue_name: "788 Loyola, Buenos Aires, CABA, C1414",
          venue_address: "788 Loyola, Buenos Aires, CABA, C1414",
        });

        const playSavedEs = yield* HtmlPlay.make(EventCard, {
          event: pastSavedPassline,
          source: "saved_page",
          variant: "default",
          locale: "es",
          userId: null,
        });
        yield* playSavedEs
          .expect(HtmlLocator.role("link", { name: "Ver en Passline" }))
          .toExist();
        yield* playSavedEs.expect(Locator.text("Loyola 788")).toExist();
        const savedHtml = yield* ssr(EventCard, {
          event: pastSavedPassline,
          source: "saved_page",
          variant: "default",
          locale: "es",
          userId: null,
        });
        expect(savedHtml.html).toContain("Ver en Passline");
        expect(savedHtml.html).not.toContain("Conseguir entradas");
        expect(savedHtml.html).toContain("Loyola 788");
        expect(savedHtml.html).not.toContain("788 Loyola");

        // Ongoing multi-day saved event (started earlier, ends in the future) keeps its ticket label.
        const ongoingSavedPassline = makeStoryEvent({
          source: "instagram",
          price: 12000,
          is_free: false,
          status: "scheduled",
          starts_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          ends_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
          link: "https://www.instagram.com/p/ongoing-saved/",
          ticket_url: "https://www.passline.com/eventos/ongoing-demo",
        });
        const ongoingSavedHtml = yield* ssr(EventCard, {
          event: ongoingSavedPassline,
          source: "saved_page",
          variant: "default",
          locale: "es",
          userId: null,
        });
        expect(ongoingSavedHtml.html).toContain(
          "Conseguir entradas en Passline"
        );

        const canceledIgEn = makeStoryEvent({
          source: "instagram",
          price: 15000,
          is_free: false,
          status: "canceled",
          link: "https://www.instagram.com/p/canceled-ig/",
          ticket_url: null,
        });
        const playCanceledEn = yield* HtmlPlay.make(EventCard, {
          event: canceledIgEn,
          source: "chat",
          variant: "default",
          locale: "en",
          userId: null,
        });
        yield* playCanceledEn
          .expect(HtmlLocator.role("link", { name: "View on Instagram" }))
          .toExist();
        const canceledHtml = yield* ssr(EventCard, {
          event: canceledIgEn,
          source: "chat",
          variant: "default",
          locale: "en",
          userId: null,
        });
        expect(canceledHtml.html).toContain("View on Instagram");
        expect(canceledHtml.html).not.toContain("Tickets &amp; info");

        // Restored chat recommendations with stale status="scheduled" and an expired
        // occurrenceEnd must suppress purchase prompts in both default and hero variants.
        const expiredRestoredChatIg = makeStoryEvent({
          source: "instagram",
          price: 16000,
          is_free: false,
          status: "scheduled",
          starts_at: "2025-11-14T00:00:00Z",
          ends_at: "2025-11-14T03:00:00Z",
          link: "https://www.instagram.com/p/expired-chat/",
          ticket_url: null,
        });
        for (const variant of ["default", "hero"] as const) {
          const restoredHtml = yield* ssr(EventCard, {
            event: expiredRestoredChatIg,
            source: "chat",
            variant,
            locale: "es",
            userId: null,
          });
          expect(restoredHtml.html).toContain("Ver en Instagram");
          expect(restoredHtml.html).not.toContain("Entradas e info");
        }

        // An active future paid Instagram event in chat still shows the purchase prompt.
        const futureStart = new Date(Date.now() + 7 * 86_400_000).toISOString();
        const futureEnd = new Date(
          Date.now() + 7 * 86_400_000 + 3 * 3600_000
        ).toISOString();
        const activeChatIg = makeStoryEvent({
          source: "instagram",
          price: 16000,
          is_free: false,
          status: "scheduled",
          starts_at: futureStart,
          ends_at: futureEnd,
          link: "https://www.instagram.com/p/active-chat/",
          ticket_url: null,
        });
        const activeHtml = yield* ssr(EventCard, {
          event: activeChatIg,
          source: "chat",
          variant: "default",
          locale: "es",
          userId: null,
        });
        expect(activeHtml.html).toContain("Entradas e info en Instagram");
      }).pipe(Effect.provide(makeStoryLayer()))
  );
});
