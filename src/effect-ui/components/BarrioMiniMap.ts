/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import {
  BARRIO_MAP_LABELS,
  BARRIO_MAP_PATHS,
  BARRIO_MAP_VIEWBOX,
} from "#features/discovery/lib/barrio-map-paths.ts";
import type { Neighborhood } from "#shared/lib/types.ts";

import { BarrioIndexEntrySchema } from "../api/BaEventosApi.ts";
import { AppRoute } from "../routes.ts";

type BarrioEntry = typeof BarrioIndexEntrySchema.Type;

export const BarrioMiniMapProps = Schema.Struct({
  barrios: Schema.Array(BarrioIndexEntrySchema),
  lang: Schema.Literals(["es", "en"]),
  matchedSlugs: Schema.NullOr(Schema.Array(Schema.String)),
});

const BarrioMiniMapMessage = UiSchema.TaggedEnum({
  ActivatedBarrio: { slug: Schema.NullOr(Schema.String) },
  OpenedBarrio: { href: Schema.String },
});

const labelSet = new Set<string>(BARRIO_MAP_LABELS);

function fillFor(
  entry: BarrioEntry,
  maxWeekly: number,
  isActive: boolean,
  dimmed: boolean
): string {
  if (isActive) return "#d0ff36";
  if (dimmed) return "#151518";
  if (entry.weeklyCount > 0) {
    const ratio = entry.weeklyCount / maxWeekly;
    if (entry.weeklyCount >= 12 || ratio >= 0.65) return "#97bd26";
    if (entry.weeklyCount >= 4 || ratio >= 0.25) return "#485c16";
    return "#263010";
  }
  if (entry.laterCount > 0) return "#22242c";
  return "#18181c";
}

function strokeFor(
  entry: BarrioEntry,
  isActive: boolean,
  dimmed: boolean
): string {
  if (isActive) return "#ffffff";
  if (dimmed) return "#232329";
  if (entry.weeklyCount > 0) return "#3a471a";
  if (entry.laterCount > 0) return "#4a4a55";
  return "#2e2e35";
}

function labelFill(
  entry: BarrioEntry,
  maxWeekly: number,
  isActive: boolean,
  dimmed: boolean
): string {
  if (isActive) return "#101012";
  if (dimmed) return "#5c5c66";
  if (entry.weeklyCount >= 12 || entry.weeklyCount / maxWeekly >= 0.65) {
    return "#101012";
  }
  if (entry.weeklyCount > 0) return "#eeeeef";
  return "#9a9aa6";
}

function describeCounts(entry: BarrioEntry, lang: "es" | "en"): string {
  if (lang === "en") {
    if (entry.weeklyCount > 0) {
      const week = `${entry.weeklyCount} ${entry.weeklyCount === 1 ? "event" : "events"} this week`;
      return entry.todayCount > 0
        ? `${week} · ${entry.todayCount} today`
        : week;
    }
    if (entry.laterCount > 0) {
      return `${entry.laterCount} upcoming${entry.nextDateLabel ? ` · next ${entry.nextDateLabel}` : ""}`;
    }
    return "No events this week · see nearby";
  }
  if (entry.weeklyCount > 0) {
    const week = `${entry.weeklyCount} ${entry.weeklyCount === 1 ? "evento" : "eventos"} esta semana`;
    return entry.todayCount > 0 ? `${week} · ${entry.todayCount} hoy` : week;
  }
  if (entry.laterCount > 0) {
    return `${entry.laterCount} ${entry.laterCount === 1 ? "próximo" : "próximos"}${entry.nextDateLabel ? ` · próximo ${entry.nextDateLabel}` : ""}`;
  }
  return "Sin eventos esta semana · ver cercanos";
}

