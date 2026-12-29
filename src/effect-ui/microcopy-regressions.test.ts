// @vitest-environment happy-dom
import { Router } from "@effect/ui";
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, ssr } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Stream } from "effect";

import { App, preloadLazyRoutesForTest } from "./App.ts";
import { NewsletterSignupBox } from "./components/NewsletterSignupBox.ts";
import { t } from "./i18n.ts";
import { AboutPage } from "./pages/AboutPage.ts";
import { AgendaPage } from "./pages/AgendaPage.ts";
import { AuthCallbackPage } from "./pages/AuthCallbackPage.ts";
import { EventDetailPage } from "./pages/EventDetailPage.ts";
import { LoginPage } from "./pages/LoginPage.ts";
import { ProfilePage } from "./pages/ProfilePage.ts";
import { SavedPage } from "./pages/SavedPage.ts";
import { AppRoute } from "./routes.ts";
import { AuthActionError, AuthFeed } from "./services/AuthClient.ts";
import {
  CatalogFeed,
  CatalogUnavailableError,
  type CatalogFeedService,
} from "./services/CatalogFeed.ts";
import {
  ChatBackend,
  streamSseDelivery,
  type ChatTurnStartRequest,
} from "./services/ChatRuntime.ts";
import { GuestChatStore } from "./services/GuestChatStore.ts";
import { PwaController } from "./services/PwaInstall.ts";

beforeAll(async () => {
  await preloadLazyRoutesForTest();
});

const extractInternalHrefs = (html: string): string[] => {
  const hrefs: string[] = [];
  for (const match of html.matchAll(/href="([^"]+)"/g)) {
    const href = match[1];
    if (href && href.startsWith("/") && !href.startsWith("//")) {
      hrefs.push(href.replace(/&amp;/g, "&"));
    }
  }
  return hrefs;
};

