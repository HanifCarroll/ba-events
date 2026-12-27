/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import {
  artworkSrcset,
  isResponsiveArtworkUrl,
} from "#features/events/lib/artwork-delivery.ts";
import { getArtworkAspectRatio } from "#features/events/lib/event-art.ts";

export const EventArtworkProps = Schema.Struct({
  imageUrl: Schema.String,
  eventId: Schema.optional(Schema.String),
  sizes: Schema.optional(Schema.String),
  imageWidth: Schema.optional(Schema.NullOr(Schema.Finite)),
  imageHeight: Schema.optional(Schema.NullOr(Schema.Finite)),
  aspectRatio: Schema.optional(Schema.NullOr(Schema.String)),
  crop: Schema.optional(Schema.Boolean),
  blurFill: Schema.optional(Schema.Boolean),
  alt: Schema.optional(Schema.String),
  loading: Schema.optional(Schema.Literals(["lazy", "eager"])),
  fetchpriority: Schema.optional(Schema.Literals(["high", "low", "auto"])),
  className: Schema.optional(Schema.String),
});

const EventArtworkMessage = UiSchema.TaggedEnum({
  FailedImage: { url: Schema.String },
});

export const EventArtwork = Html.component({
  name: "EventArtwork",
  props: EventArtworkProps,
  model: Schema.Struct({ failedUrl: Schema.NullOr(Schema.String) }),
  message: EventArtworkMessage,
}).make({
  init: () => ({ failedUrl: null }),

  update: {
    FailedImage: ($, { url }) => $.evolve({ failedUrl: url }),
  },

  view: (h, model) => {
    const props = h.props;
    const sizes = props.sizes ?? "100vw";
    const alt = props.alt ?? "";
    const loading = props.loading ?? "lazy";
    const fetchpriority = props.fetchpriority ?? "auto";
    const className = props.className ?? "";
    const crop = props.crop ?? false;
    const blurFill = props.blurFill ?? false;
    const imageWidth = props.imageWidth ?? null;
    const imageHeight = props.imageHeight ?? null;

    const responsive =
      props.eventId &&
      model.failedUrl !== props.imageUrl &&
      isResponsiveArtworkUrl(props.eventId, props.imageUrl)
        ? artworkSrcset(props.eventId, props.imageUrl, imageWidth)
        : undefined;

    const ratio = crop
      ? "4 / 5"
      : (props.aspectRatio ?? getArtworkAspectRatio(imageWidth, imageHeight));

    const renderPicture = (decorative: boolean) =>
      h.picture.class("contents").children(
        ...(responsive
          ? [
              h.source.attrs({
                type: "image/webp",
                srcset: responsive,
                sizes: decorative ? "160px" : sizes,
              }),
            ]
          : []),
        h.img
          .attrs({
            src: props.imageUrl,
            alt: decorative ? "" : alt,
            loading: decorative ? "lazy" : loading,
            decoding: "async",
            fetchpriority: decorative ? "low" : fetchpriority,
            ...(decorative ? { "aria-hidden": "true" } : {}),
            ...(imageWidth ? { width: String(imageWidth) } : {}),
            ...(imageHeight ? { height: String(imageHeight) } : {}),
          })
          .class(
            decorative
              ? "absolute inset-0 h-full w-full scale-110 object-cover opacity-55 blur-xl saturate-125"
              : crop
                ? "block h-full w-full object-cover"
                : blurFill
                  ? "relative block h-full w-full object-contain"
                  : "block h-full w-full object-contain"
          )
          .on("error", () =>
            EventArtworkMessage.FailedImage({ url: props.imageUrl })
          )
      );

    return h.div
      .class(
        `relative overflow-hidden rounded-[2px] bg-surface-subtle ${className}`
      )
      .style({ aspectRatio: ratio })
      .children(blurFill && renderPicture(true), renderPicture(false));
  },
});
