// @vitest-environment happy-dom
import { Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay, ssr } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import type {
  BarrioIndexPayload,
  DiscoveryAgendaPayload,
  FullEventDetailPayload,
} from "./api/BaEventosApi.ts";
import { App, preloadLazyRoutesForTest } from "./App.ts";
import { FeedbackDialog } from "./components/FeedbackDialog.ts";
import { t } from "./i18n.ts";
import { AppRoute, localeOfRoute } from "./routes.ts";
import { AuthFeed } from "./services/AuthClient.ts";
import { CatalogFeed, SAMPLE_HOME_AGENDA } from "./services/CatalogFeed.ts";
import { ChatBackend } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

const sampleBarrios: BarrioIndexPayload = {
  lang: "es",
  path: "/agenda/barrios",
  canonical: "https://baeventos.com/agenda/barrios",
  title: "Agenda por barrio en Buenos Aires | BA Eventos",
  heading: "Agenda por barrio en Buenos Aires",
  description: "Explorá los 48 barrios de Buenos Aires.",
  updated: "Actualizado hoy",
  intro: "Explorá los barrios de Buenos Aires con agenda cultural activa.",
  barrios: [
    {
      slug: "palermo",
      name: "Palermo",
      href: "/agenda/barrio/palermo",
      englishPage: true,
      weeklyCount: 14,
      todayCount: 3,
      laterCount: 5,
      totalCount: 19,
      venueCount: 8,
      nextDateLabel: "hoy 20:00",
      kinds: ["music", "film"],
      sampleVenues: ["Niceto Club", "MALBA"],
    },
    {
      slug: "san-telmo",
      name: "San Telmo",
      href: "/agenda/barrio/san-telmo",
      englishPage: true,
      weeklyCount: 4,
      todayCount: 1,
      laterCount: 2,
      totalCount: 6,
      venueCount: 3,
      nextDateLabel: "mañana 21:00",
      kinds: ["theater"],
      sampleVenues: ["La Viruta"],
    },
  ],
  featured: [],
  activeWeeklyCount: 2,
  activeUpcomingCount: 2,
  weeklyEventTotal: 18,
};

const sampleDiscovery: DiscoveryAgendaPayload = {
  path: "/en/palermo",
  lang: "en",
  canonical: "https://baeventos.com/en/palermo",
  title: "Things to do in Palermo, Buenos Aires | BA Eventos",
  heading: "Things to do in Palermo",
  description: "Independent culture in Palermo this week.",
  updated: "Updated today",
  intro: "Live music, art galleries, and theater in **Palermo**.",
  day: "2026-12-12",
  info: [
    { label: "Neighborhood", value: "Palermo", href: "/en/neighborhoods" },
  ],
  venueProfile: null,
  sections: [
    {
      heading: "This week",
      cards: SAMPLE_HOME_AGENDA.homeAgenda?.view.events ?? [],
    },
  ],
  faq: [
    {
      question: "Are there free events in Palermo?",
      answer: "Yes, check **MALBA** and neighborhood galleries.",
    },
  ],
  jsonLd: {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Things to do in Palermo",
  },
};

const sampleEventDetail: FullEventDetailPayload = {
  event: {
    id: "evt-malba-1",
    name: "Noche de Museos en MALBA",
    description_display_es:
      "## Lineup\n\n- **Puerta** 20:00\n- Entrada gratuita con inscripción.",
    description_es:
      "## Lineup\n\n- **Puerta** 20:00\n- Entrada gratuita con inscripción.",
    description_summary_es: "Recorrido nocturno por las salas del museo.",
    starts_at: "2026-12-12T20:00:00.000Z",
    ends_at: null,
    doors_at: "2026-12-12T19:30:00.000Z",
    time_tba: false,
    is_all_day: false,
    image_url: "/og-image-2026.jpg",
    image_width: 1200,
    image_height: 630,
    venue_id: "venue-malba",
    venue_name: "MALBA",
    venue_neighborhood: "Palermo",
    venue_address: "Av. Pres. Figueroa Alcorta 3415",
    venue_instagram_handle: "museomalba",
    price: 0,
    is_free: true,
    payWhatYouCan: false,
    priceAdvance: false,
    location_hidden: false,
    location_tba: false,
    categories: ["arts"],
    event_kind: "exhibition",
    link: "https://malba.org.ar/evento",
    ticket_url: null,
  },
  meta: {
    title: "Noche de Museos en MALBA | BA Eventos",
    description: "Recorrido nocturno gratuito en Palermo.",
    imageUrl: "https://baeventos.com/og-image-2026.jpg",
    eventUrl: "https://baeventos.com/events/evt-malba-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "Event",
      name: "Noche de Museos en MALBA",
    },
  },
  agendaFollowUp: {
    href: "/agenda/barrio/palermo",
    kind: "barrio",
    ended: false,
  },
  relatedAgenda: null,
  background: {
    eyebrowKind: "exhibition",
    contextEs: "Muestra especial de arte latinoamericano contemporáneo.",
    contextEn: "Special contemporary Latin American art exhibition.",
    facts: {
      creator: "Colección MALBA",
      genres: ["Arte contemporáneo"],
      genresEn: ["Contemporary art"],
      vibeTags: ["nocturno"],
    },
    previewLinks: {},
    sources: [
      {
        title: "MALBA Oficial",
        domain: "malba.org.ar",
        url: "https://malba.org.ar",
      },
    ],
  },
};