describe("UI microcopy regressions", () => {
  it.effect(
    "bypasses BrowserRouter on all five Reload links so clicks trigger a document reload",
    () =>
      Effect.gen(function* () {
        const routes = [
          "/",
          "/?f=gratis&n=48&lang=en",
          "/events?q=jazz&lang=en",
          "/agenda/hoy",
          "/lugares/cafe-berlin",
          "/events/evt-1?lang=es&from=chat&c=demo",
          "/que-es-ba-eventos",
          "/en/about",
        ] as const;

        const failingFeed = CatalogFeed.layerTest({
          happeningSoon: Effect.fail(
            new CatalogUnavailableError({ message: "down" })
          ),
          getHomeAgenda: () =>
            Effect.succeed({ homeAgenda: null, sourceCount: 0 }),
          getDiscoveryAgenda: () =>
            Effect.fail(new CatalogUnavailableError({ message: "down" })),
          getEventDetail: () =>
            Effect.fail(new CatalogUnavailableError({ message: "down" })),
          getAboutPage: () =>
            Effect.fail(new CatalogUnavailableError({ message: "down" })),
        });

        for (const path of routes) {
          const rendered = yield* ssr(App, Router.props(AppRoute), {
            budget: "300 millis",
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                Router.static({ routes: AppRoute, url: path }),
                TestHost.layer(),
                failingFeed,
                AuthFeed.layerSample,
                ChatBackend.layerSample,
                GuestChatStore.layerSample,
                PwaController.layerSample
              )
            )
          );

          window.history.replaceState(null, "", path);
          const container = document.createElement("div");
          container.innerHTML = rendered.html;
          document.body.innerHTML = "";
          document.body.append(container);

          yield* Effect.scoped(
            Effect.gen(function* () {
              const root = yield* HtmlHydrate.hydrateEffect(
                App,
                Router.props(AppRoute),
                container,
                rendered.state
              );
              yield* root.adopted;

              const links = Array.from(container.querySelectorAll("a"));
              const reloadLink = links.find((a) =>
                /^(?:Recargar|Reload)$/.test(a.textContent?.trim() ?? "")
              );
              expect(reloadLink, `Reload link missing on ${path}`).toBeTruthy();
              expect(
                reloadLink?.getAttribute("target"),
                `Reload link on ${path} must set target="_top"`
              ).toBe("_top");

              const reloadHref = reloadLink?.getAttribute("href") ?? "";
              const resolvedReload = AppRoute.resolve(reloadHref);
              expect(
                Option.isSome(resolvedReload) && !resolvedReload.value.notFound,
                `Reload href ${reloadHref} on ${path} must resolve without 404`
              ).toBe(true);
              if (path === "/lugares/cafe-berlin") {
                expect(reloadHref).toBe("/lugares/cafe-berlin");
              }
              if (path === "/events/evt-1?lang=es&from=chat&c=demo") {
                expect(reloadHref).toContain("from=chat");
                expect(reloadHref).toContain("c=demo");
                expect(reloadHref).toContain("lang=es");
              }
              if (path === "/?f=gratis&n=48&lang=en") {
                expect(reloadHref).toContain("f=gratis");
                expect(reloadHref).toContain("n=48");
                expect(reloadHref).toContain("lang=en");
              }

              const click = new MouseEvent("click", {
                bubbles: true,
                cancelable: true,
                button: 0,
              });
              reloadLink!.dispatchEvent(click);
              expect(
                click.defaultPrevented,
                `BrowserRouter must not cancel Reload click on ${path}`
              ).toBe(false);
            }).pipe(
              Effect.provide(
                Layer.mergeAll(
                  BrowserRouter.layer({ routes: AppRoute }),
                  failingFeed,
                  AuthFeed.layerSample,
                  ChatBackend.layerSample,
                  GuestChatStore.layerSample,
                  PwaController.layerSample
                )
              )
            )
          );
        }
      })
  );

  it.effect(
    "resolves every English recovery and escape link without 404 and preserves locale",
    () =>
      Effect.gen(function* () {
        const failingFeed = CatalogFeed.layerTest({
          happeningSoon: Effect.succeed([]),
          getDiscoveryAgenda: () =>
            Effect.fail(new CatalogUnavailableError({ message: "down" })),
          getEventDetail: () =>
            Effect.fail(new CatalogUnavailableError({ message: "down" })),
          getAboutPage: () =>
            Effect.fail(new CatalogUnavailableError({ message: "down" })),
        });

        const baseLayers = Layer.mergeAll(
          Router.static({ routes: AppRoute, url: "/en/about" }),
          TestHost.layer(),
          failingFeed,
          AuthFeed.layerSample,
          ChatBackend.layerSample,
          GuestChatStore.layerSample,
          PwaController.layerSample
        );

        const pageRenders = yield* Effect.all([
          ssr(LoginPage, { locale: "en" }).pipe(Effect.provide(baseLayers)),
          ssr(SavedPage, { locale: "en", user: null }).pipe(
            Effect.provide(baseLayers)
          ),
          ssr(AboutPage, { lang: "en" }).pipe(Effect.provide(baseLayers)),
          ssr(AgendaPage, {
            kind: "agenda",
            slug: "/en/things-to-do-today",
            fallbackLocale: "en",
          }).pipe(Effect.provide(baseLayers)),
          ssr(EventDetailPage, {
            eventId: "evt-1",
            locale: "en",
            user: null,
            fromChat: false,
          }).pipe(Effect.provide(baseLayers)),
          ssr(AuthCallbackPage, {
            locale: "en",
            error: "state_mismatch",
          }).pipe(Effect.provide(baseLayers)),
        ]);

        const searchRender = yield* ssr(App, Router.props(AppRoute)).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              Router.static({
                routes: AppRoute,
                url: "/events?q=jazz&lang=en",
              })
            )
          )
        );
        expect(searchRender.html).toContain('href="/?lang=en"');
        expect(searchRender.html).toContain('href="/chat?q=jazz&amp;lang=en"');

        // Also verify Spanish recovery links keep lang=es under an English default.
        const spanishSearchRender = yield* ssr(
          App,
          Router.props(AppRoute)
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              CatalogFeed.layerTest({
                happeningSoon: Effect.succeed([]),
                getLocale: Effect.succeed("en"),
              }),
              Router.static({
                routes: AppRoute,
                url: "/events?q=nu%20jazz&lang=es",
              })
            )
          )
        );
        expect(spanishSearchRender.html).toContain('href="/?lang=es"');
        expect(spanishSearchRender.html).toContain(
          'href="/chat?q=nu+jazz&amp;lang=es"'
        );

        const spanishPages = yield* Effect.all([
          ssr(LoginPage, { locale: "es" }).pipe(Effect.provide(baseLayers)),
          ssr(SavedPage, { locale: "es", user: null }).pipe(
            Effect.provide(baseLayers)
          ),
          ssr(AboutPage, { lang: "es" }).pipe(Effect.provide(baseLayers)),
          ssr(AuthCallbackPage, {
            locale: "es",
            error: "state_mismatch",
          }).pipe(Effect.provide(baseLayers)),
        ]);
        for (const href of spanishPages.flatMap((r) =>
          extractInternalHrefs(r.html)
        )) {
          if (href.startsWith("/?") || href.startsWith("/login")) {
            expect(
              href,
              `Spanish recovery link ${href} must keep lang=es`
            ).toContain("lang=es");
          }
        }

        const pageHrefs = pageRenders.flatMap((r) =>
          extractInternalHrefs(r.html)
        );
        expect(pageHrefs.length).toBeGreaterThan(0);
        for (const href of [
          ...pageHrefs,
          ...extractInternalHrefs(searchRender.html),
        ]) {
          expect(href, "must never target nonexistent /en").not.toBe("/en");
          const resolved = AppRoute.resolve(href);
          expect(Option.isSome(resolved), `unresolved href ${href}`).toBe(true);
          if (Option.isSome(resolved)) {
            expect(
              resolved.value.notFound,
              `href ${href} resolved to NotFound`
            ).toBe(false);
          }
        }
        for (const href of pageHrefs) {
          if (href.startsWith("/chat")) {
            expect(
              href,
              `English page recovery chat link ${href} must keep lang=en`
            ).toContain("lang=en");
          }
        }
      })
  );

  it.effect(
    "preserves explicit lang across search-to-chat navigation, conversation URL, and retries in both directions",
    () =>
      Effect.gen(function* () {
        const cases = [
          {
            url: "/events?q=nu%20jazz&lang=es",
            defaultLocale: "en" as const,
            expectedLocale: "es" as const,
            chatLinkText: t("es", "nav_ask_chat"),
            retryText: t("es", "chat_retry"),
          },
          {
            url: "/events?q=nu%20jazz&lang=en",
            defaultLocale: "es" as const,
            expectedLocale: "en" as const,
            chatLinkText: t("en", "nav_ask_chat"),
            retryText: t("en", "chat_retry"),
          },
        ] as const;

        for (const testCase of cases) {
          const seen: Array<{ locale: string; content: string }> = [];
          const emptyFeed = CatalogFeed.layerTest({
            happeningSoon: Effect.succeed([]),
            getLocale: Effect.succeed(testCase.defaultLocale),
          });
          const failingChat = ChatBackend.layerTest({
            streamTurn: (request: ChatTurnStartRequest) => {
              seen.push({
                locale: request.turn.locale,
                content: request.turn.content,
              });
              return Stream.make({
                _tag: "Failed" as const,
                reason: "connection" as const,
                stopped: false,
              });
            },
          });

          const rendered = yield* ssr(App, Router.props(AppRoute), {
            budget: "500 millis",
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                Router.static({ routes: AppRoute, url: testCase.url }),
                TestHost.layer(),
                emptyFeed,
                AuthFeed.layerSample,
                failingChat,
                GuestChatStore.layerSample,
                PwaController.layerSample
              )
            )
          );

          window.history.replaceState(null, "", testCase.url);
          const container = document.createElement("div");
          container.innerHTML = rendered.html;
          document.body.innerHTML = "";
          document.body.append(container);

          yield* Effect.scoped(
            Effect.gen(function* () {
              const root = yield* HtmlHydrate.hydrateEffect(
                App,
                Router.props(AppRoute),
                container,
                rendered.state
              );
              yield* root.adopted;

              const chatLink = Array.from(container.querySelectorAll("a")).find(
                (a) => a.textContent?.trim() === testCase.chatLinkText
              );
              expect(chatLink).toBeTruthy();
              chatLink!.dispatchEvent(
                new MouseEvent("click", {
                  bubbles: true,
                  cancelable: true,
                  button: 0,
                })
              );
              yield* Effect.promise(
                () => new Promise<void>((resolve) => setTimeout(resolve, 100))
              );

              expect(window.location.pathname).toMatch(/^\/chat\/.+/);
              expect(window.location.search).toBe(
                `?lang=${testCase.expectedLocale}`
              );
              expect(seen).toEqual([
                { locale: testCase.expectedLocale, content: "nu jazz" },
              ]);

              const retryButton = Array.from(
                container.querySelectorAll("button")
              ).find((b) => b.textContent?.includes(testCase.retryText));
              expect(retryButton).toBeTruthy();
              retryButton!.click();
              yield* Effect.promise(
                () => new Promise<void>((resolve) => setTimeout(resolve, 100))
              );

              expect(seen).toEqual([
                { locale: testCase.expectedLocale, content: "nu jazz" },
                { locale: testCase.expectedLocale, content: "nu jazz" },
              ]);
            }).pipe(
              Effect.provide(
                Layer.mergeAll(
                  BrowserRouter.layer({ routes: AppRoute }),
                  emptyFeed,
                  AuthFeed.layerSample,
                  failingChat,
                  GuestChatStore.layerMemory(),
                  PwaController.layerSample
                )
              )
            )
          );
        }
      })
  );

  it.effect(
    "classifies AuthCallbackPage OAuth, magic-link, and unknown error codes accurately",
    () =>
      Effect.gen(function* () {
        const googleCodes = [
          "access_denied",
          "state_mismatch",
          "invalid_code",
          "no_code",
          "unable_to_get_user_info",
          "account_not_linked",
          "unable_to_link_account",
          "email_not_found",
          "internal_server_error",
        ];
        for (const code of googleCodes) {
          const { html } = yield* ssr(AuthCallbackPage, {
            locale: "en",
            error: code,
          }).pipe(Effect.provide(TestHost.layer()));
          expect(html, `OAuth code ${code}`).toContain(
            t("en", "auth_error_google")
          );
          expect(html).not.toContain(code);
        }

        for (const code of [
          "INVALID_TOKEN",
          "EXPIRED_TOKEN",
          "token_expired",
        ]) {
          const { html } = yield* ssr(AuthCallbackPage, {
            locale: "en",
            error: code,
          }).pipe(Effect.provide(TestHost.layer()));
          expect(html, `Magic link code ${code}`).toContain(
            t("en", "auth_callback_default_error")
          );
          expect(html).not.toContain(code);
        }

        const { html: unknownHtml } = yield* ssr(AuthCallbackPage, {
          locale: "en",
          error: "unexpected_provider_error",
        }).pipe(Effect.provide(TestHost.layer()));
        expect(unknownHtml).toContain(t("en", "auth_callback_unknown_error"));
        expect(unknownHtml).not.toContain("unexpected_provider_error");
        expect(unknownHtml).not.toContain("sign-in link is no longer valid");
      })
  );

  it.effect(
    "rejects malformed emails inline on LoginPage and masks echoed email addresses for session replay",
    () =>
      Effect.gen(function* () {
        const sent: string[] = [];
        const authLayer = AuthFeed.layerTest({
          sendMagicLink: ({ email }) =>
            Effect.sync(() => {
              sent.push(email);
            }),
        });

        const play = yield* HtmlPlay.make(LoginPage, { locale: "en" }).pipe(
          Effect.provide(Layer.mergeAll(TestHost.layer(), authLayer))
        );

        const emailInput = HtmlLocator.role("textbox", { name: "Email" });
        const submitBtn = HtmlLocator.role("button", {
          name: /Send sign-in link/,
        });

        for (const bad of [
          "ana@example.com.",
          "ana@example..com",
          "ana@example,com.ar",
          "ana@examp_le.com",
          "ana..carroll@example.com",
          ".ana@example.com",
          "ana.@example.com",
          "ana@example.c",
          "ana@example.123",
        ]) {
          yield* play.type(emailInput, bad);
          yield* play.click(submitBtn);
          yield* play
            .expect(Locator.text(t("en", "login_email_invalid")))
            .toExist();
        }
        expect(sent).toEqual([]);

        yield* play.type(emailInput, "  ana+test@example.com  ");
        yield* play.click(submitBtn);
        expect(sent).toEqual(["ana+test@example.com"]);

        const receiptParagraph = Locator.text("ana+test@example.com");
        yield* play.expect(receiptParagraph).toExist();
        yield* play.expect(receiptParagraph).toHaveAttributes({
          class: "ph-mask ph-no-capture text-sm text-muted-foreground",
        });
      })
  );

  it.effect(
    "masks echoed subscriber email in NewsletterSignupBox for session replay",
    () =>
      Effect.gen(function* () {
        const subscribed: string[] = [];
        const feedLayer = CatalogFeed.layerTest({
          subscribeNewsletter: ({ email }) =>
            Effect.sync(() => {
              subscribed.push(email);
            }),
        });
        const play = yield* HtmlPlay.make(NewsletterSignupBox, {
          locale: "en",
          signupPath: "/",
        }).pipe(Effect.provide(Layer.mergeAll(TestHost.layer(), feedLayer)));

        yield* play.type(
          HtmlLocator.role("textbox", { name: "Email" }),
          "reader@example.com"
        );
        yield* play.click(
          HtmlLocator.role("button", { name: "Send me weekend picks" })
        );

        expect(subscribed).toEqual(["reader@example.com"]);
        const receiptParagraph = Locator.text("reader@example.com");
        yield* play.expect(receiptParagraph).toExist();
        yield* play.expect(receiptParagraph).toHaveAttributes({
          class: "ph-mask ph-no-capture text-sm text-foreground-secondary",
        });
      })
  );

  it.effect(
    "hides confirmation input and keep-account button in ProfilePage after CleanupFailed",
    () =>
      Effect.gen(function* () {
        const authLayer = AuthFeed.layerTest({
          deleteAccount: Effect.void,
          signOut: Effect.fail(
            new AuthActionError({ code: "sign_out_failed" })
          ),
        });
        const play = yield* HtmlPlay.make(ProfilePage, {
          locale: "en",
          user: {
            id: "u1",
            name: "Ana",
            email: "ana@example.com",
            image: null,
            locale: "en",
            isAdmin: false,
          },
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Router.memory({ routes: AppRoute, url: "/profile" }),
              TestHost.layer(),
              CatalogFeed.layerSample,
              authLayer
            )
          )
        );

        yield* play.click(
          HtmlLocator.role("button", { name: "Delete account" })
        );
        yield* play.type(
          HtmlLocator.role("textbox", { name: /DELETE/i }),
          "DELETE"
        );
        yield* play.click(
          HtmlLocator.role("button", { name: "Yes, delete my account" }).pipe(
            Locator.inside(HtmlLocator.role("dialog"))
          )
        );

        yield* play
          .expect(HtmlLocator.role("button", { name: "Finish signing out" }))
          .toExist();
        yield* play
          .expect(HtmlLocator.role("textbox", { name: /DELETE/i }))
          .toBeAbsent();
        yield* play
          .expect(HtmlLocator.role("button", { name: "No, keep my account" }))
          .toBeAbsent();
        expect(true).toBe(true);
      })
  );

  it.effect(
    "classifies SSE hourly rate-limit error chunks as rate_limited instead of connection",
    () =>
      Effect.gen(function* () {
        for (const locale of ["es", "en"] as const) {
          const message = t(locale, "chat_rate_limit", {
            count: 10,
            time: "19:00",
          });
          const ssePayload = [
            `data: ${JSON.stringify({ type: "start", messageId: "m1" })}\n\n`,
            `data: ${JSON.stringify({ type: "error", errorText: message })}\n\n`,
            `data: ${JSON.stringify({ type: "finish", finishReason: "error" })}\n\n`,
          ].join("");
          const mockFetch: typeof fetch = async () =>
            new Response(ssePayload, {
              status: 200,
              headers: { "content-type": "text/event-stream" },
            });

          const input: ChatTurnStartRequest = {
            turn: {
              turnId: "turn-1",
              conversationId: "conv-1",
              startingConversationId: null,
              userClientMessageId: "u-1",
              assistantClientMessageId: "a-1",
              claimId: "claim-1",
              userId: null,
              content: "jazz tonight",
              locale,
            },
            identity: {
              turnId: "turn-1",
              attemptId: "att-1",
              token: "tok-1",
            },
            historyMessages: [],
            retry: false,
          };

          const events = yield* Stream.runCollect(
            streamSseDelivery(input, mockFetch)
          );
          const failed = Array.from(events).find((ev) => ev._tag === "Failed");
          expect(failed).toEqual({
            _tag: "Failed",
            reason: "rate_limited",
            stopped: false,
          });
        }
      })
  );

  it.effect(
    "shows loading copy while /events?q= is pending instead of zero-results copy",
    () =>
      Effect.gen(function* () {
        const pendingFeed = CatalogFeed.layerTest({
          happeningSoon: Effect.never as CatalogFeedService["happeningSoon"],
        });
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute)).pipe(
          Effect.provide(
            Layer.mergeAll(
              Router.memory({
                routes: AppRoute,
                url: "/events?q=jazz&lang=en",
              }),
              TestHost.layer(),
              pendingFeed,
              AuthFeed.layerSample,
              ChatBackend.layerSample,
              GuestChatStore.layerSample,
              PwaController.layerSample
            )
          )
        );
        yield* play
          .expect(Locator.text(t("en", "events_search_loading")))
          .toExist();
        yield* play.expect(Locator.text("didn't find")).toBeAbsent();
        expect(true).toBe(true);
      })
  );
});
