// @vitest-environment happy-dom
/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, ssr } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { describe, expect, it, vi } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { BA_TIMEZONE } from "#shared/lib/constants.ts";

import {
  renderChatMessage,
  type UiChatMessage,
} from "../components/chat/ChatMessage.ts";
import { CatalogQueriesLayer } from "../services/CatalogFeed.ts";
import {
  clarificationFixture,
  makeStoryChatMessage,
  makeStoryEvent,
  makeStoryLayer,
} from "./fixtures.ts";

const HostMsg = UiSchema.TaggedEnum({ Selected: { prompt: Schema.String } });

const ChatMessageHost = Html.component({
  name: "ChatMessageStoryHost",
  props: Schema.Struct({
    message: Schema.Unknown,
    locale: Schema.Literals(["es", "en"]),
    isLast: Schema.Boolean,
    suggestionsDisabled: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ lastSelected: Schema.NullOr(Schema.String) }),
  message: HostMsg,
})
  .make({
    init: () => ({ lastSelected: null }),
    update: {
      Selected: ($, { prompt }) => $.evolve({ lastSelected: prompt }),
    },
    view: (h, model) =>
      h.div.children(
        model.lastSelected &&
          h.span
            .attr("data-selected-prompt", model.lastSelected)
            .children(model.lastSelected),
        renderChatMessage(h, {
          message: h.props.message as UiChatMessage,
          locale: h.props.locale,
          userId: null,
          isLast: h.props.isLast,
          suggestionsDisabled: h.props.suggestionsDisabled,
          onSuggestionSelect: (prompt) => HostMsg.Selected({ prompt }),
        })
      ),
  })
  .pipe(Component.provide(CatalogQueriesLayer));

describe("Stories: Chat/ChatMessage", () => {
  it.effect(
    "renders UserMessage, AssistantMarkdown, StreamingText, and EmptyStreamingMessage",
    () =>
      Effect.gen(function* () {
        const userScene = yield* ssr(ChatMessageHost, {
          message: makeStoryChatMessage({
            role: "user",
            content: "¿Qué hay para hacer este fin de semana?",
          }),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));
        expect(userScene.html).toContain(
          "¿Qué hay para hacer este fin de semana?"
        );

        const mdScene = yield* ssr(ChatMessageHost, {
          message: makeStoryChatMessage(),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));
        expect(mdScene.html).toContain("Jazz en vivo");
        expect(mdScene.html).toContain("<li");

        const streaming = yield* ssr(ChatMessageHost, {
          message: makeStoryChatMessage({
            content: "Encontré algunas opciones para vos…",
            isStreaming: true,
          }),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));
        expect(streaming.html).toContain("Encontré algunas opciones para vos…");

        const emptyStreaming = yield* ssr(ChatMessageHost, {
          message: makeStoryChatMessage({ content: "", isStreaming: true }),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));
        expect(emptyStreaming.html).not.toContain("data-message-id");
      })
  );

  it.effect(
    "renders SingleEvent, MultipleEvents, ClarificationQuestions, and historical operation receipts",
    () =>
      Effect.gen(function* () {
        const single = yield* ssr(ChatMessageHost, {
          message: makeStoryChatMessage({
            content: "Estas opciones van con lo que buscás.",
            events: [makeStoryEvent()],
          }),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));
        expect(single.html).toContain("Jazz en San Telmo");

        const multi = yield* ssr(ChatMessageHost, {
          message: makeStoryChatMessage({
            content: "Opciones:",
            events: [
              makeStoryEvent(),
              makeStoryEvent({
                id: "00000000-0000-4000-8000-000000000002",
                name: "Jazz en Palermo",
                venue_name: "Club del Norte",
                venue_neighborhood: "Palermo",
              }),
            ],
          }),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));
        expect(multi.html).toContain("Jazz en San Telmo");
        expect(multi.html).toContain("Jazz en Palermo");

        const clarif = yield* ssr(ChatMessageHost, {
          message: makeStoryChatMessage({
            content: "",
            clarificationQuestions: [clarificationFixture],
          }),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));
        expect(clarif.html).toContain(clarificationFixture.label);

        const receipts = yield* ssr(ChatMessageHost, {
          message: makeStoryChatMessage({
            content: "",
            operations: [
              {
                toolCallId: "op-1",
                toolName: "save_event",
                eventId: "00000000-0000-4000-8000-000000000001",
                outcome: "applied",
                message: "Evento guardado.",
              },
              {
                toolCallId: "op-2",
                toolName: "save_event",
                eventId: "00000000-0000-4000-8000-000000000002",
                outcome: "failed",
                message: "No se pudo guardar el evento.",
              },
            ],
          }),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));
        expect(receipts.html).toContain("Evento guardado.");
        expect(receipts.html).toContain("No se pudo guardar el evento.");
      })
  );

  it.effect(
    "handles interactive ResponseFeedback and suggestion buttons via HtmlPlay",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ChatMessageHost, {
          message: makeStoryChatMessage({
            content: "Probá estos lugares.",
            responseFeedback: {
              responseId: "resp-1",
              responseKind: "recommendations",
              eventsReturned: 1,
            },
            suggestions: [
              {
                id: "s1",
                label: "Más barato",
                prompt: "Opciones más baratas",
                type: "price",
              },
            ],
          }),
          locale: "es",
          isLast: true,
        }).pipe(Effect.provide(makeStoryLayer()));

        yield* play
          .expect(HtmlLocator.role("button", { name: "Más barato" }))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Más barato" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Me sirvió" }))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Me sirvió" }));
        yield* play
          .expect(Locator.attr("data-selected-prompt", "Opciones más baratas"))
          .toExist();
        expect(true).toBe(true);
      })
  );

  it.effect(
    "formats message timestamps in Buenos Aires time regardless of host timezone",
    () =>
      Effect.gen(function* () {
        const spy = vi.spyOn(Date.prototype, "toLocaleTimeString");
        try {
          const scene = yield* ssr(ChatMessageHost, {
            message: makeStoryChatMessage({
              role: "user",
              content: "Hola",
              timestamp: new Date("2026-01-15T20:30:00.000Z"),
            }),
            locale: "es",
            isLast: true,
          }).pipe(Effect.provide(makeStoryLayer()));
          expect(scene.html).toContain("17:30");
          expect(spy).toHaveBeenCalledWith(
            "es",
            expect.objectContaining({ timeZone: BA_TIMEZONE })
          );
        } finally {
          spy.mockRestore();
        }
      })
  );
});
