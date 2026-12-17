// @vitest-environment happy-dom
/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Component } from "@effect/ui";
import { HtmlPlay, ssr } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";

import { ReportEventIssueNoDeps } from "../components/ReportEventIssue.ts";
import {
  CatalogFeed,
  ReportEventIssueCommand,
} from "../services/CatalogFeed.ts";

describe("Stories: Events/ReportEventIssue", () => {
  it.effect(
    "renders collapsed trigger in ES and EN, expands, and submits a report",
    () =>
      Effect.gen(function* () {
        const submitted: Array<Record<string, unknown>> = [];
        const feedLayer = CatalogFeed.layerTest({
          happeningSoon: Effect.succeed([]),
          reportEventIssue: Effect.fn("Story.reportEventIssue")(
            (args: Record<string, unknown>) =>
              Effect.sync(() => {
                submitted.push(args);
              })
          ),
        });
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
  );
});
