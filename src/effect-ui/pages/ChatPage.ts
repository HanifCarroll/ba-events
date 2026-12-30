import {
  Command,
  Component,
  Head,
  Router,
  Subscription,
  UiSchema,
} from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";

import { sortMessagesByTurnOrderAsc } from "#features/chat/lib/message-order.ts";
import {
  adaptStoredMessageToCanonical,
  canonicalToRender,
} from "#shared/contracts/canonical-chat.ts";
import { formatDisplayVenueName } from "#shared/domain/location-presentation.ts";
import { track } from "#shared/lib/analytics.ts";
import type { GuestConversationWithMessages } from "#shared/lib/client-db/guest-conversations.ts";
import { warmRecommendationFallback } from "#shared/lib/recommendation-framing.ts";
import type {
  CanonicalChatResponse,
  Message,
  PinnedEventAction,
} from "#shared/lib/types.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import { SessionUserSchema } from "../api/BaEventosApi.ts";
import { ChatInput } from "../components/chat/ChatInput.ts";
import {
  renderChatMessage,
  type UiChatMessage,
} from "../components/chat/ChatMessage.ts";
import { ConversationHistory } from "../components/chat/ConversationHistory.ts";
import type { RichEventCardItem } from "../components/chat/EventCard.ts";
import { EventArtwork } from "../components/EventArtwork.ts";
import {
  IconCalendar,
  IconMapPin,
  IconMessageCircle,
  IconMusic,
  IconNavigation,
  IconRotateCw,
  IconSparkles,
  IconTicket,
  IconX,
} from "../components/Icons.ts";
import {
  formatAdmissionForLocale,
  formatEventTimeRangeForLocale,
  t,
  type AppLocale,
} from "../i18n.ts";
import { AppRoute } from "../routes.ts";
import { OpenExternalUrl } from "../services/BrowserEffects.ts";
import {
  ActiveTurnSchema,
  ChatBackend,
  ChatQueriesLayer,
  ConversationDetailQuery,
  FailTurnCommand,
  FinalizeTurnCommand,
  FlushOutboxCommand,
  GenerateTitleCommand,
  GuestConversationQuery,
  PrepareResultSchema,
  PrepareTurnCommand,
  RefreshGuestConversationCommand,
  StopTurnCommand,
  type ActiveTurnState,
  type ChatStreamEvent,
  type ConversationDetail,
} from "../services/ChatRuntime.ts";
import {
  createClientDelivery,
  type ClientTurn,
  type PinnedChatEvent,
} from "../services/GuestChatStore.ts";

export const ChatPageProps = Schema.Struct({
  conversationId: Schema.NullOr(Schema.String),
  initialQuery: Schema.NullOr(Schema.String),
  pinnedEvent: Schema.NullOr(Schema.Unknown),
  user: Schema.NullOr(SessionUserSchema),
  locale: Schema.Literals(["es", "en"]),
  resetKey: Schema.Finite,
});

export const ChatPageEvents = UiSchema.TaggedEnum({
  ClearedPinnedEvent: {},
});

const RetryTurnSchema = Schema.Struct({
  id: Schema.String,
  conversation_id: Schema.String,
  content: Schema.String,
  user_client_message_id: Schema.String,
  assistant_client_message_id: Schema.String,
});

export const ChatPageMessage = UiSchema.TaggedEnum({
  SubmittedPrompt: {
    content: Schema.String,
    pinnedAction: Schema.optional(
      Schema.Literals(["details", "directions", "similar_nearby"])
    ),
    baseMessages: Schema.optional(Schema.Array(Schema.Unknown)),
  },
  ClickedStarterChip: {
    content: Schema.String,
    baseMessages: Schema.optional(Schema.Array(Schema.Unknown)),
  },
  ClickedPinnedChip: {
    content: Schema.String,
    action: Schema.Literals(["details", "directions", "similar_nearby"]),
    baseMessages: Schema.optional(Schema.Array(Schema.Unknown)),
  },
  DismissedPinnedEvent: {},
  ClickedStop: {},
  ClickedRetry: {},
  TriggeredInitialQuery: { query: Schema.String },
  OpenedMapsUrl: { url: Schema.String },
  PreparedTurn: { result: PrepareResultSchema },
  StreamOccurred: { event: Schema.Unknown },
  HydratedGuestConversation: { conversationId: Schema.String },
  CompletedGuestRefresh: { conversationId: Schema.String },
  ClickedRetryGuestLoad: {},
  CompletedTitle: { title: Schema.String },
  CompletedOutbox: {},
});

interface SerializedUiMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly timestampIso: string;
  readonly canonical?: CanonicalChatResponse | null;
}

const storedToSerialized = (
  detail: ConversationDetail | GuestConversationWithMessages | null
): ReadonlyArray<SerializedUiMessage> => {
  if (!detail) return [];
  const raw = [...(detail.messages as unknown as ReadonlyArray<Message>)];
  const sorted = sortMessagesByTurnOrderAsc(raw);
  return sorted.map((m) => ({
    id: m.client_message_id ?? m.id,
    role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
    content: m.visible_content ?? m.content,
    timestampIso: m.created_at,
    canonical: m.role === "assistant" ? adaptStoredMessageToCanonical(m) : null,
  }));
};

