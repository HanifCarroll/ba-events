/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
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

import { buildHomeJsonLd } from "#features/discovery/lib/seo-schema.ts";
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

    ClickedAskEvent: ($, { event }) =>
      $.emit(
        HomePageEvents.SelectedPrompt({ prompt: "", pinnedEvent: event })
      ).run(
        TrackAgendaCard.make({
          eventId: event.id,
          surface: "home",
          linkType: "ask",
        }),
        Router.push(
          AppRoute,
          AppRoute.Chat({
            search: $.props.locale === "en" ? { lang: "en" } : {},
          })
        ).pipe(Command.asNoop)
      ),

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

    CompletedSignOut: ($) =>
      $.evolve({ isSigningOut: false, accountMenuOpen: false }),
    MountedTextarea: ($) => $.model,
  },

  head: ({ props }) => {
    const title =
      props.locale === "en"
        ? "BA Eventos — Discover what to do in Buenos Aires"
        : "BA Eventos — Descubrí qué hacer en Buenos Aires";
    const description =
      props.locale === "en"
        ? "Free Buenos Aires cultural events agenda: live music, independent theater, film, exhibitions, and fairs updated daily from 800+ local venues."
        : "Agenda gratis de teatro independiente, música en vivo, cine, muestras y cultura en Buenos Aires. Actualizada todos los días desde más de 800 salas.";
    const canonical = resolveSiteUrl("/");
    const origin = new URL(canonical).origin;
    const ogImage = resolveSiteUrl("/og-image-2026.jpg");
    const ogLocale = props.locale === "es" ? "es_AR" : "en_US";
    const ogAlternateLocale = props.locale === "es" ? "en_US" : "es_AR";
    return [
      Head.title(title),
      HtmlHead.meta({ name: "description", content: description }),
      HtmlHead.link({ rel: "canonical", href: canonical }),
      HtmlHead.meta({ property: "og:type", content: "website" }),
      HtmlHead.meta({ property: "og:site_name", content: "BA Eventos" }),
      HtmlHead.meta({ property: "og:title", content: title }),
      HtmlHead.meta({ property: "og:description", content: description }),
      HtmlHead.meta({ property: "og:url", content: canonical }),
      HtmlHead.meta({ property: "og:locale", content: ogLocale }),
      HtmlHead.meta({
        property: "og:locale:alternate",
        content: ogAlternateLocale,
      }),
      HtmlHead.meta({ property: "og:image", content: ogImage }),
      HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
      HtmlHead.meta({ name: "twitter:title", content: title }),
      HtmlHead.meta({ name: "twitter:description", content: description }),
      HtmlHead.meta({ name: "twitter:image", content: ogImage }),
      HtmlHead.jsonLd(buildHomeJsonLd(origin, props.locale), {
        key: `home-jsonld-${props.locale}`,
      }),
    ];
  },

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
        icon: (cls) => IconMapPin(h, cls),
      },
      {
        label: t(locale, "home_prompt_chip_2_label"),
        prompt: t(locale, "home_prompt_chip_2_query"),
        icon: (cls) => IconMusic(h, cls),
      },
      {
        label: t(locale, "home_prompt_chip_3_label"),
        prompt: t(locale, "home_prompt_chip_3_query"),
        icon: (cls) => IconTicket(h, cls),
      },
    ];

    const composer = h.section
      .attrs({
        "data-section": "chat",
        "aria-labelledby": "home-chat-heading",
      })
      .class(
        "rounded-2xl border border-[#3b3b42] bg-[#19191d] px-3 py-5 text-center sm:p-8"
      )
      .children(
        h.div
          .attr("data-chat-body", "")
          .class("mx-auto flex max-w-3xl flex-col items-center")
          .children(
            h.h2
              .attr("id", "home-chat-heading")
              .class("text-lg leading-tight font-semibold sm:text-2xl")
              .children(t(locale, "home_chat_heading")),
            h.form
              .class(
                "mt-3 flex w-full max-w-3xl items-center gap-1 rounded-2xl bg-field p-1.5 pl-2 text-field-foreground sm:gap-2 sm:pl-4 focus-within:outline-2 focus-within:outline-offset-3 focus-within:outline-[#d0ff36]"
              )
              .on("submit", () => HomePageMessage.SubmittedComposer())
              .children(
                IconSearch(
                  h,
                  "hidden size-5 shrink-0 text-field-muted-foreground sm:block"
                ),
                h.label
                  .attr("for", "landing-composer")
                  .class("sr-only")
                  .children(t(locale, "home_composer_label")),
                h.textarea
                  .attrs({
                    id: "landing-composer",
                    rows: "1",
                    autocomplete: "off",
                    placeholder: t(locale, "home_chat_placeholder"),
                  })
                  .prop("value", model.landingQuery)
                  .class(
                    "min-h-11 w-full min-w-0 flex-1 resize-none overflow-x-hidden bg-transparent px-1 py-2 text-base leading-6 outline-none placeholder:text-field-muted-foreground sm:h-11! sm:overflow-hidden sm:py-3 sm:text-sm"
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
                    "aria-label": t(locale, "landing_submit"),
                  })
                  .class(
                    "min-h-11 shrink-0 rounded-xl border border-[#171a0c] bg-[#d0ff36] text-sm font-semibold text-[#171a0c] transition-colors hover:bg-[#bde62f] max-sm:grid max-sm:min-w-11 max-sm:place-items-center sm:px-6"
                  )
                  .children(
                    IconSend(h, "size-4 sm:hidden"),
                    h.span
                      .class("max-sm:sr-only")
                      .children(t(locale, "landing_submit"))
                  )
              ),
            h.div.class("mt-3 flex flex-wrap justify-center gap-2").children(
              chips.map((chip) =>
                h.button
                  .key(chip.label)
                  .attr("type", "button")
                  .class(
                    "flex min-h-11 items-center gap-2 rounded-full border border-white/70 px-4 py-2 text-sm font-medium hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  )
                  .on(
                    "click",
                    HomePageMessage.ClickedPromptChip({ prompt: chip.prompt })
                  )
                  .children(
                    chip.icon("size-4 shrink-0"),
                    h.span.children(chip.label)
                  )
              )
            ),
            InstallApp(h, {
              key: "home-install-hint",
              props: { locale, variant: "hint" },
            })
          )
      );

    return h.div
      .class(
        "home relative flex-1 overflow-x-clip overflow-y-auto bg-[#101012] text-[#f6f6f7]"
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
          .attr("data-section", "intro")
          .class(
            "mx-auto max-w-[90rem] px-4 pt-3 pb-4 sm:px-8 sm:pt-4 sm:pb-7 lg:px-12"
          )
          .children(
            h.nav
              .attr("aria-label", t(locale, "landing_nav_label"))
              .class("flex items-center justify-between gap-2")
              .children(
                h.a
                  .attr("href", "/")
                  .class(
                    "inline-flex min-h-11 min-w-11 items-center max-md:[&_img]:h-auto max-md:[&_img]:w-32"
                  )
                  .children(BrandLogo(h)),
                h.div
                  .class("flex shrink-0 items-center gap-1 text-sm font-medium")
                  .children(
                    h.button
                      .attrs({
                        type: "button",
                        "aria-label": t(locale, "nav_switch_language"),
                      })
                      .class(
                        "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 hover:bg-white/10"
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
                                      "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-3 hover:bg-white/10"
                                    ),
                                })
                                .children(
                                  IconMenu(h, "size-4"),
                                  h.span
                                    .class("max-w-28 truncate")
                                    .children(
                                      props.user?.name ||
                                        props.user?.email.split("@")[0] ||
                                        t(locale, "nav_account")
                                    )
                                ),
                              popover.portal(h.div)?.children(
                                popover
                                  .positioner(h.div.class("z-50"))
                                  .children(
                                    popover
                                      .popup(
                                        h.div.class(
                                          "min-w-48 rounded-xl border border-[#3b3b42] bg-[#1d1d23] p-1.5 text-sm text-[#eeeeef] shadow-xl"
                                        )
                                      )
                                      .children(
                                        h.a
                                          .attr("href", "/saved")
                                          .class(
                                            "flex min-h-11 items-center gap-2 rounded-lg px-3 hover:bg-[#28282f]"
                                          )
                                          .children(
                                            IconBookmark(h, "size-4"),
                                            t(locale, "nav_saved")
                                          ),
                                        h.a
                                          .attr("href", "/profile")
                                          .class(
                                            "flex min-h-11 items-center gap-2 rounded-lg px-3 hover:bg-[#28282f]"
                                          )
                                          .children(
                                            IconSettings(h, "size-4"),
                                            t(locale, "nav_settings")
                                          ),
                                        h.button
                                          .attr("type", "button")
                                          .attr(
                                            "disabled",
                                            model.isSigningOut ? "" : undefined
                                          )
                                          .class(
                                            "flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-destructive hover:bg-[#28282f]"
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
                            "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 hover:bg-white/10"
                          )
                          .children(t(locale, "nav_sign_in"))
                  )
              ),
            h.div
              .class(
                `mt-3 grid items-stretch gap-8 ${
                  flyers.length > 0
                    ? "md:grid-cols-[minmax(0,1fr)_minmax(9rem,21%)]"
                    : ""
                }`
              )
              .children(
                h.div.class("min-w-0").children(
                  h.h1
                    .attr("tabindex", "-1")
                    .class(
                      `max-w-[28ch] font-display text-[clamp(1.875rem,8.2vw,2.25rem)] leading-[1.02] font-semibold tracking-tight max-md:text-balance md:text-5xl lg:text-6xl ${
                        flyers.length === 0 ? "md:max-w-none" : ""
                      }`
                    )
                    .children(t(locale, "landing_title")),
                  h.p
                    .class(
                      "mt-2 max-w-3xl text-sm text-[#d5d5db] max-md:text-pretty sm:text-base"
                    )
                    .children(t(locale, "home_intro_subtitle", { venues }))
                ),
                flyers.length > 0 && HomeFlyerCollage(h, flyers)
              )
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
        h.section
          .attrs({
            "data-section": "follow",
            "aria-labelledby": "home-follow-heading",
          })
          .class("mx-auto max-w-[90rem] px-4 py-10 sm:px-8 lg:px-12")
          .children(
            h.h2
              .attr("id", "home-follow-heading")
              .class("text-3xl font-semibold")
              .children(t(locale, "home_follow_heading")),
            h.div.class("mt-3 flex flex-wrap gap-x-8 gap-y-2").children(
              h.a
                .attrs({
                  href: instagram,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex min-h-11 items-center gap-2 text-sm text-[#d0ff36] hover:underline"
                )
                .on("click", HomePageMessage.ClickedInstagram())
                .children(
                  IconCamera(h, "size-4 shrink-0"),
                  h.span.children(t(locale, "home_follow_instagram")),
                  h.span
                    .class("sr-only")
                    .children(t(locale, "landing_instagram_aria"))
                ),
              h.a
                .attrs({
                  href: "https://t.me/BAEventosBot?start=website",
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex min-h-11 flex-col justify-center gap-0.5 text-sm text-[#d0ff36] hover:underline"
                )
                .on("click", HomePageMessage.ClickedTelegram())
                .children(
                  h.span
                    .class("inline-flex items-center gap-2 font-medium")
                    .children(
                      IconSend(h, "size-4"),
                      t(locale, "telegram_use_bot")
                    ),
                  h.span
                    .class("text-xs text-[#d5d5db]")
                    .children(t(locale, "telegram_start_description")),
                  h.span
                    .class("sr-only")
                    .children(t(locale, "telegram_external_link"))
                )
            )
          ),
        h.footer
          .attr("data-section", "footer")
          .class(
            "mx-auto max-w-[90rem] border-t border-[#3b3b42] px-4 py-4 sm:px-8 lg:px-12"
          )
          .children(
            DiscoveryFooter(h),
            h.div
              .class(
                "flex flex-wrap items-center justify-between gap-x-6 gap-y-2"
              )
              .children(
                h.a
                  .attr("href", "/mcp")
                  .class(
                    "inline-flex min-h-11 items-center text-sm text-[#d5d5db] underline underline-offset-4 hover:text-white"
                  )
                  .children(t(locale, "mcp_signpost")),
                h.p.class("text-sm text-[#ccccd4]").children(
                  locale === "en" ? "Built by " : "Hecho por ",
                  h.a
                    .attrs({
                      href:
                        locale === "en"
                          ? "https://www.hanifcarroll.com/"
                          : "https://www.hanifcarroll.com/es/",
                      target: "_blank",
                      rel: "noopener noreferrer",
                    })
                    .class(
                      "inline-flex min-h-11 items-center underline underline-offset-4 hover:text-white"
                    )
                    .children("Hanif Carroll")
                )
              )
          ),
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
