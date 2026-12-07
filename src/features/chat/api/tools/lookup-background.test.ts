import { describe, expect, it } from 'vitest'
import { createLookupBackgroundTool, parseSafePublicHttpsUrl } from './lookup-background.ts'

const context = {
  userContext: { userId: null, isAuthenticated: false },
  locale: 'es' as const,
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

describe('parseSafePublicHttpsUrl', () => {
  it('allows public HTTPS URLs and blocks HTTP, loopback, private hosts, and raw IPs', () => {
    expect(parseSafePublicHttpsUrl('https://nicetoclub.com/info')?.hostname).toBe('nicetoclub.com')
    expect(parseSafePublicHttpsUrl('http://nicetoclub.com')).toBeNull()
    expect(parseSafePublicHttpsUrl('https://localhost/secret')).toBeNull()
    expect(parseSafePublicHttpsUrl('https://127.0.0.1/secret')).toBeNull()
    expect(parseSafePublicHttpsUrl('https://169.254.169.254/latest')).toBeNull()
    expect(parseSafePublicHttpsUrl('https://[::1]/secret')).toBeNull()
    expect(parseSafePublicHttpsUrl('https://user:pass@nicetoclub.com')).toBeNull()
    expect(parseSafePublicHttpsUrl('javascript:alert(1)')).toBeNull()
  })
})

describe('lookup_background tool', () => {
  it('fetches venue official website metadata and Wikipedia summary for a venue', async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input)
      if (url === 'https://nicetoclub.com/') {
        return htmlResponse(
          '<html><head><title>Niceto Club</title><meta name="description" content="Sala icónica de música en vivo y fiestas en Palermo, Buenos Aires desde 1998."></head><body></body></html>'
        )
      }
      if (url.includes('es.wikipedia.org/w/api.php')) {
        return jsonResponse({ query: { search: [{ title: 'Niceto Club' }] } })
      }
      if (url.includes('es.wikipedia.org/api/rest_v1/page/summary/Niceto_Club')) {
        return jsonResponse({
          type: 'standard',
          title: 'Niceto Club',
          extract: 'Niceto Club es una reconocida sala de conciertos y club nocturno del barrio de Palermo en Buenos Aires.',
          content_urls: { desktop: { page: 'https://es.wikipedia.org/wiki/Niceto_Club' } },
        })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const result = await tool.execute(
      { subject: 'Niceto Club', kind: 'venue', websiteUrl: 'https://nicetoclub.com/' },
      context
    )

    expect(result.success).toBe(true)
    expect(result.background?.untrustedBackgroundOnly).toBe(true)
    expect(result.background?.snippets).toHaveLength(2)
    expect(result.background?.snippets[0]).toMatchObject({
      sourceDomain: 'nicetoclub.com',
      sourceTitle: 'Niceto Club',
    })
    expect(result.background?.snippets[1]).toMatchObject({
      sourceDomain: 'es.wikipedia.org',
      sourceTitle: 'Niceto Club',
    })
  })

  it('falls back from es.wikipedia to en.wikipedia for an artist and skips disambiguation pages', async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input)
      if (url.includes('es.wikipedia.org/w/api.php')) {
        return jsonResponse({ query: { search: [{ title: 'Juana Molina (desambiguación)' }] } })
      }
      if (url.includes('es.wikipedia.org/api/rest_v1/page/summary/')) {
        return jsonResponse({ type: 'disambiguation', title: 'Juana Molina', extract: 'Puede referirse a...' })
      }
      if (url.includes('en.wikipedia.org/w/api.php')) {
        return jsonResponse({ query: { search: [{ title: 'Juana Molina' }] } })
      }
      if (url.includes('en.wikipedia.org/api/rest_v1/page/summary/Juana_Molina')) {
        return jsonResponse({
          type: 'standard',
          title: 'Juana Molina',
          extract: 'Juana Molina is an Argentine singer-songwriter known for folktronica and experimental indie music.',
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Juana_Molina' } },
        })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const result = await tool.execute({ subject: 'Juana Molina', kind: 'artist' }, context)

    expect(result.success).toBe(true)
    expect(result.background?.snippets).toEqual([
      expect.objectContaining({
        sourceDomain: 'en.wikipedia.org',
        sourceTitle: 'Juana Molina',
        excerpt: expect.stringContaining('folktronica'),
      }),
    ])
  })

  it('falls back to DuckDuckGo Lite when Wikipedia has no matches and unwraps safe HTTPS URLs', async () => {
    const tool = createLookupBackgroundTool(async (input) => {
      const url = String(input)
      if (url.includes('wikipedia.org')) return jsonResponse({ query: { search: [] } })
      if (url === 'https://html.duckduckgo.com/html/') {
        return htmlResponse(`
          <div class="result">
            <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Findiehoy.com%2Fbanda-local">Banda Local en Indie Hoy</a>
            <a class="result__snippet">Trío porteño de jazz rock y psicodelia formado en Villa Crespo con shows íntimos.</a>
          </div>
        `)
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const result = await tool.execute({ subject: 'Banda Local', kind: 'artist', locale: 'es' }, context)

    expect(result.success).toBe(true)
    expect(result.background?.snippets).toEqual([
      {
        sourceTitle: 'Banda Local en Indie Hoy',
        sourceDomain: 'indiehoy.com',
        sourceUrl: 'https://indiehoy.com/banda-local',
        excerpt: 'Trío porteño de jazz rock y psicodelia formado en Villa Crespo con shows íntimos.',
      },
    ])
  })

  it('returns no_background_found cleanly when every source fails or is empty', async () => {
    const tool = createLookupBackgroundTool(async () => new Response('rate limited', { status: 429 }))
    const result = await tool.execute({ subject: 'Unknown Indie Trio', kind: 'artist' }, context)
    expect(result).toMatchObject({ success: false, error: 'no_background_found' })
  })

  it('rejects immediately when already aborted', async () => {
    let calls = 0
    const tool = createLookupBackgroundTool(async () => {
      calls++
      return jsonResponse({})
    })
    const controller = new AbortController()
    controller.abort()
    await expect(
      tool.execute({ subject: 'Niceto Club', kind: 'venue' }, { ...context, abortSignal: controller.signal })
    ).rejects.toThrow()
    expect(calls).toBe(0)
  })
})
