import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import {
  agendaDisplayDay,
  HOME_FILTERS,
  HOME_PAGE_SIZE,
  type HomeFilter,
} from "#features/events/lib/home-feed.ts";

import type { HomeAgendaCardItem } from "../api/BaEventosApi.ts";
import { t, type AppLocale, type MessageKey } from "../i18n.ts";
import { HomeAgendaCard } from "./HomeAgendaCard.ts";
import { PageShell } from "./PageShell.ts";
import { pillClasses } from "./Pill.ts";

const FILTER_LABEL_KEYS: Record<HomeFilter, MessageKey> = {
  hoy: "landing_today",
  finde: "home_filter_weekend",
  gratis: "event_free",
  musica: "home_filter_music",
  teatro: "home_filter_theater",
};

const EMPTY_COPY_KEYS: Record<
  "feed" | "hoy" | "finde" | "gratis" | "musica" | "teatro",
  MessageKey
> = {
  feed: "home_empty_feed",
  hoy: "home_empty_today",
  finde: "home_empty_weekend",
  gratis: "home_empty_free",
  musica: "home_empty_category",
  teatro: "home_empty_category",
};

export interface HomeAgendaRenderOptions<M, R = never> {
  readonly view: {
    readonly events: ReadonlyArray<HomeAgendaCardItem>;
    readonly empty:
      | "feed"
      | "hoy"
      | "finde"
      | "gratis"
      | "musica"
      | "teatro"
      | null;
    readonly total: number;
  };
  readonly filter: HomeFilter | null;
  readonly basePath: string;
  readonly langParam?: AppLocale | undefined;
  readonly day: string | undefined;
  readonly locale: AppLocale;
  readonly listingOnly?: boolean;
  readonly surface?: "home" | "discovery";
  readonly composer?: View.Content<M, R> | undefined;
  readonly onAsk?: ((event: HomeAgendaCardItem) => M | undefined) | undefined;
  readonly onMore?: ((nextCount: number) => M | undefined) | undefined;
}

