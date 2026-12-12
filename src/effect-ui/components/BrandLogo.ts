import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export const BrandLogo = <M>(h: Html.H<M>): View.Content<M> =>
  h.img
    .attrs({
      src: "/logo.svg",
      alt: "BA Eventos",
      width: "900",
      height: "198",
    })
    .class("block h-7 w-auto lg:h-9");
