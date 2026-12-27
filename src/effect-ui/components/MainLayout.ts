/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, Router, UiSchema, type View } from "@effect/ui";
import { Button, Drawer } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import {
  dateNavigation,
  discoveryAlternate,
  englishTopicLinks,
  topicLinks,
} from "#features/discovery/lib/discovery-links.ts";
import { discoveryLocale } from "#features/discovery/lib/discovery-locale.ts";
import { SURFACE_COPY_ES } from "#shared/copy/index.ts";
import { ENGLISH_BARRIO_PATH_SET } from "#shared/domain/links.ts";

import { SessionUserSchema } from "../api/BaEventosApi.ts";
import { t, type AppLocale } from "../i18n.ts";
import { AppRoute, withRouteLocale } from "../routes.ts";
import { SetLocaleCookie, TrackAnalytics } from "../services/BrowserEffects.ts";
import {
  SignOutCommand,
  UpdateLocaleCommand,
} from "../services/CatalogFeed.ts";
import { BrandLogo } from "./BrandLogo.ts";
import { FeedbackDialog } from "./FeedbackDialog.ts";
import {
  IconBookmark,
  IconCalendar,
  IconCamera,
  IconHome,
  IconLogIn,
  IconLogOut,
  IconMapPin,
  IconMenu,
  IconMessageSquare,
  IconSend,
  IconSettings,
  IconTicket,
  IconX,
} from "./Icons.ts";
import { InstallApp } from "./InstallApp.ts";

export const MainLayoutShellProps = Schema.Struct({
  route: AppRoute,
  locale: Schema.Literals(["es", "en"]),
  user: Schema.NullOr(SessionUserSchema),
});

export const MainLayoutShellEvents = UiSchema.TaggedEnum({
  RequestedStartNewChat: {},
});

const MainLayoutShellMessage = UiSchema.TaggedEnum({
  OpenedMenu: {},
  ClosedMenu: {},
  OpenedFeedback: {},
  ClosedFeedback: {},
  ClickedChat: {},
  ClickedSwitchLocale: {},
  ClickedTelegram: {},
  RequestedSignOut: {},
  CompletedSignOut: { ok: Schema.Boolean },
});

