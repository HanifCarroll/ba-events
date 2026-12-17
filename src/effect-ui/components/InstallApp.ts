/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Dialog } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Schema, Stream } from "effect";

import {
  hideInstallHint,
  recordInstallHintVisit,
} from "#shared/lib/pwa/install-hint.ts";

import { t, type AppLocale } from "../i18n.ts";
import {
  ApplySwUpdateCommand,
  PromptInstallCommand,
  PwaController,
  PwaEventSchema,
} from "../services/PwaInstall.ts";
import { IconDownload, IconRotateCw, IconShare2, IconX } from "./Icons.ts";

export const InstallAppProps = Schema.Struct({
  locale: Schema.Literals(["es", "en"]),
  variant: Schema.Literals(["button", "hint", "status"]),
  className: Schema.optional(Schema.String),
});

export const InstallAppEvents = UiSchema.TaggedEnum({
  Activated: {},
});

const InstallAppMessage = UiSchema.TaggedEnum({
  PwaOccurred: { event: PwaEventSchema },
  ClickedInstall: {},
  ClosedIosHelp: {},
  DismissedHint: {},
  RequestedReloadUpdate: {},
});

const InstallAppModel = Schema.Struct({
  initialized: Schema.Boolean,
  isIos: Schema.Boolean,
  installed: Schema.Boolean,
  installAvailable: Schema.Boolean,
  online: Schema.Boolean,
  updateReady: Schema.Boolean,
  iosHelpOpen: Schema.Boolean,
  returningVisitor: Schema.Boolean,
});

