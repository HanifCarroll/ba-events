import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { twMerge } from "tailwind-merge";

export type FormFieldChild<M> =
  | View.Content<M>
  | string
  | false
  | null
  | undefined;

export function formInputClasses(options?: {
  readonly invalid?: boolean | undefined;
  readonly class?: string | undefined;
}): string {
  return twMerge(
    "ba-focus-ring bg-surface-recessed text-foreground placeholder:text-ink-faint w-full rounded-xl border px-3.5 py-2.5 text-sm transition-colors disabled:opacity-50",
    options?.invalid
      ? "border-destructive focus:border-destructive"
      : "border-border focus:border-primary",
    options?.class
  );
}

export interface FormFieldOptions<M> {
  readonly id: string;
  readonly label: string;
  readonly helper?: string | undefined;
  readonly error?: string | undefined;
  readonly class?: string | undefined;
  readonly control: FormFieldChild<M>;
}

export function FormField<M>(h: Html.H<M>, options: FormFieldOptions<M>) {
  return h.div
    .attr("data-slot", "form-field")
    .class(twMerge("space-y-1.5", options.class))
    .children(
      h.label
        .attr("for", options.id)
        .class("block text-sm font-medium text-foreground-secondary")
        .children(options.label),
      options.control,
      options.helper &&
        !options.error &&
        h.p.class("text-xs text-ink-subtle").children(options.helper),
      options.error &&
        h.p
          .attr("role", "alert")
          .class("text-xs text-destructive-soft")
          .children(options.error)
    );
}
