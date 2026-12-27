import type { View } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import type { Html } from "@effect/ui/html";
import { twMerge } from "tailwind-merge";

export type BaButtonVariant =
  | "primary"
  | "outline"
  | "tint"
  | "secondary"
  | "ghost"
  | "destructive"
  | "link";

export type BaButtonSize = "default" | "sm" | "lg" | "pill" | "icon";

const BASE_CLASSES =
  "ba-focus-ring inline-flex shrink-0 items-center justify-center font-medium transition-colors disabled:pointer-events-none disabled:opacity-50";

const VARIANT_CLASSES: Record<BaButtonVariant, string> = {
  primary:
    "bg-primary font-semibold text-primary-foreground hover:bg-primary-hover",
  outline:
    "border border-border bg-card text-foreground-secondary hover:border-primary hover:bg-primary-tint-subtle hover:text-primary",
  tint: "border border-border text-primary hover:border-primary hover:bg-primary-tint",
  secondary:
    "border border-border-subtle bg-surface-subtle text-foreground-secondary hover:border-primary hover:bg-primary-tint-subtle hover:text-primary",
  ghost: "text-ink-subtle hover:bg-card hover:text-foreground",
  destructive:
    "bg-destructive font-semibold text-destructive-foreground hover:bg-destructive/90",
  link: "text-primary underline-offset-4 hover:underline",
};

const SIZE_CLASSES: Record<BaButtonSize, string> = {
  default: "min-h-10 gap-2 rounded-lg px-4 text-sm",
  sm: "min-h-9 gap-1.5 rounded-full px-3.5 text-xs",
  lg: "min-h-11 gap-2 rounded-lg px-5 text-sm",
  pill: "min-h-11 gap-2 rounded-full px-4 text-sm",
  icon: "size-10 rounded-lg",
};

export type BaButtonChild<M> =
  | View.Content<M>
  | string
  | false
  | null
  | undefined;

export interface BaButtonOptions<M> {
  readonly key?: string | undefined;
  readonly variant?: BaButtonVariant | undefined;
  readonly size?: BaButtonSize | undefined;
  readonly class?: string | undefined;
  readonly href?: string | undefined;
  readonly target?: string | undefined;
  readonly rel?: string | undefined;
  readonly type?: "button" | "submit" | "reset" | undefined;
  readonly disabled?: boolean | undefined;
  readonly attrs?: Readonly<Record<string, string | undefined>> | undefined;
  readonly onClick?: (() => M | undefined) | undefined;
  readonly children?:
    | BaButtonChild<M>
    | ReadonlyArray<BaButtonChild<M>>
    | undefined;
}

export function baButtonClasses(options?: {
  readonly variant?: BaButtonVariant | undefined;
  readonly size?: BaButtonSize | undefined;
  readonly class?: string | undefined;
}): string {
  const variant = options?.variant ?? "primary";
  const size = options?.size ?? "default";
  return twMerge(
    BASE_CLASSES,
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    options?.class
  );
}

export function BaButton<M>(h: Html.H<M>, options: BaButtonOptions<M>) {
  const cls = baButtonClasses({
    variant: options.variant,
    size: options.size,
    class: options.class,
  });
  const childrenList: ReadonlyArray<BaButtonChild<M>> = Array.isArray(
    options.children
  )
    ? options.children
    : options.children !== undefined
      ? [options.children]
      : [];

  if (options.href) {
    let link = h.a.attr("data-slot", "button").class(cls);
    if (options.key) link = link.key(options.key);
    if (options.disabled) {
      link = link.attrs({
        "aria-disabled": "true",
        role: "link",
        tabindex: "-1",
      });
    } else {
      link = link.attrs({
        href: options.href,
        ...(options.target ? { target: options.target } : {}),
        ...(options.rel ? { rel: options.rel } : {}),
      });
    }
    if (options.attrs) {
      link = link.attrs(options.attrs);
    }
    if (options.onClick && !options.disabled) {
      const clickHandler = options.onClick;
      link = link.on("click", () => clickHandler());
    }
    return link.children(...childrenList);
  }

  let el = Button(h, {
    props: {
      type: options.type ?? "button",
      ...(options.disabled !== undefined ? { disabled: options.disabled } : {}),
    },
  })
    .attr("data-slot", "button")
    .class(cls);
  if (options.key) el = el.key(options.key);
  if (options.attrs) el = el.attrs(options.attrs);
  if (options.onClick && !options.disabled) {
    const clickHandler = options.onClick;
    el = el.on("click", () => clickHandler());
  }
  return el.children(...childrenList);
}