const toUiChatMessages = (
  serialized: ReadonlyArray<SerializedUiMessage>,
  locale: AppLocale,
  progressiveResponse: CanonicalChatResponse | null,
  streamingText: string,
  isStreaming: boolean
): ReadonlyArray<UiChatMessage> => {
  const result = serialized.map((item, idx) => {
    const isLastAssistant =
      item.role === "assistant" && idx === serialized.length - 1;
    const canonical =
      item.canonical ?? (isLastAssistant ? progressiveResponse : null);
    const render = canonical ? canonicalToRender(canonical) : null;
    const recommendationNextStep =
      canonical?.kind === "recommendations" &&
      render &&
      render.events.length > 0
        ? (render.framing?.nextStep ??
          (item.canonical
            ? warmRecommendationFallback(locale, render.events.length).nextStep
            : undefined))
        : undefined;

    return {
      id: item.id,
      role: item.role,
      content:
        canonical?.text ??
        (isLastAssistant && streamingText ? streamingText : item.content),
      timestamp: new Date(item.timestampIso),
      isStreaming: isLastAssistant && isStreaming,
      responseFeedback:
        canonical && !(isLastAssistant && isStreaming)
          ? {
              responseId: canonical.requestId,
              responseKind: canonical.kind,
              eventsReturned: render?.events.length ?? 0,
            }
          : null,
      events:
        render && render.events.length > 0
          ? (render.events as ReadonlyArray<RichEventCardItem>)
          : undefined,
      suggestions:
        render && render.suggestions.length > 0
          ? render.suggestions
          : undefined,
      directions: render?.directions ?? undefined,
      venue: render?.venue ?? undefined,
      operations:
        render && render.operations.length > 0 ? render.operations : undefined,
      recommendationNextStep,
      clarificationQuestions:
        render && render.clarificationQuestions.length > 0
          ? render.clarificationQuestions
          : undefined,
    } satisfies UiChatMessage;
  });

  if (isStreaming && (progressiveResponse || streamingText)) {
    const hasAssistantPlaceholder = result.some(
      (m, i) => m.role === "assistant" && i === result.length - 1
    );
    if (!hasAssistantPlaceholder) {
      const canonical = progressiveResponse;
      const render = canonical ? canonicalToRender(canonical) : null;
      result.push({
        id: "streaming-assistant",
        role: "assistant",
        content: canonical?.text ?? streamingText,
        timestamp: new Date(),
        isStreaming: true,
        responseFeedback: null,
        events:
          render && render.events.length > 0
            ? (render.events as ReadonlyArray<RichEventCardItem>)
            : undefined,
        suggestions: undefined,
        directions: render?.directions ?? undefined,
        venue: render?.venue ?? undefined,
        operations: undefined,
        recommendationNextStep: undefined,
        clarificationQuestions: undefined,
      });
    }
  }

  return result;
};

const createNewTurn = (params: {
  readonly content: string;
  readonly conversationId: string | null;
  readonly userId: string | null;
  readonly locale: AppLocale;
  readonly retry?: boolean;
  readonly existingTurnId?: string;
  readonly existingUserClientMessageId?: string;
  readonly existingAssistantClientMessageId?: string;
  readonly eventId?: string;
  readonly pinnedAction?: PinnedEventAction;
}): ActiveTurnState => {
  const convId = params.conversationId ?? crypto.randomUUID();
  const turn: ClientTurn = {
    conversationId: convId,
    startingConversationId: params.conversationId,
    turnId: params.existingTurnId ?? crypto.randomUUID(),
    userClientMessageId:
      params.existingUserClientMessageId ?? crypto.randomUUID(),
    assistantClientMessageId:
      params.existingAssistantClientMessageId ?? crypto.randomUUID(),
    claimId: crypto.randomUUID(),
    userId: params.userId,
    content: params.content,
    locale: params.locale,
  };
  const delivery = createClientDelivery(turn);
  return {
    ...turn,
    attemptId: delivery.identity.attemptId,
    token: delivery.identity.token,
    retry: Boolean(params.retry),
    stage: "preparing",
    ...(params.eventId ? { eventId: params.eventId } : {}),
    ...(params.pinnedAction ? { pinnedAction: params.pinnedAction } : {}),
  };
};

