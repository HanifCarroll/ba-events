import assert from "node:assert/strict";

import { waitForVisualAssets } from "./screenshot.mjs";

const featured = "Jam de la Esquina";
const heading = (p, name) => p.getByRole("heading", { name, exact: true });
const button = (p, name) => p.getByRole("button", { name, exact: true });
const link = (p, name) => p.getByRole("link", { name, exact: true });
const visible = (locator) => locator.waitFor({ state: "visible" });
const filter = (p, name) => link(p.locator('[data-section="filters"]'), name);
const section = (p, name) => p.locator(`[data-section="${name}"]`);
const main = (p) => p.getByRole("main");
const firstCard = (p) => section(section(p, "agenda"), "event-card").first();
const guidedVisit = (p) =>
  section(p, "agenda").locator('[data-event-kind="guided_visit"]');
const homeTitle = (p) =>
  heading(
    section(p, "intro"),
    "Cultura independiente en Buenos Aires, hoy y esta semana"
  );
const composer = (p) => section(p, "agenda-composer");
const homeNav = (p) =>
  section(p, "intro").getByRole("navigation", { name: "Navegación principal" });
const chatTextbox = (p) =>
  main(p).getByRole("textbox", { name: "Mensaje para BA Eventos" });
const transcript = (p) => p.getByRole("log", { name: "Mensajes del chat" });
const eventCard = (p, scope, name) =>
  scope.getByRole("article").filter({ has: heading(p, name) });
const yesChat = (p) =>
  transcript(p).getByText(
    "Encontré dos planes de música en vivo en salas chicas de Buenos Aires.",
    { exact: true }
  );
const noChat = (p) =>
  transcript(p).getByText(
    "No encontré eventos de ópera submarina. Probá con otra actividad o ampliá las fechas.",
    { exact: true }
  );
const loginEmail = (p) => main(p).getByLabel("Email");
const sendLink = (p) => button(main(p), "Enviar enlace");
const eventTitle = (p) => heading(main(p), featured);
const barrioAgenda = (p) => link(main(p), "Ver qué hay en Almagro");
const barrioMore = (p) => link(main(p), "Ver todo en Almagro");
const finished = (p) => copy(main(p), "Este evento ya terminó.");
const save = (p) => button(main(p), "Guardar");
const saved = (p) => button(main(p), "Guardado: Quitar de guardados");
const signIn = (p) => link(homeNav(p), "Entrar");
const accountMenu = (p) => homeNav(p).getByRole("dialog");
const drawer = (p) => p.getByRole("dialog", { name: "Menú principal" });
const dialog = (p, name) => p.getByRole("dialog", { name });
const footerMcp = (p) =>
  link(p.locator("footer"), "Conectá tu asistente de IA");
const savedError = (p) => main(p).getByRole("alert");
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
  await button(p.getByRole("banner"), "Abrir menú").click();
  return drawer(p);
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
  // The client entry is a module; don't interact while the document is still loading it.
  await p.waitForLoadState("load");
}

async function requestLink(p, email) {
  await waitForRouter(p);
  await loginEmail(p).fill(email);
  await sendLink(p).click();
}

const signInTitle = (p) =>
  heading(main(p), "Guardá tus planes de Buenos Aires");
const receipt = (p) => heading(main(p), "Revisá tu email");
const account = (p) => button(homeNav(p), "visitante");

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

function discovery(route, name) {
  return async ({ p, go }) => {
    assert.equal((await go(route))?.status(), 200);
    return main(p).getByRole("heading", { level: 1, name, exact: true });
  };
}

function missingPageScript(chunk, name, open) {
  return async (env) => {
    const { p } = env;
    const asset = new RegExp(`/assets/${chunk}-[^/]+\\.js$`);
    await p.addInitScript(() => {
      // Capture the page after the one automatic retry has already been used.
      sessionStorage.setItem(`ba-preload-reload:${location.pathname}`, "1");
      window.addEventListener("vite:preloadError", () => {
        document.documentElement.dataset.pageScriptFailed = "true";
      });
    });
    await p.route(asset, (request) => request.abort());
    const [response] = await Promise.all([
      open(env),
      p.waitForEvent("requestfailed", (request) => asset.test(request.url())),
    ]);
    assert.equal(response?.status(), 200);
    await p.waitForSelector('html[data-page-script-failed="true"]');
    return heading(main(p), name);
  };
}

