/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import { t, type AppLocale } from "../../i18n.ts";
import { IconMic, IconSend, IconSquare } from "../Icons.ts";

export const ChatInputProps = Schema.Struct({
  canStop: Schema.Boolean,
  disabled: Schema.Boolean,
  emphasized: Schema.Boolean,
  initialValue: Schema.String,
  placeholder: Schema.optional(Schema.String),
  locale: Schema.Literals(["es", "en"]),
});

export const ChatInputEvents = UiSchema.TaggedEnum({
  Submitted: { content: Schema.String },
  RequestedStop: {},
});

const SpeechStateSchema = Schema.Literals([
  "uninitialized",
  "unsupported",
  "idle",
  "preparing",
  "recognizing",
]);

const ChatInputMessage = UiSchema.TaggedEnum({
  SyncedProps: { props: ChatInputProps },
  UpdatedValue: { value: Schema.String },
  Focused: { focused: Schema.Boolean },
  ClickedSend: {},
  ClickedStop: {},
  ClickedMic: {},
  SpeechStateChanged: {
    state: SpeechStateSchema,
    transcript: Schema.optional(Schema.String),
    error: Schema.optional(
      Schema.Literals(["permission", "language-pack", "other"])
    ),
  },
  MountAck: {},
});

interface SpeechRecognitionAlternativeLike {
  readonly transcript?: string;
}
interface SpeechRecognitionResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}
interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { readonly error?: string }) => void) | null;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

const getSpeechRecognitionCtor = (): SpeechRecognitionCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    readonly SpeechRecognition?: SpeechRecognitionCtor;
    readonly webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

// Refocus on desktop/fine-pointer devices only so mobile keyboards do not
// pop back up and cover event cards right after a reply finishes.
const DesktopAutoFocusMount = Mount.make(
  "ba-events/ChatInputAutoFocus",
  { args: { enabled: Schema.Boolean } },
  (node: HTMLTextAreaElement, args, changes) =>
    Effect.gen(function* () {
      const maybeFocus = (enabled: boolean) => {
        if (
          enabled &&
          typeof window !== "undefined" &&
          window.matchMedia("(hover: hover) and (pointer: fine)").matches
        ) {
          node.focus();
        }
      };
      maybeFocus(args.enabled);
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => maybeFocus(next.enabled))
      ).pipe(Effect.forkScoped);
    })
);

const SpeechControllerMount = Mount.makeStream(
  "ba-events/ChatInputSpeech",
  {
    args: {
      active: Schema.Boolean,
      locale: Schema.Literals(["es", "en"]),
      baseText: Schema.String,
    },
  },
  (_node: HTMLElement, args, changes) =>
    Stream.callback<{
      readonly state: typeof SpeechStateSchema.Type;
      readonly transcript?: string;
      readonly error?: "permission" | "language-pack" | "other";
    }>((queue) =>
      Effect.gen(function* () {
        const Ctor = getSpeechRecognitionCtor();
        if (!Ctor) {
          Queue.offerUnsafe(queue, { state: "unsupported" });
          return;
        }
        Queue.offerUnsafe(queue, { state: "idle" });

        let recognition: SpeechRecognitionInstanceLike | null = null;
        let currentBaseText = args.baseText;

        const stopRecognition = () => {
          if (recognition) {
            try {
              recognition.abort();
            } catch {
              /* ignore */
            }
            recognition = null;
          }
        };

        const startRecognition = (locale: "es" | "en") => {
          stopRecognition();
          const instance = new Ctor();
          instance.lang = locale === "es" ? "es-AR" : "en-US";
          instance.continuous = true;
          instance.interimResults = true;
          recognition = instance;
          Queue.offerUnsafe(queue, { state: "preparing" });

          instance.onstart = () => {
            Queue.offerUnsafe(queue, { state: "recognizing" });
          };
          instance.onresult = (ev) => {
            let transcript = "";
            for (const result of Array.from(ev.results)) {
              transcript += result[0]?.transcript ?? "";
            }
            const prefix = currentBaseText.trim();
            const combined = prefix
              ? `${prefix} ${transcript.trimStart()}`
              : transcript.trimStart();
            Queue.offerUnsafe(queue, {
              state: "recognizing",
              transcript: combined,
            });
          };
          instance.onerror = (ev) => {
            const errType =
              ev.error === "not-allowed" || ev.error === "service-not-allowed"
                ? ("permission" as const)
                : ev.error === "language-not-supported"
                  ? ("language-pack" as const)
                  : ("other" as const);
            stopRecognition();
            Queue.offerUnsafe(queue, { state: "idle", error: errType });
          };
          instance.onend = () => {
            recognition = null;
            Queue.offerUnsafe(queue, { state: "idle" });
          };
          try {
            instance.start();
          } catch {
            stopRecognition();
            Queue.offerUnsafe(queue, { state: "idle", error: "other" });
          }
        };

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (!next.active) {
              currentBaseText = next.baseText;
              if (recognition) stopRecognition();
            } else if (!recognition) {
              startRecognition(next.locale);
            }
          })
        ).pipe(Effect.forkScoped);

        yield* Effect.addFinalizer(() => Effect.sync(stopRecognition));
      })
    )
);

