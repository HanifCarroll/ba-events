import { load } from "cheerio";
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => ({
  pathname: "/agenda/barrios",
  locale: "es" as "es" | "en",
  user: null as { id: string; email?: string } | null,
}));

vi.mock("$app/state", () => ({
  page: {
    get url() {
      return new URL(mockState.pathname, "https://baeventos.com");
    },
  },
}));

vi.mock("$app/navigation", () => ({
  goto: vi.fn(),
}));

vi.mock("#paraglide/runtime.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#paraglide/runtime.js")>();
  return {
    ...actual,
    getLocale: () => mockState.locale,
    setLocale: vi.fn(),
  };
});

vi.mock("#features/auth/hooks/auth-context.svelte.ts", () => ({
  useAuthContext: () => ({
    get user() {
      return mockState.user;
    },
    profile: null,
    isAdmin: false,
    loading: false,
  }),
  getAuthState: () => ({
    user: mockState.user,
    profile: null,
  }),
}));

import MainLayout from "./MainLayout.svelte";

const children = createRawSnippet(() => ({ render: () => "<p>Body</p>" }));

describe("MainLayout agenda-first top header navigation", () => {
  beforeEach(() => {
    mockState.pathname = "/agenda/barrios";
    mockState.locale = "es";
    mockState.user = null;
  });

  it("renders a unified top header without a sidebar and pins Spanish navigation on Spanish discovery routes", () => {
    mockState.locale = "en";
    const { body } = render(MainLayout, { props: { children } });
    const $ = load(body);

    expect($("aside").length).toBe(0);

    const header = $("header");
    expect(header.find('a[href="/chat"]').text()).toContain("Chat");
    expect(header.find('button[aria-label="Abrir menú"]').length).toBe(1);
    expect(header.text()).toContain("Preguntar en el chat");
    expect(header.find('a[href="/agenda/hoy"]').text()).toContain("Hoy");
    expect(header.find('a[href="/agenda/barrios"]').attr("aria-current")).toBe(
      "page"
    );
    expect(header.find('a[href="/login"]').text()).toContain("Entrar");
    expect(header.find('a[href="/en/neighborhoods"]').text().trim()).toBe("EN");

    const drawer = $("#app-nav-drawer");
    expect(drawer.find('a[href="/"]').text()).toContain("Inicio");
    expect(drawer.find('a[href="/agenda/teatro"]').text()).toContain("Teatro");
    expect(
      drawer.find('a[href="https://www.instagram.com/baeventos.app/"]').text()
    ).toContain("Instagram");
    expect(
      drawer.find('a[href="https://t.me/BAEventosBot?start=app"]').text()
    ).toContain("Telegram");
    expect(drawer.find('a[href="/que-es-ba-eventos"]').text()).toContain(
      "Qué es BA Eventos"
    );
    expect(drawer.find('a[href="/privacy"]').text()).toContain("Privacidad");
    expect(drawer.find('a[href="/login"]').text()).toContain("Entrar");
    expect(drawer.find('a[href="/en/neighborhoods"]').text().trim()).toBe("EN");
  });

  it("renders English navigation and omits Spanish topic pills on /en/* discovery routes even with Spanish preference", () => {
    mockState.pathname = "/en/neighborhoods";
    mockState.locale = "es";
    const { body } = render(MainLayout, { props: { children } });
    const $ = load(body);

    expect($("aside").length).toBe(0);

    const header = $("header");
    expect(header.find('button[aria-label="Open menu"]').length).toBe(1);
    expect(header.text()).toContain("Ask the chat");
    expect(header.find('a[href="/en/things-to-do-today"]').text()).toContain(
      "Today"
    );
    expect(
      header.find('a[href="/en/neighborhoods"]').attr("aria-current")
    ).toBe("page");
    expect(header.find('a[href="/agenda/barrios"]').text().trim()).toBe("ES");

    const drawer = $("#app-nav-drawer");
    expect(drawer.find('a[href="/"]').text()).toContain("Home");
    expect(drawer.find('a[href="/agenda/teatro"]').length).toBe(0);
    expect(drawer.find('a[href="/en/about"]').text()).toContain("About");
  });

  it("switches the chat CTA to New Chat, hides the mobile Chat shortcut, and exposes account controls on /chat", () => {
    mockState.pathname = "/chat";
    mockState.locale = "es";
    mockState.user = { id: "u1", email: "ana@example.test" };
    const { body } = render(MainLayout, { props: { children } });
    const $ = load(body);

    const header = $("header");
    expect(header.find('a[href="/chat"]').length).toBe(0);
    expect(header.text()).toContain("Nuevo Chat");
    expect(header.find('a[href="/saved"]').text()).toContain(
      "Eventos Guardados"
    );

    const drawer = $("#app-nav-drawer");
    expect(drawer.text()).toContain("Nuevo Chat");
    expect(drawer.find('a[href="/saved"]').text()).toContain(
      "Eventos Guardados"
    );
    expect(drawer.find('a[href="/profile"]').text()).toContain("Perfil");
    expect(drawer.text()).toContain("Cerrar sesión");
  });

  it("hides the app header on the homepage so / keeps its minimal header", () => {
    mockState.pathname = "/";
    const { body } = render(MainLayout, { props: { children } });
    const $ = load(body);

    expect($("header").length).toBe(0);
    expect($("aside").length).toBe(0);
    expect($("#app-nav-drawer").length).toBe(0);
  });
});
