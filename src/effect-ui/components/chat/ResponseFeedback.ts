/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import {
  createResponseFeedback,
  type Helpfulness,
  type ResponseFeedbackContext,
} from "#features/chat/lib/response-feedback.ts";
import { track } from "#shared/lib/analytics.ts";

import { t, type AppLocale } from "../../i18n.ts";
import { IconThumbsDown, IconThumbsUp } from "../Icons.ts";

export const ResponseFeedbackProps = Schema.Struct({
  responseId: Schema.String,
  responseKind: Schema.String,
  eventsReturned: Schema.Finite,
  locale: Schema.Literals(["es", "en"]),
});

const ResponseFeedbackMessage = UiSchema.TaggedEnum({
  BecameVisible: {},
  LoadedRating: {
    rating: Schema.NullOr(Schema.Literals(["helpful", "not_helpful"])),
  },
  Rated: { rating: Schema.Literals(["helpful", "not_helpful"]) },
});

const ObserveFeedbackMount = Mount.makeStream(
  "ba-events/ObserveResponseFeedback",
  { args: { responseId: Schema.String } },
  (node: HTMLElement, args) => createFeedbackMountStream(node, args.responseId)
);

function createFeedbackMountStream(node: HTMLElement, responseId: string) {
  return Stream.callback<Helpfulness | null>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        if (typeof IntersectionObserver === "undefined") {
          Queue.offerUnsafe(queue, null);
          return () => {};
        }
        let shown = false;
        const observer = new IntersectionObserver(
          (entries) => {
            if (!shown && entries.some((entry) => entry.isIntersecting)) {
              shown = true;
              observer.disconnect();
              track("chat:feedback_shown", { response_id: responseId });
              Queue.offerUnsafe(queue, null);
            }
          },
          { threshold: 0.5 }
        );
        observer.observe(node);
        return () => observer.disconnect();
      }),
      (cleanup) => Effect.sync(cleanup)
    )
  );
}

const getFeedbackStorage = () =>
  typeof localStorage !== "undefined" ? localStorage : undefined;

const RecordHelpfulness = Command.make(
  "ba-events/RecordHelpfulness",
  {
    args: {
      responseId: Schema.String,
      responseKind: Schema.String,
      eventsReturned: Schema.Finite,
      rating: Schema.Literals(["helpful", "not_helpful"]),
    },
  },
  (args) =>
    Effect.sync(() => {
      const ctx: ResponseFeedbackContext = {
        responseId: args.responseId,
        responseKind:
          args.responseKind as ResponseFeedbackContext["responseKind"],
        eventsReturned: args.eventsReturned,
      };
      const controller = createResponseFeedback(
        ctx,
        getFeedbackStorage(),
        (event, props) => {
          track(event, props);
        }
      );
      controller.rate(args.rating);
      return Component.noop;
    })
);

export const ResponseFeedback = Html.component({
  name: "ResponseFeedback",
  props: ResponseFeedbackProps,
  model: Schema.Struct({
    rating: Schema.NullOr(Schema.Literals(["helpful", "not_helpful"])),
  }),
  message: ResponseFeedbackMessage,
}).make({
  init: ({ props }) => {
    const controller = createResponseFeedback(
      {
        responseId: props.responseId,
        responseKind:
          props.responseKind as ResponseFeedbackContext["responseKind"],
        eventsReturned: props.eventsReturned,
      },
      getFeedbackStorage(),
      () => {}
    );
    return { rating: controller.state.rating };
  },
  update: {
    BecameVisible: ($) => $.model,
    LoadedRating: ($, { rating }) => $.evolve({ rating }),
    Rated: ($, { rating }) =>
      $.evolve({ rating }).run(
        RecordHelpfulness.make({
          responseId: $.props.responseId,
          responseKind: $.props.responseKind,
          eventsReturned: $.props.eventsReturned,
          rating,
        })
      ),
  },
  view: (h, model) => {
    const locale: AppLocale = h.props.locale;
    return h.div
      .attrs({
        role: "group",
        "aria-label": t(locale, "chat_helpfulness_question"),
      })
      .class("flex items-center gap-1 text-xs text-[#8f8f9b]")
      .onMount(
        ObserveFeedbackMount({ responseId: h.props.responseId }).pipe(
          Mount.map(() => ResponseFeedbackMessage.BecameVisible())
        )
      )
      .children(
        h.button
          .attrs({
            type: "button",
            "aria-label": t(locale, "chat_helpfulness_yes"),
            "aria-pressed": model.rating === "helpful" ? "true" : "false",
          })
          .class(
            "inline-flex size-8 items-center justify-center rounded-full border border-transparent text-[#8f8f9b] transition-colors hover:border-[#3b3b42] hover:bg-[#19191d] hover:text-[#f6f6f7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-[#d0ff36]/50 aria-pressed:bg-[#29320c] aria-pressed:text-[#d0ff36]"
          )
          .on("click", ResponseFeedbackMessage.Rated({ rating: "helpful" }))
          .children(IconThumbsUp(h, "size-3.5")),
        h.button
          .attrs({
            type: "button",
            "aria-label": t(locale, "chat_helpfulness_no"),
            "aria-pressed": model.rating === "not_helpful" ? "true" : "false",
          })
          .class(
            "inline-flex size-8 items-center justify-center rounded-full border border-transparent text-[#8f8f9b] transition-colors hover:border-[#3b3b42] hover:bg-[#19191d] hover:text-[#f6f6f7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-[#d0ff36]/50 aria-pressed:bg-[#29320c] aria-pressed:text-[#d0ff36]"
          )
          .on("click", ResponseFeedbackMessage.Rated({ rating: "not_helpful" }))
          .children(IconThumbsDown(h, "size-3.5")),
        h.span
          .attr("role", "status")
          .class("pl-1 text-[11px] text-[#ccccd4]")
          .children(model.rating ? t(locale, "chat_helpfulness_thanks") : "")
      );
  },
});
