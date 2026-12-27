/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Mount, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import {
  formatBackgroundMetadataPills,
  type PublicEventBackground,
} from "#features/events/lib/event-background-card.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";

import { PublicEventBackgroundSchema } from "../api/BaEventosApi.ts";
import { t, type AppLocale } from "../i18n.ts";
import { IconArrowUpRight, IconPause, IconPlay } from "./Icons.ts";

const AudioStripMessage = UiSchema.TaggedEnum({
  ToggledPlay: {},
  AudioEvent: {
    playing: Schema.Boolean,
    currentTime: Schema.Finite,
    duration: Schema.Finite,
    audioError: Schema.Boolean,
  },
});

const AudioPreviewMount = Mount.makeStream(
  "ba-events/AudioPreviewMount",
  { args: { url: Schema.String, playToggleCount: Schema.Finite } },
  (node: HTMLAudioElement, _args, changes) =>
    Stream.callback<{
      readonly playing: boolean;
      readonly currentTime: number;
      readonly duration: number;
      readonly audioError: boolean;
    }>((queue) =>
      Effect.gen(function* () {
        let lastToggle = 0;
        let currentDuration = 30;
        let hasError = false;

        const emit = () =>
          Queue.offerUnsafe(queue, {
            playing: !node.paused && !node.ended,
            currentTime: node.currentTime || 0,
            duration: currentDuration,
            audioError: hasError,
          });

        const onPlay = () => emit();
        const onPause = () => emit();
        const onLoadedMetadata = () => {
          if (node.duration && Number.isFinite(node.duration)) {
            currentDuration = node.duration;
          }
          emit();
        };
        const onTimeUpdate = () => emit();
        const onEnded = () => {
          node.currentTime = 0;
          emit();
        };
        const onError = () => {
          hasError = true;
          emit();
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            node.addEventListener("play", onPlay);
            node.addEventListener("pause", onPause);
            node.addEventListener("loadedmetadata", onLoadedMetadata);
            node.addEventListener("timeupdate", onTimeUpdate);
            node.addEventListener("ended", onEnded);
            node.addEventListener("error", onError);
          }),
          () =>
            Effect.sync(() => {
              node.pause();
              node.removeEventListener("play", onPlay);
              node.removeEventListener("pause", onPause);
              node.removeEventListener("loadedmetadata", onLoadedMetadata);
              node.removeEventListener("timeupdate", onTimeUpdate);
              node.removeEventListener("ended", onEnded);
              node.removeEventListener("error", onError);
            })
        );

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.playToggleCount > lastToggle && !hasError) {
              lastToggle = next.playToggleCount;
              if (node.paused) {
                void node.play().catch(() => emit());
              } else {
                node.pause();
              }
            }
          })
        ).pipe(Effect.forkScoped);
      })
    )
);

const formatClock = (seconds: number): string => {
  const clamped = Math.max(
    0,
    Math.floor(Number.isFinite(seconds) ? seconds : 0)
  );
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
};