export const BarrioMiniMap = Html.component({
  name: "BarrioMiniMap",
  props: BarrioMiniMapProps,
  model: Schema.Struct({ activeSlug: Schema.NullOr(Schema.String) }),
  message: BarrioMiniMapMessage,
}).make({
  init: () => ({ activeSlug: null }),

  update: {
    ActivatedBarrio: ($, { slug }) => $.evolve({ activeSlug: slug }),
    OpenedBarrio: ($, { href }) => {
      const parsed = AppRoute.parse(href);
      if (parsed._tag === "None") return $.model;
      return $.run(Router.push(AppRoute, parsed.value).pipe(Command.asNoop));
    },
  },

  view: (h, model) => {
    const props = h.props;
    const { barrios, lang } = props;
    const matched = props.matchedSlugs ? new Set(props.matchedSlugs) : null;
    const maxWeekly = Math.max(1, ...barrios.map((b) => b.weeklyCount));
    const bySlug = new Map(barrios.map((b) => [b.slug, b]));
    const activeBarrio = model.activeSlug
      ? (bySlug.get(model.activeSlug) ?? null)
      : null;

    const copy =
      lang === "en"
        ? {
            title: "Buenos Aires map",
            ariaLabel: "Interactive map of Buenos Aires neighborhoods",
            prompt: "Hover or tap a neighborhood on the map",
            legendQuiet: "No listings",
            legendLater: "Later",
            legendActive: "More this week",
            openLabel: "Open",
          }
        : {
            title: "Mapa de CABA",
            ariaLabel: "Mapa interactivo de los barrios de Buenos Aires",
            prompt: "Pasá el cursor o tocá un barrio en el mapa",
            legendQuiet: "Sin fechas",
            legendLater: "Próximo",
            legendActive: "Más esta semana",
            openLabel: "Ver",
          };

    const ariaTitle = (entry: BarrioEntry) =>
      `${entry.name}: ${describeCounts(entry, lang)}`;

    return h.aside
      .attr("data-section", "barrio-minimap")
      .class("rounded-2xl border border-[#3b3b42] bg-[#19191d] p-4")
      .children(
        h.div
          .class(
            "mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5"
          )
          .children(
            h.h2
              .class("text-sm font-semibold text-[#f6f6f7]")
              .children(copy.title),
            h.div
              .attr("aria-hidden", "true")
              .class(
                "flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#b4b4c0]"
              )
              .children(
                h.span
                  .class("inline-flex items-center gap-1 whitespace-nowrap")
                  .children(
                    h.span.class(
                      "inline-block size-2.5 shrink-0 rounded-xs border border-[#2e2e35] bg-[#18181c]"
                    ),
                    copy.legendQuiet
                  ),
                h.span
                  .class("inline-flex items-center gap-1 whitespace-nowrap")
                  .children(
                    h.span.class(
                      "inline-block size-2.5 shrink-0 rounded-xs border border-[#4a4a55] bg-[#22242c]"
                    ),
                    copy.legendLater
                  ),
                h.span
                  .class("inline-flex items-center gap-1 whitespace-nowrap")
                  .children(
                    h.span.class(
                      "inline-block size-2.5 shrink-0 rounded-xs bg-[#97bd26]"
                    ),
                    copy.legendActive
                  )
              )
          ),
        h.div.class("relative mx-auto max-w-[360px]").children(
          h.svg
            .attrs({
              viewBox: BARRIO_MAP_VIEWBOX,
              role: "img",
              "aria-label": copy.ariaLabel,
            })
            .class("h-auto w-full select-none")
            .children(
              ...barrios.map((barrio) => {
                const shape = BARRIO_MAP_PATHS[barrio.name as Neighborhood];
                const isActive = model.activeSlug === barrio.slug;
                const dimmed = matched !== null && !matched.has(barrio.slug);
                return h.g
                  .key(`shape-${barrio.slug}`)
                  .attrs({
                    role: "link",
                    tabindex: "0",
                    "data-barrio-slug": barrio.slug,
                    "aria-label": ariaTitle(barrio),
                  })
                  .class("cursor-pointer focus:outline-none")
                  .on("pointerenter", () =>
                    BarrioMiniMapMessage.ActivatedBarrio({ slug: barrio.slug })
                  )
                  .on("pointerleave", () =>
                    model.activeSlug === barrio.slug
                      ? BarrioMiniMapMessage.ActivatedBarrio({ slug: null })
                      : undefined
                  )
                  .on("focus", () =>
                    BarrioMiniMapMessage.ActivatedBarrio({ slug: barrio.slug })
                  )
                  .on("blur", () =>
                    model.activeSlug === barrio.slug
                      ? BarrioMiniMapMessage.ActivatedBarrio({ slug: null })
                      : undefined
                  )
                  .on("click", () =>
                    BarrioMiniMapMessage.OpenedBarrio({ href: barrio.href })
                  )
                  .on(
                    "keydown",
                    (e) =>
                      e.key === "Enter" || e.key === " "
                        ? BarrioMiniMapMessage.OpenedBarrio({
                            href: barrio.href,
                          })
                        : undefined,
                    { preventDefault: true }
                  )
                  .children(
                    h.path
                      .attrs({
                        d: shape.d,
                        fill: fillFor(barrio, maxWeekly, isActive, dimmed),
                        "fill-rule": "evenodd",
                        stroke: strokeFor(barrio, isActive, dimmed),
                        "stroke-width": isActive ? "2" : "1",
                        "stroke-linejoin": "round",
                      })
                      .class("transition-colors duration-150")
                  );
              }),
              ...barrios.flatMap((barrio) => {
                const shape = BARRIO_MAP_PATHS[barrio.name as Neighborhood];
                const isActive = model.activeSlug === barrio.slug;
                const dimmed = matched !== null && !matched.has(barrio.slug);
                const show =
                  isActive ||
                  (labelSet.has(barrio.name) &&
                    (!matched || matched.has(barrio.slug)));
                if (!show) return [];
                return [
                  h.svgText
                    .key(`label-${barrio.slug}`)
                    .attrs({
                      x: String(shape.x),
                      y: String(shape.y),
                      "text-anchor": "middle",
                      "dominant-baseline": "central",
                      fill: labelFill(barrio, maxWeekly, isActive, dimmed),
                      "font-size": isActive ? "14" : "11",
                      "font-weight": isActive ? "700" : "500",
                    })
                    .class("pointer-events-none")
                    .children(barrio.name),
                ];
              })
            )
        ),
        h.div
          .attr("aria-live", "polite")
          .class(
            "mt-2 flex min-h-11 items-center justify-between gap-3 rounded-xl border border-[#2d2d34] bg-[#121215] px-3 py-2 text-xs"
          )
          .children(
            activeBarrio
              ? [
                  h.div
                    .class("min-w-0")
                    .children(
                      h.p
                        .class("truncate font-semibold text-[#f6f6f7]")
                        .children(activeBarrio.name),
                      h.p
                        .class("truncate text-[#ccccd4]")
                        .children(describeCounts(activeBarrio, lang))
                    ),
                  h.a
                    .attr("href", activeBarrio.href)
                    .class(
                      "shrink-0 font-semibold text-[#d0ff36] underline underline-offset-4"
                    )
                    .children(copy.openLabel),
                ]
              : h.p.class("text-[#a5a5b2]").children(copy.prompt)
          )
      );
  },
});
