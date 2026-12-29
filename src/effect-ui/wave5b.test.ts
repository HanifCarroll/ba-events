// @vitest-environment happy-dom
import { Router } from "@effect/ui";
import { HtmlHydrate } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, ssr } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";

import { EMPTY_FACETS } from "#shared/lib/search-facets.ts";
import {
  CHAT_CONTRACT_VERSION,
  type CanonicalChatResponse,
  type EventWithVenue,
} from "#shared/lib/types.ts";

import { App, preloadLazyRoutesForTest } from "./App.ts";
import { AppRoute } from "./routes.ts";
import { AuthActionError, AuthFeed } from "./services/AuthClient.ts";
import { CatalogFeed, SAMPLE_HOME_AGENDA } from "./services/CatalogFeed.ts";
import { ChatBackend, type ChatStreamEvent } from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

const firstMatch = (locator: Locator.Locator): Locator.Locator =>
  Locator.make("first", (root) => {
    const found = Locator.all(root, locator);
    return found[0] ? [found[0]] : [];
  });

function makeSampleEvent(
  overrides: Partial<EventWithVenue> = {}
): EventWithVenue {
  return {
    id: "evt-rec-1",
    name: "Noche de Jazz en Palermo",
    description_es: "Cuarteto acústico en vivo.",
    description_en: "Live acoustic quartet.",
    description_display_es: "Cuarteto acústico en vivo.",
    description_display_en: "Live acoustic quartet.",
    description_summary_es: "Cuarteto acústico en vivo.",
    description_summary_en: "Live acoustic quartet.",
    starts_at: "2030-05-10T21:00:00.000Z",
    ends_at: "2030-05-10T23:30:00.000Z",
    is_all_day: false,
    time_tba: false,
    venue_id: "venue-1",
    categories: ["music"],
    event_kind: "music",
    price: 0,
    is_free: true,
    min_age: null,
    image_url: null,
    link: "https://example.com/jazz",
    ticket_url: null,
    source: "instagram",
    external_id: "ig-1",
    status: "scheduled",
    location_hidden: false,
    location_tba: false,
    description_unavailable: false,
    enrichment_status: "completed",
    enrichment_error: null,
    enriched_at: null,
    facets: EMPTY_FACETS,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    venue_name: "Thelonious Club",
    venue_neighborhood: "Palermo",
    venue_address: "Nicaragua 5549",
    ...overrides,
  };
}

function makeRichCanonicalResponse(turnId: string): CanonicalChatResponse {
  const sampleEvent = makeSampleEvent();
  return {
    contractVersion: CHAT_CONTRACT_VERSION,
    requestId: turnId,
    kind: "recommendations",
    messageKey: "recommendations",
    text: "Te recomiendo este concierto de jazz en Palermo.",
    events: [
      {
        ...sampleEvent,
        saved: null,
        recommendation_reason: "Excelente acústica e íntimo.",
      },
    ],
    directions: {
      venueName: "Thelonious Club",
      address: "Nicaragua 5549",
      mapsUrl: "https://maps.google.com/?q=Thelonious+Club",
    },
    venue: {
      venueId: "venue-1",
      venueName: "Thelonious Club",
      neighborhood: "Palermo",
      address: "Nicaragua 5549",
      website: "https://thelonious.com.ar",
      instagram: "theloniousclub",
      venuePath: "/lugares/thelonious-club",
    },
    operations: [],
    suggestions: [
      {
        id: "sug-1",
        label: "Opciones gratis",
        prompt: "Mostrame opciones gratis hoy",
        type: "price",
      },
    ],
    clarificationQuestions: [],
    provenance: {
      sourceToolCallIds: ["tc-1"],
      directionToolCallIds: ["tc-2"],
      venueToolCallIds: ["tc-3"],
      mutationToolCallIds: [],
      suggestionToolCallIds: [],
      emptySourceToolCallIds: [],
      retainedSourceToolCallIds: [],
      stageIds: [],
      searchAttemptToolCallIds: ["tc-1"],
      searchIncomplete: false,
      origin: "validated",
      fallbackUsed: false,
      fallbackReason: null,
    },
  };
}

