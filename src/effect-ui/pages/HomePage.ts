/* oxlint-disable no-redeclare */
import {
  Command,
  Component,
  Head,
  Mount,
  Router,
  UiSchema,
  type View,
} from "@effect/ui";
import { Popover } from "@effect/ui-kit";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { formatHomeVenueCount } from "#features/events/lib/home-feed.ts";
import { resolveSiteUrl } from "#shared/lib/utils/url.ts";

import {
  HomeAgendaCardEventSchema,
  SessionUserSchema,
} from "../api/BaEventosApi.ts";
import { BrandLogo } from "../components/BrandLogo.ts";
import { DiscoveryFooter } from "../components/DiscoveryComponents.ts";
import { renderHomeAgenda } from "../components/HomeAgenda.ts";
import { HomeFlyerCollage } from "../components/HomeFlyerCollage.ts";
import {
  IconArrowUp,
  IconBookmark,
  IconCamera,
  IconLogOut,
  IconMapPin,
  IconMenu,
  IconMusic,
  IconSearch,
  IconSend,
  IconSettings,
  IconTicket,
} from "../components/Icons.ts";
import { InstallApp } from "../components/InstallApp.ts";
import { t, type AppLocale } from "../i18n.ts";
import { AppRoute, HomeFilterSchema, withRouteLocale } from "../routes.ts";
import {
  AutoResizeTextarea,
  HomeScrollMount,
  SetLocaleCookie,
  TrackAgendaCard,
  TrackAnalytics,
} from "../services/BrowserEffects.ts";
import {
  HomeAgendaQuery,
  SignOutCommand,
  UpdateLocaleCommand,
} from "../services/CatalogFeed.ts";

export const HomePageProps = Schema.Struct({
  filter: Schema.NullOr(HomeFilterSchema),
  requestedCount: Schema.NullOr(Schema.String),
  locale: Schema.Literals(["es", "en"]),
  langParam: Schema.optional(Schema.Literals(["es", "en"])),
  user: Schema.NullOr(SessionUserSchema),
});

export const HomePageEvents = UiSchema.TaggedEnum({
  SelectedPrompt: {
    prompt: Schema.String,
    pinnedEvent: Schema.optional(HomeAgendaCardEventSchema),
  },
});

export const HomePageMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { value: Schema.String },
  SubmittedComposer: {},
  ClickedPromptChip: { prompt: Schema.String },
  ClickedAskEvent: { event: HomeAgendaCardEventSchema },
  ClickedMore: { nextCount: Schema.Finite },
  ClickedSwitchLocale: {},
  ClickedTelegram: {},
  ClickedInstagram: {},
  ScrollVisibilityChanged: { visible: Schema.Boolean },
  ClickedBackToTop: {},
  OpenedAccountMenu: {},
  ClosedAccountMenu: {},
  RequestedSignOut: {},
  CompletedSignOut: { ok: Schema.Boolean },
  MountedTextarea: {},
});

const HomePageDef = Html.component({
  name: "HomePage",
  props: HomePageProps,
  model: Schema.Struct({
    landingQuery: Schema.String,
    showBackToTop: Schema.Boolean,
    scrollTopTrigger: Schema.Finite,
    isSigningOut: Schema.Boolean,
    accountMenuOpen: Schema.Boolean,
  }),
  message: HomePageMessage,
  events: HomePageEvents,
  queries: {
    agenda: {
      query: HomeAgendaQuery,
      args: ({ props }) => ({
        ...(props.filter ? { f: props.filter } : {}),
        ...(props.requestedCount ? { n: props.requestedCount } : {}),
      }),
    },
  },
});