function makeWave5aLayer(
  url: string,
  signedIn = false,
  eventOverrides?: Partial<typeof sampleEventDetail.event>
) {
  let saved = false;
  return Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    TestHost.layer(),
    AuthFeed.layerSample,
    ChatBackend.layerSample,
    GuestChatStore.layerSample,
    PwaController.layerSample,
    TestClock.layer(),
    CatalogFeed.layerTest({
      happeningSoon: Effect.succeed([]),
      getDiscoveryAgenda: Effect.fn("Wave5a.getDiscoveryAgenda")(() =>
        Effect.succeed(sampleDiscovery)
      ),
      getBarrioIndex: Effect.fn("Wave5a.getBarrioIndex")(
        ({ lang }: { readonly lang: "es" | "en" }) =>
          Effect.succeed({ ...sampleBarrios, lang })
      ),
      getAboutPage: Effect.fn("Wave5a.getAboutPage")(
        ({ lang }: { readonly lang: "es" | "en" }) =>
          Effect.succeed({
            path: lang === "en" ? "/en/about" : "/que-es-ba-eventos",
            lang,
            canonical: `https://baeventos.com${lang === "en" ? "/en/about" : "/que-es-ba-eventos"}`,
            title: "BA Eventos",
            heading: lang === "en" ? "About BA Eventos" : "Qué es BA Eventos",
            description: "Agenda cultural de Buenos Aires.",
            updated: "Actualizado",
            blocks: ["Agenda abierta de cultura en Buenos Aires."],
          })
      ),
      getEventDetail: Effect.fn("Wave5a.getEventDetail")(() =>
        Effect.succeed(
          eventOverrides
            ? {
                ...sampleEventDetail,
                event: { ...sampleEventDetail.event, ...eventOverrides },
              }
            : sampleEventDetail
        )
      ),
      getSession: Effect.succeed(
        signedIn
          ? {
              id: "user-1",
              name: "Lucia",
              email: "lucia@baeventos.com",
              image: null,
              locale: "es",
              isAdmin: false,
            }
          : null
      ),
      getLocale: Effect.succeed(url.startsWith("/en") ? "en" : "es"),
      isEventSaved: Effect.fn("Wave5a.isEventSaved")(() =>
        Effect.succeed(saved)
      ),
      setEventSaved: Effect.fn("Wave5a.setEventSaved")(
        ({ saved: next }: { readonly saved: boolean }) =>
          Effect.sync(() => {
            saved = next;
            return saved;
          })
      ),
    })
  );
}

beforeAll(() => preloadLazyRoutesForTest());

