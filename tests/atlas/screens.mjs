import assert from "node:assert/strict";

import { waitForVisualAssets } from "./screenshot.mjs";

const featured = "Jam de la Esquina";
const heading = (p, name) => p.getByRole("heading", { name, exact: true });
const button = (p, name) => p.getByRole("button", { name, exact: true });
const link = (p, name) => p.getByRole("link", { name, exact: true });
const visible = (locator) => locator.waitFor({ state: "visible" });
const filter = (p, name) => link(p.locator('[data-section="filters"]'), name);
const firstCard = (p) => p.locator('[data-section="event-card"]').first();
const homeTitle = (p) =>
  heading(p, "Cultura independiente en Buenos Aires, hoy y esta semana");
const composer = (p) => p.locator("#landing-composer");
const chatTextbox = (p) =>
  p.getByRole("textbox", { name: "Mensaje para BA Eventos" });
const yesChat = (p) =>
  p.getByText(
    "Encontré dos planes de música en vivo en salas chicas de Buenos Aires.",
    { exact: true }
  );
const noChat = (p) =>
  p.getByText(
    "No encontré eventos de ópera submarina. Probá con otra actividad o ampliá las fechas.",
    { exact: true }
  );
const loginEmail = (p) => p.getByLabel("Correo electrónico");
const sendLink = (p) => button(p, "Enviar enlace mágico");
const eventTitle = (p) => p.locator("h1#event-title");
const barrioAgenda = (p) => link(p, "Ver qué hay en Almagro");
const barrioMore = (p) => link(p, "Ver todo en Almagro");
const finished = (p) => copy(p, "Este evento ya terminó.");
const save = (p) => button(p, "Guardar");
const saved = (p) => button(p, "Guardado: Quitar de guardados");
const signIn = (p) => link(p, "Entrar");
const copy = (p, text) => p.getByText(text, { exact: true });
const overlay = (proof) => ({ proof, viewportOnly: true });

async function center(locator) {
  await visible(locator);
  await locator.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" })
  );
  return locator;
}

async function nav({ p }) {
  await waitForRouter(p);
  await button(p, "Abrir menú").click();
  await visible(button(p, "Cerrar menú"));
  return p.getByRole("navigation", { name: "Menú principal" });
}

function matchingFilter(name, key) {
  return async ({ p, go }) => {
    await go("/");
    await filter(p, name).click();
    await p.waitForURL(`**/?f=${key}`);
    await visible(firstCard(p));
    return p.locator('[data-section="filters"] [aria-current="true"]');
  };
}

async function waitForRouter(p) {
  // Wait for the router's bootstrap and route chunks before using SSR controls.
  await p.waitForFunction(() => document.readyState === "complete");
  await p.waitForLoadState("networkidle");
}

async function requestLink(p, email) {
  await waitForRouter(p);
  await loginEmail(p).fill(email);
  await sendLink(p).click();
}

const signInTitle = (p) => heading(p, "Bienvenido");
const receipt = (p) => heading(p, "Revisa tu correo");
const account = (p) => button(p, "Cuenta");

async function sendFixtureLink({ p, go }) {
  await go("/login");
  await requestLink(p, "visitante@example.test");
  return receipt(p);
}

async function consumeFixtureLink(env) {
  const { p, origin, mail } = env;
  const message = mail.find((item) => item.to === "visitante@example.test");
  const [magic] =
    message?.text.match(
      /https:\/\/127\.0\.0\.1:\d+\/api\/auth\/magic-link\/verify\?[^\s]+/
    ) ?? [];
  assert.ok(
    magic && new URL(magic).origin === origin,
    "The magic link must stay on loopback"
  );
  env.magic = magic;
  await p.goto(magic);
  await p.waitForURL(origin + "/");
  return account(p);
}

async function signInFixture(env) {
  await visible(await sendFixtureLink(env));
  await visible(await consumeFixtureLink(env));
}

