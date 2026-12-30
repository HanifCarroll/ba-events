import { Command, Component, Mount } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

import { LOCALE_COOKIE_NAME } from "#shared/copy/index.ts";
import {
  track,
  trackAgendaCardClick,
  trackEventAgendaClick,
  type AgendaCardSurface,
} from "#shared/lib/analytics.ts";

export const SetLocaleCookie = Command.make(
  "ba-events/SetLocaleCookie",
  { args: { locale: Schema.Literals(["es", "en"]) } },
  ({ locale }) =>
    Effect.sync(() => {
      if (typeof document === "undefined") return Component.noop;
      /* oxlint-disable-next-line unicorn/no-document-cookie -- explicit cookie persistence for SSR locale */
      document.cookie = `${LOCALE_COOKIE_NAME}=${locale}; path=/; max-age=34560000; samesite=lax`;
      return Component.noop;
    })
);

export const CopyToClipboard = Command.make(
  "ba-events/CopyToClipboard",
  {
    args: { text: Schema.String },
  },
  ({ text }) =>
    Effect.tryPromise({
      try: async () => {
        if (typeof navigator === "undefined" || !navigator.clipboard) {
          return false;
        }
        await navigator.clipboard.writeText(text);
        return true;
      },
      catch: () => false,
    }).pipe(Effect.orElseSucceed(() => false))
);

export const ShareOutcomeSchema = Schema.Literals([
  "shared",
  "copied",
  "cancelled",
]);

export const ShareOrCopyUrl = Command.make(
  "ba-events/ShareOrCopyUrl",
  {
    args: {
      title: Schema.String,
      text: Schema.String,
      url: Schema.String,
    },
  },
  ({ title, text, url }) =>
    Effect.tryPromise({
      try: async (): Promise<"shared" | "copied" | "cancelled"> => {
        if (typeof navigator !== "undefined" && navigator.share) {
          await navigator.share({ title, text, url });
          return "shared";
        }
        if (typeof navigator !== "undefined" && navigator.clipboard) {
          await navigator.clipboard.writeText(url);
          return "copied";
        }
        return "cancelled";
      },
      catch: () => "cancelled" as const,
    }).pipe(Effect.orElseSucceed(() => "cancelled" as const))
);

export const OpenExternalUrl = Command.make(
  "ba-events/OpenExternalUrl",
  { args: { url: Schema.String } },
  ({ url }) =>
    Effect.sync(() => {
      if (typeof window !== "undefined") {
        window.open(url, "_blank", "noopener,noreferrer");
      }
      return Component.noop;
    })
);

export const TrackAnalytics = Command.make(
  "ba-events/TrackAnalytics",
  {
    args: {
      event: Schema.String,
      props: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    },
  },
  ({ event, props }) =>
    Effect.sync(() => {
      track(event as Parameters<typeof track>[0], props);
      return Component.noop;
    })
);

export const TrackAgendaCard = Command.make(
  "ba-events/TrackAgendaCard",
  {
    args: {
      eventId: Schema.String,
      surface: Schema.Literals([
        "home",
        "discovery",
        "saved_page",
        "event_detail",
        "chat",
      ]),
      linkType: Schema.Literals(["event_detail", "source", "ask"]),
    },
  },
  ({ eventId, surface, linkType }) =>
    Effect.sync(() => {
      if (linkType === "ask") {
        track("chat:event_clicked", { event_id: eventId, source: surface });
      } else {
        trackAgendaCardClick(eventId, surface as AgendaCardSurface, linkType);
      }
      return Component.noop;
    })
);

export const TrackEventAgenda = Command.make(
  "ba-events/TrackEventAgenda",
  {
    args: {
      eventId: Schema.String,
      surface: Schema.Literals(["event_detail"]),
      linkKind: Schema.Literals(["barrio", "city"]),
    },
  },
  ({ eventId, linkKind }) =>
    Effect.sync(() => {
      trackEventAgendaClick(eventId, linkKind);
      return Component.noop;
    })
);

export const ScrollElementToTop = Mount.make(
  "ba-events/ScrollElementToTop",
  { args: { trigger: Schema.Finite } },
  (node: HTMLElement, args) =>
    Effect.sync(() => {
      if (args.trigger <= 0) return;
      node.scrollTo({ top: 0, behavior: "smooth" });
    })
);

export const HomeScrollMount = Mount.makeStream(
  "ba-events/HomeScrollMount",
  { args: { trigger: Schema.Finite } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<boolean>((queue) =>
      Effect.gen(function* () {
        let lastTrigger = args.trigger;
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.trigger > lastTrigger) {
              lastTrigger = next.trigger;
              node.scrollTo({ top: 0, behavior: "smooth" });
            }
          })
        ).pipe(Effect.forkScoped);

        const check = () => {
          const past = node.scrollTop > 2 * node.clientHeight;
          const atEnd =
            node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
          Queue.offerUnsafe(queue, past || (atEnd && node.scrollTop > 0));
        };
        node.addEventListener("scroll", check, { passive: true });
        window.addEventListener("resize", check, { passive: true });
        check();
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            node.removeEventListener("scroll", check);
            window.removeEventListener("resize", check);
          })
        );
      })
    )
);

export const ObserveScrollVisibility = Mount.makeStream(
  "ba-events/ObserveScrollVisibility",
  { args: {} },
  (node: HTMLElement) =>
    Stream.callback<boolean>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const check = () => {
            const past = node.scrollTop > 2 * node.clientHeight;
            const atEnd =
              node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
            Queue.offerUnsafe(queue, past || (atEnd && node.scrollTop > 0));
          };
          node.addEventListener("scroll", check, { passive: true });
          window.addEventListener("resize", check, { passive: true });
          check();
          return () => {
            node.removeEventListener("scroll", check);
            window.removeEventListener("resize", check);
          };
        }),
        (cleanup) => Effect.sync(cleanup)
      )
    )
);

export const AutoResizeTextarea = Mount.makeStream(
  "ba-events/AutoResizeTextarea",
  { args: { value: Schema.String } },
  (node: HTMLTextAreaElement, _args, changes) =>
    Stream.callback<boolean>((queue) =>
      Effect.gen(function* () {
        const resize = () => {
          node.style.height = "auto";
          node.style.height = `${Math.min(node.scrollHeight, 128)}px`;
        };
        yield* Stream.runForEach(changes, () => Effect.sync(resize)).pipe(
          Effect.forkScoped
        );
        resize();
        Queue.offerUnsafe(queue, true);
      })
    )
);

export const FocusElementMount = Mount.make(
  "ba-events/FocusElement",
  { args: { active: Schema.Boolean } },
  (node: HTMLElement, args) =>
    Effect.sync(() => {
      if (args.active) node.focus();
    })
);
