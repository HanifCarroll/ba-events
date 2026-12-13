import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { HomeAgendaCardItem } from "../api/BaEventosApi.ts";
import { EventArtwork } from "./EventArtwork.ts";

export const HomeFlyerCollage = <M>(
  h: Html.H<M>,
  flyers: ReadonlyArray<HomeAgendaCardItem>
): View.Content<M> =>
  h.div.class("collage relative hidden h-full md:block").children(
    flyers.map((flyer) =>
      h.a
        .key(flyer.id)
        .class("flyer")
        .attrs({
          href: `/events/${encodeURIComponent(flyer.id)}`,
          "aria-label": flyer.name,
        })
        .children(
          EventArtwork(h, {
            key: `flyer-${flyer.id}`,
            props: {
              eventId: flyer.id,
              imageUrl: flyer.image_url,
              imageWidth: flyer.image_width ?? null,
              imageHeight: flyer.image_height ?? null,
              sizes: "auto, 132px",
              crop: true,
              className: "rounded-[1px]! bg-[#1d1d23]!",
            },
          })
        )
    )
  );