export const ChatInput = Html.component({
  name: "ChatInput",
  props: ChatInputProps,
  model: Schema.Struct({
    value: Schema.String,
    isFocused: Schema.Boolean,
    speechState: SpeechStateSchema,
    dictating: Schema.Boolean,
    speechError: Schema.NullOr(Schema.String),
  }),
  message: ChatInputMessage,
  events: ChatInputEvents,
}).make({
  init: ({ props }) => ({
    value: props.initialValue,
    isFocused: false,
    speechState: "uninitialized" as const,
    dictating: false,
    speechError: null,
  }),

  update: {
    SyncedProps: ($) => $.model,
    UpdatedValue: ($, { value }) => $.evolve({ value }),
    Focused: ($, { focused }) => $.evolve({ isFocused: focused }),
    ClickedSend: ($) => {
      const trimmed = $.model.value.trim();
      if (!trimmed || $.props.disabled) return $.model;
      return $.evolve({ value: "", dictating: false, speechError: null }).emit(
        ChatInputEvents.Submitted({ content: trimmed })
      );
    },
    ClickedStop: ($) => $.emit(ChatInputEvents.RequestedStop()),
    ClickedMic: ($) => {
      if ($.props.disabled) return $.model;
      if (
        $.model.speechState === "uninitialized" ||
        $.model.speechState === "unsupported"
      ) {
        return $.evolve({
          speechError: t($.props.locale, "chat_dictate_unsupported"),
        });
      }
      return $.evolve({
        dictating: !$.model.dictating,
        speechError: null,
      });
    },
    SpeechStateChanged: ($, { state, transcript, error }) => {
      const nextError =
        error === "permission"
          ? t($.props.locale, "chat_dictate_permission")
          : error === "language-pack"
            ? t($.props.locale, "chat_dictate_install_error")
            : $.model.speechError;
      return $.evolve({
        speechState: state,
        ...(transcript !== undefined ? { value: transcript } : {}),
        ...(state === "idle" ? { dictating: false } : {}),
        speechError: nextError,
      });
    },
    MountAck: ($) => $.model,
  },

  view: (h, model) => {
    const props = h.props;
    const locale: AppLocale = props.locale;
    const canSubmit = model.value.trim().length > 0 && !props.disabled;
    const isSupported =
      model.speechState !== "uninitialized" &&
      model.speechState !== "unsupported";
    const dictating = !props.disabled && model.dictating;
    const isListening =
      !props.disabled &&
      (model.speechState === "recognizing" ||
        model.speechState === "preparing");

    return h.div
      .class("relative")
      .onMount(
        SpeechControllerMount({
          active: dictating,
          locale,
          baseText: model.value,
        }).pipe(
          Mount.map((ev) =>
            ChatInputMessage.SpeechStateChanged({
              state: ev.state,
              ...(ev.transcript !== undefined
                ? { transcript: ev.transcript }
                : {}),
              ...(ev.error !== undefined ? { error: ev.error } : {}),
            })
          )
        )
      )
      .children(
        // No <form> wrapper - prevents Chrome autofill bar on mobile
        h.div
          .class("relative bg-background px-4 pt-2 pb-4 sm:px-8 sm:pb-5")
          .children(
            h.div.class("mx-auto max-w-[860px]").children(
              props.emphasized &&
                h.p
                  .class("mb-1.5 px-1 text-sm font-medium text-foreground")
                  .children(t(locale, "home_composer_label")),
              h.div
                .class(
                  `relative flex items-end gap-2 rounded-2xl bg-field p-1.5 text-field-foreground outline-offset-3 ${
                    model.isFocused ? "outline-2 outline-ring" : ""
                  } ${props.disabled ? "opacity-60" : ""}`
                )
                .children(
                  h.div
                    .attr("data-replicated-value", model.value)
                    .class(
                      "grid min-h-[46px] flex-1 after:invisible after:col-start-1 after:col-end-2 after:row-start-1 after:row-end-2 after:border after:border-transparent after:px-4 after:py-3 after:font-[inherit] after:text-base after:leading-normal after:whitespace-pre-wrap after:content-[attr(data-replicated-value)__] after:sm:text-sm"
                    )
                    .children(
                      h.textarea
                        .attrs({
                          rows: "1",
                          autocomplete: "off",
                          autocapitalize: "sentences",
                          spellcheck: "true",
                          autocorrect: "on",
                          "data-form-type": "other",
                          "data-lpignore": "true",
                          "data-1p-ignore": "true",
                          "aria-autocomplete": "none",
                          "aria-label": t(locale, "chat_input_label"),
                          placeholder:
                            props.placeholder ?? t(locale, "chat_placeholder"),
                        })
                        .attr("disabled", props.disabled ? "" : undefined)
                        .prop("value", model.value)
                        .class(
                          "col-start-1 col-end-2 row-start-1 row-end-2 max-h-[200px] min-h-[46px] w-full resize-none overflow-y-auto bg-transparent px-4 py-3 text-base leading-normal text-field-foreground placeholder:text-field-foreground/50 focus:outline-none sm:text-sm"
                        )
                        .onMount(
                          DesktopAutoFocusMount({
                            enabled: !props.disabled,
                          }).pipe(Mount.map(() => ChatInputMessage.MountAck()))
                        )
                        .on("input", (e: { readonly value: string }) =>
                          ChatInputMessage.UpdatedValue({ value: e.value })
                        )
                        .on(
                          "focus",
                          ChatInputMessage.Focused({ focused: true })
                        )
                        .on(
                          "blur",
                          ChatInputMessage.Focused({ focused: false })
                        )
                        .on(
                          "keydown",
                          (e) =>
                            e.key === "Enter" && !e.shift && !e.composing
                              ? ChatInputMessage.ClickedSend()
                              : undefined,
                          { preventDefault: true }
                        )
                    ),
                  isSupported &&
                    h.button
                      .attrs({
                        type: "button",
                        "aria-label": isListening
                          ? t(locale, "chat_stop_dictating")
                          : t(locale, "chat_dictate"),
                        "aria-pressed": isListening ? "true" : "false",
                      })
                      .attr("disabled", props.disabled ? "" : undefined)
                      .class(
                        `inline-flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                          isListening
                            ? "bg-destructive/15 text-destructive hover:bg-destructive/25"
                            : "text-field-foreground/70 hover:bg-field-foreground/10 hover:text-field-foreground"
                        }`
                      )
                      .on("click", ChatInputMessage.ClickedMic())
                      .children(IconMic(h, "size-4")),
                  props.canStop
                    ? h.button
                        .attrs({
                          type: "button",
                          "aria-label": t(locale, "chat_stop_response"),
                        })
                        .class(
                          "inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive text-destructive-foreground transition-colors hover:bg-destructive/90"
                        )
                        .on("click", ChatInputMessage.ClickedStop())
                        .children(IconSquare(h, "size-4"))
                    : h.button
                        .attrs({
                          type: "button",
                          "aria-label": t(locale, "chat_send"),
                        })
                        .attr("disabled", canSubmit ? undefined : "")
                        .class(
                          "inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-foreground text-primary transition-colors hover:bg-primary-tint disabled:opacity-40"
                        )
                        .on("click", ChatInputMessage.ClickedSend())
                        .children(IconSend(h, "size-4"))
                ),
              model.speechError &&
                h.p
                  .attr("role", "alert")
                  .class("mt-1.5 px-1 text-xs text-destructive")
                  .children(model.speechError)
            )
          )
      );
  },
});
