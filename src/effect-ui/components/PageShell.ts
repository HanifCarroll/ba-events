import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { twMerge } from "tailwind-merge";

export type PageShellWidth = "narrow" | "reading" | "detail" | "wide";

export type PageHeaderMode = "display" | "compact";

export type PageShellChild<M, R = never> =
  | View.Content<M, R>
  | string
  | false
  | null
  | undefined;

export const PAGE_SHELL_CLASSES: Record<PageShellWidth, string> = {
  narrow: "ba-shell-narrow px-4 sm:px-6",
  reading: "ba-shell-reading px-4 sm:px-6",
  detail: "ba-shell-detail px-4 sm:px-6 lg:px-8",
  wide: "ba-shell-wide px-4 sm:px-8 lg:px-12",
};

export interface PageShellOptions<M, R = never> {
  readonly width: PageShellWidth;
  readonly tag?: "div" | "section" | "article" | "main" | "header" | "footer";
  readonly class?: string | undefined;
  readonly attrs?: Readonly<Record<string, string | undefined>> | undefined;
  readonly children?:
    | PageShellChild<M, R>
    | ReadonlyArray<PageShellChild<M, R>>
    | undefined;
}

export function PageShell<M, R = never>(
  h: Html.H<M>,
  options: PageShellOptions<M, R>
) {
  const cls = twMerge(PAGE_SHELL_CLASSES[options.width], options.class);
  const tag = options.tag ?? "section";
  const base =
    tag === "article"
      ? h.article
      : tag === "main"
        ? h.main
        : tag === "header"
          ? h.header
          : tag === "footer"
            ? h.footer
            : tag === "div"
              ? h.div
              : h.section;
  const el = options.attrs
    ? base.attrs(options.attrs).class(cls)
    : base.class(cls);
  const children: ReadonlyArray<PageShellChild<M, R>> = Array.isArray(
    options.children
  )
    ? options.children
    : options.children !== undefined
      ? [options.children]
      : [];
  return el.children(...children);
}

export interface PageHeaderOptions<M> {
  readonly mode: PageHeaderMode;
  readonly title: string;
  readonly titleId?: string | undefined;
  readonly eyebrow?: string | undefined;
  readonly lead?: string | undefined;
  readonly actions?: PageShellChild<M> | undefined;
  readonly class?: string | undefined;
}

export function PageHeader<M>(h: Html.H<M>, options: PageHeaderOptions<M>) {
  const titleClass =
    options.mode === "display"
      ? "font-display text-2xl leading-tight font-bold text-foreground sm:text-4xl"
      : "text-xl font-semibold tracking-tight text-foreground sm:text-2xl";

  const leadClass =
    options.mode === "display"
      ? "mt-2 max-w-[68ch] text-sm leading-relaxed text-muted-foreground sm:text-base"
      : "mt-1.5 max-w-[64ch] text-sm text-muted-foreground";

  const titleEl = options.titleId
    ? h.h1.attr("id", options.titleId).class(titleClass).children(options.title)
    : h.h1.class(titleClass).children(options.title);

  return h.div
    .class(twMerge("space-y-2", options.class))
    .children(
      options.eyebrow &&
        h.p
          .class(
            "text-xs font-semibold tracking-wider text-ink-faint uppercase"
          )
          .children(options.eyebrow),
      options.actions
        ? h.div
            .class(
              "flex flex-wrap items-start justify-between gap-3 sm:items-center"
            )
            .children(titleEl, options.actions)
        : titleEl,
      options.lead && h.p.class(leadClass).children(options.lead)
    );
}
