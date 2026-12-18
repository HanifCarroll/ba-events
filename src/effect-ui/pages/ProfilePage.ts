/* oxlint-disable no-redeclare -- Effect Schema exports value and type with the same name */
import { Command, Component, Head, Router, UiSchema } from "@effect/ui";
import { Button, Dialog } from "@effect/ui-kit";
import { Html, HtmlHead } from "@effect/ui/html";
import { Schema } from "effect";

import { DisplayNameFormSchema } from "#shared/contracts/user.ts";

import { SessionUserSchema } from "../api/BaEventosApi.ts";
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconCheck,
  IconMail,
  IconTrash2,
  IconUser,
} from "../components/Icons.ts";
import { t, type AppLocale } from "../i18n.ts";
import { AppRoute, withRouteLocale } from "../routes.ts";
import {
  AuthCommandResult,
  DeleteAccountCommand,
  DeleteAccountResult,
  UpdateDisplayNameCommand,
} from "../services/AuthClient.ts";
import { SetLocaleCookie } from "../services/BrowserEffects.ts";
import { UpdateLocaleCommand } from "../services/CatalogFeed.ts";

export const ProfilePageProps = Schema.Struct({
  user: Schema.NullOr(SessionUserSchema),
  locale: Schema.Literals(["es", "en"]),
});

const DisplayNamePhaseSchema = Schema.Union([
  Schema.TaggedStruct("Editing", {
    value: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Saving", {
    value: Schema.String,
  }),
  Schema.TaggedStruct("Saved", {
    value: Schema.String,
  }),
]);

const DeletionPhaseSchema = Schema.Union([
  Schema.TaggedStruct("Closed", {}),
  Schema.TaggedStruct("Confirming", {
    confirmText: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Deleting", {
    confirmText: Schema.String,
  }),
  Schema.TaggedStruct("CleanupFailed", {
    error: Schema.String,
  }),
  Schema.TaggedStruct("Deleted", {}),
]);

export const ProfilePageMessage = UiSchema.TaggedEnum({
  EditedDisplayName: { value: Schema.String },
  SubmittedDisplayName: {},
  CompletedDisplayName: { result: AuthCommandResult },
  SelectedLocale: { locale: Schema.Literals(["es", "en"]) },
  OpenedDeleteDialog: {},
  ClosedDeleteDialog: {},
  EditedDeleteConfirm: { value: Schema.String },
  ConfirmedDelete: {},
  CompletedDelete: { result: DeleteAccountResult },
});

const profileCopy = (locale: AppLocale) =>
  locale === "es"
    ? {
        heading: "Perfil",
        subtitle: "Administrá tu perfil y tus preferencias de cuenta",
        account: "Cuenta",
        email: "Email",
        displayName: "Nombre para mostrar",
        displayNamePlaceholder: "Escribí tu nombre",
        displayNameInvalid: "Nombre inválido",
        displayNameUpdated: "¡Nombre actualizado!",
        save: "Guardar",
        language: "Idioma",
        dangerZone: "Zona de peligro",
        dangerDesc:
          "Eliminá permanentemente tu cuenta y todos tus datos asociados. Esta acción no se puede deshacer.",
        deleteButton: "Eliminar cuenta",
        deleteDialogTitle: "Eliminar cuenta",
        deleteDialogDesc:
          "Esto eliminará permanentemente tu cuenta y todos tus eventos guardados. Esta acción no se puede deshacer.",
        deleteTypePrefix: "Escribí",
        deleteTypeSuffix: "para confirmar",
        cancel: "Cancelar",
        finishSignOut: "Terminar cierre de sesión",
      }
    : {
        heading: "Profile",
        subtitle: "Manage your profile and account preferences",
        account: "Account",
        email: "Email",
        displayName: "Display Name",
        displayNamePlaceholder: "Enter your display name",
        displayNameInvalid: "Invalid display name",
        displayNameUpdated: "Display name updated!",
        save: "Save",
        language: "Language",
        dangerZone: "Danger Zone",
        dangerDesc:
          "Permanently delete your account and all associated data. This action cannot be undone.",
        deleteButton: "Delete Account",
        deleteDialogTitle: "Delete Account",
        deleteDialogDesc:
          "This will permanently delete your account, including all your saved events. This action cannot be undone.",
        deleteTypePrefix: "Type",
        deleteTypeSuffix: "to confirm",
        cancel: "Cancel",
        finishSignOut: "Finish signing out",
      };

