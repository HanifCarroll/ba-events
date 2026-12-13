// @vitest-environment happy-dom
/* oxlint-disable no-redeclare */
import { HtmlLocator, HtmlPlay, HtmlScene, ssr } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { EventCard } from "../components/chat/EventCard.ts";
import { t } from "../i18n.ts";
import { makeStoryEvent, makeStoryLayer } from "./fixtures.ts";

describe("Stories: Events/EventCard", () => {
  it("renders Default, Hero, LongTitle, MissingArtwork, FreeAdmission, and UnknownDetails", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const event = makeStoryEvent();
          const def = yield* ssr(EventCard, {
            event,
            source: "chat",
            variant: "default",
            locale: "es",
            userId: null,
          }).pipe(Effect.provide(makeStoryLayer()));
          expect(def.html).toContain("Jazz en San Telmo");
          expect(def.html).toContain("Club del Sur");
          expect(def.html).toContain(
            "/events/00000000-0000-4000-8000-000000000001?from=chat"
          );
          expect(def.html).toContain("https://example.com/tickets/jazz");

          const hero = yield* ssr(EventCard, {
            event,
            source: "chat",
            variant: "hero",
            commentary: "Un espacio íntimo para escuchar jazz con amigos.",
            tips: ["Llegá unos minutos antes para elegir una buena mesa."],
            locale: "es",
            userId: null,
          }).pipe(Effect.provide(makeStoryLayer()));
          expect(hero.html).toContain(
            "Un espacio íntimo para escuchar jazz con amigos."
          );
          expect(hero.html).toContain(
            "Llegá unos minutos antes para elegir una buena mesa."
          );

          const missingArt = yield* ssr(EventCard, {
            event: makeStoryEvent({
              image_url: null,
              image_width: null,
              image_height: null,
            }),
            source: "chat",
            variant: "hero",
            locale: "es",
            userId: null,
          }).pipe(Effect.provide(makeStoryLayer()));
          expect(missingArt.html).not.toContain("<img");

          const free = yield* ssr(EventCard, {
            event: makeStoryEvent({ price: 0, is_free: true }),
            source: "chat",
            variant: "default",
            locale: "es",
            userId: null,
          }).pipe(Effect.provide(makeStoryLayer()));
          expect(free.html).toContain(t("es", "event_free"));

          const unknown = yield* ssr(EventCard, {
            event: makeStoryEvent({
              price: null,
              time_tba: true,
              venue_name: null,
              venue_neighborhood: null,
              venue_address: null,
              location_tba: true,
            }),
            source: "saved_page",
            variant: "default",
            locale: "en",
            userId: null,
          }).pipe(Effect.provide(makeStoryLayer({ locale: "en" })));
          expect(unknown.html).toContain(t("en", "event_price_tba"));
          expect(unknown.html).toContain(t("en", "concierge_time_tba"));
          expect(unknown.html).toContain(t("en", "concierge_location_tba"));
          expect(unknown.html).toContain(
            'href="/events/00000000-0000-4000-8000-000000000001"'
          );

          const scene = yield* HtmlScene.make(EventCard, {
            event: makeStoryEvent({
              name: "Jazz en San Telmo: encuentro de músicos y una noche de improvisación",
            }),
            source: "chat",
            variant: "default",
            locale: "es",
            userId: null,
          }).pipe(Effect.provide(makeStoryLayer()));
          scene
            .expect(
              Locator.text(
                "Jazz en San Telmo: encuentro de músicos y una noche de improvisación"
              )
            )
            .toExist();
        })
      )
    ));

  it("renders Guest sign-in link and SignedIn save/unsave toggle via HtmlPlay", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const event = makeStoryEvent();

          const guest = yield* ssr(EventCard, {
            event,
            source: "chat",
            variant: "default",
            locale: "es",
            userId: null,
          }).pipe(Effect.provide(makeStoryLayer({ signedIn: false })));
          expect(guest.html).toContain('href="/login"');

          const changes: Array<boolean> = [];
          yield* Effect.gen(function* () {
            const play = yield* HtmlPlay.make(EventCard, {
              event,
              source: "chat",
              variant: "default",
              locale: "en",
              userId: "story-user-1",
            });
            const saveBtn = HtmlLocator.role("button", {
              name: t("en", "event_save"),
            });
            yield* play.expect(saveBtn).toExist();
            yield* play.click(saveBtn);
            yield* play
              .expect(HtmlLocator.role("button", { name: /^Saved/ }))
              .toExist();
            expect(changes).toEqual([true]);
          }).pipe(
            Effect.provide(
              makeStoryLayer({
                locale: "en",
                signedIn: true,
                initialSaved: false,
                onSavedChange: (next) => {
                  changes.push(next);
                },
              })
            )
          );
        })
      )
    ));

  it("formats single-day, multi-day, all-day, and time-TBA dates without duplicating the day token", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const cases = [
            {
              label: "single-day timed",
              overrides: {
                starts_at: "2026-12-13T17:00:00Z",
                ends_at: null,
                is_all_day: false,
                time_tba: false,
              },
              expected: {
                es: "dom, 13 dic · 14:00",
                en: "Sun, Dec 13 · 2:00 PM",
              },
            },
            {
              label: "single-day timed range",
              overrides: {
                starts_at: "2026-12-13T17:00:00Z",
                ends_at: "2026-12-13T20:00:00Z",
                is_all_day: false,
                time_tba: false,
              },
              expected: {
                es: "dom, 13 dic · 14:00 - 17:00",
                en: "Sun, Dec 13 · 2:00 PM - 5:00 PM",
              },
            },
            {
              label: "multi-day all-day",
              overrides: {
                starts_at: "2026-12-13T03:00:00Z",
                ends_at: "2026-12-15T23:59:00Z",
                is_all_day: true,
                time_tba: false,
              },
              expected: {
                es: "dom, 13 dic – mar, 15 dic",
                en: "Sun, Dec 13 – Tue, Dec 15",
              },
            },
            {
              label: "multi-day timed",
              overrides: {
                starts_at: "2026-12-13T17:00:00Z",
                ends_at: "2026-12-15T22:00:00Z",
                is_all_day: false,
                time_tba: false,
              },
              expected: {
                es: "dom, 13 dic · 14:00 – mar, 15 dic · 19:00",
                en: "Sun, Dec 13 · 2:00 PM – Tue, Dec 15 · 7:00 PM",
              },
            },
            {
              label: "single-day all-day",
              overrides: {
                starts_at: "2026-12-13T03:00:00Z",
                ends_at: null,
                is_all_day: true,
                time_tba: false,
              },
              expected: {
                es: "dom, 13 dic · Todo el día",
                en: "Sun, Dec 13 · All day",
              },
            },
            {
              label: "single-day time TBA",
              overrides: {
                starts_at: "2026-12-13T03:00:00Z",
                ends_at: null,
                is_all_day: false,
                time_tba: true,
              },
              expected: {
                es: "dom, 13 dic · Horario a confirmar",
                en: "Sun, Dec 13 · Time TBA",
              },
            },
          ] as const;

          for (const locale of ["es", "en"] as const) {
            const duplicatePrefix =
              locale === "es"
                ? "dom, 13 dic · dom, 13 dic"
                : "Sun, Dec 13 · Sun, Dec 13";
            for (const source of ["chat", "saved_page"] as const) {
              for (const variant of (source === "chat"
                ? ["default", "hero"]
                : ["default"]) as ReadonlyArray<"default" | "hero">) {
                for (const testCase of cases) {
                  const rendered = yield* ssr(EventCard, {
                    event: makeStoryEvent(testCase.overrides),
                    source,
                    variant,
                    locale,
                    userId: null,
                  }).pipe(Effect.provide(makeStoryLayer({ locale })));
                  const match = rendered.html.match(
                    /class="text-\[#d0ff36\]">([^<]+)</
                  );
                  expect(
                    match?.[1],
                    `${locale} ${source} ${variant} ${testCase.label}`
                  ).toBe(testCase.expected[locale]);
                  expect(rendered.html).not.toContain(duplicatePrefix);
                }
              }
            }
          }
        })
      )
    ));
});
