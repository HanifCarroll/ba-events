// @vitest-environment happy-dom
/* oxlint-disable no-redeclare, effecttsgo/experimental-api-usage */
import { Router } from "@effect/ui";
import { ssr } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { load } from "cheerio";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { beforeAll, describe, expect, it } from "vitest";

import { agendaEvent } from "../../../../tests/support/home-agenda.ts";
import { App, preloadLazyRoutesForTest } from "../../../effect-ui/App.ts";
import { AppRoute } from "../../../effect-ui/routes.ts";
import { AuthFeed } from "../../../effect-ui/services/AuthClient.ts";
import {
  CatalogFeed,
  SAMPLE_HOME_AGENDA,
} from "../../../effect-ui/services/CatalogFeed.ts";
import { ChatBackend } from "../../../effect-ui/services/ChatRuntime.ts";
import { GuestChatStore } from "../../../effect-ui/services/GuestChatStore.ts";
import { PwaController } from "../../../effect-ui/services/PwaInstall.ts";
import {
  homeWindow,
  pageHomeView,
  parseHomeFilter,
  selectHomeView,
  type HomeAgendaEvent,
} from "./home-feed.ts";

const asOf = Date.parse("2026-11-19T14:00:00Z");
const window = homeWindow(new Date(asOf));
const events = Array.from({ length: 4 }, (_, index) =>
  agendaEvent(
    `00000000-0000-4000-8000-00000000000${index}`,
    index < 3 ? "2026-11-19T18:00:00.000Z" : "2026-11-20T18:00:00.000Z",
    {
      name: index === 0 ? "Jam sintética" : `Evento sintético ${index}`,
      image_url: `https://imagenes.passline.com/eventos/${index}.jpg`,
      price: 5000,
      is_free: index === 1,
      payWhatYouCan: index === 1,
      sourceUrl: index === 0 ? "https://www.instagram.com/p/synthetic/" : null,
    }
  )
);

async function renderAgenda(
  href: string,
  occurrences: HomeAgendaEvent[] | null = events,
  locale: "es" | "en" = "es"
) {
  const url = new URL(href, "https://example.test");
  if (locale === "en" && !url.searchParams.has("lang")) {
    url.searchParams.set("lang", "en");
  }
  const filter = parseHomeFilter(url.searchParams.get("f"));
  const fullView = occurrences
    ? selectHomeView({ window, events: occurrences, asOf }, filter)
    : { events: [], empty: "feed" as const };
  const paged = pageHomeView(fullView, url.searchParams.get("n"));
  const layer = Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: url.pathname + url.search }),
    TestHost.layer(),
    AuthFeed.layerSample,
    ChatBackend.layerSample,
    GuestChatStore.layerSample,
    PwaController.layerSample,
    TestClock.layer(),
    Layer.succeed(
      CatalogFeed,
      CatalogFeed.of({
        happeningSoon: Effect.succeed([]),
        getHomeAgenda: () =>
          Effect.succeed({
            ...SAMPLE_HOME_AGENDA,
            homeAgenda: {
              ...SAMPLE_HOME_AGENDA.homeAgenda!,
              view: {
                events: paged.events.map((e) => ({
                  id: e.id,
                  name: e.name,
                  starts_at: e.starts_at,
                  ends_at: e.ends_at ?? null,
                  doors_at: e.doors_at ?? null,
                  time_tba: e.time_tba,
                  is_all_day: e.is_all_day,
                  image_url: e.image_url,
                  image_width: e.image_width ?? null,
                  image_height: e.image_height ?? null,
                  venue_id: e.venue_id ?? null,
                  venue_name: e.venue_name,
                  venue_neighborhood: e.venue_neighborhood,
                  price: e.price,
                  is_free: e.is_free,
                  location_hidden: e.location_hidden,
                  location_tba: e.location_tba ?? false,
                  event_kind: e.event_kind ?? null,
                  music: e.music ?? false,
                  payWhatYouCan: e.payWhatYouCan,
                  ...(e.priceAdvance !== undefined
                    ? { priceAdvance: e.priceAdvance }
                    : {}),
                  sourceUrl: e.sourceUrl,
                  ...(e.slotStarts ? { slotStarts: e.slotStarts } : {}),
                })),
                empty: paged.empty,
                total: paged.total,
              },
              day: window.day,
              filter: filter ?? null,
            },
          }),
        getDiscoveryAgenda: () => Effect.die("unused"),
        getBarrioIndex: () => Effect.die("unused"),
        getVenueIndex: () => Effect.die("unused"),
        getAboutPage: () => Effect.die("unused"),
        getEventDetail: () => Effect.die("unused"),
        getSession: Effect.succeed(null),
        getLocale: Effect.succeed(locale),
        isEventSaved: () => Effect.succeed(false),
        setEventSaved: () => Effect.succeed(true),
        reportEventIssue: () => Effect.void,
        submitFeedback: () => Effect.void,
        signOut: Effect.void,
        updateLocalePreference: () => Effect.void,
      })
    )
  );
  const rendered = await Effect.runPromise(
    Effect.scoped(
      ssr(App, Router.props(AppRoute), { budget: "1000 millis" }).pipe(
        Effect.provide(layer)
      )
    )
  );
  return rendered.html;
}