// Keys are the capture inventory checked by the unit runner. A scenario shares
// its browser session and D1 only between the steps that build on one another.
// Each step returns a locator that proves it actually reached that state.
export const scenarios = [
  {
    steps: {
      "event-page-script-unavailable": missingPageScript(
        "EventDetailPage",
        "Tarde de canciones",
        ({ go, event }) => go(event("past"))
      ),
    },
  },
  {
    steps: {
      "agenda-page-script-unavailable": missingPageScript(
        "AgendaPage",
        "Qué hacer en Almagro hoy y esta semana",
        async ({ p, go, event }) => {
          assert.equal((await go(event("past")))?.status(), 200);
          await p.waitForFunction(
            () =>
              sessionStorage.getItem(
                `ba-preload-reload:${location.pathname}`
              ) === null
          );
          // This destination already used its automatic retry in this tab.
          await p.evaluate(() => {
            sessionStorage.setItem(
              "ba-preload-reload:/agenda/barrio/almagro",
              "1"
            );
          });
          await barrioAgenda(p).click();
          await visible(
            copy(main(p), "No pudimos cargar esta página. Probá recargar.")
          );
          const [response] = await Promise.all([
            p.waitForResponse(
              (res) =>
                res.request().isNavigationRequest() &&
                new URL(res.url()).pathname === "/agenda/barrio/almagro"
            ),
            link(main(p), "Recargar").click(),
          ]);
          return response;
        }
      ),
    },
  },
  {
    steps: {
      home: async ({ p, go }) => {
        await go("/");
        const card = firstCard(p);
        await visible(link(card, featured));
        await visible(card.getByText(/Anticipada \$10\.000$/));
        await visible(guidedVisit(p).filter({ hasText: "Visita guiada" }));
        return homeTitle(p);
      },
      "home-glossary": async ({ p }) => {
        await waitForRouter(p);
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
      "home-gratis": async (env) => {
        const proof = await matchingFilter("Gratis", "gratis")(env);
        await visible(guidedVisit(env.p).filter({ hasText: "Visita guiada" }));
        return proof;
      },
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
        const paging = section(p, "paging");
        await visible(link(paging, "Ver más"));
        return center(copy(paging, "Mostrando 24 de 32"));
      },
      "home-paging-expanded": async ({ p }) => {
        const paging = section(p, "paging");
        await link(paging, "Ver más").click();
        await p.waitForURL("**/?n=48");
        return center(copy(paging, "Mostrando 32 de 32"));
      },
    },
  },
  {
    steps: {
      "home-english": async ({ p, go }) => {
        await go("/");
        await waitForRouter(p);
        await button(homeNav(p), "EN: Ver en inglés").click();
        await visible(copy(firstCard(p), "Advance $10,000"));
        await visible(guidedVisit(p).filter({ hasText: "Guided visit" }));
        return section(p.locator('html[lang="en"]'), "intro").getByRole(
          "heading",
          { level: 1 }
        );
      },
    },
  },
  {
    fixture: "agenda-error",
    steps: {
      "home-feed-error": async ({ p, go }) => {
        await go("/");
        return copy(
          section(p, "agenda"),
          "No pudimos cargar la agenda ahora. Probá recargar en un momento."
        );
      },
      "event-unavailable": async ({ p, go, event }) => {
        const response = await go(event());
        assert.equal(response?.status(), 503);
        assert.equal(response.headers()["retry-after"], "30");
        assert.equal(
          await p.locator('meta[name="robots"][content*="noindex"]').count(),
          0
        );
        return heading(
          main(p),
          "No pudimos cargar esta página por un problema de nuestro lado. Probá recargar en un momento."
        );
      },
    },
  },
  {
    fixture: "no-free",
    steps: {
      "home-free-empty": async ({ p, go }) => {
        await go("/?f=gratis");
        return copy(
          section(p, "agenda"),
          "Todavía no encontramos eventos gratis para esta semana. Podés ver la agenda completa o buscar opciones a la gorra en el chat."
        );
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
          section(p, "agenda"),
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
        await visible(copy(main(p), "Anticipada $10.000"));
        assert.equal(await finished(p).count(), 0);
        await visible(barrioMore(p));
        return eventTitle(p);
      },
      "event-flyer-open": async ({ p }) => {
        await button(main(p), `Ampliar el flyer de ${featured}`).click();
        const dialog = p.getByRole("dialog", { name: `Flyer de ${featured}` });
        await visible(dialog);
        await visible(button(dialog, "Acercar"));
        return dialog;
      },
      "event-actions": async ({ p }) => {
        const dialog = p.getByRole("dialog", { name: `Flyer de ${featured}` });
        if ((await dialog.count()) > 0) {
          await p.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
        }
        return center(button(main(p), "Compartir"));
      },
      "event-link-copied": async ({ p, origin, event }) => {
        // Warm up the visual assets before the short-lived button label changes.
        await waitForVisualAssets(p);
        await p
          .context()
          .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
        await button(main(p), "Compartir").click();
        assert.ok(
          (await p.evaluate(() => navigator.clipboard.readText())).endsWith(
            event()
          )
        );
        return { proof: button(main(p), "Copiado"), transient: true };
      },
    },
  },
  {
    steps: {
      "event-limited": async ({ p, go, event }) => {
        await go(event("limited"));
        return copy(main(p), "La ubicación se comparte después de registrarte");
      },
    },
  },
  {
    steps: {
      "event-not-found": async ({ p, go, event }) => {
        assert.equal((await go(event("missing")))?.status(), 404);
        return heading(main(p), "No encontramos este evento");
      },
    },
  },
  {
    steps: {
      "home-chat-composer": async ({ p, go }) => {
        await go("/");
        return center(heading(composer(p), "Buscá por barrio, día o plan"));
      },
      "home-chat-prefilled": async ({ p }) => {
        await waitForRouter(p);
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
        await waitForRouter(p);
        await composer(p)
          .getByRole("textbox", { name: "Contame qué estás buscando" })
          .fill("¿Dónde hay música en vivo en salas chicas?");
        await button(composer(p), "Buscar eventos").click();
        await p.waitForURL((url) => /^\/chat\/[^/]+$/.test(url.pathname));
        return button(main(p), "Detener respuesta");
      },
      "chat-results": async ({ p, finishChat }) => {
        finishChat();
        await visible(yesChat(p));
        await visible(eventCard(p, transcript(p), "Cuerdas del Sur"));
        return eventCard(p, transcript(p), featured);
      },
      "chat-event": async ({ p, event }) => {
        await link(eventCard(p, transcript(p), featured), "Detalles").click();
        await p.waitForURL(
          (url) =>
            url.pathname === event() && url.searchParams.get("from") === "chat"
        );
        await visible(link(main(p), "Volver al chat"));
        return eventTitle(p);
      },
      "chat-no-results": async ({ p }) => {
        await link(main(p), "Volver al chat").click();
        await visible(yesChat(p));
        await chatTextbox(p).fill("¿Hay ópera submarina?");
        await button(main(p), "Enviar mensaje").click();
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
          proof: main(fresh).getByText(
            /Esta conversación no está disponible acá/
          ),
        };
      },
    },
  },
  {
    chat: true,
    steps: {
      "chat-new": async ({ p, go }) => {
        await go("/chat");
        await waitForRouter(p);
        await visible(chatTextbox(p));
        return heading(main(p), "Buscá por barrio, día o plan");
      },
      "chat-error": async ({ p }) => {
        await chatTextbox(p).fill("Error de prueba");
        await button(main(p), "Enviar mensaje").click();
        return button(main(p), "Reintentar");
      },
      "chat-retry": async ({ p }) => {
        await button(main(p), "Reintentar").click();
        return yesChat(p);
      },
    },
  },
  {
    steps: {
      login: async ({ p, go }) => {
        await go("/");
        await signIn(p).click();
        await visible(button(main(p), "Continuar con Google"));
        return signInTitle(p);
      },
      "login-send-error": async ({ p }) => {
        await requestLink(p, "undeliverable@example.test");
        return main(p).getByText(
          /(?:No pudimos mandar el enlace|We couldn't send the link)/i
        );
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
        const menu = accountMenu(p);
        await visible(link(menu, "Perfil"));
        await visible(button(menu, "Cerrar sesión"));
        return overlay(link(menu, "Eventos guardados"));
      },
      "saved-empty": async ({ p }) => {
        await link(accountMenu(p), "Eventos guardados").click();
        await p.waitForURL("**/saved");
        return heading(main(p), "Todavía no guardaste eventos");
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
        const proof = link(menu, "Eventos guardados");
        return overlay(proof);
      },
      "saved-upcoming": async ({ p }) => {
        await link(drawer(p), "Eventos guardados").click();
        await p.waitForURL((url) => url.pathname === "/saved");
        const page = main(p);
        await visible(
          page.getByRole("button", { name: /^Próximos\s*1$/, pressed: true })
        );
        return eventCard(p, page, featured);
      },
      "saved-past-empty": async ({ p }) => {
        await button(main(p), "Pasados").click();
        return heading(main(p), "Sin eventos pasados");
      },
      "event-past": async ({ p, go, event }) => {
        assert.equal((await go(event("past")))?.status(), 200);
        await visible(finished(p));
        return center(barrioAgenda(p));
      },
      "saved-past": async ({ p, go }) => {
        await bookmark(p);
        await go("/saved");
        await waitForRouter(p);
        await main(p)
          .getByRole("button", { name: /^Pasados\s*1$/ })
          .click();
        return eventCard(p, main(p), "Tarde de canciones");
      },
      "saved-error": async (env) => {
        const { p, go, origin } = env;
        // A fresh client navigation queries /api/saved instead of hydrating SSR data.
        await go("/chat");
        await p.route(`${origin}/api/saved`, (route) =>
          route.fulfill({ status: 503 })
        );
        await link(await nav(env), "Eventos guardados").click();
        await p.waitForURL("**/saved");
        return copy(
          savedError(p),
          "No se pudieron cargar los eventos guardados"
        );
      },
      "saved-upcoming-empty": async ({ p, origin }) => {
        await p.unroute(`${origin}/api/saved`);
        await button(savedError(p), "Reintentar").click();
        const removed = p.waitForResponse(
          (response) =>
            response.url() === `${origin}/api/saved` &&
            response.request().method() === "DELETE"
        );
        await eventCard(p, main(p), featured)
          .getByRole("button", { name: /(?:^|: )Quitar de guardados$/ })
          .click();
        assert.ok((await removed).ok());
        await visible(main(p).getByRole("button", { name: /^Pasados\s*1$/ }));
        return heading(main(p), "Sin eventos próximos");
      },
    },
  },
  {
    steps: {
      profile: async (env) => {
        await signInFixture(env);
        await env.go("/profile");
        return heading(main(env.p), "Perfil");
      },
      "profile-updated": async ({ p }) => {
        await waitForRouter(p);
        const form = main(p)
          .locator("form")
          .filter({ has: p.getByLabel("Nombre para mostrar") });
        await form.getByLabel("Nombre para mostrar").fill("Alex de Almagro");
        await button(form, "Guardar").click();
        return copy(form.getByRole("status"), "Nombre guardado.");
      },
      "profile-delete": async ({ p }) => {
        await button(main(p), "Eliminar cuenta").click();
        return overlay(dialog(p, "¿Eliminar tu cuenta para siempre?"));
      },
      "home-signed-out": async (env) => {
        await button(
          dialog(env.p, "¿Eliminar tu cuenta para siempre?"),
          "No, mantener mi cuenta"
        ).click();
        await button(await nav(env), "Cerrar sesión").click();
        await env.p.waitForURL(env.origin + "/");
        return signIn(env.p);
      },
    },
  },
  {
    steps: {
      "login-link-invalid": async (env) => {
        await signInFixture(env);
        const page = await env.newPage();
        await page.goto(env.magic);
        await page.waitForURL(/\/auth\/callback/);
        await visible(heading(main(page), "No pudimos iniciar sesión"));
        return {
          page,
          proof: copy(
            main(page),
            "Este enlace de acceso ya no es válido. Pedí uno nuevo."
          ),
        };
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
          return { page, ...overlay(await center(button(hint, "Agregar"))) };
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
          ...overlay(dialog(page, "Agregá BA Eventos a tu pantalla de inicio")),
        };
      },
    },
  },
  {
    steps: {
      "home-follow": async ({ p, go }) => {
        await go("/");
        // The footer's MCP link alone does not prove that the follow section still renders.
        const follow = main(p).getByRole("region", { name: "Seguí la agenda" });
        await visible(follow.getByRole("link", { name: /Instagram/ }));
        await visible(follow.getByRole("link", { name: /Telegram/ }));
        await visible(footerMcp(p));
        return overlay(await center(heading(follow, "Seguí la agenda")));
      },
    },
  },
  {
    steps: {
      mcp: async ({ p, go }) => {
        await go("/");
        await footerMcp(p).click();
        await p.waitForURL("**/mcp");
        return heading(
          main(p),
          "Eventos de Buenos Aires en tu asistente de IA"
        );
      },
    },
  },
  {
    ios: true,
    steps: {
      "app-menu-guest": async (env) => {
        await env.go("/chat");
        const menu = await nav(env);
        await visible(button(menu, "Instalar app"));
        await visible(link(menu, "Entrar"));
        return overlay(button(menu, "Comentarios"));
      },
      "feedback-form": async ({ p }) => {
        await button(drawer(p), "Comentarios").click();
        return overlay(dialog(p, "Escribinos"));
      },
      "feedback-thanks": async ({ p }) => {
        const form = dialog(p, "Escribinos");
        await form
          .getByPlaceholder(
            "Ej: falta la agenda de [sala], el filtro de barrio no me mostró…"
          )
          .fill("La agenda de muestra se puede leer bien en el teléfono.");
        await button(form, "Enviar comentario").click();
        return overlay(dialog(p, "¡Gracias!"));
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
        return heading(main(p), "Política de Privacidad");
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
        return heading(main(p), "Qué hacer en Almagro hoy y esta semana");
      },
    },
  },
  ...Object.entries({
    "agenda-today-page": ["/agenda/hoy", "Qué hacer hoy en Buenos Aires"],
    "agenda-topic-page": [
      "/agenda/musica-en-vivo",
      "Música en vivo en Buenos Aires esta semana",
    ],
    "agenda-neighborhoods": [
      "/agenda/barrios",
      "Agenda por barrio en Buenos Aires",
    ],
    "venue-page": [
      "/lugares/sala-del-pasaje",
      "Sala del Pasaje: próximos eventos",
    ],
    "agenda-english-page": [
      "/en/things-to-do-this-weekend",
      "Things to do in Buenos Aires this weekend",
    ],
    "agenda-english-neighborhood-page": [
      "/en/san-telmo",
      "Things to do in San Telmo today and this week",
    ],
    "about-page": ["/que-es-ba-eventos", "Qué es BA Eventos"],
    "about-english-page": ["/en/about", "About BA Eventos"],
    "guide-music-page": [
      "/guia/salas-musica-en-vivo-buenos-aires",
      "Salas chicas para escuchar música en vivo en Buenos Aires",
    ],
    "guide-music-english-page": [
      "/en/guides/buenos-aires-live-music-venues",
      "Small live music and jazz venues in Buenos Aires",
    ],
  }).map(([id, [route, name]]) => ({
    steps: { [id]: discovery(route, name) },
  })),
  {
    steps: {
      "venue-not-found": async ({ p, go }) => {
        assert.equal((await go("/lugares/venue-not-found"))?.status(), 404);
        return heading(main(p), "No encontramos esa sala");
      },
    },
  },
  {
    steps: {
      "newsletter-confirm-invalid": async ({ p, go }) => {
        assert.equal((await go("/newsletter/confirm"))?.status(), 200);
        return heading(main(p), "Este enlace venció o ya fue usado");
      },
      "newsletter-confirm-ready": async ({ p, go }) => {
        assert.equal(
          (await go(`/newsletter/confirm?token=${"a".repeat(32)}`))?.status(),
          200
        );
        return heading(
          main(p),
          "Confirmá tu suscripción al correo de los jueves"
        );
      },
    },
  },
];