describe("Wave 5a: Design System, Bilingual Router, & Public Discovery Pages", () => {
  it("resolves bilingual ES/EN routes and /en/today redirect cleanly", () => {
    const today = AppRoute.resolve("/en/today");
    expect(Option.isSome(today)).toBe(true);
    if (Option.isSome(today)) {
      expect(today.value.redirected).toBe(true);
      expect(AppRoute.print(today.value.route)).toBe("/en/things-to-do-today");
    }

    const palermoEn = AppRoute.resolve("/en/palermo");
    expect(Option.isSome(palermoEn)).toBe(true);
    if (Option.isSome(palermoEn)) {
      expect(localeOfRoute(palermoEn.value.route, "es")).toBe("en");
    }
  });

  it.effect(
    "renders BarrioIndexPage with interactive BarrioMiniMap, filter, and sort toggle",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
        const router = yield* Router.Router;

        yield* play
          .expect(
            HtmlLocator.role("heading", {
              name: "Agenda por barrio en Buenos Aires",
            })
          )
          .toExist();
        yield* play.expect(Locator.text("San Telmo")).toExist();

        yield* play.type(
          HtmlLocator.role("searchbox", { name: "Buscar barrio" }),
          "Palermo"
        );
        yield* play.expect(Locator.text("Palermo")).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "A–Z" }));
        yield* play.click(
          HtmlLocator.role("link", {
            name: /Palermo: 14 eventos esta semana/i,
          })
        );
        expect(router.location().url).toBe("/agenda/barrio/palermo");
      }).pipe(Effect.provide(makeWave5aLayer("/agenda/barrios")))
  );

  it.effect(
    'SSR renders English discovery page with hreflang links, <html lang="en">, and JSON-LD',
    () =>
      Effect.gen(function* () {
        const rendered = yield* ssr(App, Router.props(AppRoute), {
          budget: "300 millis",
        });
        expect(rendered.html).toContain("Things to do in Palermo");
        expect(JSON.stringify(rendered.head.links)).toContain("hreflang");
        expect(rendered.head.jsonLd.length).toBeGreaterThan(0);
        expect(rendered.head.html.lang).toBe("en");
      }).pipe(Effect.provide(makeWave5aLayer("/en/palermo")))
  );

  it.effect(
    "renders EventDetailPage markdown, EventBackgroundCard, and SaveEventButton toggle",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

        yield* play
          .expect(
            HtmlLocator.role("heading", { name: "Noche de Museos en MALBA" })
          )
          .toExist();
        yield* play
          .expect(HtmlLocator.role("heading", { name: "Lineup" }))
          .toExist();
        yield* play.expect(Locator.text("Puerta")).toExist();
        yield* play.expect(Locator.text("Colección MALBA")).toExist();

        yield* play.click(
          HtmlLocator.role("button", { name: t("es", "event_save") })
        );
        yield* play
          .expect(
            HtmlLocator.role("button", {
              name: /Guardado|Quitar de guardados/i,
            })
          )
          .toExist();
        const renderedEvent = yield* ssr(App, Router.props(AppRoute), {
          budget: "300 millis",
        });
        expect(renderedEvent.html).toContain(
          'data-section="event-description"'
        );
        expect(renderedEvent.html).toContain("<h2>Lineup</h2>");
        expect(renderedEvent.html).toContain('data-section="event-background"');
      }).pipe(Effect.provide(makeWave5aLayer("/events/evt-malba-1", true)))
  );

  it.effect(
    "EventDetailPage Ask button pins event into ChatPage without auto-submitting a search query",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
        const router = yield* Router.Router;

        yield* play.click(
          HtmlLocator.role("button", {
            name: t("es", "event_ask_ai_chat_for", {
              name: "Noche de Museos en MALBA",
            }),
          })
        );

        expect(router.location().url).toBe("/chat");
        yield* play
          .expect(Locator.text(t("es", "chat_asking_about")))
          .toExist();
        yield* play.expect(Locator.text("Noche de Museos en MALBA")).toExist();
        yield* play
          .expect(Locator.text(t("es", "chat_pinned_chip_details_label")))
          .toExist();
        yield* play
          .expect(
            Locator.text(
              t("es", "home_happening_soon_prompt", {
                name: "Noche de Museos en MALBA",
              })
            )
          )
          .toBeAbsent();
      }).pipe(Effect.provide(makeWave5aLayer("/events/evt-malba-1")))
  );

  it.effect(
    "EventDetailPage Ask pins formatted venue name for abbreviated raw-address venues",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
        const router = yield* Router.Router;

        yield* play.click(
          HtmlLocator.role("button", {
            name: t("es", "event_ask_ai_chat_for", {
              name: "Ciclo en Loyola",
            }),
          })
        );

        expect(router.location().url).toBe("/chat");
        yield* play.expect(Locator.text("Loyola 788")).toExist();
        yield* play.expect(Locator.text("788 Loyola")).toBeAbsent();
      }).pipe(
        Effect.provide(
          makeWave5aLayer("/events/evt-abbr-loyola", false, {
            id: "evt-abbr-loyola",
            name: "Ciclo en Loyola",
            venue_name: "788 Loyola",
            venue_address: "788 Loyola, Buenos Aires, CABA, C1414",
          })
        )
      )
  );

  it.effect(
    "EventDetailPage Ask preserves English locale and masks hidden venue fields on the pinned card",
    () =>
      Effect.gen(function* () {
        const hiddenEventDetail: FullEventDetailPayload = {
          ...sampleEventDetail,
          event: {
            ...sampleEventDetail.event,
            location_hidden: true,
            venue_name: "Private Loft",
            venue_neighborhood: "Palermo",
          },
        };
        const enHiddenLayer = Layer.mergeAll(
          Router.memory({
            routes: AppRoute,
            url: "/events/evt-malba-1?lang=en",
          }),
          TestHost.layer(),
          AuthFeed.layerSample,
          ChatBackend.layerSample,
          GuestChatStore.layerSample,
          PwaController.layerSample,
          TestClock.layer(),
          CatalogFeed.layerTest({
            happeningSoon: Effect.succeed([]),
            getDiscoveryAgenda: Effect.fn("Wave5a.getDiscoveryAgenda")(() =>
              Effect.succeed(sampleDiscovery)
            ),
            getBarrioIndex: Effect.fn("Wave5a.getBarrioIndex")(() =>
              Effect.succeed(sampleBarrios)
            ),
            getAboutPage: Effect.fn("Wave5a.getAboutPage")(() =>
              Effect.die("unused")
            ),
            getEventDetail: Effect.fn("Wave5a.getEventDetail")(() =>
              Effect.succeed(hiddenEventDetail)
            ),
            getSession: Effect.succeed(null),
            getLocale: Effect.succeed("en"),
            isEventSaved: Effect.fn("Wave5a.isEventSaved")(() =>
              Effect.succeed(false)
            ),
            setEventSaved: Effect.fn("Wave5a.setEventSaved")(({ saved }) =>
              Effect.succeed(saved)
            ),
            reportEventIssue: Effect.fn("Wave5a.reportEventIssue")(
              () => Effect.void
            ),
            submitFeedback: Effect.fn("Wave5a.submitFeedback")(
              () => Effect.void
            ),
            signOut: Effect.void,
            updateLocalePreference: Effect.fn("Wave5a.updateLocalePreference")(
              () => Effect.void
            ),
          })
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          const router = yield* Router.Router;

          yield* play.click(
            HtmlLocator.role("button", {
              name: t("en", "event_ask_ai_chat_for", {
                name: "Noche de Museos en MALBA",
              }),
            })
          );

          expect(router.location().url).toBe("/chat?lang=en");
          yield* play
            .expect(Locator.text(t("en", "chat_asking_about")))
            .toExist();
          yield* play.expect(Locator.text("Private Loft")).toBeAbsent();
          yield* play.expect(Locator.text("Palermo")).toBeAbsent();
        }).pipe(Effect.provide(enHiddenLayer));
      })
  );

  it.effect(
    "renders McpPage endpoint and FeedbackDialog submission cleanly",
    () =>
      Effect.gen(function* () {
        const renderedMcp = yield* ssr(App, Router.props(AppRoute), {
          budget: "300 millis",
        }).pipe(Effect.provide(makeWave5aLayer("/mcp")));
        expect(renderedMcp.html).toContain("https://mcp.baeventos.com/mcp");

        const play = yield* HtmlPlay.make(FeedbackDialog, {
          open: true,
          locale: "es",
        }).pipe(Effect.provide(makeWave5aLayer("/")));
        yield* play.type(
          HtmlLocator.role("textbox", {
            name: t("es", "feedback_label"),
          }),
          "Excelente agenda cultural!"
        );
        yield* play.click(
          HtmlLocator.role("button", { name: t("es", "feedback_send") })
        );
        yield* play.expect(Locator.text(t("es", "feedback_thanks"))).toExist();
      })
  );
});

it("loads Google Fonts non-blocking via preload with noscript fallback in index.html", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
  expect(html).toContain('rel="preload"');
  expect(html).toContain('as="style"');
  expect(html).toContain("data-ba-fonts");
  const withoutNoscript = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
  expect(withoutNoscript).not.toMatch(
    /<link[^>]*rel="stylesheet"[^>]*fonts\.googleapis\.com/i
  );
});