function buildFilterHref(
  basePath: string,
  currentFilter: HomeFilter | null,
  targetFilter: HomeFilter,
  langParam?: AppLocale
): string {
  const params = new URLSearchParams();
  if (currentFilter !== targetFilter) {
    params.set("f", targetFilter);
  }
  if (langParam === "en") {
    params.set("lang", "en");
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function buildNextHref(
  basePath: string,
  currentFilter: HomeFilter | null,
  nextCount: number,
  langParam?: AppLocale
): string {
  const params = new URLSearchParams();
  if (currentFilter) params.set("f", currentFilter);
  params.set("n", String(nextCount));
  if (langParam === "en") params.set("lang", "en");
  return `${basePath}?${params.toString()}`;
}

export function renderHomeAgenda<M, R = never>(
  h: Html.H<M>,
  options: HomeAgendaRenderOptions<M, R>
): View.Content<M, R> {
  const {
    view,
    filter,
    basePath,
    langParam,
    day,
    locale,
    listingOnly = false,
    surface = listingOnly ? "discovery" : "home",
    composer,
    onAsk,
    onMore,
  } = options;

  const chatAfter = 6;
  const beforeChat = view.events.slice(0, chatAfter);
  const afterChat = view.events.slice(chatAfter);
  const dayKeys = view.events.map((event) =>
    agendaDisplayDay(event as never, day)
  );
  const tomorrow =
    day &&
    new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
  const weekday = new Intl.DateTimeFormat(locale === "es" ? "es-AR" : "en-US", {
    timeZone: "UTC",
    weekday: "long",
  });

  const dayHeading = (key: string): string => {
    if (key === day) return t(locale, "landing_today");
    if (key === tomorrow) return t(locale, "home_tomorrow");
    return `${weekday.format(new Date(`${key}T00:00:00Z`))} ${Number(key.slice(-2))}`;
  };

  const renderCard = (
    event: HomeAgendaCardItem,
    index: number
  ): ReadonlyArray<View.Content<M>> => {
    const key = dayKeys[index] ?? "";
    const prevKey = index > 0 ? dayKeys[index - 1] : undefined;
    const nodes: Array<View.Content<M>> = [];
    if (key && key !== prevKey) {
      nodes.push(
        h.h2
          .key(`day-${key}-${index}`)
          .attr("data-section", "day")
          .class(
            "col-span-full border-b border-border pb-1.5 text-sm font-semibold text-foreground-secondary first-letter:uppercase md:hidden"
          )
          .children(dayHeading(key))
      );
    }
    nodes.push(
      HomeAgendaCard(h, {
        key: `${surface}-${event.id}-${index}`,
        props: {
          event,
          index,
          displayDay: key,
          surface,
          locale,
          allowAsk: Boolean(onAsk),
        },
        ...(onAsk
          ? {
              onEmit: {
                AskClicked: ({ event: clicked }) => onAsk(clicked),
              },
            }
          : {}),
      })
    );
    return nodes;
  };

  const nextCount = view.events.length + HOME_PAGE_SIZE;
  const nextHref = buildNextHref(basePath, filter, nextCount, langParam);

  return PageShell(h, {
    width: "wide",
    tag: "section",
    attrs: { "data-section": "agenda" },
    class: "pb-12",
    children: [
      !listingOnly &&
        h.nav
          .attrs({
            "data-section": "filters",
            "aria-label": t(locale, "home_filter_nav"),
          })
          .class(
            "mb-2 flex gap-2 overflow-x-auto pt-1 pb-2 max-[360px]:gap-1.5 sm:mb-0 sm:pb-7"
          )
          .children(
            ...HOME_FILTERS.map((key) => {
              const isCurrent = filter === key;
              return h.a
                .key(key)
                .attrs({
                  href: buildFilterHref(basePath, filter, key, langParam),
                  ...(isCurrent ? { "aria-current": "true" } : {}),
                })
                .class(
                  pillClasses({
                    variant: isCurrent ? "primary" : "default",
                    size: "md",
                    class: isCurrent
                      ? "shrink-0 border border-primary font-bold whitespace-nowrap max-[360px]:px-2.5"
                      : "shrink-0 border-primary bg-transparent text-primary whitespace-nowrap hover:bg-primary-tint max-[360px]:px-2.5",
                  })
                )
                .children(t(locale, FILTER_LABEL_KEYS[key]));
            }),
            h.a
              .attr(
                "href",
                locale === "en" ? "/en/neighborhoods" : "/agenda/barrios"
              )
              .class(
                pillClasses({
                  variant: "default",
                  size: "md",
                  class:
                    "shrink-0 bg-transparent whitespace-nowrap hover:border-input hover:bg-transparent hover:text-white max-[360px]:px-2.5",
                })
              )
              .children(t(locale, "home_filter_neighborhoods"))
          ),
      !listingOnly &&
        h.div
          .attr("aria-live", "polite")
          .class(
            view.empty
              ? "mb-6 space-y-3 border-l-2 border-primary py-2 pl-4 text-foreground-soft"
              : "sr-only"
          )
          .children(
            h.p.children(
              view.empty ? t(locale, EMPTY_COPY_KEYS[view.empty]) : ""
            ),
            (view.empty === "gratis" ||
              view.empty === "musica" ||
              view.empty === "teatro") &&
              h.div.class("flex flex-wrap items-center gap-4 text-sm").children(
                h.a
                  .attr(
                    "href",
                    langParam ? `${basePath}?lang=${langParam}` : basePath
                  )
                  .class(
                    "font-medium text-primary underline underline-offset-4 hover:text-primary/80"
                  )
                  .children(t(locale, "home_empty_clear_filter")),
                h.a
                  .attr(
                    "href",
                    langParam
                      ? `/chat?lang=${langParam}`
                      : locale === "en"
                        ? "/chat?lang=en"
                        : "/chat"
                  )
                  .class(
                    "font-medium text-foreground-secondary underline underline-offset-4 hover:text-foreground"
                  )
                  .children(t(locale, "nav_ask_chat"))
              ),
            view.empty === "feed" &&
              h.a
                .attr(
                  "href",
                  (() => {
                    const params = new URLSearchParams();
                    if (filter) params.set("f", filter);
                    if (langParam) params.set("lang", langParam);
                    const qs = params.toString();
                    return qs ? `${basePath}?${qs}` : basePath;
                  })()
                )
                // Bypass the router so the link requests a fresh document.
                .attr("target", "_top")
                .class(
                  "inline-flex text-sm font-medium text-primary underline underline-offset-4 hover:text-primary/80"
                )
                .children(t(locale, "app_reload"))
          ),
      h.div
        .class(
          "grid grid-cols-1 gap-y-3 [reading-flow:grid-rows] sm:gap-x-5 md:grid-cols-3 md:gap-y-7 lg:grid-cols-4 lg:gap-x-8 lg:gap-y-10 min-[90rem]:grid-cols-5"
        )
        .children(
          beforeChat.flatMap((event, index) => renderCard(event, index)),
          composer &&
            h.div
              .attr("data-section", "agenda-composer")
              .class("agenda-composer col-span-full min-w-0 py-2")
              .children(composer),
          afterChat.flatMap((event, index) =>
            renderCard(event, chatAfter + index)
          )
        ),
      !listingOnly &&
        !view.empty &&
        h.div
          .attr("data-section", "paging")
          .class("mt-8 flex flex-col items-center gap-2 text-center")
          .children(
            h.p
              .attr("aria-live", "polite")
              .class("text-sm text-foreground-secondary")
              .children(
                t(locale, "home_showing_count", {
                  shown: view.events.length,
                  total: view.total,
                })
              ),
            view.events.length < view.total &&
              h.a
                .attr("href", nextHref)
                .class(
                  "inline-flex min-h-11 items-center rounded-full border border-primary px-5 text-sm font-medium text-primary hover:bg-primary-tint"
                )
                .on(
                  "click",
                  (e) => {
                    if (
                      !onMore ||
                      e.button !== 0 ||
                      e.meta ||
                      e.ctrl ||
                      e.shift ||
                      e.alt
                    ) {
                      return undefined;
                    }
                    return onMore(nextCount);
                  },
                  { preventDefault: true }
                )
                .children(t(locale, "home_show_more"))
          ),
    ],
  });
}
