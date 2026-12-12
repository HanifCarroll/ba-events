import { Command } from "@effect/ui";
import { Context, Effect, Layer, Queue, Schema, Stream } from "effect";

import {
  isIosDevice,
  isStandalone,
  type BeforeInstallPromptEvent,
} from "#shared/lib/pwa/install.ts";

export const PwaEventSchema = Schema.Union([
  Schema.TaggedStruct("Initialized", {
    isIos: Schema.Boolean,
    installed: Schema.Boolean,
    online: Schema.Boolean,
  }),
  Schema.TaggedStruct("InstallAvailable", {}),
  Schema.TaggedStruct("Installed", {}),
  Schema.TaggedStruct("OnlineChanged", { online: Schema.Boolean }),
  Schema.TaggedStruct("UpdateReady", {}),
]);
export type PwaEvent = typeof PwaEventSchema.Type;

export interface PwaControllerService {
  readonly events: Stream.Stream<PwaEvent>;
  readonly promptInstall: Effect.Effect<void>;
  readonly applyUpdate: Effect.Effect<void>;
}

export class PwaController extends Context.Service<
  PwaController,
  PwaControllerService
>()("@baeventos/PwaController") {
  static readonly layerSample: Layer.Layer<PwaController> = Layer.succeed(
    PwaController,
    PwaController.of({
      events: Stream.empty,
      promptInstall: Effect.void,
      applyUpdate: Effect.void,
    })
  );

  static readonly layerBrowser: Layer.Layer<PwaController> = Layer.sync(
    PwaController,
    () => {
      let deferredPrompt: BeforeInstallPromptEvent | null = null;
      let waitingWorker: ServiceWorker | null = null;
      let swControllerReload = false;

      return PwaController.of({
        events: Stream.callback<PwaEvent>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              if (typeof window === "undefined") return () => {};

              const ios = isIosDevice(
                navigator.userAgent,
                navigator.platform,
                navigator.maxTouchPoints
              );
              const standalone = isStandalone(
                window.matchMedia("(display-mode: standalone)").matches,
                Boolean(
                  (navigator as Navigator & { standalone?: boolean }).standalone
                )
              );

              Queue.offerUnsafe(queue, {
                _tag: "Initialized",
                isIos: ios,
                installed: standalone,
                online: navigator.onLine,
              });

              const onBeforeInstall = (event: Event) => {
                event.preventDefault();
                deferredPrompt = event as BeforeInstallPromptEvent;
                Queue.offerUnsafe(queue, { _tag: "InstallAvailable" });
              };
              const onInstalled = () => {
                deferredPrompt = null;
                Queue.offerUnsafe(queue, { _tag: "Installed" });
              };
              const onOnline = () =>
                Queue.offerUnsafe(queue, {
                  _tag: "OnlineChanged",
                  online: true,
                });
              const onOffline = () =>
                Queue.offerUnsafe(queue, {
                  _tag: "OnlineChanged",
                  online: false,
                });

              window.addEventListener("beforeinstallprompt", onBeforeInstall);
              window.addEventListener("appinstalled", onInstalled);
              window.addEventListener("online", onOnline);
              window.addEventListener("offline", onOffline);

              const onControllerChange = () => {
                if (!swControllerReload) return;
                swControllerReload = false;
                window.location.reload();
              };

              if ("serviceWorker" in navigator) {
                navigator.serviceWorker.addEventListener(
                  "controllerchange",
                  onControllerChange
                );
                navigator.serviceWorker
                  .register("/service-worker.js", { type: "module" })
                  .then((reg) => {
                    if (reg.waiting) {
                      waitingWorker = reg.waiting;
                      Queue.offerUnsafe(queue, { _tag: "UpdateReady" });
                    }
                    reg.addEventListener("updatefound", () => {
                      const installing = reg.installing;
                      if (!installing) return;
                      installing.addEventListener("statechange", () => {
                        if (
                          installing.state === "installed" &&
                          navigator.serviceWorker.controller
                        ) {
                          waitingWorker = installing;
                          Queue.offerUnsafe(queue, { _tag: "UpdateReady" });
                        }
                      });
                    });
                  })
                  .catch(() => {});
              }

              return () => {
                window.removeEventListener(
                  "beforeinstallprompt",
                  onBeforeInstall
                );
                window.removeEventListener("appinstalled", onInstalled);
                window.removeEventListener("online", onOnline);
                window.removeEventListener("offline", onOffline);
                if ("serviceWorker" in navigator) {
                  navigator.serviceWorker.removeEventListener(
                    "controllerchange",
                    onControllerChange
                  );
                }
              };
            }),
            (cleanup) => Effect.sync(cleanup)
          )
        ),

        promptInstall: Effect.tryPromise({
          try: async () => {
            if (!deferredPrompt) return;
            const current = deferredPrompt;
            deferredPrompt = null;
            await current.prompt();
            await current.userChoice;
          },
          catch: () => undefined,
        }).pipe(Effect.ignore),

        applyUpdate: Effect.sync(() => {
          if (waitingWorker) {
            swControllerReload = true;
            /* oxlint-disable-next-line unicorn/require-post-message-target-origin -- ServiceWorker.postMessage accepts transferables, not targetOrigin */
            waitingWorker.postMessage({ type: "SKIP_WAITING" });
          } else if (typeof window !== "undefined") {
            window.location.reload();
          }
        }),
      });
    }
  );
}

export class PromptInstallCommand extends Command.Service<PromptInstallCommand>()(
  "ba-events/PromptInstall",
  { args: {} }
) {
  static readonly layer = this.toLayer(
    PwaController.useSync((ctrl) => () => ctrl.promptInstall)
  );
}

export class ApplySwUpdateCommand extends Command.Service<ApplySwUpdateCommand>()(
  "ba-events/ApplySwUpdate",
  { args: {} }
) {
  static readonly layer = this.toLayer(
    PwaController.useSync((ctrl) => () => ctrl.applyUpdate)
  );
}