async function returningHome({ p, go, mobile, newPage, origin }) {
  await go("/");
  if (mobile)
    await p.waitForFunction(
      () => sessionStorage.getItem("ba:home-install-hint") === "1"
    );
  else await visible(homeTitle(p));
  const returning = await newPage(p.context());
  await returning.goto(origin, { waitUntil: "domcontentloaded" });
  return returning;
}

async function bookmark(p) {
  await waitForRouter(p);
  await center(save(p));
  await save(p).click();
  await visible(saved(p));
}

function discovery(route, status = 200) {
  return async ({ p, go }) => {
    assert.equal((await go(route))?.status(), status);
    return p.getByRole("heading", { level: 1 });
  };
}

// Keys are the capture inventory checked by the unit runner. A scenario shares
// its browser session and D1 only between the steps that build on one another.
// Each step returns a locator that proves it actually reached that state.
export const scenarios = [
  {
    steps: {
      home: async ({ p, go }) => {
        await go("/");
        await visible(copy(firstCard(p), "Anticipada $10.000"));
        return homeTitle(p);
      },
      "home-glossary": async ({ p }) => {
        await button(firstCard(p), "Jam").click();
        return overlay(firstCard(p).getByRole("tooltip"));
      },
    },
  },
  {
    steps: {
      "home-hoy": matchingFilter("Hoy", "hoy"),
    },
  },
  {
    steps: {
      "home-finde": matchingFilter("Este finde", "finde"),
    },
  },
  {
    steps: {
      "home-gratis": matchingFilter("Gratis", "gratis"),
    },
  },
  {
    steps: {
      "home-musica": matchingFilter("Música", "musica"),
    },
  },
  {
    steps: {
      "home-teatro": matchingFilter("Teatro", "teatro"),
    },
  },
  {
    steps: {
      "home-paging": async ({ p, go }) => {
        await go("/");
        await visible(link(p, "Ver más"));
        return center(copy(p, "Mostrando 24 de 32"));
      },
      "home-paging-expanded": async ({ p }) => {
        await link(p, "Ver más").click();
        await p.waitForURL("**/?n=48");
        return center(copy(p, "Mostrando 32 de 32"));
      },
    },
  },
  {
    steps: {
      "home-english": async ({ p, go }) => {
        await go("/");
        await button(p, "EN: Ver en inglés").click();
        await visible(copy(firstCard(p), "Advance $10,000"));
        return p.locator('html[lang="en"] h1');
      },
    },
  },
  {
    fixture: "agenda-error",
    steps: {
      "home-feed-error": async ({ p, go }) => {
        await go("/");
        return copy(
          p,
          "No pudimos cargar la agenda. Probá de nuevo en un rato."
        );
      },
    },
  },
  {
    fixture: "no-free",
    steps: {
      "home-free-empty": async ({ p, go }) => {
        await go("/?f=gratis");
        return copy(p, "Todavía no encontramos nada gratis para esta semana.");
      },
    },
  },
  {
    fixture: "no-today",
    steps: {
      "home-today-empty": async ({ p, go }) => {
        await go("/?f=hoy");
        await visible(firstCard(p));
        return copy(
          p,
          "Todavía no encontramos nada para hoy. Esto es lo que viene."
        );
      },
    },
  },
  {
    steps: {
      "event-detail": async ({ p, go, event }) => {
        await go("/");
        await firstCard(p).getByRole("link").first().click();
        await p.waitForURL(`**${event()}`);
        await visible(copy(p, "Anticipada $10.000"));
        assert.equal(await finished(p).count(), 0);
        await visible(barrioMore(p));
        return heading(p, featured);
      },
      "event-actions": async ({ p }) => center(button(p, "Compartir")),
      "event-link-copied": async ({ p, origin, event }) => {
        // Warm up the visual assets before the short-lived button label changes.
        await waitForVisualAssets(p);
        await p
          .context()
          .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
        await button(p, "Compartir").click();
        assert.ok(
          (await p.evaluate(() => navigator.clipboard.readText())).endsWith(
            event()
          )
        );
        return { proof: button(p, "Copiado"), transient: true };
      },
    },
  },
  {
    steps: {
      "event-limited": async ({ p, go, event }) => {
        await go(event("limited"));
        return copy(p, "La ubicación se comparte después de registrarte");
      },
    },
  },
  {
    steps: {
      "event-not-found": async ({ p, go, event }) => {
        assert.equal((await go(event("missing")))?.status(), 404);
        return copy(p, "404");
      },
    },
  },
  {
    steps: {
      "home-chat-composer": async ({ p, go }) => {
        await go("/");
        return center(heading(p, "Buscá por barrio, día o plan"));
      },
      "home-chat-prefilled": async ({ p }) => {
        await button(firstCard(p), `Preguntar sobre ${featured}`).click();
        await p.waitForURL(/\/chat$/);
        const pinned = p.locator('[data-section="pinned-event"]');
        await visible(pinned);
        await visible(pinned.getByText(featured, { exact: false }));
        assert.equal(await chatTextbox(p).inputValue(), "");
        return pinned;
      },
    },
  },
  {
    chat: true,
    steps: {
      "chat-pending": async ({ p, go }) => {
        await go("/");
        await composer(p).fill("¿Dónde hay música en vivo en salas chicas?");
        await button(p, "Buscar eventos").click();
        await p.waitForURL(/\/chat\/[^/?]+$/);
        return button(p, "Detener respuesta");
      },
      "chat-results": async ({ p, finishChat }) => {
        finishChat();
        await visible(
          p
            .locator("article")
            .filter({ has: heading(p, featured) })
            .filter({ visible: true })
        );
        // Chat cards show the event flyer; wait until it has loaded.
        const flyer = p
          .locator(".chat-card-art img")
          .filter({ visible: true })
          .first();
        await visible(flyer);
        await flyer.evaluate((img) => img.decode());
        return yesChat(p);
      },
      "chat-event": async ({ p }) => {
        const match = p
          .locator("article")
          .filter({ has: heading(p, featured) })
          .filter({ visible: true });
        await link(match, "Detalles").click();
        await p.waitForURL(/\?event=/);
        return overlay(eventTitle(p));
      },
      "chat-no-results": async ({ p }) => {
        await button(p, "Volver al chat").click();
        await chatTextbox(p).fill("¿Hay ópera submarina?");
        await button(p, "Enviar mensaje").click();
        return noChat(p);
      },
      "chat-return": async ({ p }) => {
        await p.reload({ waitUntil: "domcontentloaded" });
        return center(noChat(p));
      },
      "chat-guest-missing": async ({ p, newPage }) => {
        const fresh = await newPage();
        await fresh.goto(p.url(), { waitUntil: "domcontentloaded" });
        return {
          page: fresh,
          proof: fresh.getByText(/Esta conversación no está disponible acá/),
        };
      },
    },
  },
  {
    chat: true,
    steps: {
      "chat-new": async ({ p, go }) => {
        await go("/chat");
        return chatTextbox(p);
      },
      "chat-error": async ({ p }) => {
        await chatTextbox(p).fill("Error de prueba");
        await button(p, "Enviar mensaje").click();
        return button(p, "Reintentar");
      },
      "chat-retry": async ({ p }) => {
        await button(p, "Reintentar").click();
        return yesChat(p);
      },
    },
  },
  {
    steps: {
      login: async ({ p, go }) => {
        await go("/");
        await signIn(p).click();
        await visible(button(p, "Continuar con Google"));
        return signInTitle(p);
      },
      "login-send-error": async ({ p }) => {
        await requestLink(p, "undeliverable@example.test");
        return p
          .getByText(/(?:No se pudo|Failed to send|Sign-in failed)/i)
          .filter({ visible: true })
          .first();
      },
    },
  },
  {
    steps: {
      "saved-sign-in": async ({ p, go }) => {
        await go("/saved");
        await p.waitForURL(
          (url) =>
            url.pathname === "/login" &&
            url.searchParams.get("redirect") === "/saved"
        );
        return signInTitle(p);
      },
    },
  },
  {
    steps: {
      "login-link-sent": sendFixtureLink,
      "home-signed-in": consumeFixtureLink,
      "home-account-menu": async ({ p }) => {
        await waitForRouter(p);
        await account(p).click();
        return overlay(
          p.getByRole("menuitem", { name: "Mis eventos guardados" })
        );
      },
      "saved-empty": async ({ p }) => {
        await p
          .getByRole("menuitem", { name: "Mis eventos guardados" })
          .click();
        return heading(p, "Sin eventos guardados aún");
      },
    },
  },
  {
    steps: {
      "event-saved": async (env) => {
        const { p, go, event } = env;
        await signInFixture(env);
        await go(event());
        await bookmark(p);
        return saved(p);
      },
      "app-menu-account": async (env) => {
        const menu = await nav(env);
        const proof = link(menu, "Eventos Guardados");
        return overlay(proof);
      },
      "saved-upcoming": async ({ p }) => {
        const menu = p.getByRole("navigation", { name: "Menú principal" });
        await link(menu, "Eventos Guardados").click();
        await p.waitForURL((url) => url.pathname === "/saved");
        const list = ".animate-fade-in-up";
        const proof = heading(p.locator(`${list} > section`), featured);
        await visible(proof);
        // Playwright considers the list visible even while its opacity animates from zero.
        await p.waitForFunction((selector) => {
          const container = document.querySelector(selector);
          return (
            container &&
            container
              .getAnimations()
              .every((animation) => animation.playState === "finished")
          );
        }, list);
        return proof;
      },
      "saved-past-empty": async ({ p }) => {
        await button(p, "Pasados").click();
        return heading(p, "Sin eventos pasados");
      },
      "event-past": async ({ p, go, event }) => {
        assert.equal((await go(event("past")))?.status(), 200);
        await visible(finished(p));
        return center(barrioAgenda(p));
      },
      "saved-past": async ({ p, go }) => {
        await bookmark(p);
        await go("/saved");
        await p.getByRole("button", { name: /^Pasados\s*1$/ }).click();
        return copy(p, "Tarde de canciones").filter({ visible: true }).first();
      },
      "saved-error": async ({ p, go }) => {
        await p.setExtraHTTPHeaders({ "x-atlas-case": "saved-error" });
        await go("/saved");
        return p
          .getByRole("alert")
          .getByText("No se pudieron cargar los eventos guardados");
      },
      "saved-upcoming-empty": async ({ p }) => {
        await p.setExtraHTTPHeaders({});
        await button(p, "Reintentar").click();
        await visible(copy(p, featured).filter({ visible: true }).first());
        await p
          .getByRole("button", { name: /(?:^|: )Quitar de guardados$/ })
          .filter({ visible: true })
          .click();
        return heading(p, "Sin eventos próximos");
      },
    },
  },
  {
    steps: {
      profile: async (env) => {
        await signInFixture(env);
        await env.go("/profile");
        return heading(env.p, "Profile");
      },
      "profile-updated": async ({ p }) => {
        await waitForRouter(p);
        await p.getByLabel("Display Name").fill("Alex de Almagro");
        await button(p, "Save").click();
        return copy(p, "Display name updated!");
      },
      "profile-delete": async ({ p }) => {
        await button(p, "Delete Account").click();
        return overlay(p.getByRole("alertdialog"));
      },
      "home-signed-out": async (env) => {
        await button(env.p, "Cancel").click();
        await button(await nav(env), "Cerrar sesión").click();
        await env.p.waitForURL(env.origin + "/");
        return signIn(env.p);
      },
    },
  },
  {
    steps: {
      "login-link-invalid": async (env) => {
        const { p, go } = env;
        await signInFixture(env);
        await go("/chat");
        await button(await nav(env), "Cerrar sesión").click();
        await p.waitForURL(env.origin + "/");
        await visible(signIn(p));
        await p.goto(env.magic);
        await p.waitForURL(/\/auth\/callback/);
        return p
          .getByText(/INVALID_TOKEN|INVALID TOKEN|no longer valid/i)
          .filter({ visible: true })
          .first();
      },
    },
  },
  {
    ios: true,
    steps: {
      "home-ios": async (env) => {
        const page = await returningHome(env);
        const hint = page.locator('[data-section="install-hint"]');
        if (env.mobile)
          return { page, proof: await center(button(hint, "Agregar")) };
        await waitForRouter(page);
        await hint.waitFor({ state: "hidden" });
        return { page, proof: homeTitle(page) };
      },
    },
  },
  {
    ios: true,
    steps: {
      "install-ios": async (env) => {
        let page = env.p;
        if (env.mobile) {
          page = await returningHome(env);
          await button(
            page.locator('[data-section="install-hint"]'),
            "Agregar"
          ).click();
        } else {
          await env.go("/chat");
          await button(await nav(env), "Instalar app").click();
        }
        return {
          page,
          ...overlay(
            heading(page, "Agregá BA Eventos a tu pantalla de inicio")
          ),
        };
      },
    },
  },
  {
    steps: {
      "home-follow": async ({ p, go }) => {
        await go("/");
        return center(heading(p, "Seguí la agenda"));
      },
      mcp: async ({ p }) => {
        await p
          .locator('[data-section="footer"] a[href="/mcp"]')
          .first()
          .click();
        await p.waitForURL("**/mcp");
        return heading(p, "Eventos de Buenos Aires en tu asistente de IA");
      },
    },
  },
  {
    steps: {
      "app-menu-guest": async (env) => {
        await env.go("/chat");
        const proof = button(await nav(env), "Comentarios");
        return overlay(proof);
      },
      "feedback-form": async ({ p }) => {
        await button(p, "Comentarios").filter({ visible: true }).click();
        return overlay(heading(p, "¿Qué nos querés contar?"));
      },
      "feedback-thanks": async ({ p }) => {
        await p
          .getByPlaceholder("Escribí tu comentario…")
          .fill("La agenda de muestra se puede leer bien en el teléfono.");
        await button(p, "Enviar comentario").click();
        return overlay(heading(p, "¡Gracias!"));
      },
    },
  },
  {
    steps: {
      privacy: async (env) => {
        const { p, go } = env;
        await go("/chat");
        await link(await nav(env), "Privacidad").click();
        await p.waitForURL("**/privacy");
        return p.getByRole("heading", { level: 1 });
      },
    },
  },
  {
    steps: {
      "agenda-neighborhood-page": async ({ p, go, event }) => {
        assert.equal((await go(event("past")))?.status(), 200);
        await visible(finished(p));
        await waitForRouter(p);
        await barrioAgenda(p).click();
        await p.waitForURL("**/agenda/barrio/almagro");
        await visible(firstCard(p));
        return p.getByRole("heading", { level: 1 });
      },
    },
  },
  ...Object.entries({
    "agenda-today-page": "/agenda/hoy",
    "agenda-topic-page": "/agenda/musica-en-vivo",
    "agenda-neighborhoods": "/agenda/barrios",
    "venue-page": "/lugares/sala-del-pasaje",
    "agenda-english-page": "/en/things-to-do-this-weekend",
    "agenda-english-neighborhood-page": "/en/san-telmo",
    "about-page": "/que-es-ba-eventos",
    "about-english-page": "/en/about",
  }).map(([id, route]) => ({ steps: { [id]: discovery(route) } })),
  { steps: { "venue-not-found": discovery("/lugares/venue-not-found", 404) } },
];
