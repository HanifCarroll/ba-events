/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import {
  BARRIO_MAP_LABELS,
  BARRIO_MAP_PATHS,
  BARRIO_MAP_VIEWBOX,
} from "#features/discovery/lib/barrio-map-paths.ts";
import { getSurfaceCopy } from "#shared/copy/index.ts";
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
  if (isActive) return "var(--color-primary)";
  if (dimmed) return "var(--color-surface-recessed)";
  if (entry.weeklyCount > 0) {
    const ratio = entry.weeklyCount / maxWeekly;
    if (entry.weeklyCount >= 12 || ratio >= 0.65) {
      return "var(--color-primary-muted)";
    }
    if (entry.weeklyCount >= 4 || ratio >= 0.25) {
      return "var(--color-primary-tint-border)";
    }
    return "var(--color-primary-tint)";
  }
  if (entry.laterCount > 0) return "var(--color-surface-hover)";
  return "var(--color-surface-subtle)";
}

function strokeFor(
  entry: BarrioEntry,
  isActive: boolean,
  dimmed: boolean
): string {
  if (isActive) return "var(--color-field)";
  if (dimmed) return "var(--color-surface-hover)";
  if (entry.weeklyCount > 0) return "var(--color-primary-tint-border)";
  if (entry.laterCount > 0) return "var(--color-border-strong)";
  return "var(--color-border-subtle)";
}

function labelFill(
  entry: BarrioEntry,
  maxWeekly: number,
  isActive: boolean,
  dimmed: boolean
): string {
  if (isActive) return "var(--color-background)";
  if (dimmed) return "var(--color-ink-dim)";
  if (entry.weeklyCount >= 12 || entry.weeklyCount / maxWeekly >= 0.65) {
    return "var(--color-background)";
  }
  if (entry.weeklyCount > 0) return "var(--color-foreground-soft)";
  return "var(--color-ink-faint)";
}

function describeCounts(entry: BarrioEntry, lang: "es" | "en"): string {
  const c = getSurfaceCopy(lang).discovery.barrioMiniMap;
  if (entry.weeklyCount > 0) {
    const week = c.weeklyCount(entry.weeklyCount);
    return entry.todayCount > 0
      ? `${week}${c.todaySuffix(entry.todayCount)}`
      : week;
  }
  if (entry.laterCount > 0) {
    return `${c.upcomingCount(entry.laterCount)}${entry.nextDateLabel ? c.nextDateSuffix(entry.nextDateLabel) : ""}`;
  }
  return c.noEvents;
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

    const copy = getSurfaceCopy(lang).discovery.barrioMiniMap;

    const ariaTitle = (entry: BarrioEntry) =>
      `${entry.name}: ${describeCounts(entry, lang)}`;

    return h.aside
      .attr("data-section", "barrio-minimap")
      .class("rounded-2xl border border-border bg-card p-4")
      .children(
        h.div
          .class(
            "mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5"
          )
          .children(
            h.h2
              .class("text-sm font-semibold text-foreground")
              .children(copy.title),
            h.div
              .attr("aria-hidden", "true")
              .class(
                "flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-ink-subtle"
              )
              .children(
                h.span
                  .class("inline-flex items-center gap-1 whitespace-nowrap")
                  .children(
                    h.span.class(
                      "inline-block size-2.5 shrink-0 rounded-xs border border-border-subtle bg-surface-subtle"
                    ),
                    copy.legendQuiet
                  ),
                h.span
                  .class("inline-flex items-center gap-1 whitespace-nowrap")
                  .children(
                    h.span.class(
                      "inline-block size-2.5 shrink-0 rounded-xs border border-border-strong bg-surface-hover"
                    ),
                    copy.legendLater
                  ),
                h.span
                  .class("inline-flex items-center gap-1 whitespace-nowrap")
                  .children(
                    h.span.class(
                      "inline-block size-2.5 shrink-0 rounded-xs bg-primary-muted"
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
            "mt-2 flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-recessed px-3 py-2 text-xs"
          )
          .children(
            activeBarrio
              ? [
                  h.div
                    .class("min-w-0")
                    .children(
                      h.p
                        .class("truncate font-semibold text-foreground")
                        .children(activeBarrio.name),
                      h.p
                        .class("truncate text-muted-foreground")
                        .children(describeCounts(activeBarrio, lang))
                    ),
                  h.a
                    .attr("href", activeBarrio.href)
                    .class(
                      "shrink-0 font-semibold text-primary underline underline-offset-4"
                    )
                    .children(copy.openLabel),
                ]
              : h.p.class("text-ink-subtle").children(copy.prompt)
          )
      );
  },
});