export const HomePageNoDeps = HomePageDef.make({
  init: () => ({
    landingQuery: "",
    showBackToTop: false,
    scrollTopTrigger: 0,
    isSigningOut: false,
    accountMenuOpen: false,
  }),

  update: {
    UpdatedQuery: ($, { value }) => $.evolve({ landingQuery: value }),

    SubmittedComposer: ($) => {
      const prompt = $.model.landingQuery.trim();
      if (!prompt) return $.model;
      return $.evolve({ landingQuery: "" })
        .emit(HomePageEvents.SelectedPrompt({ prompt }))
        .run(
          Router.push(
            AppRoute,
            AppRoute.Chat({
              search: {
                q: prompt,
                ...($.props.locale === "en" ? { lang: "en" } : {}),
              },
            })
          ).pipe(Command.asNoop)
        );
    },

    ClickedPromptChip: ($, { prompt }) =>
      $.emit(HomePageEvents.SelectedPrompt({ prompt })).run(
        Router.push(
          AppRoute,
          AppRoute.Chat({
            search: {
              q: prompt,
              ...($.props.locale === "en" ? { lang: "en" } : {}),
            },
          })
        ).pipe(Command.asNoop)
      ),

    ClickedAskEvent: ($, { event }) => {
      const prompt = t($.props.locale, "home_happening_soon_prompt", {
        name: event.name,
      });
      return $.emit(
        HomePageEvents.SelectedPrompt({ prompt, pinnedEvent: event })
      ).run(
        TrackAgendaCard.make({
          eventId: event.id,
          surface: "home",
          linkType: "ask",
        }),
        Router.push(
          AppRoute,
          AppRoute.Chat({
            search: {
              q: prompt,
              ...($.props.locale === "en" ? { lang: "en" } : {}),
            },
          })
        ).pipe(Command.asNoop)
      );
    },

    ClickedMore: ($, { nextCount }) =>
      $.run(
        Router.push(
          AppRoute,
          AppRoute.Home({
            search: {
              ...($.props.filter ? { f: $.props.filter } : {}),
              n: String(nextCount),
              ...($.props.langParam === "en" ? { lang: "en" } : {}),
            },
          })
        ).pipe(Command.asNoop)
      ),

    ClickedSwitchLocale: ($) => {
      const nextLocale: AppLocale = $.props.locale === "es" ? "en" : "es";
      const nextRoute = withRouteLocale(
        AppRoute.Home({
          search: {
            ...($.props.filter ? { f: $.props.filter } : {}),
            ...($.props.requestedCount ? { n: $.props.requestedCount } : {}),
          },
        }),
        nextLocale
      );
      return $.run(
        SetLocaleCookie.make({ locale: nextLocale }),
        ...($.props.user
          ? [
              UpdateLocaleCommand.make({ locale: nextLocale }).pipe(
                Command.asNoop
              ),
            ]
          : []),
        Router.push(AppRoute, nextRoute).pipe(Command.asNoop)
      );
    },

    ClickedTelegram: ($) =>
      $.run(
        TrackAnalytics.make({
          event: "telegram:link_clicked",
          props: { source: "home" },
        })
      ),

    ClickedInstagram: ($) =>
      $.run(
        TrackAnalytics.make({
          event: "instagram:link_clicked",
          props: { source: "home" },
        })
      ),

    ScrollVisibilityChanged: ($, { visible }) =>
      $.evolve({ showBackToTop: visible }),

    ClickedBackToTop: ($) => $.evolve({ scrollTopTrigger: (n) => n + 1 }),

    OpenedAccountMenu: ($) => $.evolve({ accountMenuOpen: true }),
    ClosedAccountMenu: ($) => $.evolve({ accountMenuOpen: false }),
    RequestedSignOut: ($) =>
      $.evolve({ isSigningOut: true }).run(
        SignOutCommand.make({}).pipe(
          Command.map((ok) => HomePageMessage.CompletedSignOut({ ok }))
        )
      ),

    CompletedSignOut: ($) => $.evolve({ isSigningOut: false }),
    MountedTextarea: ($) => $.model,
  },

  head: ({ props }) => [
    Head.title(
      props.locale === "en"
        ? "BA Eventos — Discover what to do in Buenos Aires"
        : "BA Eventos — Descubrí qué hacer en Buenos Aires"
    ),
    HtmlHead.meta({
      name: "description",
      content:
        props.locale === "en"
          ? "Music, theater, film, exhibitions, and independent culture in Buenos Aires."
          : "Música, teatro, cine, muestras y cultura independiente en Buenos Aires.",
    }),
    HtmlHead.link({
      rel: "canonical",
      href: resolveSiteUrl("/"),
    }),
  ],

  view: (h, model) => {
    const props = h.props;
    const queries = h.queries;
    const locale: AppLocale = props.locale;
    const otherLocale: AppLocale = locale === "es" ? "en" : "es";
    const instagram = "https://www.instagram.com/baeventos.app/";

    const data = AsyncResult.match(queries.agenda, {
      onInitial: () => ({ homeAgenda: null, sourceCount: 0 }),
      onFailure: () => ({ homeAgenda: null, sourceCount: 0 }),
      onSuccess: (res) => res.value,
    });

    const viewData = data.homeAgenda?.view ?? {
      events: [],
      empty: queries.agenda._tag === "Initial" ? null : ("feed" as const),
      total: 0,
    };
    const flyers = data.homeAgenda?.flyers ?? [];
    const venues = formatHomeVenueCount(data.sourceCount, locale);

    const chips: ReadonlyArray<{
      readonly label: string;
      readonly prompt: string;
      readonly icon: (cls: string) => View.Content<typeof HomePageMessage.Type>;
    }> = [
      {
        label: t(locale, "home_prompt_chip_1_label"),
        prompt: t(locale, "home_prompt_chip_1_query"),
        icon: (cls) => IconTicket(h, cls),
      },
      {
        label: t(locale, "home_prompt_chip_2_label"),
        prompt: t(locale, "home_prompt_chip_2_query"),
        icon: (cls) => IconMusic(h, cls),
      },
      {
        label: t(locale, "home_prompt_chip_3_label"),
        prompt: t(locale, "home_prompt_chip_3_query"),
        icon: (cls) => IconMapPin(h, cls),
      },
    ];

    const composer = h.section
      .attrs({
        "data-test-chat": "",
        "aria-labelledby": "home-chat-heading",
      })
      .class("max-w-3xl space-y-3 py-1 sm:py-2")
      .children(
        h.h2
          .attr("id", "home-chat-heading")
          .class("text-base font-medium text-[#d5d5db] sm:text-lg")
          .children(t(locale, "home_chat_heading")),
        h.form
          .class(
            "flex items-end gap-2 rounded-2xl border border-[#3b3b42] bg-[#ffffff] p-2 pl-4 shadow-lg focus-within:border-[#d0ff36] focus-within:ring-2 focus-within:ring-[#d0ff36]/30"
          )
          .on("submit", () => HomePageMessage.SubmittedComposer())
          .children(
            h.textarea
              .attrs({
                rows: "1",
                placeholder: t(locale, "home_chat_placeholder"),
                "aria-label": t(locale, "home_composer_label"),
              })
              .prop("value", model.landingQuery)
              .class(
                "max-h-32 min-h-10 flex-1 resize-none bg-transparent py-2 text-sm text-[oklch(0.22_0.025_265)] placeholder:text-[oklch(0.5_0.025_265)] focus:outline-none sm:text-base"
              )
              .onMount(
                AutoResizeTextarea({ value: model.landingQuery }).pipe(
                  Mount.map(() => HomePageMessage.MountedTextarea())
                )
              )
              .on("input", (e: { readonly value: string }) =>
                HomePageMessage.UpdatedQuery({ value: e.value })
              )
              .on(
                "keydown",
                (e) =>
                  e.key === "Enter" && !e.shift && !e.composing
                    ? HomePageMessage.SubmittedComposer()
                    : undefined,
                { preventDefault: true }
              ),
            h.button
              .attrs({
                type: "submit",
                "aria-label": t(locale, "chat_send"),
              })
              .attr("disabled", model.landingQuery.trim() ? undefined : "")
              .class(
                "inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#171a0c] text-[#d0ff36] transition-colors hover:bg-[#29320c] disabled:opacity-40"
              )
              .children(IconArrowUp(h, "size-5"))
          ),
        h.div.class("flex flex-wrap items-center gap-2").children(
          chips.map((chip) =>
            h.button
              .key(chip.label)
              .attr("type", "button")
              .class(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-[#19191d] px-3.5 text-xs font-medium text-[#e4e4e9] transition-colors hover:border-[#d0ff36] hover:bg-[#29320c]/60 hover:text-[#d0ff36]"
              )
              .on(
                "click",
                HomePageMessage.ClickedPromptChip({ prompt: chip.prompt })
              )
              .children(
                chip.icon("size-3.5 shrink-0"),
                h.span.children(chip.label)
              )
          )
        ),
        InstallApp(h, {
          key: "home-install-hint",
          props: { locale, variant: "hint" },
        })
      );

    return h.div
      .attr("id", "main-content")
      .class(
        "relative flex-1 overflow-x-clip overflow-y-auto bg-[#101012] text-[#eeeeef]"
      )
      .onMount(
        HomeScrollMount({ trigger: model.scrollTopTrigger }).pipe(
          Mount.map((visible) =>
            HomePageMessage.ScrollVisibilityChanged({ visible })
          )
        )
      )
      .children(
        h.header
          .class(
            "mx-auto flex w-full max-w-[90rem] items-center justify-between gap-3 px-4 pt-5 pb-3 sm:px-8 sm:pt-7 lg:px-12"
          )
          .children(
            h.a
              .attr("href", "/")
              .class(
                "inline-flex min-h-11 items-center gap-2 transition-opacity hover:opacity-80"
              )
              .children(BrandLogo(h)),
            h.nav
              .attr("aria-label", t(locale, "landing_nav_label"))
              .class("flex items-center gap-1.5 sm:gap-2")
              .children(
                h.a
                  .attrs({
                    href: instagram,
                    target: "_blank",
                    rel: "noopener noreferrer",
                    "aria-label": t(locale, "nav_instagram"),
                  })
                  .class(
                    "hidden min-h-11 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-[#19191d] px-3.5 text-xs font-medium text-[#d5d5db] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36] sm:inline-flex"
                  )
                  .on("click", HomePageMessage.ClickedInstagram())
                  .children(
                    IconCamera(h, "size-4 shrink-0"),
                    h.span.children(t(locale, "nav_instagram"))
                  ),
                h.a
                  .attrs({
                    href: "https://t.me/BAEventosBot?start=home",
                    target: "_blank",
                    rel: "noopener noreferrer",
                    "aria-label": t(locale, "nav_telegram"),
                  })
                  .class(
                    "hidden min-h-11 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-[#19191d] px-3.5 text-xs font-medium text-[#d5d5db] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36] sm:inline-flex"
                  )
                  .on("click", HomePageMessage.ClickedTelegram())
                  .children(
                    IconSend(h, "size-4 shrink-0"),
                    h.span.children(t(locale, "nav_telegram"))
                  ),
                h.button
                  .attrs({
                    type: "button",
                    "aria-label": t(locale, "nav_switch_language"),
                  })
                  .class(
                    "inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[#3b3b42] bg-[#19191d] px-3 text-xs font-semibold text-[#d5d5db] transition-colors hover:border-[#d0ff36] hover:bg-[#1f2217] hover:text-[#d0ff36]"
                  )
                  .on("click", HomePageMessage.ClickedSwitchLocale())
                  .children(otherLocale.toUpperCase()),
                props.user
                  ? Popover(h, {
                      props: {
                        open: model.accountMenuOpen,
                        side: "bottom",
                        align: "end",
                        sideOffset: 8,
                      },
                      onEmit: {
                        RequestedOpen: () =>
                          HomePageMessage.OpenedAccountMenu(),
                        RequestedClose: () =>
                          HomePageMessage.ClosedAccountMenu(),
                        Settled: () => undefined,
                      },
                      view: (popover) =>
                        h.div.class("relative").children(
                          popover
                            .trigger({
                              element: h.button
                                .attr("type", "button")
                                .class(
                                  "inline-flex min-h-11 items-center gap-2 rounded-full border border-[#3b3b42] bg-[#19191d] px-3.5 text-xs font-semibold text-[#f6f6f7] hover:border-[#d0ff36]"
                                ),
                            })
                            .children(
                              IconMenu(h, "size-4"),
                              h.span
                                .class("max-w-24 truncate")
                                .children(
                                  props.user?.name ||
                                    props.user?.email.split("@")[0] ||
                                    t(locale, "nav_account")
                                )
                            ),
                          popover
                            .portal(h.div)
                            ?.children(
                              popover
                                .positioner(h.div.class("z-50"))
                                .children(
                                  popover
                                    .popup(
                                      h.div.class(
                                        "min-w-44 rounded-xl border border-[#3b3b42] bg-[#1d1d23] p-1.5 text-sm text-[#eeeeef] shadow-xl"
                                      )
                                    )
                                    .children(
                                      h.a
                                        .attr("href", "/saved")
                                        .class(
                                          "flex min-h-10 items-center gap-2 rounded-lg px-3 hover:bg-[#28282f]"
                                        )
                                        .children(
                                          IconBookmark(h, "size-4"),
                                          t(locale, "nav_saved")
                                        ),
                                      h.a
                                        .attr("href", "/profile")
                                        .class(
                                          "flex min-h-10 items-center gap-2 rounded-lg px-3 hover:bg-[#28282f]"
                                        )
                                        .children(
                                          IconSettings(h, "size-4"),
                                          t(locale, "nav_settings")
                                        ),
                                      h.button
                                        .attr("type", "button")
                                        .class(
                                          "flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-destructive hover:bg-[#28282f]"
                                        )
                                        .on(
                                          "click",
                                          HomePageMessage.RequestedSignOut()
                                        )
                                        .children(
                                          IconLogOut(h, "size-4"),
                                          t(locale, "auth_sign_out")
                                        )
                                    )
                                )
                            ) ?? h.span.class("hidden")
                        ),
                    })
                  : h.a
                      .attr("href", "/login")
                      .class(
                        "inline-flex min-h-11 items-center rounded-full border border-[#3b3b42] bg-[#19191d] px-4 text-xs font-semibold text-[#f6f6f7] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36]"
                      )
                      .children(t(locale, "nav_sign_in"))
              )
          ),
        h.section
          .attr("data-section", "hero")
          .class(
            "mx-auto grid w-full max-w-[90rem] items-center gap-8 px-4 pt-4 pb-8 sm:px-8 sm:pb-10 md:grid-cols-[minmax(0,1.25fr)_minmax(0,0.85fr)] lg:px-12"
          )
          .children(
            h.div.class("space-y-4").children(
              h.h1
                .class(
                  "font-display text-3xl leading-[1.08] font-medium tracking-tight text-[#f6f6f7] sm:text-5xl lg:text-[3.5rem]"
                )
                .children(t(locale, "home_title")),
              h.p
                .class(
                  "max-w-xl text-base leading-relaxed text-[#ccccd4] sm:text-lg"
                )
                .children(t(locale, "home_intro_subtitle", { venues })),
              h.div.class("flex flex-wrap items-center gap-3 pt-1").children(
                h.a
                  .attr("href", "/chat")
                  .class(
                    "inline-flex min-h-11 items-center gap-2 rounded-full bg-[#d0ff36] px-5 text-sm font-semibold text-[#171a0c] transition-colors hover:bg-[#bde62f]"
                  )
                  .children(
                    IconSearch(h, "size-4 shrink-0"),
                    h.span.children(t(locale, "nav_ask_chat"))
                  ),
                h.a
                  .attr(
                    "href",
                    locale === "en" ? "/en/about" : "/que-es-ba-eventos"
                  )
                  .class(
                    "inline-flex min-h-11 items-center rounded-full border border-[#3b3b42] px-4 text-sm font-medium text-[#d5d5db] hover:border-[#d0ff36] hover:text-[#d0ff36]"
                  )
                  .children(t(locale, "nav_about"))
              )
            ),
            flyers.length > 0 &&
              h.div.class("h-56 sm:h-64").children(HomeFlyerCollage(h, flyers))
          ),
        renderHomeAgenda(h, {
          view: viewData,
          filter: props.filter,
          basePath: "/",
          langParam: props.langParam,
          day: data.homeAgenda?.day,
          locale,
          surface: "home",
          composer,
          onAsk: (event) => HomePageMessage.ClickedAskEvent({ event }),
          onMore: (nextCount) => HomePageMessage.ClickedMore({ nextCount }),
        }),
        h.footer
          .class(
            "mx-auto max-w-[90rem] border-t border-[#3b3b42] px-4 py-8 sm:px-8 lg:px-12"
          )
          .children(DiscoveryFooter(h)),
        model.showBackToTop &&
          h.button
            .attrs({
              type: "button",
              "aria-label": t(locale, "home_back_to_top"),
            })
            .class(
              "fixed right-5 bottom-5 z-30 inline-flex size-11 items-center justify-center rounded-full border border-[#3b3b42] bg-[#19191d] text-[#d0ff36] shadow-lg transition-colors hover:border-[#d0ff36] hover:bg-[#29320c]"
            )
            .on("click", HomePageMessage.ClickedBackToTop())
            .children(IconArrowUp(h, "size-5"))
      );
  },
});

export const HomePage = HomePageNoDeps.pipe(
  Component.provide([
    HomeAgendaQuery.layer,
    SignOutCommand.layer,
    UpdateLocaleCommand.layer,
  ])
);