interface TestHarnessConfig {
  readonly url: string;
  readonly signedIn?: boolean;
  readonly locale?: "es" | "en";
  readonly sendMagicLink?: (input: {
    readonly email: string;
    readonly locale: "es" | "en";
    readonly redirectTo?: string | undefined;
  }) => Effect.Effect<void, AuthActionError>;
  readonly signInWithGoogle?: (input: {
    readonly redirectTo?: string | undefined;
  }) => Effect.Effect<string | null, AuthActionError>;
  readonly updateDisplayName?: (input: {
    readonly displayName: string;
  }) => Effect.Effect<void, AuthActionError>;
  readonly deleteAccount?: Effect.Effect<void, AuthActionError>;
  readonly signOut?: Effect.Effect<void, AuthActionError>;
  readonly listSavedEvents?: Effect.Effect<
    ReadonlyArray<EventWithVenue>,
    AuthActionError
  >;
  readonly updateLocalePreference?: (locale: "es" | "en") => void;
  readonly chatBackend?: Partial<typeof ChatBackend.Service>;
}

function makeWave5bLayer(config: TestHarnessConfig) {
  const locale = config.locale ?? "es";
  const signedIn = config.signedIn ?? false;

  const authLayer = AuthFeed.layerTest({
    ...(config.sendMagicLink ? { sendMagicLink: config.sendMagicLink } : {}),
    signInWithGoogle:
      config.signInWithGoogle ??
      Effect.fn("Wave5b.signInWithGoogle")(() =>
        Effect.succeed("https://accounts.google.com")
      ),
    ...(config.updateDisplayName
      ? { updateDisplayName: config.updateDisplayName }
      : {}),
    ...(config.deleteAccount ? { deleteAccount: config.deleteAccount } : {}),
    ...(config.signOut ? { signOut: config.signOut } : {}),
    ...(config.listSavedEvents
      ? { listSavedEvents: config.listSavedEvents }
      : {}),
  });

  const chatLayer = ChatBackend.layerTest({
    generateTitle: Effect.fn("Wave5b.generateTitle")(
      ({ firstMessage }: { readonly firstMessage: string }) =>
        Effect.succeed(firstMessage.slice(0, 40))
    ),
    streamTurn: (input) =>
      Stream.fromIterable<ChatStreamEvent>([
        { _tag: "PhaseChanged", phase: "thinking" },
        { _tag: "ActivityChanged", activity: "searching", detail: null },
        { _tag: "TextDelta", delta: "Te recomiendo " },
        {
          _tag: "Completed",
          canonical: makeRichCanonicalResponse(input.turn.turnId),
          executionTrace: [],
        },
      ]),
    ...config.chatBackend,
  });

  return Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: config.url }),
    TestHost.layer(),
    TestClock.layer(),
    authLayer,
    chatLayer,
    GuestChatStore.layerMemory(),
    PwaController.layerSample,
    CatalogFeed.layerTest({
      happeningSoon: Effect.succeed([]),
      getSession: Effect.succeed(
        signedIn
          ? {
              id: "user-1",
              name: "Lucía",
              email: "lucia@baeventos.com",
              image: null,
              locale,
              isAdmin: false,
            }
          : null
      ),
      getLocale: Effect.succeed(locale),
      updateLocalePreference: Effect.fn("Wave5b.updateLocalePreference")(
        ({ locale: next }: { readonly locale: "es" | "en" }) =>
          Effect.sync(() => {
            config.updateLocalePreference?.(next);
          })
      ),
    })
  );
}

