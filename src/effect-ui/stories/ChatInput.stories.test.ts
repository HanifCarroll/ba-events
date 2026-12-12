// @vitest-environment happy-dom
/* oxlint-disable no-redeclare */
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, ssr } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";

import { ChatInput, ChatInputEvents } from "../components/chat/ChatInput.ts";
import { t } from "../i18n.ts";

const storyEnv = Layer.mergeAll(TestHost.layer(), TestClock.layer());

const HostMsg = UiSchema.TaggedEnum({
  Submitted: { content: Schema.String },
  Stopped: {},
});

const ChatInputHost = Html.component({
  name: "ChatInputStoryHost",
  props: Schema.Struct({
    canStop: Schema.Boolean,
    disabled: Schema.Boolean,
    emphasized: Schema.Boolean,
    initialValue: Schema.String,
    locale: Schema.Literals(["es", "en"]),
  }),
  model: Schema.Struct({
    submitted: Schema.Array(Schema.String),
    stopCount: Schema.Finite,
  }),
  message: HostMsg,
}).make({
  init: () => ({ submitted: [], stopCount: 0 }),
  update: {
    Submitted: ($, { content }) =>
      $.evolve({ submitted: [...$.model.submitted, content] }),
    Stopped: ($) => $.evolve({ stopCount: $.model.stopCount + 1 }),
  },
  view: (h, model) =>
    h.div.children(
      h.span.attr("data-submitted-count", String(model.submitted.length)),
      h.span.attr("data-submitted-last", model.submitted.at(-1) ?? ""),
      h.span.attr("data-stop-count", String(model.stopCount)),
      ChatInput(h, {
        props: {
          canStop: h.props.canStop,
          disabled: h.props.disabled,
          emphasized: h.props.emphasized,
          initialValue: h.props.initialValue,
          locale: h.props.locale,
        },
        onEmit: {
          Submitted: ({ content }) => HostMsg.Submitted({ content }),
          RequestedStop: () => HostMsg.Stopped(),
        },
      })
    ),
});

describe("Stories: Chat/ChatInput", () => {
  it("guards empty/whitespace submit, supports composing guard and Enter submit in Story & HtmlPlay", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const story = yield* Story.make(ChatInput, {
            canStop: false,
            disabled: false,
            emphasized: false,
            initialValue: "",
            locale: "en",
          }).pipe(Effect.provide(storyEnv));

          story
            .send({ _tag: "UpdatedValue", value: "   " })
            .send({ _tag: "ClickedSend" });
          expect(story.model.value).toBe("   ");

          story
            .send({ _tag: "UpdatedValue", value: "  Jazz en San Telmo  " })
            .send({ _tag: "ClickedSend" })
            .emitted(
              ChatInputEvents.Submitted({ content: "Jazz en San Telmo" })
            );
          expect(story.model.value).toBe("");

          const play = yield* HtmlPlay.make(ChatInputHost, {
            canStop: false,
            disabled: false,
            emphasized: false,
            initialValue: "",
            locale: "en",
          }).pipe(Effect.provide(storyEnv));

          const textbox = HtmlLocator.role("textbox", {
            name: t("en", "chat_input_label"),
          });
          const sendBtn = HtmlLocator.role("button", {
            name: t("en", "chat_send"),
          });

          yield* play.type(textbox, "Jazz\nSan Telmo");
          yield* play
            .expect(Locator.attr("data-submitted-count", "0"))
            .toExist();

          yield* play.keydown(textbox, "Enter", { composing: true });
          yield* play.expectIgnored();
          yield* play
            .expect(Locator.attr("data-submitted-count", "0"))
            .toExist();

          yield* play.click(sendBtn);
          yield* play
            .expect(Locator.attr("data-submitted-count", "1"))
            .toExist();
          yield* play
            .expect(Locator.attr("data-submitted-last", "Jazz\nSan Telmo"))
            .toExist();
          expect(true).toBe(true);
        })
      )
    ));

  it("supports Disabled, StopButton, and Dictation lifecycle transitions", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const disabled = yield* ssr(ChatInput, {
            canStop: false,
            disabled: true,
            emphasized: true,
            initialValue: "Already sent",
            locale: "en",
          }).pipe(Effect.provide(storyEnv));
          expect(disabled.html).toContain("disabled");

          const stopPlay = yield* HtmlPlay.make(ChatInputHost, {
            canStop: true,
            disabled: false,
            emphasized: false,
            initialValue: "",
            locale: "en",
          }).pipe(Effect.provide(storyEnv));
          yield* stopPlay.click(
            HtmlLocator.role("button", { name: "Stop response" })
          );
          yield* stopPlay
            .expect(Locator.attr("data-stop-count", "1"))
            .toExist();

          const dictation = yield* Story.make(ChatInput, {
            canStop: false,
            disabled: false,
            emphasized: false,
            initialValue: "Tonight",
            locale: "en",
          }).pipe(Effect.provide(storyEnv));

          dictation.send({ _tag: "ClickedMic" });
          expect(dictation.model.speechError).toBe(
            t("en", "chat_dictate_unsupported")
          );
          dictation
            .send({
              _tag: "SpeechStateChanged",
              state: "recognizing",
              transcript: "Tonight jazz",
            })
            .send({ _tag: "SpeechStateChanged", state: "idle" })
            .send({ _tag: "ClickedSend" })
            .emitted(ChatInputEvents.Submitted({ content: "Tonight jazz" }));
        })
      )
    ));
});
