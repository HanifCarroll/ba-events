import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { twMerge } from "tailwind-merge";

export type PillVariant =
  | "default"
  | "active"
  | "subtle"
  | "primary"
  | "warning"
  | "destructive";

export type PillSize = "sm" | "md";

const BASE_CLASSES =
  "inline-flex items-center justify-center rounded-full font-medium transition-colors";

const VARIANT_CLASSES: Record<PillVariant, string> = {
  default:
    "border border-border bg-card text-foreground-secondary hover:border-primary hover:bg-primary-tint-subtle hover:text-primary",
  active: "border border-primary bg-primary-tint text-primary font-semibold",
  subtle: "border border-border-subtle bg-surface-subtle text-muted-foreground",
  primary:
    "bg-primary font-semibold text-primary-foreground hover:bg-primary-hover",
  warning: "border border-warning-border bg-warning-surface text-warning",
  destructive:
    "border border-destructive/40 bg-destructive/10 text-destructive-soft",
};

const SIZE_CLASSES: Record<PillSize, string> = {
  sm: "gap-1 px-2.5 py-1 text-xs",
  md: "min-h-11 gap-1.5 px-3.5 text-sm",
};

export type PillChild<M> = View.Content<M> | string | false | null | undefined;

export function pillClasses(options?: {
  readonly variant?: PillVariant | undefined;
  readonly size?: PillSize | undefined;
  readonly class?: string | undefined;
}): string {
  const variant = options?.variant ?? "default";
  const size = options?.size ?? "sm";
  return twMerge(
    BASE_CLASSES,
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    options?.class
  );
}

export interface PillOptions<M> {
  readonly key?: string | undefined;
  readonly variant?: PillVariant | undefined;
  readonly size?: PillSize | undefined;
  readonly class?: string | undefined;
  readonly attrs?: Readonly<Record<string, string | undefined>> | undefined;
  readonly children?: PillChild<M> | ReadonlyArray<PillChild<M>> | undefined;
}

export function Pill<M>(h: Html.H<M>, options: PillOptions<M>) {
  const cls = pillClasses({
    variant: options.variant,
    size: options.size,
    class: options.class,
  });
  let el = h.span.attr("data-slot", "pill").class(cls);
  if (options.key) el = el.key(options.key);
  if (options.attrs) el = el.attrs(options.attrs);
  const children: ReadonlyArray<PillChild<M>> = Array.isArray(options.children)
    ? options.children
    : options.children !== undefined
      ? [options.children]
      : [];
  return el.children(...children);
}