describe("Wave 5b Effect UI Auth, Saved, Profile, and Concierge Chat", () => {
  beforeAll(() => preloadLazyRoutesForTest());
  it.effect(
    "LoginPage handles Google OAuth, empty guard, magic link send/reset, and server error",
    () =>
      Effect.gen(function* () {
        let googleRedirect: string | undefined;
        let sentTo: string | undefined;
        let shouldFailNext = false;

        const layer = makeWave5bLayer({
          url: "/login?redirect=%2Fsaved",
          locale: "en",
          signInWithGoogle: Effect.fn("Wave5b.test.signInWithGoogle")(
            ({ redirectTo }: { readonly redirectTo?: string | undefined }) =>
              Effect.sync(() => {
                googleRedirect = redirectTo;
                return "https://accounts.google.com/o/oauth2/auth";
              })
          ),
          sendMagicLink: Effect.fn("Wave5b.test.sendMagicLink")(
            ({
              email,
            }: {
              readonly email: string;
            }): Effect.Effect<void, AuthActionError> =>
              shouldFailNext
                ? Effect.fail(new AuthActionError({ code: "rate_limited" }))
                : Effect.sync(() => {
                    sentTo = email;
                  })
          ),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.click(
            HtmlLocator.role("button", { name: "Send sign-in link" })
          );
          expect(sentTo).toBeUndefined();

          yield* play.type(
            HtmlLocator.role("textbox", { name: "Email" }),
            "hanif@baeventos.com"
          );
          yield* play.click(
            HtmlLocator.role("button", { name: "Send sign-in link" })
          );
          expect(sentTo).toBe("hanif@baeventos.com");
          yield* play.expect(Locator.text("Check your email")).toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Send another link" })
          );
          shouldFailNext = true;
          yield* play.type(
            HtmlLocator.role("textbox", { name: "Email" }),
            "hanif@baeventos.com"
          );
          yield* play.click(
            HtmlLocator.role("button", { name: "Send sign-in link" })
          );
          yield* play
            .expect(
              Locator.text(
                "Too many attempts in a row. Wait a minute and try again."
              )
            )
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Continue with Google" })
          );
          expect(googleRedirect).toBe("/saved");
        }).pipe(Effect.provide(layer));
      })
  );

  it.effect(
    "AuthCallbackPage SSR maps ?error= code to localized message with retry link to /login",
    () =>
      Effect.gen(function* () {
        const rendered = yield* ssr(App, Router.props(AppRoute), {
          budget: "300 millis",
        });
        expect(rendered.html).not.toContain("access_denied");
        expect(rendered.html).toContain(
          "We couldn't connect to Google right now."
        );
        expect(rendered.html).toContain('href="/login?lang=en"');
      }).pipe(
        Effect.provide(
          makeWave5bLayer({
            url: "/auth/callback?error=access_denied",
            locale: "en",
          })
        )
      )
  );

  it.effect(
    "ProfilePage validates display name, updates locale, and handles Delete account partial sign-out retry",
    () =>
      Effect.gen(function* () {
        let updatedName: string | undefined;
        let updatedLocale: string | undefined;
        let deleteCalls = 0;
        let signOutCalls = 0;

        const layer = makeWave5bLayer({
          url: "/profile",
          signedIn: true,
          locale: "en",
          updateDisplayName: Effect.fn("Wave5b.test.updateDisplayName")(
            ({ displayName }: { readonly displayName: string }) =>
              Effect.sync(() => {
                updatedName = displayName;
              })
          ),
          updateLocalePreference: (next) => {
            updatedLocale = next;
          },
          deleteAccount: Effect.sync(() => {
            deleteCalls++;
          }),
          signOut: Effect.suspend(() => {
            signOutCalls++;
            return signOutCalls === 1
              ? Effect.fail(new AuthActionError({ code: "sign_out_failed" }))
              : Effect.void;
          }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          const router = yield* Router.Router;

          yield* play.type(
            HtmlLocator.role("textbox", { name: "Display name" }),
            "Lucia Updated"
          );
          yield* play.click(HtmlLocator.role("button", { name: "Save" }));
          expect(updatedName).toBe("Lucia Updated");
          yield* play.expect(Locator.text("Display name saved.")).toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "ES" }).pipe(
              Locator.inside(HtmlLocator.role("main"))
            )
          );
          expect(updatedLocale).toBe("es");

          yield* play.click(
            HtmlLocator.role("button", { name: "Eliminar cuenta" })
          );
          yield* play.type(
            HtmlLocator.role("textbox", { name: /ELIMINAR/i }),
            "ELIMINAR"
          );
          yield* play.click(
            HtmlLocator.role("button", { name: "Sí, eliminar mi cuenta" }).pipe(
              Locator.inside(HtmlLocator.role("dialog"))
            )
          );

          expect(deleteCalls).toBe(1);
          yield* play
            .expect(
              Locator.text(
                "Eliminamos tu cuenta, pero tu sesión quedó abierta en este navegador. Tocá el botón para cerrarla."
              )
            )
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Terminar cierre de sesión" })
          );
          expect(signOutCalls).toBe(2);
          expect(router.location().url).toBe("/");
        }).pipe(Effect.provide(layer));
      })
  );

  it.effect(
    "SavedPage splits upcoming vs past events, switches tabs, and recovers from load error",
    () =>
      Effect.gen(function* () {
        let failFirst = true;
        let loadAttempts = 0;
        const upcoming = makeSampleEvent({
          id: "saved-up",
          name: "Recital Futuro",
          starts_at: "2035-06-01T21:00:00.000Z",
          ends_at: "2035-06-01T23:00:00.000Z",
        });
        const past = makeSampleEvent({
          id: "saved-past",
          name: "Muestra Pasada",
          starts_at: "2020-01-10T18:00:00.000Z",
          ends_at: "2020-01-10T20:00:00.000Z",
        });

        const layer = makeWave5bLayer({
          url: "/saved",
          signedIn: true,
          locale: "en",
          listSavedEvents: Effect.suspend(() => {
            loadAttempts++;
            if (failFirst) {
              failFirst = false;
              return Effect.fail(
                new AuthActionError({ code: "saved_load_failed" })
              );
            }
            return Effect.succeed([upcoming, past]);
          }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play
            .expect(Locator.text("Could not load saved events"))
            .toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Retry" }));

          expect(loadAttempts).toBe(2);
          yield* play.expect(Locator.text("Recital Futuro")).toExist();
          yield* play.click(
            HtmlLocator.role("button", { name: /Past/i }).pipe(
              Locator.inside(HtmlLocator.role("main"))
            )
          );
          yield* play.expect(Locator.text("Muestra Pasada")).toExist();
        }).pipe(Effect.provide(layer));
      })
  );

  it.effect(
    "ChatPage handles ?q= handoff, rich canonical cards, stop, and retry",
    () =>
      Effect.gen(function* () {
        let stopCalls = 0;

        const pauseStream = yield* Deferred.make<void>();
        let streamAttempt = 0;

        const layer = makeWave5bLayer({
          url: "/chat?q=jazz+en+palermo",
          locale: "es",
          chatBackend: {
            stopTurn: Effect.fn("Wave5b.test.stopTurn")(() =>
              Effect.sync(() => {
                stopCalls++;
                return true;
              })
            ),
            streamTurn: (input) => {
              streamAttempt++;
              if (streamAttempt === 1) {
                return Stream.unwrap(
                  Effect.gen(function* () {
                    yield* Deferred.await(pauseStream);
                    return Stream.empty;
                  })
                );
              }
              return Stream.fromIterable<ChatStreamEvent>([
                { _tag: "PhaseChanged", phase: "thinking" },
                {
                  _tag: "ActivityChanged",
                  activity: "searching",
                  detail: null,
                },
                {
                  _tag: "Completed",
                  canonical: makeRichCanonicalResponse(input.turn.turnId),
                  executionTrace: [],
                },
              ]);
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.expect(Locator.text("jazz en palermo")).toExist();
          yield* play.click(
            HtmlLocator.role("button", { name: "Detener respuesta" })
          );
          expect(stopCalls).toBe(1);
          yield* play.expect(Locator.text("Respuesta detenida")).toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Reintentar" }));
          yield* play
            .expect(Locator.text("Noche de Jazz en Palermo"))
            .toExist();
          yield* play.expect(Locator.text("Nicaragua 5549")).toExist();
          yield* play.expect(Locator.text("Opciones gratis")).toExist();
          yield* play
            .expect(
              HtmlLocator.role("group", {
                name: "¿Te sirvió esta respuesta?",
              })
            )
            .toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Me sirvió" }));
        }).pipe(Effect.provide(layer));
      })
  );

  it.effect(
    "HomePage Ask button pins event into ChatPage and GuestChatStore reloads conversation history",
    () =>
      Effect.gen(function* () {
        const layer = makeWave5bLayer({
          url: "/",
          locale: "es",
        });

        yield* Effect.gen(function* () {
          const store = yield* GuestChatStore;
          yield* store.bootstrapTurn({
            conversationId: "guest-conv-1",
            startingConversationId: null,
            turnId: "turn-1",
            userClientMessageId: "u-1",
            assistantClientMessageId: "a-1",
            claimId: "claim-1",
            userId: null,
            content: "Qué hago hoy en Recoleta?",
            locale: "es",
          });
          yield* store.claimTurn("turn-1", "claim-1", false);
          yield* store.completeTurn("turn-1", "claim-1", {
            canonical: makeRichCanonicalResponse("turn-1"),
            executionTrace: [],
          });

          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          const router = yield* Router.Router;

          yield* play.click(
            firstMatch(HtmlLocator.role("button", { name: /Preguntar/i }))
          );

          expect(router.location().url).toBe("/chat");
          yield* play.expect(Locator.text("Preguntando por")).toExist();
          yield* play
            .expect(
              Locator.text("sáb, 12 dic · 17:00 · MALBA · Palermo · Gratis")
            )
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Quitar evento seleccionado" })
          );

          yield* router.navigate("/chat/guest-conv-1");
          yield* play
            .expect(Locator.text("Qué hago hoy en Recoleta?"))
            .toExist();
          yield* play
            .expect(Locator.text("Noche de Jazz en Palermo"))
            .toExist();

          yield* router.navigate("/chat/missing-guest-id");
          yield* play
            .expect(
              Locator.text(
                "Las conversaciones como invitado se guardan solo en el navegador donde se crearon. Esta conversación no está disponible acá."
              )
            )
            .toExist();
        }).pipe(Effect.provide(layer));
      })
  );

  it.effect(
    "hydrates SSR /chat/:id guest conversation from local GuestChatStore on reload",
    () =>
      Effect.gen(function* () {
        const ssrLayer = Layer.mergeAll(
          makeWave5bLayer({
            url: "/chat/guest-reload-1",
            locale: "es",
          }),
          GuestChatStore.layerSample
        );
        const rendered = yield* ssr(App, Router.props(AppRoute), {
          budget: "300 millis",
        }).pipe(Effect.provide(ssrLayer));

        expect(rendered.html).not.toContain(
          "Esta conversación no está disponible acá"
        );
        expect(rendered.html).toContain('role="status"');

        const clientLayer = Layer.mergeAll(
          Router.memory({ routes: AppRoute, url: "/chat/guest-reload-1" }),
          AuthFeed.layerSample,
          ChatBackend.layerSample,
          GuestChatStore.layerMemory(),
          PwaController.layerSample,
          CatalogFeed.layerTest({
            happeningSoon: Effect.succeed([]),
            getHomeAgenda: Effect.fn("CatalogFeed.getHomeAgenda")(() =>
              Effect.succeed(SAMPLE_HOME_AGENDA)
            ),
            getDiscoveryAgenda: Effect.fn("CatalogFeed.getDiscoveryAgenda")(
              () => Effect.die("unused")
            ),
            getBarrioIndex: Effect.fn("CatalogFeed.getBarrioIndex")(() =>
              Effect.die("unused")
            ),
            getVenueIndex: Effect.fn("CatalogFeed.getVenueIndex")(() =>
              Effect.die("unused")
            ),
            getAboutPage: Effect.fn("CatalogFeed.getAboutPage")(() =>
              Effect.die("unused")
            ),
            getEventDetail: Effect.fn("CatalogFeed.getEventDetail")(() =>
              Effect.die("unused")
            ),
            getSession: Effect.succeed(null),
            getLocale: Effect.succeed("es"),
            isEventSaved: Effect.fn("CatalogFeed.isEventSaved")(() =>
              Effect.succeed(false)
            ),
            setEventSaved: Effect.fn("CatalogFeed.setEventSaved")(({ saved }) =>
              Effect.succeed(saved)
            ),
            reportEventIssue: Effect.fn("CatalogFeed.reportEventIssue")(
              () => Effect.void
            ),
            submitFeedback: Effect.fn("CatalogFeed.submitFeedback")(
              () => Effect.void
            ),
            signOut: Effect.void,
            updateLocalePreference: Effect.fn(
              "CatalogFeed.updateLocalePreference"
            )(() => Effect.void),
          })
        );

        yield* Effect.gen(function* () {
          const store = yield* GuestChatStore;
          yield* store.bootstrapTurn({
            conversationId: "guest-reload-1",
            startingConversationId: null,
            turnId: "turn-reload-1",
            userClientMessageId: "u-reload-1",
            assistantClientMessageId: "a-reload-1",
            claimId: "claim-reload-1",
            userId: null,
            content: "Recitales hoy en Palermo?",
            locale: "es",
          });
          yield* store.claimTurn("turn-reload-1", "claim-reload-1", false);
          yield* store.completeTurn("turn-reload-1", "claim-reload-1", {
            canonical: makeRichCanonicalResponse("turn-reload-1"),
            executionTrace: [],
          });

          const container = document.createElement("div");
          container.innerHTML = rendered.html;
          document.body.append(container);
          try {
            const root = yield* HtmlHydrate.hydrateEffect(
              App,
              Router.props(AppRoute),
              container,
              rendered.state
            );
            yield* root.adopted;

            for (let i = 0; i < 10; i++) {
              if (
                container.textContent?.includes("Recitales hoy en Palermo?") &&
                container.textContent?.includes("Noche de Jazz en Palermo")
              ) {
                break;
              }
              yield* Effect.promise(
                () => new Promise((r) => setTimeout(r, 30))
              );
            }

            expect(container.textContent).toContain(
              "Recitales hoy en Palermo?"
            );
            expect(container.textContent).toContain("Noche de Jazz en Palermo");
            expect(container.textContent).not.toContain(
              "Esta conversación no está disponible acá"
            );
          } finally {
            container.remove();
          }
        }).pipe(Effect.provide(clientLayer));
      })
  );

  it.effect(
    "renders localized /events?q= search heading and empty-state recovery links",
    () =>
      Effect.gen(function* () {
        const rendered = yield* ssr(App, Router.props(AppRoute), {
          budget: "300 millis",
        });
        expect(rendered.html).toContain("Resultados para «jazz»");
        expect(rendered.html).toContain('href="/?lang=es"');
        expect(rendered.html).toContain('href="/chat?q=jazz&amp;lang=es"');
      }).pipe(
        Effect.provide(
          makeWave5bLayer({
            url: "/events?q=jazz",
            locale: "es",
          })
        )
      )
  );
});
