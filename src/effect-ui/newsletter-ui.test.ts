// @vitest-environment happy-dom
import { ssr } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";

import { NewsletterSignupBox } from "./components/NewsletterSignupBox.ts";
import { NewsletterConfirmPage } from "./pages/NewsletterConfirmPage.ts";
import { createBaEventosWebHandler } from "./server/BaEventosServerLive.ts";
import { CatalogFeed } from "./services/CatalogFeed.ts";

describe("newsletter HTTP routes", () => {
  it("accepts subscribe, confirm, and preferences through the Effect UI API layer", async () => {
    const web = createBaEventosWebHandler({
      withSecurity: true,
      backendOverrides: {
        subscribeNewsletter: ({ payload }) =>
          Effect.succeed(
            payload.email.includes("@")
              ? { status: 200 as const, body: { ok: true as const } }
              : { status: 400 as const, error: "Invalid email" }
          ),
        confirmNewsletter: ({ token }) =>
          Effect.succeed(
            token === "a".repeat(32)
              ? {
                  status: 200 as const,
                  body: {
                    ok: true as const,
                    locale: "es" as const,
                    prefsToken: "p".repeat(32),
                    preferences: {
                      barrios: [],
                      kinds: [],
                      preferFree: false,
                    },
                  },
                }
              : { status: 404 as const, error: "Not found" }
          ),
      },
    });

    try {
      const subRes = await web.handler(
        new Request("https://baeventos.com/api/newsletter/subscribe", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://baeventos.com",
          },
          body: JSON.stringify({
            email: "persona@example.com",
            locale: "es",
            signupPath: "/agenda/barrio/palermo",
            signupBarrio: "Palermo",
          }),
        })
      );
      expect(subRes.status).toBe(200);
      expect(await subRes.json()).toEqual({ ok: true });

      const confirmRes = await web.handler(
        new Request("https://baeventos.com/api/newsletter/confirm", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://baeventos.com",
          },
          body: JSON.stringify({ token: "a".repeat(32) }),
        })
      );
      expect(confirmRes.status).toBe(200);
      const confirmBody = (await confirmRes.json()) as {
        ok: boolean;
        prefsToken: string;
      };
      expect(confirmBody.ok).toBe(true);
      expect(confirmBody.prefsToken).toBe("p".repeat(32));

      const prefsRes = await web.handler(
        new Request("https://baeventos.com/api/newsletter/preferences", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://baeventos.com",
          },
          body: JSON.stringify({
            prefsToken: "p".repeat(32),
            barrios: ["Palermo", "San Telmo"],
            kinds: ["music"],
            preferFree: true,
          }),
        })
      );
      expect(prefsRes.status).toBe(200);
      expect(await prefsRes.json()).toEqual({
        ok: true,
        preferences: {
          barrios: ["Palermo", "San Telmo"],
          kinds: ["music"],
          preferFree: true,
        },
      });
    } finally {
      await web.dispose();
    }
  });

  it("allows server-to-server webhook and publish endpoints past browser CSRF and fails closed without secrets", async () => {
    const web = createBaEventosWebHandler({
      withSecurity: true,
      env: {},
    });

    try {
      const webhookRes = await web.handler(
        new Request("https://baeventos.com/api/newsletter/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": "cross-site",
          },
          body: JSON.stringify({ type: "email.bounced", data: {} }),
        })
      );
      expect(webhookRes.status).toBe(503);

      const publishRes = await web.handler(
        new Request("https://baeventos.com/api/newsletter/publish", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": "cross-site",
          },
          body: JSON.stringify({
            weekFriday: "2027-01-01",
            eventIds: ["11111111-1111-4111-8111-111111111111"],
          }),
        })
      );
      expect(publishRes.status).toBe(403);
    } finally {
      await web.dispose();
    }
  });

  it.live(
    "SSR-renders signup box with POST method and no query-leaking input names, and confirm page without auto-confirming",
    () =>
      Effect.gen(function* () {
        const signupResult = yield* ssr(
          NewsletterSignupBox,
          {
            locale: "es",
            signupPath: "/agenda/fin-de-semana",
            variant: "band",
          },
          { budget: "500 millis" }
        ).pipe(
          Effect.scoped,
          Effect.provide(
            Layer.mergeAll(
              TestHost.layer(),
              TestClock.layer(),
              CatalogFeed.layerSample
            )
          )
        );
        expect(signupResult.html).toContain('data-newsletter-form="true"');
        expect(signupResult.html).toContain('method="post"');
        expect(signupResult.html).not.toContain('name="email"');

        const confirmResult = yield* ssr(
          NewsletterConfirmPage,
          {
            token: "a".repeat(32),
            locale: "es",
          },
          { budget: "500 millis" }
        ).pipe(
          Effect.scoped,
          Effect.provide(
            Layer.mergeAll(
              TestHost.layer(),
              TestClock.layer(),
              CatalogFeed.layerSample
            )
          )
        );
        expect(confirmResult.html).toContain("Sí, quiero recibir los planes");
        expect(signupResult.html).toContain('for="newsletter-email-');
        expect(
          confirmResult.head.meta.some(
            (m) => m.name === "robots" && m.content.includes("noindex")
          )
        ).toBe(true);
      })
  );
});