export const ProfilePageNoDeps = Html.component({
  name: "ProfilePage",
  props: ProfilePageProps,
  model: Schema.Struct({
    displayName: Schema.NullOr(DisplayNamePhaseSchema),
    deletion: DeletionPhaseSchema,
  }),
  message: ProfilePageMessage,
}).make({
  init: () => ({
    displayName: null,
    deletion: { _tag: "Closed" as const },
  }),

  update: {
    EditedDisplayName: ($, { value }) =>
      $.evolve({
        displayName: { _tag: "Editing" as const, value, error: null },
      }),

    SubmittedDisplayName: ($) => {
      const current = $.model.displayName ?? {
        _tag: "Editing" as const,
        value: $.props.user?.name ?? "",
        error: null,
      };
      if (current._tag === "Saving") return $.model;
      const raw = current.value;
      const decoded = Schema.decodeResult(DisplayNameFormSchema)({
        displayName: raw,
      });
      if (decoded._tag !== "Success") {
        return $.evolve({
          displayName: {
            _tag: "Editing" as const,
            value: raw,
            error: profileCopy($.props.locale).displayNameInvalid,
          },
        });
      }
      const nextName = decoded.success.displayName;
      return $.evolve({
        displayName: { _tag: "Saving" as const, value: nextName },
      }).run(
        UpdateDisplayNameCommand.make({ displayName: nextName }).pipe(
          Command.map((result) =>
            ProfilePageMessage.CompletedDisplayName({ result })
          )
        )
      );
    },

    CompletedDisplayName: ($, { result }) => {
      const value = $.model.displayName?.value ?? $.props.user?.name ?? "";
      if (result._tag === "AuthSucceeded") {
        return $.evolve({
          displayName: { _tag: "Saved" as const, value },
        });
      }
      return $.evolve({
        displayName: {
          _tag: "Editing" as const,
          value,
          error: result.message,
        },
      });
    },

    SelectedLocale: ($, { locale }) =>
      $.run(
        SetLocaleCookie.make({ locale }),
        UpdateLocaleCommand.make({ locale }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          withRouteLocale(AppRoute.Profile({ search: {} }), locale)
        ).pipe(Command.asNoop)
      ),

    OpenedDeleteDialog: ($) =>
      $.evolve({
        deletion: {
          _tag: "Confirming" as const,
          confirmText: "",
          error: null,
        },
      }),

    ClosedDeleteDialog: ($) =>
      $.model.deletion._tag === "Deleting"
        ? $.model
        : $.evolve({ deletion: { _tag: "Closed" as const } }),

    EditedDeleteConfirm: ($, { value }) =>
      $.model.deletion._tag === "Confirming"
        ? $.evolve({
            deletion: {
              _tag: "Confirming" as const,
              confirmText: value,
              error: null,
            },
          })
        : $.model,

    ConfirmedDelete: ($) => {
      if (!$.props.user) return $.model;
      if ($.model.deletion._tag === "CleanupFailed") {
        return $.evolve({
          deletion: { _tag: "Deleting" as const, confirmText: "DELETE" },
        }).run(
          DeleteAccountCommand.make({ retrySignOutOnly: true }).pipe(
            Command.map((result) =>
              ProfilePageMessage.CompletedDelete({ result })
            )
          )
        );
      }
      if (
        $.model.deletion._tag === "Confirming" &&
        $.model.deletion.confirmText === "DELETE"
      ) {
        return $.evolve({
          deletion: { _tag: "Deleting" as const, confirmText: "DELETE" },
        }).run(
          DeleteAccountCommand.make({ retrySignOutOnly: false }).pipe(
            Command.map((result) =>
              ProfilePageMessage.CompletedDelete({ result })
            )
          )
        );
      }
      return $.model;
    },

    CompletedDelete: ($, { result }) => {
      if (result._tag === "AccountDeleted") {
        return $.evolve({
          deletion: { _tag: "Deleted" as const },
        }).run(
          Router.push(AppRoute, AppRoute.Home({ search: {} })).pipe(
            Command.asNoop
          )
        );
      }
      if (result._tag === "AccountSignOutFailed") {
        return $.evolve({
          deletion: { _tag: "CleanupFailed" as const, error: result.message },
        });
      }
      return $.evolve({
        deletion: {
          _tag: "Confirming" as const,
          confirmText: "DELETE",
          error: result.message,
        },
      });
    },
  },

  head: ({ props }) => [
    Head.title(`${profileCopy(props.locale).heading} | BA Eventos`),
    HtmlHead.meta({ name: "robots", content: "noindex, nofollow" }),
  ],

  view: (h, model) => {
    const props = h.props;
    const locale: AppLocale = props.locale;
    const copy = profileCopy(locale);

    if (!props.user) {
      return h.div
        .class("flex h-full items-center justify-center p-6")
        .children(
          h.div
            .class("space-y-4 text-center")
            .children(
              h.p
                .class("text-sm text-muted-foreground")
                .children(copy.subtitle),
              h.a
                .attr("href", "/login?redirect=%2Fprofile")
                .class(
                  "inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground"
                )
                .children(t(locale, "auth_sign_in"))
            )
        );
    }

    const defaultName = props.user.name ?? "";
    const displayNamePhase = model.displayName ?? {
      _tag: "Editing" as const,
      value: defaultName,
      error: null,
    };
    const isDirty = displayNamePhase.value !== defaultName;
    const isSaving = displayNamePhase._tag === "Saving";
    const isSaved = displayNamePhase._tag === "Saved";
    const nameError =
      displayNamePhase._tag === "Editing" ? displayNamePhase.error : null;

    const deleteOpen = model.deletion._tag !== "Closed";
    const deletePending =
      model.deletion._tag === "Deleting" || model.deletion._tag === "Deleted";
    const isCleanupFailed = model.deletion._tag === "CleanupFailed";
    const deleteConfirmText =
      model.deletion._tag === "Confirming" ? model.deletion.confirmText : "";
    const deleteError =
      model.deletion._tag === "Confirming" ||
      model.deletion._tag === "CleanupFailed"
        ? model.deletion.error
        : null;
    const canConfirmDelete =
      !deletePending && (isCleanupFailed || deleteConfirmText === "DELETE");

    return h.div.class("flex h-full flex-col overflow-auto").children(
      h.div.class("relative flex-1 px-6 py-6").children(
        h.div.class("mx-auto max-w-2xl").children(
          h.a
            .attr("href", "/")
            .class(
              "mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
            )
            .children(IconArrowLeft(h, "h-4 w-4"), t(locale, "profile_back")),
          h.div
            .class("mb-8")
            .children(
              h.div
                .class("mb-2 flex items-center gap-3")
                .children(
                  h.div
                    .class(
                      "rounded-lg border border-primary/20 bg-primary/10 p-2"
                    )
                    .children(IconUser(h, "h-5 w-5 text-primary")),
                  h.h1
                    .class("font-display text-2xl font-semibold tracking-tight")
                    .children(copy.heading)
                ),
              h.p.class("text-sm text-muted-foreground").children(copy.subtitle)
            ),
          h.div.class("space-y-6").children(
            h.section
              .class(
                "rounded-xl border border-border/50 bg-card/40 p-6 backdrop-blur-sm"
              )
              .children(
                h.h2
                  .class(
                    "font-display mb-4 flex items-center gap-2 text-lg font-medium"
                  )
                  .children(
                    IconUser(h, "h-4 w-4 text-primary/60"),
                    copy.account
                  ),
                h.div
                  .class("mb-6")
                  .children(
                    h.label
                      .class("block text-sm text-muted-foreground")
                      .children(copy.email),
                    h.div
                      .class(
                        "mt-1.5 flex items-center gap-3 rounded-lg border border-border/50 bg-background/50 px-3 py-2.5"
                      )
                      .children(
                        IconMail(h, "h-4 w-4 text-muted-foreground"),
                        h.span.class("text-sm").children(props.user.email)
                      )
                  ),
                h.form
                  .class("mb-6 space-y-2")
                  .on(
                    "submit",
                    () => ProfilePageMessage.SubmittedDisplayName(),
                    {
                      preventDefault: true,
                    }
                  )
                  .children(
                    h.label
                      .attr("for", "displayName")
                      .class("block text-sm text-muted-foreground")
                      .children(copy.displayName),
                    h.div.class("flex gap-2").children(
                      h.input
                        .attrs({
                          id: "displayName",
                          placeholder: copy.displayNamePlaceholder,
                        })
                        .attr("disabled", isSaving ? "" : undefined)
                        .prop("value", displayNamePhase.value)
                        .class(
                          "flex h-11 flex-1 rounded-md border border-input bg-background/50 px-3 text-sm text-foreground focus:border-primary focus:outline-none"
                        )
                        .on("input", (e: { readonly value: string }) =>
                          ProfilePageMessage.EditedDisplayName({
                            value: e.value,
                          })
                        ),
                      h.button
                        .attr("type", "submit")
                        .attr("disabled", isSaving || !isDirty ? "" : undefined)
                        .class(
                          "inline-flex h-11 shrink-0 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                        )
                        .children(
                          isSaving
                            ? h.div.class(
                                "h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                              )
                            : isSaved
                              ? IconCheck(h, "h-4 w-4")
                              : copy.save
                        )
                    ),
                    nameError &&
                      h.p
                        .attr("role", "alert")
                        .class("text-sm text-destructive")
                        .children(nameError),
                    isSaved &&
                      h.p
                        .attr("role", "status")
                        .class("text-sm text-primary")
                        .children(copy.displayNameUpdated)
                  ),
                h.div.class("space-y-2").children(
                  h.span
                    .class("block text-sm text-muted-foreground")
                    .children(copy.language),
                  h.div.class("inline-flex gap-2").children(
                    (["es", "en"] as const).map((langOption) =>
                      h.button
                        .key(langOption)
                        .attrs({
                          type: "button",
                          "aria-pressed":
                            locale === langOption ? "true" : "false",
                        })
                        .class(
                          `inline-flex min-h-10 items-center rounded-full border px-4 text-xs font-semibold uppercase transition-colors ${
                            locale === langOption
                              ? "border-primary bg-primary/15 text-primary"
                              : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
                          }`
                        )
                        .on(
                          "click",
                          ProfilePageMessage.SelectedLocale({
                            locale: langOption,
                          })
                        )
                        .children(langOption.toUpperCase())
                    )
                  )
                )
              ),
            h.section
              .class(
                "rounded-xl border border-destructive/20 bg-destructive/5 p-6"
              )
              .children(
                h.h2
                  .class(
                    "font-display mb-2 flex items-center gap-2 text-lg font-medium text-destructive"
                  )
                  .children(IconAlertTriangle(h, "h-4 w-4"), copy.dangerZone),
                h.p
                  .class("mb-4 text-sm text-muted-foreground")
                  .children(copy.dangerDesc),
                Button(h, {
                  onPress: ProfilePageMessage.OpenedDeleteDialog(),
                })
                  .class(
                    "inline-flex min-h-10 items-center gap-2 rounded-md bg-destructive px-4 text-sm font-medium text-destructive-foreground hover:bg-destructive/90"
                  )
                  .children(IconTrash2(h, "h-4 w-4"), copy.deleteButton),
                Dialog(h, {
                  props: { open: deleteOpen, modal: true },
                  onEmit: {
                    RequestedOpen: () => undefined,
                    RequestedClose: () =>
                      ProfilePageMessage.ClosedDeleteDialog(),
                    Settled: () => undefined,
                  },
                  view: (dialog) =>
                    dialog.portal(h.div)?.children(
                      dialog.backdrop(
                        h.div.class("fixed inset-0 z-50 bg-black/70")
                      ),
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
                                "w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-xl"
                              )
                            )
                            .children(
                              dialog
                                .title(
                                  h.h2.class(
                                    "font-display flex items-center gap-2 text-lg font-semibold"
                                  )
                                )
                                .children(
                                  IconAlertTriangle(
                                    h,
                                    "h-5 w-5 text-destructive"
                                  ),
                                  copy.deleteDialogTitle
                                ),
                              dialog
                                .description(
                                  h.p.class(
                                    "mt-2 text-sm text-muted-foreground"
                                  )
                                )
                                .children(copy.deleteDialogDesc),
                              h.div.class("py-4").children(
                                h.label
                                  .attr("for", "deleteConfirm")
                                  .class("block text-sm text-muted-foreground")
                                  .children(
                                    `${copy.deleteTypePrefix} `,
                                    h.span
                                      .class(
                                        "font-mono font-bold text-foreground"
                                      )
                                      .children("DELETE"),
                                    ` ${copy.deleteTypeSuffix}`
                                  ),
                                h.input
                                  .attrs({
                                    id: "deleteConfirm",
                                    placeholder: "DELETE",
                                    "aria-label": `${copy.deleteTypePrefix} DELETE ${copy.deleteTypeSuffix}`,
                                  })
                                  .prop("value", deleteConfirmText)
                                  .class(
                                    "mt-2 flex h-11 w-full rounded-md border border-input bg-background/50 px-3 text-sm text-foreground focus:border-primary focus:outline-none"
                                  )
                                  .on(
                                    "input",
                                    (e: { readonly value: string }) =>
                                      ProfilePageMessage.EditedDeleteConfirm({
                                        value: e.value,
                                      })
                                  ),
                                deleteError &&
                                  h.p
                                    .attr("role", "alert")
                                    .class("mt-2 text-sm text-destructive")
                                    .children(deleteError)
                              ),
                              h.div.class("flex justify-end gap-2").children(
                                Button(h, {
                                  onPress:
                                    ProfilePageMessage.ClosedDeleteDialog(),
                                })
                                  .class(
                                    "inline-flex min-h-10 items-center rounded-md border border-border px-4 text-sm font-medium text-foreground hover:bg-muted/50"
                                  )
                                  .children(copy.cancel),
                                Button(h, {
                                  props: { disabled: !canConfirmDelete },
                                  onPress: ProfilePageMessage.ConfirmedDelete(),
                                })
                                  .class(
                                    "inline-flex min-h-10 items-center rounded-md bg-destructive px-4 text-sm font-semibold text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50"
                                  )
                                  .children(
                                    deletePending
                                      ? h.div.class(
                                          "h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                                        )
                                      : isCleanupFailed
                                        ? copy.finishSignOut
                                        : copy.deleteButton
                                  )
                              )
                            )
                        )
                    ) ?? h.span.class("hidden"),
                })
              )
          )
        )
      )
    );
  },
});

export const ProfilePage = ProfilePageNoDeps.pipe(
  Component.provide([
    UpdateDisplayNameCommand.layer,
    DeleteAccountCommand.layer,
    UpdateLocaleCommand.layer,
  ])
);