const isAgendaActive = (pathname: string, href: string): boolean => {
  if (href === "/") return pathname === "/";
  if (href === "/agenda/barrios") {
    return (
      pathname === "/agenda/barrios" || pathname.startsWith("/agenda/barrio/")
    );
  }
  if (href === "/en/neighborhoods") {
    return (
      pathname === "/en/neighborhoods" || ENGLISH_BARRIO_PATH_SET.has(pathname)
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
};

const agendaIconFor = <M>(h: Html.H<M>, href: string): View.Content<M> => {
  if (href === "/agenda/gratis" || href === "/en/free-events-this-week") {
    return IconTicket(h, "size-4 shrink-0");
  }
  if (href === "/agenda/barrios" || href === "/en/neighborhoods") {
    return IconMapPin(h, "size-4 shrink-0");
  }
  return IconCalendar(h, "size-4 shrink-0");
};

export const MainLayoutChromeNoDeps = Html.component({
  name: "MainLayoutChrome",
  props: MainLayoutShellProps,
  model: Schema.Struct({
    menuOpen: Schema.Boolean,
    feedbackOpen: Schema.Boolean,
    isSigningOut: Schema.Boolean,
  }),
  message: MainLayoutShellMessage,
  events: MainLayoutShellEvents,
}).make({
  init: () => ({
    menuOpen: false,
    feedbackOpen: false,
    isSigningOut: false,
  }),

  update: {
    OpenedMenu: ($) => $.evolve({ menuOpen: true }),
    ClosedMenu: ($) => $.evolve({ menuOpen: false }),
    OpenedFeedback: ($) => $.evolve({ feedbackOpen: true, menuOpen: false }),
    ClosedFeedback: ($) => $.evolve({ feedbackOpen: false }),

    ClickedChat: ($) => {
      const isChatRoute =
        $.props.route._tag === "Chat" ||
        $.props.route._tag === "ChatConversation";
      const closed = $.evolve({ menuOpen: false });
      const base = isChatRoute
        ? closed.emit(MainLayoutShellEvents.RequestedStartNewChat())
        : closed;
      return base.run(
        Router.push(AppRoute, AppRoute.Chat({ search: {} })).pipe(
          Command.asNoop
        )
      );
    },

    ClickedSwitchLocale: ($) => {
      const nextLocale: AppLocale = $.props.locale === "es" ? "en" : "es";
      const nextRoute = withRouteLocale($.props.route, nextLocale);
      return $.evolve({ menuOpen: false }).run(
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
      $.evolve({ menuOpen: false }).run(
        TrackAnalytics.make({
          event: "telegram:link_clicked",
          props: { source: "nav" },
        })
      ),

    RequestedSignOut: ($) =>
      $.evolve({ isSigningOut: true }).run(
        SignOutCommand.make({}).pipe(
          Command.map((ok) => MainLayoutShellMessage.CompletedSignOut({ ok }))
        )
      ),

    CompletedSignOut: ($, { ok }) => {
      if (!ok) return $.evolve({ isSigningOut: false });
      return $.evolve({ isSigningOut: false, menuOpen: false }).run(
        Router.push(AppRoute, AppRoute.Home({ search: {} })).pipe(
          Command.asNoop
        )
      );
    },
  },

  view: (h, model) => {
    const props = h.props;
    const pathname = AppRoute.printPath(props.route);
    const isLanding = props.route._tag === "Home";
    const isChatRoute =
      props.route._tag === "Chat" || props.route._tag === "ChatConversation";
    const fixedLanguage = discoveryLocale(pathname);
    const navLocale: AppLocale = fixedLanguage ?? props.locale;
    const otherLocale: AppLocale = navLocale === "es" ? "en" : "es";
    const alternate = discoveryAlternate(pathname);
    const agendaLinks = dateNavigation(navLocale).links;

    const renderLanguageControl = (extraClass = "") => {
      if (!fixedLanguage) {
        return h.button
          .attrs({
            type: "button",
            "aria-label": t(navLocale, "nav_switch_language"),
          })
          .class(
            `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground-secondary transition-colors hover:border-primary hover:bg-primary-tint-subtle hover:text-primary ${extraClass}`
          )
          .on("click", MainLayoutShellMessage.ClickedSwitchLocale())
          .children(otherLocale.toUpperCase());
      }
      if (alternate) {
        return h.a
          .attrs({
            lang: alternate.language,
            href: alternate.href,
            "aria-label": `${alternate.language.toUpperCase()}: ${alternate.label}`,
          })
          .class(
            `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground-secondary transition-colors hover:border-primary hover:bg-primary-tint-subtle hover:text-primary ${extraClass}`
          )
          .on("click", MainLayoutShellMessage.ClosedMenu())
          .children(alternate.language.toUpperCase());
      }
      return null;
    };

    const userMenu = [
      {
        href: "/saved",
        label: t(navLocale, "nav_saved"),
        icon: (cls: string) => IconBookmark(h, cls),
      },
      {
        href: "/profile",
        label: t(navLocale, "nav_settings"),
        icon: (cls: string) => IconSettings(h, cls),
      },
    ];

    const menuButton = h.button
      .attrs({
        type: "button",
        "aria-label": model.menuOpen
          ? t(navLocale, "nav_close_menu")
          : t(navLocale, "nav_open_menu"),
        "aria-expanded": model.menuOpen ? "true" : "false",
      })
      .class(
        "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-foreground-secondary hover:bg-card hover:text-white"
      );

    const drawerMarkup = Drawer(h, {
      props: {
        open: model.menuOpen,
        swipeDirection: "right",
        modal: true,
      },
      onEmit: {
        RequestedOpen: () => MainLayoutShellMessage.OpenedMenu(),
        RequestedClose: () => MainLayoutShellMessage.ClosedMenu(),
        Settled: () => undefined,
        Snapped: () => undefined,
      },
      view: (drawer) =>
        h.div.children(
          !isLanding &&
            drawer.trigger(menuButton).children(IconMenu(h, "size-5")),
          drawer.portal(h.div)?.children(
            drawer.backdrop(
              h.div.class("fixed inset-0 z-40 bg-black/70 backdrop-blur-xs")
            ),
            drawer
              .viewport(h.div.class("fixed inset-0 z-50 flex justify-end"))
              .children(
                drawer
                  .popup(
                    h.div
                      .attr("id", "app-nav-drawer")
                      .class(
                        "flex h-full w-full max-w-sm flex-col justify-between overflow-y-auto border-l border-border-subtle bg-background p-5 text-foreground-soft shadow-2xl"
                      )
                  )
                  .children(
                    h.div.class("space-y-5").children(
                      h.div
                        .class("flex items-center justify-between gap-2")
                        .children(
                          drawer
                            .title(
                              h.h2.class(
                                "text-sm font-semibold text-foreground"
                              )
                            )
                            .children(t(navLocale, "nav_mobile_menu")),
                          drawer
                            .close(
                              h.button
                                .attr("type", "button")
                                .attr(
                                  "aria-label",
                                  t(navLocale, "nav_close_menu")
                                )
                                .class(
                                  "inline-flex size-10 items-center justify-center rounded-lg text-ink-subtle hover:bg-card hover:text-white"
                                )
                            )
                            .children(IconX(h, "size-5"))
                        ),
                      drawer
                        .content(h.div.class("flex flex-col gap-5"))
                        .children(
                          h.button
                            .attr("type", "button")
                            .class(
                              "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-primary/60 bg-primary-tint px-4 text-sm font-semibold text-primary transition-colors hover:border-primary hover:bg-primary-tint-hover lg:hidden"
                            )
                            .on("click", MainLayoutShellMessage.ClickedChat())
                            .children(
                              IconMessageSquare(h, "size-4 shrink-0"),
                              h.span.children(
                                isChatRoute
                                  ? t(navLocale, "nav_new_chat")
                                  : t(navLocale, "nav_ask_chat")
                              )
                            ),
                          h.section.class("space-y-1.5").children(
                            h.p
                              .class(
                                "px-3 text-[11px] font-semibold tracking-wider text-ink-faint uppercase lg:hidden"
                              )
                              .children(t(navLocale, "nav_section_agenda")),
                            h.div.class("flex flex-col gap-0.5").children(
                              h.a
                                .attrs({
                                  href: "/",
                                  ...(isAgendaActive(pathname, "/")
                                    ? { "aria-current": "page" }
                                    : {}),
                                })
                                .class(
                                  `flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors ${
                                    isAgendaActive(pathname, "/")
                                      ? "bg-primary-tint text-primary"
                                      : "text-foreground-secondary hover:bg-card hover:text-white"
                                  }`
                                )
                                .on(
                                  "click",
                                  MainLayoutShellMessage.ClosedMenu()
                                )
                                .children(
                                  IconHome(h, "size-4 shrink-0"),
                                  h.span.children(t(navLocale, "nav_home"))
                                ),
                              ...agendaLinks.map((item) => {
                                const active = isAgendaActive(
                                  pathname,
                                  item.href
                                );
                                return h.a
                                  .key(item.href)
                                  .attrs({
                                    href: item.href,
                                    ...(active
                                      ? { "aria-current": "page" }
                                      : {}),
                                  })
                                  .class(
                                    `flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors lg:hidden ${
                                      active
                                        ? "bg-primary-tint text-primary"
                                        : "text-foreground-secondary hover:bg-card hover:text-white"
                                    }`
                                  )
                                  .on(
                                    "click",
                                    MainLayoutShellMessage.ClosedMenu()
                                  )
                                  .children(
                                    agendaIconFor(h, item.href),
                                    h.span.children(item.label)
                                  );
                              })
                            ),
                            h.div
                              .class("flex flex-wrap gap-1.5 px-1 pt-1.5")
                              .children(
                                (navLocale === "es"
                                  ? [
                                      {
                                        label:
                                          SURFACE_COPY_ES.discovery.navigation
                                            .venuesShort,
                                        href: "/lugares",
                                      },
                                      ...topicLinks,
                                    ]
                                  : englishTopicLinks
                                ).map((topic) => {
                                  const active = isAgendaActive(
                                    pathname,
                                    topic.href
                                  );
                                  return h.a
                                    .key(topic.href)
                                    .attrs({
                                      href: topic.href,
                                      ...(active
                                        ? { "aria-current": "page" }
                                        : {}),
                                    })
                                    .class(
                                      `inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-medium transition-colors ${
                                        active
                                          ? "border-primary bg-primary-tint text-primary"
                                          : "border-border-subtle bg-surface-subtle text-muted-foreground hover:border-primary hover:text-primary"
                                      }`
                                    )
                                    .on(
                                      "click",
                                      MainLayoutShellMessage.ClosedMenu()
                                    )
                                    .children(topic.label);
                                })
                              )
                          ),
                          props.user &&
                            h.section
                              .class(
                                "space-y-0.5 border-t border-border-subtle pt-3"
                              )
                              .children(
                                userMenu.map((item) => {
                                  const active = isAgendaActive(
                                    pathname,
                                    item.href
                                  );
                                  return h.a
                                    .key(item.href)
                                    .attrs({
                                      href: item.href,
                                      ...(active
                                        ? { "aria-current": "page" }
                                        : {}),
                                    })
                                    .class(
                                      `flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors ${
                                        active
                                          ? "bg-primary-tint text-primary"
                                          : "text-foreground-secondary hover:bg-card hover:text-white"
                                      }`
                                    )
                                    .on(
                                      "click",
                                      MainLayoutShellMessage.ClosedMenu()
                                    )
                                    .children(
                                      item.icon("size-4 shrink-0"),
                                      h.span.children(item.label)
                                    );
                                })
                              ),
                          h.section
                            .class(
                              "space-y-2 border-t border-border-subtle pt-3"
                            )
                            .children(
                              h.p
                                .class(
                                  "px-1 text-[11px] font-semibold tracking-wider text-ink-faint uppercase"
                                )
                                .children(t(navLocale, "nav_section_follow")),
                              h.div.class("grid grid-cols-2 gap-2").children(
                                h.a
                                  .attrs({
                                    href: "https://www.instagram.com/baeventos.app/",
                                    target: "_blank",
                                    rel: "noopener noreferrer",
                                  })
                                  .class(
                                    "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-subtle px-3 text-sm font-medium text-foreground-secondary transition-colors hover:border-primary hover:bg-primary-tint-subtle hover:text-primary"
                                  )
                                  .on(
                                    "click",
                                    MainLayoutShellMessage.ClosedMenu()
                                  )
                                  .children(
                                    IconCamera(h, "size-4 shrink-0"),
                                    h.span.children(
                                      t(navLocale, "nav_instagram")
                                    ),
                                    h.span
                                      .class("sr-only")
                                      .children(
                                        t(navLocale, "telegram_external_link")
                                      )
                                  ),
                                h.a
                                  .attrs({
                                    href: "https://t.me/BAEventosBot?start=app",
                                    target: "_blank",
                                    rel: "noopener noreferrer",
                                  })
                                  .class(
                                    "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-subtle px-3 text-sm font-medium text-foreground-secondary transition-colors hover:border-primary hover:bg-primary-tint-subtle hover:text-primary"
                                  )
                                  .on(
                                    "click",
                                    MainLayoutShellMessage.ClickedTelegram()
                                  )
                                  .children(
                                    IconSend(h, "size-4 shrink-0"),
                                    h.span.children(
                                      t(navLocale, "nav_telegram")
                                    ),
                                    h.span
                                      .class("sr-only")
                                      .children(
                                        t(navLocale, "telegram_external_link")
                                      )
                                  )
                              ),
                              InstallApp(h, {
                                key: "drawer-install",
                                props: { locale: navLocale, variant: "button" },
                                onEmit: {
                                  Activated: () =>
                                    MainLayoutShellMessage.ClosedMenu(),
                                },
                              })
                            )
                        )
                    ),
                    h.div
                      .class("space-y-3 border-t border-border-subtle pt-3")
                      .children(
                        h.div
                          .class(
                            "flex flex-wrap items-center gap-x-3 text-xs text-ink-subtle"
                          )
                          .children(
                            h.a
                              .attr(
                                "href",
                                navLocale === "en"
                                  ? "/en/about"
                                  : "/que-es-ba-eventos"
                              )
                              .class(
                                "inline-flex min-h-11 items-center hover:text-white"
                              )
                              .on("click", MainLayoutShellMessage.ClosedMenu())
                              .children(t(navLocale, "nav_about")),
                            h.button
                              .attr("type", "button")
                              .class(
                                "inline-flex min-h-11 items-center hover:text-white"
                              )
                              .on(
                                "click",
                                MainLayoutShellMessage.OpenedFeedback()
                              )
                              .children(t(navLocale, "nav_feedback")),
                            h.a
                              .attr("href", "/privacy")
                              .class(
                                "inline-flex min-h-11 items-center hover:text-white"
                              )
                              .on("click", MainLayoutShellMessage.ClosedMenu())
                              .children(t(navLocale, "nav_privacy"))
                          ),
                        h.div
                          .class(
                            "flex items-center justify-between gap-2 border-t border-border-subtle pt-3"
                          )
                          .children(
                            props.user
                              ? h.div.class("min-w-0 flex-1").children(
                                  h.p
                                    .class(
                                      "truncate text-xs font-medium text-foreground-soft"
                                    )
                                    .children(
                                      props.user.name ||
                                        props.user.email.split("@")[0] ||
                                        ""
                                    ),
                                  h.button
                                    .attr("type", "button")
                                    .attr(
                                      "disabled",
                                      model.isSigningOut ? "" : undefined
                                    )
                                    .class(
                                      "inline-flex min-h-11 items-center gap-2 text-sm text-ink-subtle hover:text-destructive disabled:opacity-50"
                                    )
                                    .on(
                                      "click",
                                      MainLayoutShellMessage.RequestedSignOut()
                                    )
                                    .children(
                                      IconLogOut(h, "size-4 shrink-0"),
                                      h.span.children(
                                        model.isSigningOut
                                          ? t(navLocale, "auth_signing_out")
                                          : t(navLocale, "auth_sign_out")
                                      )
                                    )
                                )
                              : h.a
                                  .attr("href", "/login")
                                  .class(
                                    "inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-foreground-soft hover:bg-card hover:text-primary"
                                  )
                                  .on(
                                    "click",
                                    MainLayoutShellMessage.ClosedMenu()
                                  )
                                  .children(
                                    IconLogIn(h, "size-4 shrink-0"),
                                    h.span.children(t(navLocale, "nav_sign_in"))
                                  ),
                            h.div
                              .class("lg:hidden")
                              .children(renderLanguageControl())
                          )
                      )
                  )
              )
          )
        ),
    });

    return h.div.class("shrink-0").children(
      h.a
        .attr("href", "#main-content")
        .class(
          "sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:top-4 focus:left-4 focus:px-4 focus:py-2 focus:bg-primary focus:text-primary-foreground focus:rounded-lg focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
        )
        .children("Skip to main content"),
      InstallApp(h, {
        key: "pwa-status",
        props: { locale: navLocale, variant: "status" },
      }),
      !isLanding &&
        h.header
          .class(
            "z-30 h-16 shrink-0 border-b border-border-subtle bg-background"
          )
          .children(
            h.div
              .class(
                "mx-auto flex h-full w-full max-w-[90rem] items-center justify-between gap-3 px-4 sm:px-8 lg:px-8 xl:px-12"
              )
              .children(
                h.a
                  .attr("href", "/")
                  .class(
                    "flex min-h-11 shrink-0 items-center gap-2 transition-opacity hover:opacity-80"
                  )
                  .children(BrandLogo(h)),
                h.nav
                  .attr("aria-label", t(navLocale, "landing_nav_label"))
                  .class(
                    "hidden min-w-0 items-center gap-0.5 lg:flex xl:gap-1.5"
                  )
                  .children(
                    agendaLinks.map((item) => {
                      const active = isAgendaActive(pathname, item.href);
                      return h.a
                        .key(item.href)
                        .attrs({
                          href: item.href,
                          ...(active ? { "aria-current": "page" } : {}),
                        })
                        .class(
                          `inline-flex min-h-11 items-center rounded-lg px-2.5 text-sm font-medium whitespace-nowrap transition-colors xl:px-3 ${
                            active
                              ? "bg-primary-tint text-primary"
                              : "text-foreground-secondary hover:bg-card hover:text-white"
                          }`
                        )
                        .children(item.label);
                    })
                  ),
                h.div
                  .class("flex shrink-0 items-center gap-1.5 lg:gap-2")
                  .children(
                    !isChatRoute &&
                      h.a
                        .attr("href", "/chat")
                        .class(
                          "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-semibold text-primary transition-colors hover:border-primary hover:bg-primary-tint lg:hidden"
                        )
                        .children(
                          IconMessageSquare(h, "size-3.5 shrink-0"),
                          h.span.children(t(navLocale, "nav_chat_short"))
                        ),
                    Button(h, {
                      onPress: MainLayoutShellMessage.ClickedChat(),
                    })
                      .class(
                        "hidden min-h-11 items-center justify-center gap-2 rounded-full border border-primary/60 bg-primary-tint px-4 text-sm font-semibold whitespace-nowrap text-primary transition-colors hover:border-primary hover:bg-primary-tint-hover lg:inline-flex"
                      )
                      .children(
                        IconMessageSquare(h, "size-4 shrink-0"),
                        h.span.children(
                          isChatRoute
                            ? t(navLocale, "nav_new_chat")
                            : t(navLocale, "nav_ask_chat")
                        )
                      ),
                    h.div
                      .class("hidden lg:flex")
                      .children(renderLanguageControl()),
                    props.user
                      ? h.a
                          .attrs({
                            href: "/saved",
                            ...(isAgendaActive(pathname, "/saved")
                              ? { "aria-current": "page" }
                              : {}),
                          })
                          .class(
                            `hidden min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium whitespace-nowrap transition-colors lg:inline-flex ${
                              isAgendaActive(pathname, "/saved")
                                ? "bg-primary-tint text-primary"
                                : "text-foreground hover:bg-card hover:text-primary"
                            }`
                          )
                          .children(
                            IconBookmark(h, "size-4 shrink-0"),
                            h.span
                              .class("hidden xl:inline")
                              .children(t(navLocale, "nav_saved")),
                            h.span
                              .class("xl:hidden")
                              .children(t(navLocale, "nav_account"))
                          )
                      : h.a
                          .attr("href", "/login")
                          .class(
                            "hidden min-h-11 items-center rounded-lg px-2.5 text-sm font-medium whitespace-nowrap text-foreground transition-colors hover:bg-card hover:text-primary lg:inline-flex"
                          )
                          .children(t(navLocale, "nav_sign_in")),
                    drawerMarkup
                  )
              )
          ),
      isLanding && drawerMarkup,
      FeedbackDialog(h, {
        key: "feedback-dialog",
        props: { open: model.feedbackOpen, locale: navLocale },
        onEmit: {
          RequestedClose: () => MainLayoutShellMessage.ClosedFeedback(),
        },
      })
    );
  },
});

export const MainLayoutChrome = MainLayoutChromeNoDeps.pipe(
  Component.provide([SignOutCommand.layer, UpdateLocaleCommand.layer])
);
