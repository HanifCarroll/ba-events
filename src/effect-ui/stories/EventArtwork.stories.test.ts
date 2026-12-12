// @vitest-environment happy-dom
/* oxlint-disable no-redeclare */
import { HtmlPlay, HtmlScene, ssr } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";

import { EventArtwork } from "../components/EventArtwork.ts";

const storyEnv = Layer.mergeAll(TestHost.layer(), TestClock.layer());

describe("Stories: Events/EventArtwork", () => {
  it("renders Portrait, Landscape, Square, and MissingDimensions with contain fit and aspect ratio", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const cases = [
            {
              name: "Portrait",
              imageUrl: "/fixtures/poster-portrait.svg",
              imageWidth: 480,
              imageHeight: 720,
              expectedRatio: "480 / 720",
            },
            {
              name: "Landscape",
              imageUrl: "/fixtures/poster-landscape.svg",
              imageWidth: 960,
              imageHeight: 480,
              expectedRatio: "960 / 480",
            },
            {
              name: "Square",
              imageUrl: "/fixtures/poster-square.svg",
              imageWidth: 480,
              imageHeight: 480,
              expectedRatio: "480 / 480",
            },
            {
              name: "MissingDimensions",
              imageUrl: "/fixtures/poster-portrait.svg",
              imageWidth: null,
              imageHeight: null,
              expectedRatio: null,
            },
          ] as const;

          for (const entry of cases) {
            const rendered = yield* ssr(EventArtwork, {
              imageUrl: entry.imageUrl,
              imageWidth: entry.imageWidth,
              imageHeight: entry.imageHeight,
              alt: "Jazz — San Telmo",
              loading: "eager",
              className: "w-full max-w-sm",
            }).pipe(Effect.provide(storyEnv));

            expect(rendered.html, entry.name).toContain(
              'alt="Jazz — San Telmo"'
            );
            expect(rendered.html, entry.name).toContain("object-contain");
            if (entry.expectedRatio) {
              expect(rendered.html, entry.name).toContain(entry.expectedRatio);
            }
          }
        })
      )
    ));

  it("renders ExplicitContainerRatio and CroppedFlyer with 4/5 cover dimensions", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const explicit = yield* ssr(EventArtwork, {
            imageUrl: "/fixtures/poster-portrait.svg",
            imageWidth: 480,
            imageHeight: 720,
            aspectRatio: "1 / 1",
          }).pipe(Effect.provide(storyEnv));
          expect(explicit.html).toContain("1 / 1");

          const cropped = yield* ssr(EventArtwork, {
            imageUrl: "/fixtures/poster-landscape.svg",
            imageWidth: null,
            imageHeight: null,
            crop: true,
          }).pipe(Effect.provide(storyEnv));
          expect(cropped.html).toContain("object-cover");
          expect(cropped.html).toContain("aspect-ratio:4 / 5");

          const blurFill = yield* ssr(EventArtwork, {
            eventId: "evt-blur-1",
            imageUrl: "https://imagenes.passline.com/eventos/test.jpg",
            imageWidth: 480,
            imageHeight: 720,
            sizes: "(min-width: 1280px) 464px, calc(100vw - 32px)",
            blurFill: true,
            loading: "eager",
            fetchpriority: "high",
            alt: "Featured flyer",
          }).pipe(Effect.provide(storyEnv));
          expect(blurFill.html).toContain('sizes="160px"');
          expect(blurFill.html).toContain('loading="lazy"');
          expect(blurFill.html).toContain('fetchpriority="low"');
        })
      )
    ));

  it("renders SmallOriginal data URI and falls back on responsive image error", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const dataUri = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#244143"/></svg>')}`;
          const dataScene = yield* ssr(EventArtwork, {
            imageUrl: dataUri,
            imageWidth: 100,
            imageHeight: 100,
            alt: "Small flyer",
          }).pipe(Effect.provide(storyEnv));
          expect(dataScene.html).toContain('width="100"');
          expect(dataScene.html).toContain('height="100"');

          const fallbackUrl = "https://cdn.example.com/posters/flyer.jpg";
          const play = yield* HtmlPlay.make(EventArtwork, {
            eventId: "evt-responsive-1",
            imageUrl: fallbackUrl,
            imageWidth: 480,
            imageHeight: 720,
            alt: "Small flyer",
          }).pipe(Effect.provide(storyEnv));

          const imgLoc = Locator.attr("alt", "Small flyer");
          yield* play.expect(imgLoc).toExist();
          yield* play.fire(imgLoc, "error");
          yield* play.expect(Locator.tag("source")).toBeAbsent();
          yield* play.expect(imgLoc).toExist();

          const scene = yield* HtmlScene.make(EventArtwork, {
            imageUrl: "/fixtures/poster-portrait.svg",
            imageWidth: 480,
            imageHeight: 720,
            alt: "Jazz — San Telmo",
          }).pipe(Effect.provide(storyEnv));
          scene.expect(Locator.attr("alt", "Jazz — San Telmo")).toExist();
        })
      )
    ));
});
