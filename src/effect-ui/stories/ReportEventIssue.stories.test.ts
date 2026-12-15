// @vitest-environment happy-dom
/* oxlint-disable no-redeclare */
import { Component } from "@effect/ui";
import { HtmlPlay, ssr } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";

import { ReportEventIssueNoDeps } from "../components/ReportEventIssue.ts";
import {
  CatalogFeed,
  ReportEventIssueCommand,
  SAMPLE_HOME_AGENDA,
} from "../services/CatalogFeed.ts";

describe("Stories: Events/ReportEventIssue", () => {
  it("renders collapsed trigger in ES and EN, expands, and submits a report", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const submitted: Array<Record<string, unknown>> = [];
          const feedLayer = Layer.succeed(
            CatalogFeed,
            CatalogFeed.of({
              happeningSoon: Effect.succeed([]),
              getHomeAgenda: () => Effect.succeed(SAMPLE_HOME_AGENDA),
              getDiscoveryAgenda: () => Effect.die("unused"),
              getBarrioIndex: () => Effect.die("unused"),
              getVenueIndex: () => Effect.die("unused"),
              getAboutPage: () => Effect.die("unused"),
              getEventDetail: () => Effect.die("unused"),
              getSession: Effect.succeed(null),
              getLocale: Effect.succeed("es"),
              isEventSaved: () => Effect.succeed(false),
              setEventSaved: () => Effect.succeed(false),
              reportEventIssue: (args) =>
                Effect.sync(() => {
                  submitted.push(args);
                }),
              submitFeedback: () => Effect.void,
              signOut: Effect.void,
              updateLocalePreference: () => Effect.void,
            })
          );
          const StoryComponent = ReportEventIssueNoDeps.pipe(
            Component.provide(ReportEventIssueCommand.layer)
          );
          const env = Layer.mergeAll(
            TestHost.layer(),
            TestClock.layer(),
            feedLayer
          );

          const ssrEn = yield* ssr(StoryComponent, {
            eventId: "evt-1",
            locale: "en",
          }).pipe(Effect.provide(env));
          expect(ssrEn.html).toContain("Report a change or cancellation");

          const play = yield* HtmlPlay.make(StoryComponent, {
            eventId: "evt-1",
            locale: "es",
          }).pipe(Effect.provide(env));

          yield* play
            .expect(Locator.text("Reportar un cambio o cancelación"))
            .toExist();
          yield* play.click(Locator.text("Reportar un cambio o cancelación"));
          yield* play
            .expect(Locator.text("¿Qué cambió en este evento?"))
            .toExist();
          yield* play.click(Locator.text("Entradas agotadas"));
          yield* play.type(
            Locator.attr(
              "placeholder",
              "Contanos brevemente qué cambió (opcional)"
            ),
            "Se agotaron hoy"
          );
          yield* play.click(Locator.text("Enviar reporte"));
          yield* play
            .expect(Locator.text("Gracias, vamos a revisar este evento."))
            .toExist();

          expect(submitted).toEqual([
            {
              eventId: "evt-1",
              issueType: "sold_out",
              note: "Se agotaron hoy",
              locale: "es",
            },
          ]);
        })
      )
    ));
});