export const InstallAppNoDeps = Html.component({
  name: "InstallApp",
  props: InstallAppProps,
  model: InstallAppModel,
  message: InstallAppMessage,
  events: InstallAppEvents,
}).make({
  init: () => ({
    initialized: false,
    isIos: false,
    installed: false,
    installAvailable: false,
    online: true,
    updateReady: false,
    iosHelpOpen: false,
    returningVisitor: false,
  }),

  update: {
    PwaOccurred: ($, { event }) => {
      switch (event._tag) {
        case "Initialized": {
          let returningVisitor = false;
          if (
            $.props.variant === "hint" &&
            !event.installed &&
            typeof window !== "undefined" &&
            window.matchMedia(
              "(width < 48rem) and (pointer: coarse) and (hover: none)"
            ).matches
          ) {
            returningVisitor = recordInstallHintVisit(window);
          }
          return $.evolve({
            initialized: true,
            isIos: event.isIos,
            installed: event.installed,
            online: event.online,
            returningVisitor,
          });
        }
        case "InstallAvailable":
          return $.evolve({ installAvailable: true });
        case "Installed":
          if (typeof window !== "undefined") hideInstallHint(window);
          return $.evolve({ installed: true, installAvailable: false });
        case "OnlineChanged":
          return $.evolve({ online: event.online });
        case "UpdateReady":
          return $.evolve({ updateReady: true });
      }
    },

    ClickedInstall: ($) => {
      if ($.model.installAvailable) {
        return $.emit(InstallAppEvents.Activated()).run(
          PromptInstallCommand.make({}).pipe(Command.asNoop)
        );
      }
      if ($.model.isIos) {
        if (typeof window !== "undefined") hideInstallHint(window);
        return $.evolve({ iosHelpOpen: true, returningVisitor: false }).emit(
          InstallAppEvents.Activated()
        );
      }
      return $.model;
    },

    ClosedIosHelp: ($) => $.evolve({ iosHelpOpen: false }),

    DismissedHint: ($) => {
      if (typeof window !== "undefined") hideInstallHint(window);
      return $.evolve({ returningVisitor: false });
    },

    RequestedReloadUpdate: ($) =>
      $.run(ApplySwUpdateCommand.make({}).pipe(Command.asNoop)),
  },

  subscriptions: () => [
    Subscription.make(
      "pwa-events",
      Stream.unwrap(PwaController.useSync((ctrl) => ctrl.events)).pipe(
        Stream.map((event) => InstallAppMessage.PwaOccurred({ event }))
      )
    ),
  ],

  view: (h, model) => {
    const props = h.props;
    const locale: AppLocale = props.locale;

    if (props.variant === "status") {
      if (model.online && !model.updateReady) {
        return h.span.class("hidden").attr("aria-hidden", "true");
      }
      return h.div
        .attr("role", "status")
        .class(
          "flex flex-wrap items-center justify-center gap-3 border-b border-[#3b3b42] bg-[#19191d] px-4 py-2 text-xs text-[#eeeeef]"
        )
        .children(
          !model.online &&
            h.span.children(
              locale === "es"
                ? "Sin conexión. Mostrando contenido guardado."
                : "Offline. Showing cached content."
            ),
          model.updateReady &&
            h.button
              .attr("type", "button")
              .class(
                "inline-flex items-center gap-1.5 rounded-full bg-[#d0ff36] px-3 py-1 font-semibold text-[#171a0c] hover:bg-[#bde62f]"
              )
              .on("click", InstallAppMessage.RequestedReloadUpdate())
              .children(
                IconRotateCw(h, "size-3.5"),
                h.span.children(
                  locale === "es"
                    ? "Nueva versión disponible · Actualizar"
                    : "Update available · Reload"
                )
              )
        );
    }

    const showButton =
      !model.installed && (model.installAvailable || model.isIos);
    if (!showButton) {
      return h.span.class("hidden").attr("aria-hidden", "true");
    }

    const iosDialog = Dialog(h, {
      props: { open: model.iosHelpOpen, modal: true },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => InstallAppMessage.ClosedIosHelp(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        dialog
          .portal(h.div)
          ?.children(
            dialog.backdrop(h.div.class("fixed inset-0 z-50 bg-black/70")),
            dialog
              .viewport(
                h.div.class(
                  "fixed inset-0 z-50 flex items-center justify-center p-4"
                )
              )
              .children(
                dialog
                  .popup(
                    h.div.class(
                      "relative w-full max-w-sm rounded-xl border border-[#3b3b42] bg-[#19191d] p-6 shadow-xl"
                    )
                  )
                  .children(
                    dialog
                      .close(
                        h.button
                          .attr("type", "button")
                          .attr("aria-label", t(locale, "install_close"))
                          .class(
                            "absolute top-3 right-3 inline-flex size-8 items-center justify-center rounded-md text-[#a5a5b2] hover:text-white"
                          )
                      )
                      .children(IconX(h, "size-4")),
                    dialog
                      .title(
                        h.h2.class(
                          "font-display text-lg font-semibold text-[#f6f6f7]"
                        )
                      )
                      .children(t(locale, "install_ios_title")),
                    dialog
                      .description(h.p.class("mt-2 text-sm text-[#ccccd4]"))
                      .children(t(locale, "install_ios_description")),
                    h.ol
                      .class(
                        "mt-3 list-decimal space-y-2 pl-5 text-sm text-[#eeeeef]"
                      )
                      .children(
                        h.li.children(
                          h.span
                            .class("inline-flex items-center gap-2")
                            .children(
                              t(locale, "install_ios_step_one"),
                              IconShare2(h, "size-4 text-[#007aff]")
                            )
                        ),
                        h.li.children(t(locale, "install_ios_view_more")),
                        h.li.children(t(locale, "install_ios_step_two"))
                      )
                  )
              )
          ) ?? h.span.class("hidden"),
    });

    if (props.variant === "hint") {
      if (!model.returningVisitor && !model.iosHelpOpen) {
        return h.span.class("hidden").attr("aria-hidden", "true");
      }
      return h.div.children(
        model.returningVisitor &&
          h.div
            .attr("data-section", "install-hint")
            .class(
              "install-hint mt-4 flex items-center justify-between gap-3 rounded-xl border border-[#3b3b42] bg-[#19191d] px-4 py-3 text-sm"
            )
            .children(
              h.p.class("text-[#eeeeef]").children(t(locale, "install_hint")),
              h.div
                .class("flex shrink-0 items-center gap-2")
                .children(
                  h.button
                    .attr("type", "button")
                    .class(
                      "inline-flex min-h-9 items-center rounded-full bg-[#d0ff36] px-3.5 text-xs font-semibold text-[#171a0c]"
                    )
                    .on("click", InstallAppMessage.ClickedInstall())
                    .children(t(locale, "install_hint_add")),
                  h.button
                    .attr("type", "button")
                    .attr("aria-label", t(locale, "install_hint_dismiss"))
                    .class(
                      "inline-flex size-9 items-center justify-center rounded-full text-[#a5a5b2] hover:text-white"
                    )
                    .on("click", InstallAppMessage.DismissedHint())
                    .children(IconX(h, "size-4"))
                )
            ),
        iosDialog
      );
    }

    return h.div.children(
      h.button
        .attr("type", "button")
        .class(
          props.className ??
            "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#2f2f36] bg-[#16161a] px-3 py-2 text-sm font-medium text-[#d5d5db] hover:border-[#d0ff36] hover:bg-[#1f2217] hover:text-[#d0ff36]"
        )
        .on("click", InstallAppMessage.ClickedInstall())
        .children(
          IconDownload(h, "size-4 shrink-0"),
          h.span.children(t(locale, "install_app"))
        ),
      iosDialog
    );
  },
});

export const InstallApp = InstallAppNoDeps.pipe(
  Component.provide([PromptInstallCommand.layer, ApplySwUpdateCommand.layer])
);