beforeAll(() => preloadLazyRoutesForTest());

describe("homepage server-rendered agenda", () => {
  it("puts responsive artwork, titles, and event links in HTML before hydration", async () => {
    const body = await renderAgenda("/");
    expect(body.match(/<source /g)).toHaveLength(8);
    expect(body).toContain("(width &lt; 768px) 96px");
    expect(body).toContain("opacity-55 blur-xl saturate-125");
    expect(body).toContain("/api/event-artwork/");
    expect(body).toContain(`href="/events/${events[0].id}"`);
    expect(body).toContain('href="https://www.instagram.com/p/synthetic/"');
    expect(body).toContain('alt="Jam sintética"');
    expect(body).toMatch(
      /Sala sintética · <a[^>]+href="\/agenda\/barrio\/almagro"[^>]*>Almagro<\/a>.*\$5\.000 ARS/s
    );
    expect(
      body.match(/<img\b[^>]*alt="[^"]+"[^>]*loading="eager"/g)
    ).toHaveLength(4);
    expect(
      body.match(/<img\b[^>]*alt="[^"]+"[^>]*fetchpriority="high"/g)
    ).toHaveLength(1);
    const firstImage = body.match(/<img\b[^>]*alt="Jam sintética"[^>]*>/)?.[0];
    expect(firstImage).toContain('fetchpriority="high"');
  });

  it.each([
    [
      "es" as const,
      "Ver post",
      "Ver post de Jam sintética",
      "Ver evento",
      "Ver evento: Evento sintético 1",
      "Preguntar",
      "Preguntar sobre Jam sintética",
    ],
    [
      "en" as const,
      "View post",
      "View post for Jam sintética",
      "View event",
      "View event: Evento sintético 1",
      "Ask",
      "Ask about Jam sintética",
    ],
  ])(
    "renders visible, event-specific source and ask actions in %s",
    async (locale, post, postName, external, externalName, ask, askName) => {
      const sourceUrl = "https://lu.ma/synthetic";
      const body = await renderAgenda(
        "/",
        [events[0], { ...events[1], sourceUrl }],
        locale
      );
      expect(body).toContain(`aria-label="${postName}"`);
      expect(body).toContain(post);
      expect(body).toContain(`aria-label="${externalName}"`);
      expect(body).toContain(external);
      expect(body).toContain(`aria-label="${askName}"`);
      expect(body).toContain(ask);
    }
  );

  it("renders selected and empty filter URLs, and links to other views", async () => {
    const today = await renderAgenda("/?f=hoy");
    expect(today).toContain('href="/?f=finde"');
    expect(today).toContain('href="/?f=teatro"');
    expect(today).toContain("Evento sintético 2");
    expect(today).not.toContain("Evento sintético 3");
    const free = await renderAgenda("/?f=gratis");
    expect(free).not.toContain("<article");
    const failed = await renderAgenda("/", null);
    expect(failed).not.toContain("<article");
  });

  it.each([
    ["es" as const, "Teatro"],
    ["en" as const, "Theater"],
  ])(
    "renders a quiet localized event_kind chip paired with the date/time row in %s",
    async (locale, expectedLabel) => {
      const play = agendaEvent("ruth", "2026-11-19T20:00:00.000Z", {
        name: "Ruth",
        event_kind: "theater",
      });
      const body = await renderAgenda("/", [play], locale);
      const $ = load(body);
      const card = $('[data-section="event-card"]').first();
      expect(card.find('[data-event-kind="theater"]').text().trim()).toBe(
        expectedLabel
      );
    }
  );
});