export const AudioPreviewStrip = Html.component({
  name: "AudioPreviewStrip",
  props: Schema.Struct({
    url: Schema.String,
    locale: Schema.Literals(["es", "en"]),
  }),
  model: Schema.Struct({
    playing: Schema.Boolean,
    currentTime: Schema.Finite,
    duration: Schema.Finite,
    audioError: Schema.Boolean,
    playToggleCount: Schema.Finite,
  }),
  message: AudioStripMessage,
}).make({
  init: () => ({
    playing: false,
    currentTime: 0,
    duration: 30,
    audioError: false,
    playToggleCount: 0,
  }),

  update: {
    ToggledPlay: ($) => $.evolve({ playToggleCount: (count) => count + 1 }),
    AudioEvent: ($, { playing, currentTime, duration, audioError }) =>
      $.evolve({ playing, currentTime, duration, audioError }),
  },

  view: (h, model) => {
    const props = h.props;
    const progressPct =
      model.duration > 0
        ? Math.min(100, Math.max(0, (model.currentTime / model.duration) * 100))
        : 0;

    const label = model.audioError
      ? t(props.locale, "event_bg_preview_unavailable")
      : model.playing
        ? t(props.locale, "event_bg_preview_pause")
        : t(props.locale, "event_bg_preview_listen");

    return h.div.class("mt-4 flex max-w-md items-center gap-3 py-1").children(
      h.button
        .attr("type", "button")
        .attr("disabled", model.audioError ? "" : undefined)
        .attr("aria-label", label)
        .class(
          "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-secondary disabled:text-ink-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        )
        .on("click", AudioStripMessage.ToggledPlay())
        .children(
          model.playing
            ? IconPause(h, "size-3.5")
            : IconPlay(h, "size-3.5 translate-x-[1px]")
        ),
      h.div.class("min-w-0 flex-1").children(
        h.div.class("flex items-center justify-between gap-2 text-xs").children(
          h.span
            .attr("aria-live", "polite")
            .class("truncate font-medium text-foreground")
            .children(
              model.audioError
                ? t(props.locale, "event_bg_preview_unavailable")
                : t(props.locale, "event_bg_preview_listen")
            ),
          h.span
            .class("shrink-0 font-mono text-[11px] text-ink-faint tabular-nums")
            .children(
              `${formatClock(model.currentTime)} / ${formatClock(model.duration)}`
            )
        ),
        h.div
          .attrs({
            role: "progressbar",
            "aria-label": t(props.locale, "event_bg_preview_progress"),
            "aria-valuemin": "0",
            "aria-valuemax": String(Math.round(model.duration)),
            "aria-valuenow": String(Math.round(model.currentTime)),
          })
          .class("mt-1.5 h-1 w-full overflow-hidden rounded-full bg-secondary")
          .children(
            h.div
              .class(
                "h-full rounded-full bg-primary transition-[width] duration-150"
              )
              .style({ width: `${progressPct}%` })
          )
      ),
      h.audio.attrs({ src: props.url, preload: "none" }).onMount(
        AudioPreviewMount({
          url: props.url,
          playToggleCount: model.playToggleCount,
        }).pipe(Mount.map((state) => AudioStripMessage.AudioEvent(state)))
      )
    );
  },
});

export const EventBackgroundCard = <M>(
  h: Html.H<M>,
  input: {
    readonly background: PublicEventBackground;
    readonly eventName: string;
    readonly locale: AppLocale;
    readonly headingId?: string;
  }
): View.Content<M> | null => {
  const { background, eventName, locale } = input;
  const headingId = input.headingId ?? "event-background-heading";
  const eyebrow =
    getSurfaceCopy(locale).eventBackground.eyebrows[background.eyebrowKind];
  const summary =
    locale === "en"
      ? (background.contextEn ?? background.contextEs ?? "")
      : (background.contextEs ?? background.contextEn ?? "");
  const summaryLang =
    locale === "en" && !background.contextEn && background.contextEs
      ? "es"
      : locale === "es" && !background.contextEs && background.contextEn
        ? "en"
        : undefined;
  const pills = formatBackgroundMetadataPills(background, eventName, locale);
  const links = background.previewLinks;
  const hasMediaLinks = Boolean(
    links.youtubeTrailerUrl || links.bandcampUrl || links.appleMusicUrl
  );
  const hasContent = Boolean(
    summary || pills.length > 0 || hasMediaLinks || links.audioPreviewUrl
  );
  if (!hasContent) return null;

  const newTabHint = t(locale, "event_bg_new_tab_hint");

  return h.section
    .attrs({
      "aria-labelledby": headingId,
      "data-section": "event-background",
    })
    .class("max-w-[64ch]")
    .children(
      h.h2
        .attr("id", headingId)
        .class(
          "text-[11px] font-semibold tracking-[0.12em] text-ink-faint uppercase"
        )
        .children(eyebrow),
      summary &&
        h.p
          .attrs(summaryLang ? { lang: summaryLang } : {})
          .class(
            "mt-2.5 text-sm leading-[1.68] text-foreground-secondary sm:text-[15px]"
          )
          .children(summary),
      pills.length > 0 &&
        h.ul
          .attr("aria-label", t(locale, "event_bg_details_label"))
          .class(
            `${summary ? "mt-3.5" : "mt-2.5"} flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint`
          )
          .children(
            pills.flatMap((pill, idx) => [
              ...(idx > 0
                ? [
                    h.li
                      .key(`sep-${idx}`)
                      .attr("aria-hidden", "true")
                      .class("text-ink-dim select-none")
                      .children("·"),
                  ]
                : []),
              h.li.key(pill).children(pill),
            ])
          ),
      links.audioPreviewUrl &&
        AudioPreviewStrip(h, {
          key: links.audioPreviewUrl,
          props: { url: links.audioPreviewUrl, locale },
        }),
      hasMediaLinks &&
        h.div
          .class("mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1")
          .children(
            links.youtubeTrailerUrl &&
              h.a
                .attrs({
                  href: links.youtubeTrailerUrl,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 transition-colors hover:text-primary-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                )
                .children(
                  IconPlay(h, "size-3.5"),
                  h.span.children(t(locale, "event_bg_watch_trailer")),
                  h.span.class("sr-only").children(newTabHint)
                ),
            links.bandcampUrl &&
              h.a
                .attrs({
                  href: links.bandcampUrl,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex min-h-9 items-center gap-1 text-sm font-medium text-primary underline-offset-4 transition-colors hover:text-primary-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                )
                .children(
                  h.span.children("Bandcamp"),
                  IconArrowUpRight(h, "size-3.5 shrink-0"),
                  h.span.class("sr-only").children(newTabHint)
                ),
            links.appleMusicUrl &&
              h.a
                .attrs({
                  href: links.appleMusicUrl,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex min-h-9 items-center gap-1 text-sm font-medium text-primary underline-offset-4 transition-colors hover:text-primary-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                )
                .children(
                  h.span.children("Apple Music"),
                  IconArrowUpRight(h, "size-3.5 shrink-0"),
                  h.span.class("sr-only").children(newTabHint)
                )
          ),
      background.sources.length > 0 &&
        h.p
          .class(
            "mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint"
          )
          .children(
            h.span.children(t(locale, "event_bg_sources_label")),
            ...background.sources.flatMap((src, idx) => [
              ...(idx > 0
                ? [
                    h.span
                      .key(`src-sep-${idx}`)
                      .attr("aria-hidden", "true")
                      .children("·"),
                  ]
                : []),
              h.a
                .key(src.url)
                .attrs({
                  href: src.url,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "underline-offset-4 transition-colors hover:text-muted-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                )
                .children(
                  src.domain,
                  h.span.class("sr-only").children(newTabHint)
                ),
            ])
          )
    );
};

export { PublicEventBackgroundSchema };
