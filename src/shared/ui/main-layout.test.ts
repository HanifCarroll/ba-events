import { load } from 'cheerio'
import { createRawSnippet } from 'svelte'
import { render } from 'svelte/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  pathname: '/agenda/barrios',
  locale: 'es' as 'es' | 'en',
  user: null as { id: string; email?: string } | null,
}))

vi.mock('$app/state', () => ({
  page: {
    get url() {
      return new URL(mockState.pathname, 'https://baeventos.com')
    },
  },
}))

vi.mock('$app/navigation', () => ({
  goto: vi.fn(),
}))

vi.mock('#paraglide/runtime.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#paraglide/runtime.js')>()
  return {
    ...actual,
    getLocale: () => mockState.locale,
    setLocale: vi.fn(),
  }
})

vi.mock('#features/auth/hooks/auth-context.svelte.ts', () => ({
  useAuthContext: () => ({
    get user() {
      return mockState.user
    },
    profile: null,
    isAdmin: false,
    loading: false,
  }),
  getAuthState: () => ({
    user: mockState.user,
    profile: null,
  }),
}))

import MainLayout from './MainLayout.svelte'

const children = createRawSnippet(() => ({ render: () => '<p>Body</p>' }))

describe('MainLayout agenda-first navigation', () => {
  beforeEach(() => {
    mockState.pathname = '/agenda/barrios'
    mockState.locale = 'es'
    mockState.user = null
  })

  it('renders Spanish agenda links, topic pills, chat CTA, social links, and localized controls on Spanish discovery routes even with English preference', () => {
    mockState.locale = 'en'
    const { body } = render(MainLayout, { props: { children } })
    const $ = load(body)

    expect($('header a[href="/chat"]').text()).toContain('Chat')
    expect($('header button[aria-label="Abrir menú"]').length).toBe(1)

    const sidebar = $('aside')
    expect(sidebar.text()).toContain('Preguntar en el chat')
    expect(sidebar.find('a[href="/"]').text()).toContain('Inicio')
    expect(sidebar.find('a[href="/agenda/hoy"]').text()).toContain('Hoy')
    expect(sidebar.find('a[href="/agenda/barrios"]').attr('aria-current')).toBe('page')
    expect(sidebar.find('a[href="/agenda/teatro"]').text()).toContain('Teatro')
    expect(sidebar.find('a[href="https://www.instagram.com/baeventos.app/"]').text()).toContain('Instagram')
    expect(sidebar.find('a[href="https://t.me/BAEventosBot?start=app"]').text()).toContain('Telegram')
    expect(sidebar.find('a[href="/que-es-ba-eventos"]').text()).toContain('Qué es BA Eventos')
    expect(sidebar.find('a[href="/privacy"]').text()).toContain('Privacidad')
    expect(sidebar.find('a[href="/login"]').text()).toContain('Entrar')
    expect(sidebar.find('a[href="/en/neighborhoods"]').text()).toBe('EN')
  })

  it('renders English navigation and omits Spanish topic pills on /en/* discovery routes even with Spanish preference', () => {
    mockState.pathname = '/en/neighborhoods'
    mockState.locale = 'es'
    const { body } = render(MainLayout, { props: { children } })
    const $ = load(body)

    expect($('header button[aria-label="Open menu"]').length).toBe(1)
    const sidebar = $('aside')
    expect(sidebar.text()).toContain('Ask the chat')
    expect(sidebar.find('a[href="/"]').text()).toContain('Home')
    expect(sidebar.find('a[href="/en/things-to-do-today"]').text()).toContain('Today')
    expect(sidebar.find('a[href="/en/neighborhoods"]').attr('aria-current')).toBe('page')
    expect(sidebar.find('a[href="/agenda/teatro"]').length).toBe(0)
    expect(sidebar.find('a[href="/en/about"]').text()).toContain('About')
    expect(sidebar.find('a[href="/agenda/barrios"]').text()).toBe('ES')
  })

  it('switches the chat CTA to New Chat and hides the mobile Chat header shortcut on /chat', () => {
    mockState.pathname = '/chat'
    mockState.locale = 'es'
    mockState.user = { id: 'u1', email: 'ana@example.test' }
    const { body } = render(MainLayout, { props: { children } })
    const $ = load(body)

    expect($('header a[href="/chat"]').length).toBe(0)
    const sidebar = $('aside')
    expect(sidebar.text()).toContain('Nuevo Chat')
    expect(sidebar.find('a[href="/saved"]').text()).toContain('Eventos Guardados')
    expect(sidebar.find('a[href="/profile"]').text()).toContain('Perfil')
    expect(sidebar.text()).toContain('Cerrar sesión')
  })
})
