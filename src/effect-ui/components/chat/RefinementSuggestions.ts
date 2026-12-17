import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { RefinementSuggestion } from "#shared/lib/types.ts";

import {
  IconCalendar,
  IconList,
  IconMapPin,
  IconMoon,
  IconSparkles,
  IconTicket,
} from "../Icons.ts";

const renderSuggestionIcon = <M>(h: Html.H<M>, icon: string | undefined) => {
  if (!icon) return null;
  switch (icon) {
    case "moon":
      return IconMoon(h, "size-3.5 shrink-0");
    case "calendar":
      return IconCalendar(h, "size-3.5 shrink-0");
    case "ticket":
      return IconTicket(h, "size-3.5 shrink-0");
    case "map-pin":
      return IconMapPin(h, "size-3.5 shrink-0");
    case "sparkles":
      return IconSparkles(h, "size-3.5 shrink-0");
    case "list":
      return IconList(h, "size-3.5 shrink-0");
    default:
      return null;
  }
};

export function RefinementSuggestions<M>(
  h: Html.H<M>,
  options: {
    readonly suggestions: ReadonlyArray<RefinementSuggestion>;
    readonly onSelect: (prompt: string) => M;
    readonly disabled?: boolean | undefined;
  }
): View.Content<M> | null {
  const { suggestions, onSelect, disabled = false } = options;
  if (suggestions.length === 0) return null;

  return h.div
    .attr("data-section", "refinement-suggestions")
    .class("mt-4 flex flex-wrap gap-2 animate-fade-in-up")
    .children(
      suggestions.map((suggestion) => {
        const isAlternatives = suggestion.id === "show-alternatives";
        return h.button
          .key(suggestion.id)
          .attr("type", "button")
          .attr("disabled", disabled ? "" : undefined)
          .class(
            `inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 ${
              isAlternatives
                ? "border-[#d0ff36]/55 bg-[#29320c]/70 text-[#d0ff36] hover:border-[#d0ff36] hover:bg-[#29320c]"
                : "border-[#3b3b42] bg-[#19191d] text-[#e4e4e9] hover:border-[#d0ff36] hover:bg-[#29320c]/60 hover:text-[#d0ff36]"
            }`
          )
          .on("click", () => onSelect(suggestion.prompt))
          .children(
            renderSuggestionIcon(h, suggestion.icon),
            h.span.children(suggestion.label)
          );
      })
    );
}