export const ChatPageNoDeps = Html.component({
  name: "ChatPage",
  props: ChatPageProps,
  model: Schema.Struct({
    activeConversationId: Schema.NullOr(Schema.String),
    messagesConversationId: Schema.NullOr(Schema.String),
    messages: Schema.Array(Schema.Unknown),
    streamingText: Schema.String,
    phase: Schema.Literals([
      "idle",
      "preparing",
      "thinking",
      "persisting",
      "error",
    ]),
    activity: Schema.NullOr(
      Schema.Literals(["searching", "looking_up", "composing"])
    ),
    activityDetail: Schema.NullOr(Schema.String),
    progressiveResponse: Schema.NullOr(Schema.Unknown),
    activeTurn: Schema.NullOr(ActiveTurnSchema),
    error: Schema.NullOr(Schema.String),
    noticeIsStopped: Schema.Boolean,
    retryTurn: Schema.NullOr(RetryTurnSchema),
    dismissedPinId: Schema.NullOr(Schema.String),
    handledInitialQuery: Schema.NullOr(Schema.String),
    hydratedGuestConversationId: Schema.NullOr(Schema.String),
    settledGuestConversationId: Schema.NullOr(Schema.String),
    isFirstExchange: Schema.Boolean,
  }),
  message: ChatPageMessage,
  events: ChatPageEvents,
  queries: {
    detail: {
      query: ConversationDetailQuery,
      args: ({ props }) =>
        props.user && props.conversationId
          ? { userId: props.user.id, conversationId: props.conversationId }
          : undefined,
    },
    guestDetail: {
      query: GuestConversationQuery,
      args: ({ props }) =>
        !props.user && props.conversationId
          ? { conversationId: props.conversationId }
          : undefined,
    },
  },
}).make({
  init: ({ props }) => ({
    activeConversationId: props.conversationId,
    messagesConversationId: props.conversationId,
    messages: [],
    streamingText: "",
    phase: "idle" as const,
    activity: null,
    activityDetail: null,
    progressiveResponse: null,
    activeTurn: null,
    error: null,
    noticeIsStopped: false,
    retryTurn: null,
    dismissedPinId: null,
    handledInitialQuery: null,
    hydratedGuestConversationId: null,
    settledGuestConversationId: null,
    isFirstExchange: true,
  }),

  subscriptions: ({ props, model }) => {
    const subs = [];
    if (
      !props.user &&
      props.conversationId &&
      model.hydratedGuestConversationId !== props.conversationId
    ) {
      const guestConversationId = props.conversationId;
      subs.push(
        Subscription.make("chat-guest-hydrate", guestConversationId, () =>
          Stream.succeed(
            ChatPageMessage.HydratedGuestConversation({
              conversationId: guestConversationId,
            })
          )
        )
      );
    }
    const initialQuery = props.initialQuery?.trim() ?? "";
    if (
      initialQuery &&
      !props.conversationId &&
      model.handledInitialQuery !== initialQuery &&
      !model.activeTurn
    ) {
      subs.push(
        Subscription.make("chat-initial-query", initialQuery, () =>
          Stream.succeed(
            ChatPageMessage.TriggeredInitialQuery({ query: initialQuery })
          )
        )
      );
    }
    const activeTurn = model.activeTurn;
    if (activeTurn && activeTurn.stage === "streaming") {
      const historyMessages = (
        model.messages as ReadonlyArray<SerializedUiMessage>
      )
        .filter((m) => m.id !== activeTurn.userClientMessageId)
        .map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
        }));
      subs.push(
        Subscription.make(
          "chat-turn-stream",
          `${activeTurn.turnId}:${activeTurn.attemptId}`,
          () =>
            Stream.unwrap(
              Effect.gen(function* () {
                const backend = yield* ChatBackend;
                return backend.streamTurn({
                  turn: {
                    conversationId: activeTurn.conversationId,
                    startingConversationId: activeTurn.startingConversationId,
                    turnId: activeTurn.turnId,
                    userClientMessageId: activeTurn.userClientMessageId,
                    assistantClientMessageId:
                      activeTurn.assistantClientMessageId,
                    claimId: activeTurn.claimId,
                    userId: activeTurn.userId,
                    content: activeTurn.content,
                    locale: activeTurn.locale,
                  },
                  identity: {
                    turnId: activeTurn.turnId,
                    attemptId: activeTurn.attemptId,
                    token: activeTurn.token,
                  },
                  historyMessages,
                  retry: activeTurn.retry,
                  ...(activeTurn.eventId
                    ? { eventId: activeTurn.eventId }
                    : {}),
                  ...(activeTurn.pinnedAction
                    ? { pinnedAction: activeTurn.pinnedAction }
                    : {}),
                });
              })
            ).pipe(
              Stream.map((event) => ChatPageMessage.StreamOccurred({ event }))
            )
        )
      );
    }
    return subs;
  },

  update: {
    DismissedPinnedEvent: ($) => {
      const pin = $.props.pinnedEvent as PinnedChatEvent | null;
      return $.evolve({ dismissedPinId: pin?.id ?? null }).emit(
        ChatPageEvents.ClearedPinnedEvent()
      );
    },

    TriggeredInitialQuery: ($, { query }) => {
      const trimmed = query.trim();
      if (
        !trimmed ||
        $.model.handledInitialQuery === trimmed ||
        $.model.activeTurn
      ) {
        return $.model;
      }
      const pin = $.props.pinnedEvent as PinnedChatEvent | null;
      const activePin = pin && $.model.dismissedPinId !== pin.id ? pin : null;
      const targetConversationId =
        $.props.conversationId ?? $.model.activeConversationId;
      const turn = createNewTurn({
        content: trimmed,
        conversationId: targetConversationId,
        userId: $.props.user?.id ?? null,
        locale: $.props.locale,
        ...(activePin ? { eventId: activePin.id } : {}),
      });
      const existing =
        $.model.messagesConversationId === targetConversationId
          ? ($.model.messages as ReadonlyArray<SerializedUiMessage>)
          : [];
      const userMsg: SerializedUiMessage = {
        id: turn.userClientMessageId,
        role: "user",
        content: trimmed,
        timestampIso: new Date().toISOString(),
      };
      return $.evolve({
        handledInitialQuery: trimmed,
        activeConversationId: turn.conversationId,
        messagesConversationId: turn.conversationId,
        messages: [...existing, userMsg],
        streamingText: "",
        phase: "preparing" as const,
        activity: null,
        activityDetail: null,
        progressiveResponse: null,
        activeTurn: turn,
        error: null,
        noticeIsStopped: false,
        retryTurn: null,
        isFirstExchange: existing.length === 0,
      })
        .emit(ChatPageEvents.ClearedPinnedEvent())
        .run(
          PrepareTurnCommand.make({
            turn,
            navigateToConversation: !$.props.conversationId,
          }).pipe(
            Command.map((result) => ChatPageMessage.PreparedTurn({ result }))
          ),
          ...(!$.props.conversationId
            ? [
                Router.push(
                  AppRoute,
                  AppRoute.ChatConversation({
                    params: { conversationId: turn.conversationId },
                    search: { lang: turn.locale },
                  })
                ).pipe(Command.asNoop),
              ]
            : [])
        );
    },

    SubmittedPrompt: ($, { content, pinnedAction, baseMessages }) => {
      const trimmed = content.trim();
      if (!trimmed || $.model.activeTurn) return $.model;
      const pin = $.props.pinnedEvent as PinnedChatEvent | null;
      const activePin = pin && $.model.dismissedPinId !== pin.id ? pin : null;
      const targetConversationId =
        $.props.conversationId ?? $.model.activeConversationId;
      const turn = createNewTurn({
        content: trimmed,
        conversationId: targetConversationId,
        userId: $.props.user?.id ?? null,
        locale: $.props.locale,
        ...(activePin ? { eventId: activePin.id } : {}),
        ...(pinnedAction ? { pinnedAction } : {}),
      });
      const existing =
        (baseMessages as ReadonlyArray<SerializedUiMessage> | undefined) ??
        ($.model.messagesConversationId === targetConversationId
          ? ($.model.messages as ReadonlyArray<SerializedUiMessage>)
          : []);
      const userMsg: SerializedUiMessage = {
        id: turn.userClientMessageId,
        role: "user",
        content: trimmed,
        timestampIso: new Date().toISOString(),
      };
      track("chat:message_sent", {
        message_length: trimmed.length,
        has_history: existing.length > 0,
      });
      return $.evolve({
        activeConversationId: turn.conversationId,
        messagesConversationId: turn.conversationId,
        messages: [...existing, userMsg],
        streamingText: "",
        phase: "preparing" as const,
        activity: null,
        activityDetail: null,
        progressiveResponse: null,
        activeTurn: turn,
        error: null,
        noticeIsStopped: false,
        retryTurn: null,
        isFirstExchange: existing.length === 0,
      })
        .emit(ChatPageEvents.ClearedPinnedEvent())
        .run(
          PrepareTurnCommand.make({
            turn,
            navigateToConversation: !$.props.conversationId,
          }).pipe(
            Command.map((result) => ChatPageMessage.PreparedTurn({ result }))
          ),
          ...(!$.props.conversationId
            ? [
                Router.push(
                  AppRoute,
                  AppRoute.ChatConversation({
                    params: { conversationId: turn.conversationId },
                    search: { lang: turn.locale },
                  })
                ).pipe(Command.asNoop),
              ]
            : [])
        );
    },

    ClickedStarterChip: ($, { content, baseMessages }) => {
      const trimmed = content.trim();
      if (!trimmed || $.model.activeTurn) return $.model;
      const targetConversationId =
        $.props.conversationId ?? $.model.activeConversationId;
      const turn = createNewTurn({
        content: trimmed,
        conversationId: targetConversationId,
        userId: $.props.user?.id ?? null,
        locale: $.props.locale,
      });
      const existing =
        (baseMessages as ReadonlyArray<SerializedUiMessage> | undefined) ??
        ($.model.messagesConversationId === targetConversationId
          ? ($.model.messages as ReadonlyArray<SerializedUiMessage>)
          : []);
      const userMsg: SerializedUiMessage = {
        id: turn.userClientMessageId,
        role: "user",
        content: trimmed,
        timestampIso: new Date().toISOString(),
      };
      return $.evolve({
        activeConversationId: turn.conversationId,
        messagesConversationId: turn.conversationId,
        messages: [...existing, userMsg],
        streamingText: "",
        phase: "preparing" as const,
        activity: null,
        activityDetail: null,
        progressiveResponse: null,
        activeTurn: turn,
        error: null,
        noticeIsStopped: false,
        retryTurn: null,
        isFirstExchange: existing.length === 0,
      }).run(
        PrepareTurnCommand.make({
          turn,
          navigateToConversation: !$.props.conversationId,
        }).pipe(
          Command.map((result) => ChatPageMessage.PreparedTurn({ result }))
        ),
        ...(!$.props.conversationId
          ? [
              Router.push(
                AppRoute,
                AppRoute.ChatConversation({
                  params: { conversationId: turn.conversationId },
                  search: { lang: turn.locale },
                })
              ).pipe(Command.asNoop),
            ]
          : [])
      );
    },

    ClickedPinnedChip: ($, { content, action, baseMessages }) => {
      const trimmed = content.trim();
      if (!trimmed || $.model.activeTurn) return $.model;
      const pin = $.props.pinnedEvent as PinnedChatEvent | null;
      const activePin = pin && $.model.dismissedPinId !== pin.id ? pin : null;
      const targetConversationId =
        $.props.conversationId ?? $.model.activeConversationId;
      const turn = createNewTurn({
        content: trimmed,
        conversationId: targetConversationId,
        userId: $.props.user?.id ?? null,
        locale: $.props.locale,
        ...(activePin ? { eventId: activePin.id } : {}),
        pinnedAction: action,
      });
      const existing =
        (baseMessages as ReadonlyArray<SerializedUiMessage> | undefined) ??
        ($.model.messagesConversationId === targetConversationId
          ? ($.model.messages as ReadonlyArray<SerializedUiMessage>)
          : []);
      const userMsg: SerializedUiMessage = {
        id: turn.userClientMessageId,
        role: "user",
        content: trimmed,
        timestampIso: new Date().toISOString(),
      };
      return $.evolve({
        activeConversationId: turn.conversationId,
        messagesConversationId: turn.conversationId,
        messages: [...existing, userMsg],
        streamingText: "",
        phase: "preparing" as const,
        activity: null,
        activityDetail: null,
        progressiveResponse: null,
        activeTurn: turn,
        error: null,
        noticeIsStopped: false,
        retryTurn: null,
        isFirstExchange: existing.length === 0,
      })
        .emit(ChatPageEvents.ClearedPinnedEvent())
        .run(
          PrepareTurnCommand.make({
            turn,
            navigateToConversation: !$.props.conversationId,
          }).pipe(
            Command.map((result) => ChatPageMessage.PreparedTurn({ result }))
          ),
          ...(!$.props.conversationId
            ? [
                Router.push(
                  AppRoute,
                  AppRoute.ChatConversation({
                    params: { conversationId: turn.conversationId },
                    search: { lang: turn.locale },
                  })
                ).pipe(Command.asNoop),
              ]
            : [])
        );
    },

    PreparedTurn: ($, { result }) => {
      if (!$.model.activeTurn || $.model.activeTurn.turnId !== result.turnId) {
        return $.model;
      }
      if (result._tag === "PrepareFailed") {
        const turn = $.model.activeTurn;
        const message =
          result.reason === "interrupted"
            ? t($.props.locale, "chat_error_interrupted")
            : result.reason === "rate_limited"
              ? t($.props.locale, "chat_error_rate_limited_short")
              : t($.props.locale, "chat_error_connection");
        return $.evolve({
          activeTurn: null,
          phase: "error" as const,
          error: message,
          noticeIsStopped: false,
          retryTurn: {
            id: turn.turnId,
            conversation_id: turn.conversationId,
            content: turn.content,
            user_client_message_id: turn.userClientMessageId,
            assistant_client_message_id: turn.assistantClientMessageId,
          },
        });
      }
      return $.evolve({
        phase: "thinking" as const,
        activeTurn: { ...$.model.activeTurn, stage: "streaming" as const },
      });
    },

    ClickedStop: ($) => {
      const turn = $.model.activeTurn;
      if (!turn) return $.model;
      return $.evolve({
        activeTurn: null,
        phase: "error" as const,
        activity: null,
        activityDetail: null,
        noticeIsStopped: true,
        error: t($.props.locale, "chat_response_stopped"),
        retryTurn: {
          id: turn.turnId,
          conversation_id: turn.conversationId,
          content: turn.content,
          user_client_message_id: turn.userClientMessageId,
          assistant_client_message_id: turn.assistantClientMessageId,
        },
      }).run(
        StopTurnCommand.make({
          turnId: turn.turnId,
          attemptId: turn.attemptId,
          token: turn.token,
        }).pipe(Command.asNoop),
        FailTurnCommand.make({ turn }).pipe(Command.asNoop)
      );
    },

    ClickedRetry: ($) => {
      const retryTurn = $.model.retryTurn;
      if (!retryTurn || $.model.activeTurn) return $.model;
      const turn = createNewTurn({
        content: retryTurn.content,
        conversationId: retryTurn.conversation_id,
        userId: $.props.user?.id ?? null,
        locale: $.props.locale,
        retry: true,
        existingTurnId: retryTurn.id,
        existingUserClientMessageId: retryTurn.user_client_message_id,
        existingAssistantClientMessageId: retryTurn.assistant_client_message_id,
      });
      return $.evolve({
        phase: "preparing" as const,
        activity: null,
        activityDetail: null,
        progressiveResponse: null,
        streamingText: "",
        error: null,
        noticeIsStopped: false,
        retryTurn: null,
        activeTurn: turn,
      }).run(
        PrepareTurnCommand.make({
          turn,
          navigateToConversation: false,
        }).pipe(
          Command.map((result) => ChatPageMessage.PreparedTurn({ result }))
        )
      );
    },

    StreamOccurred: ($, { event }) => {
      const ev = event as ChatStreamEvent;
      const turn = $.model.activeTurn;
      if (!turn) return $.model;

      switch (ev._tag) {
        case "PhaseChanged":
          return $.evolve({ phase: ev.phase });

        case "ActivityChanged":
          return $.evolve({
            activity: ev.activity,
            activityDetail: ev.detail,
          });

        case "TextDelta":
          return $.evolve({
            streamingText: (prev) => prev + ev.delta,
          });

        case "ProgressUpdated":
          return $.evolve({ progressiveResponse: ev.response });

        case "Completed": {
          const existing = $.model
            .messages as ReadonlyArray<SerializedUiMessage>;
          const assistantMsg: SerializedUiMessage = {
            id: turn.assistantClientMessageId,
            role: "assistant",
            content: ev.canonical.text,
            timestampIso: new Date().toISOString(),
            canonical: ev.canonical,
          };
          const filtered = existing.filter(
            (m) => m.id !== turn.assistantClientMessageId
          );
          const isFirst = $.model.isFirstExchange;
          return $.evolve({
            messages: [...filtered, assistantMsg],
            streamingText: "",
            phase: "idle" as const,
            activity: null,
            activityDetail: null,
            progressiveResponse: null,
            activeTurn: null,
            error: null,
            noticeIsStopped: false,
            retryTurn: null,
            isFirstExchange: false,
          }).run(
            FinalizeTurnCommand.make({
              turn,
              canonical: ev.canonical,
              executionTrace: [...ev.executionTrace],
              isFirstExchange: isFirst,
            }).pipe(Command.asNoop),
            ...(turn.userId && isFirst
              ? [
                  GenerateTitleCommand.make({
                    conversationId: turn.conversationId,
                    firstMessage: turn.content,
                  }).pipe(
                    Command.map((title) =>
                      ChatPageMessage.CompletedTitle({ title })
                    )
                  ),
                ]
              : []),
            ...(turn.userId
              ? [FlushOutboxCommand.make({}).pipe(Command.asNoop)]
              : [])
          );
        }

        case "Failed": {
          const errorCopy = ev.stopped
            ? t($.props.locale, "chat_response_stopped")
            : ev.reason === "rate_limited"
              ? t($.props.locale, "chat_error_rate_limited_short")
              : ev.reason === "interrupted"
                ? t($.props.locale, "chat_error_interrupted")
                : t($.props.locale, "chat_error_connection");
          return $.evolve({
            activeTurn: null,
            phase: "error" as const,
            activity: null,
            activityDetail: null,
            streamingText: "",
            noticeIsStopped: ev.stopped,
            error: errorCopy,
            retryTurn: {
              id: turn.turnId,
              conversation_id: turn.conversationId,
              content: turn.content,
              user_client_message_id: turn.userClientMessageId,
              assistant_client_message_id: turn.assistantClientMessageId,
            },
          }).run(FailTurnCommand.make({ turn }).pipe(Command.asNoop));
        }
      }
    },

    HydratedGuestConversation: ($, { conversationId }) =>
      $.evolve({ hydratedGuestConversationId: conversationId }).run(
        RefreshGuestConversationCommand.make({ conversationId }).pipe(
          Command.map(() =>
            ChatPageMessage.CompletedGuestRefresh({ conversationId })
          )
        )
      ),

    CompletedGuestRefresh: ($, { conversationId }) =>
      $.evolve({ settledGuestConversationId: conversationId }),

    ClickedRetryGuestLoad: ($) =>
      $.run(
        RefreshGuestConversationCommand.make(
          $.props.conversationId
            ? { conversationId: $.props.conversationId }
            : {}
        ).pipe(Command.asNoop)
      ),

    OpenedMapsUrl: ($, { url }) => $.run(OpenExternalUrl.make({ url })),
    CompletedTitle: ($) => $.model,
    CompletedOutbox: ($) => $.model,
  },

  head: ({ props }) => [
    Head.title(
      props.conversationId
        ? `${t(props.locale, "nav_ask_chat")} | BA Eventos`
        : `${t(props.locale, "home_chat_heading")} | BA Eventos`
    ),
    HtmlHead.meta({ name: "robots", content: "noindex, nofollow" }),
    HtmlHead.link({
      rel: "canonical",
      href: resolveSiteUrl(
        props.conversationId
          ? `/chat/${encodeURIComponent(props.conversationId)}`
          : "/chat"
      ),
    }),
  ],

  view: (h, model) => {
    const props = h.props;
    const locale: AppLocale = props.locale;
    const userId = props.user?.id ?? null;

    const remoteDetail = AsyncResult.match(h.queries.detail, {
      onInitial: () => null,
      onFailure: () => null,
      onSuccess: (s) => s.value as ConversationDetail | null,
    });

    const guestDetail = AsyncResult.match(h.queries.guestDetail, {
      onInitial: () => null,
      onFailure: () => null,
      onSuccess: (s) => s.value as GuestConversationWithMessages | null,
    });

    const queryDetail = props.user ? remoteDetail : guestDetail;
    const currentConversationId =
      props.conversationId ?? model.activeConversationId;
    const localMessages =
      model.messagesConversationId === currentConversationId
        ? (model.messages as ReadonlyArray<SerializedUiMessage>)
        : [];
    const effectiveSerialized =
      localMessages.length > 0
        ? localMessages
        : storedToSerialized(queryDetail);

    const isLoading =
      model.activeTurn !== null ||
      (model.phase !== "idle" && model.phase !== "error");
    const canStop =
      isLoading && model.phase !== "persisting" && model.phase !== "error";

    const displayMessages = toUiChatMessages(
      effectiveSerialized,
      locale,
      model.progressiveResponse as CanonicalChatResponse | null,
      model.streamingText,
      isLoading
    );
    const hasMessages = displayMessages.length > 0;

    const pin = props.pinnedEvent as PinnedChatEvent | null;
    const pinnedEvent =
      !props.conversationId && pin && model.dismissedPinId !== pin.id
        ? pin
        : null;

    const guestLoadFailed =
      !props.user && h.queries.guestDetail._tag === "Failure";

    const showConversationLoading = Boolean(
      props.conversationId &&
      !hasMessages &&
      !isLoading &&
      !guestLoadFailed &&
      (props.user
        ? h.queries.detail._tag === "Initial"
        : h.queries.guestDetail._tag === "Initial" ||
          model.settledGuestConversationId !== props.conversationId ||
          h.queries.guestDetail.waiting)
    );

    const conversationMissing = Boolean(
      props.conversationId &&
      !hasMessages &&
      !showConversationLoading &&
      !guestLoadFailed &&
      !isLoading &&
      !queryDetail
    );

    const loadingLabel = (() => {
      switch (model.phase) {
        case "preparing":
          return t(locale, "chat_status_preparing");
        case "thinking":
          if (model.activity === "searching") {
            return model.activityDetail ?? t(locale, "chat_status_searching");
          }
          if (model.activity === "looking_up") {
            return t(locale, "chat_status_looking_up");
          }
          if (model.activity === "composing") {
            return t(locale, "chat_status_composing");
          }
          return t(locale, "chat_status_thinking");
        case "persisting":
          return t(locale, "chat_status_persisting");
        case "error":
          return t(locale, "chat_status_error");
        case "idle":
          return t(locale, "chat_thinking");
      }
    })();

    const pinnedEventMeta = (() => {
      if (!pinnedEvent) return "";
      const dateTimeStr = formatEventTimeRangeForLocale(
        pinnedEvent.starts_at,
        pinnedEvent.ends_at ?? null,
        Boolean(pinnedEvent.is_all_day),
        Boolean(pinnedEvent.time_tba),
        locale,
        pinnedEvent.doors_at
      );
      const priceStr =
        pinnedEvent.payWhatYouCan ||
        pinnedEvent.price !== undefined ||
        pinnedEvent.is_free !== undefined
          ? formatAdmissionForLocale(pinnedEvent, locale)
          : null;
      return [
        dateTimeStr,
        formatDisplayVenueName(pinnedEvent.venue_name),
        pinnedEvent.venue_neighborhood,
        priceStr,
      ]
        .filter(Boolean)
        .join(" · ");
    })();

    const showNotice = Boolean(model.error || (model.retryTurn && !isLoading));

    const responseNotice = h.div
      .attr("role", model.error && !model.noticeIsStopped ? "alert" : "status")
      .class(
        "flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[13px] text-muted-foreground"
      )
      .children(
        h.span
          .class("min-w-0")
          .children(model.error ?? t(locale, "chat_retry_needed")),
        model.retryTurn &&
          !isLoading &&
          h.button
            .attr("type", "button")
            .class(
              "-mr-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 font-medium text-primary transition-colors hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            )
            .on("click", ChatPageMessage.ClickedRetry())
            .children(IconRotateCw(h, "size-4"), t(locale, "chat_retry"))
      );

    return h.div.class("relative flex h-full min-h-0 flex-col").children(
      h.div.class("min-h-0 flex-1 overflow-y-auto").children(
        showConversationLoading
          ? h.div
              .attr("role", "status")
              .class(
                "flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
              )
              .children(
                h.div.class(
                  "h-8 w-8 animate-spin rounded-full border-b-2 border-primary"
                ),
                h.p
                  .class("text-sm text-muted-foreground")
                  .children(t(locale, "chat_loading_conversation"))
              )
          : guestLoadFailed
            ? h.div
                .attr("role", "alert")
                .class(
                  "flex h-full flex-col items-center justify-center gap-4 px-6 text-center"
                )
                .children(
                  h.p.children(t(locale, "chat_error_generic")),
                  h.button
                    .attr("type", "button")
                    .class("min-h-11 px-3 text-primary")
                    .on("click", ChatPageMessage.ClickedRetryGuestLoad())
                    .children(t(locale, "chat_retry"))
                )
            : conversationMissing
              ? h.div
                  .class(
                    "flex h-full flex-col items-center justify-center gap-4 px-6 text-center"
                  )
                  .children(
                    h.p
                      .class("text-muted-foreground")
                      .children(
                        props.user
                          ? t(locale, "chat_conversation_not_found")
                          : t(locale, "chat_guest_conversation_not_found")
                      ),
                    h.a
                      .attr("href", "/chat")
                      .class("text-sm font-medium text-primary hover:underline")
                      .children(t(locale, "chat_start_new_chat"))
                  )
              : hasMessages || model.phase !== "idle"
                ? h.div
                    .class("px-4 pt-8 pb-4 sm:px-8 sm:py-12 lg:py-16")
                    .children(
                      h.div
                        .attrs({
                          role: "log",
                          "aria-live": "polite",
                          "aria-label": t(locale, "chat_messages_label"),
                        })
                        .class("mx-auto max-w-[860px]")
                        .children(
                          displayMessages.map((msg, idx) => {
                            const isLast = idx === displayMessages.length - 1;
                            return h.div.key(msg.id).children(
                              renderChatMessage(h, {
                                message: msg,
                                locale,
                                userId,
                                conversationId:
                                  props.conversationId ??
                                  model.activeConversationId,
                                isLast,
                                suggestionsDisabled: isLoading,
                                onSuggestionSelect: (prompt) =>
                                  ChatPageMessage.SubmittedPrompt({
                                    content: prompt,
                                    baseMessages: [...effectiveSerialized],
                                  }),
                                onOpenMaps: (url) =>
                                  ChatPageMessage.OpenedMapsUrl({ url }),
                              }),
                              showNotice &&
                                isLast &&
                                h.div
                                  .class("mt-2 mb-6")
                                  .children(responseNotice)
                            );
                          }),
                          isLoading &&
                            h.div
                              .class(
                                "mb-6 flex justify-start pl-0 animate-fade-in-up sm:pl-10"
                              )
                              .children(
                                h.div
                                  .class("px-3 py-2")
                                  .children(
                                    h.div
                                      .class(
                                        "flex items-center gap-3 text-muted-foreground"
                                      )
                                      .children(
                                        IconSparkles(
                                          h,
                                          "h-4 w-4 animate-pulse-warm text-primary"
                                        ),
                                        h.span
                                          .attr("data-phase", model.phase)
                                          .class("text-sm tracking-wide")
                                          .children(loadingLabel)
                                      )
                                  )
                              ),
                          showNotice &&
                            !hasMessages &&
                            h.div.class("mt-4").children(responseNotice)
                        )
                    )
                : pinnedEvent
                  ? h.div
                      .class(
                        "mx-auto flex min-h-full w-full max-w-[860px] flex-col justify-center px-4 py-8 sm:px-8"
                      )
                      .children(
                        h.div
                          .attr("data-section", "pinned-event")
                          .class(
                            "flex items-center gap-3.5 rounded-2xl border border-border bg-card p-3.5 sm:gap-4 sm:p-4"
                          )
                          .children(
                            pinnedEvent.image_url
                              ? EventArtwork(h, {
                                  key: `pinned-art-${pinnedEvent.id}`,
                                  props: {
                                    eventId: pinnedEvent.id,
                                    imageUrl: pinnedEvent.image_url,
                                    imageWidth: pinnedEvent.image_width ?? null,
                                    imageHeight:
                                      pinnedEvent.image_height ?? null,
                                    aspectRatio: "4 / 5",
                                    blurFill: true,
                                    crop: true,
                                    sizes: "64px",
                                    className:
                                      "w-14 shrink-0 rounded-lg sm:w-16",
                                  },
                                })
                              : h.div
                                  .attr("aria-hidden", "true")
                                  .class(
                                    "flex aspect-[4/5] w-14 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-ink-faint sm:w-16"
                                  )
                                  .children(IconCalendar(h, "size-5")),
                            h.div.class("min-w-0 flex-1").children(
                              h.p
                                .class(
                                  "text-[11px] font-semibold tracking-[0.08em] text-primary uppercase"
                                )
                                .children(t(locale, "chat_asking_about")),
                              h.a
                                .attr(
                                  "href",
                                  `/events/${encodeURIComponent(pinnedEvent.id)}?from=chat${
                                    (props.conversationId ??
                                    model.activeConversationId)
                                      ? `&c=${encodeURIComponent(
                                          (props.conversationId ??
                                            model.activeConversationId)!
                                        )}`
                                      : ""
                                  }`
                                )
                                .class(
                                  "mt-0.5 block truncate text-base font-semibold text-foreground hover:underline sm:text-lg"
                                )
                                .children(pinnedEvent.name),
                              pinnedEventMeta &&
                                h.p
                                  .class(
                                    "mt-0.5 line-clamp-2 text-xs text-ink-subtle sm:text-sm"
                                  )
                                  .children(pinnedEventMeta)
                            ),
                            h.button
                              .attrs({
                                type: "button",
                                "aria-label": t(locale, "chat_pinned_dismiss"),
                              })
                              .class(
                                "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-border bg-background text-ink-subtle transition-colors hover:border-input hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                              )
                              .on(
                                "click",
                                ChatPageMessage.DismissedPinnedEvent()
                              )
                              .children(IconX(h, "size-4"))
                          ),
                        h.h1
                          .class(
                            "font-display mt-7 text-3xl leading-[1.08] font-semibold tracking-tight text-balance text-foreground sm:text-4xl"
                          )
                          .children(t(locale, "chat_pinned_heading")),
                        h.p
                          .class(
                            "mt-2 max-w-[56ch] text-sm leading-relaxed text-muted-foreground sm:text-base"
                          )
                          .children(t(locale, "chat_pinned_subtitle")),
                        h.div.class("mt-5 flex flex-wrap gap-2").children(
                          h.button
                            .attr("type", "button")
                            .class(
                              "inline-flex min-h-11 items-center gap-2 rounded-full border border-primary/50 bg-primary-tint/60 px-4 text-sm font-medium text-primary transition-colors hover:border-primary hover:bg-primary-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            )
                            .on(
                              "click",
                              ChatPageMessage.ClickedPinnedChip({
                                content: t(
                                  locale,
                                  "home_happening_soon_prompt",
                                  { name: pinnedEvent.name }
                                ),
                                action: "details",
                                baseMessages: [...effectiveSerialized],
                              })
                            )
                            .children(
                              IconMessageCircle(h, "size-4 shrink-0"),
                              h.span.children(
                                t(locale, "chat_pinned_chip_details_label")
                              )
                            ),
                          h.button
                            .attr("type", "button")
                            .class(
                              "inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground-soft transition-colors hover:border-primary hover:bg-primary-tint hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            )
                            .on(
                              "click",
                              ChatPageMessage.ClickedPinnedChip({
                                content: t(
                                  locale,
                                  "chat_pinned_chip_directions_query",
                                  { name: pinnedEvent.name }
                                ),
                                action: "directions",
                                baseMessages: [...effectiveSerialized],
                              })
                            )
                            .children(
                              IconNavigation(h, "size-4 shrink-0 text-primary"),
                              h.span.children(
                                t(locale, "chat_pinned_chip_directions_label")
                              )
                            ),
                          h.button
                            .attr("type", "button")
                            .class(
                              "inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground-soft transition-colors hover:border-primary hover:bg-primary-tint hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            )
                            .on(
                              "click",
                              ChatPageMessage.ClickedPinnedChip({
                                content: t(
                                  locale,
                                  "chat_pinned_chip_similar_query",
                                  { name: pinnedEvent.name }
                                ),
                                action: "similar_nearby",
                                baseMessages: [...effectiveSerialized],
                              })
                            )
                            .children(
                              IconSparkles(h, "size-4 shrink-0 text-primary"),
                              h.span.children(
                                t(locale, "chat_pinned_chip_similar_label")
                              )
                            )
                        )
                      )
                  : h.div
                      .class(
                        "mx-auto flex min-h-full w-full max-w-[860px] flex-col justify-center px-4 py-10 sm:px-8"
                      )
                      .children(
                        h.h1
                          .class(
                            "font-display text-3xl leading-[1.08] font-semibold tracking-tight text-balance text-foreground sm:text-4xl"
                          )
                          .children(t(locale, "home_chat_heading")),
                        h.p
                          .class(
                            "mt-2 max-w-[56ch] text-sm leading-relaxed text-muted-foreground sm:text-base"
                          )
                          .children(t(locale, "chat_empty_subtitle")),
                        h.div.class("mt-6 flex flex-wrap gap-2").children(
                          h.button
                            .attr("type", "button")
                            .class(
                              "inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground-soft transition-colors hover:border-primary hover:bg-primary-tint hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            )
                            .on(
                              "click",
                              ChatPageMessage.ClickedStarterChip({
                                content: t(locale, "home_prompt_chip_1_query"),
                                baseMessages: [...effectiveSerialized],
                              })
                            )
                            .children(
                              IconMapPin(h, "size-4 shrink-0 text-primary"),
                              h.span.children(
                                t(locale, "home_prompt_chip_1_label")
                              )
                            ),
                          h.button
                            .attr("type", "button")
                            .class(
                              "inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground-soft transition-colors hover:border-primary hover:bg-primary-tint hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            )
                            .on(
                              "click",
                              ChatPageMessage.ClickedStarterChip({
                                content: t(locale, "home_prompt_chip_2_query"),
                                baseMessages: [...effectiveSerialized],
                              })
                            )
                            .children(
                              IconMusic(h, "size-4 shrink-0 text-primary"),
                              h.span.children(
                                t(locale, "home_prompt_chip_2_label")
                              )
                            ),
                          h.button
                            .attr("type", "button")
                            .class(
                              "inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground-soft transition-colors hover:border-primary hover:bg-primary-tint hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            )
                            .on(
                              "click",
                              ChatPageMessage.ClickedStarterChip({
                                content: t(locale, "home_prompt_chip_3_query"),
                                baseMessages: [...effectiveSerialized],
                              })
                            )
                            .children(
                              IconTicket(h, "size-4 shrink-0 text-primary"),
                              h.span.children(
                                t(locale, "home_prompt_chip_3_label")
                              )
                            ),
                          h.button
                            .attr("type", "button")
                            .class(
                              "inline-flex min-h-11 items-center gap-2 rounded-full border border-primary/50 bg-primary-tint/60 px-4 text-sm font-medium text-primary transition-colors hover:border-primary hover:bg-primary-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            )
                            .on(
                              "click",
                              ChatPageMessage.ClickedStarterChip({
                                content: t(
                                  locale,
                                  "chat_prompt_surprise_query"
                                ),
                                baseMessages: [...effectiveSerialized],
                              })
                            )
                            .children(
                              IconSparkles(h, "size-4 shrink-0"),
                              h.span.children(
                                t(locale, "chat_prompt_surprise_label")
                              )
                            )
                        ),
                        h.div.class("mt-8 w-full").children(
                          ConversationHistory(h, {
                            key: `conv-history-${userId ?? "guest"}-${props.conversationId ?? "root"}`,
                            props: {
                              userId,
                              activeConversationId: props.conversationId,
                              locale,
                            },
                          })
                        )
                      )
      ),
      h.div.class("shrink-0 bg-background").children(
        ChatInput(h, {
          key: `chat-input-${userId ?? "guest"}:${props.conversationId ?? ""}:${pinnedEvent?.id ?? ""}`,
          props: {
            canStop,
            disabled: isLoading || showConversationLoading,
            emphasized: false,
            initialValue: "",
            ...(pinnedEvent
              ? {
                  placeholder: t(locale, "chat_pinned_placeholder", {
                    name: pinnedEvent.name,
                  }),
                }
              : {}),
            locale,
          },
          onEmit: {
            Submitted: ({ content }) =>
              ChatPageMessage.SubmittedPrompt({
                content,
                baseMessages: [...effectiveSerialized],
              }),
            RequestedStop: () => ChatPageMessage.ClickedStop(),
          },
        })
      )
    );
  },
});

export const ChatPage = ChatPageNoDeps.pipe(
  Component.provide(ChatQueriesLayer)
);
