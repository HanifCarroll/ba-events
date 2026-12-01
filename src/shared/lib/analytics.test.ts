import { afterEach, describe, expect, it, vi } from 'vitest'
import { isGoogleAnalyticsOutcome, track, trackAgendaCardClick, trackEventAgendaClick } from './analytics.ts'

const { capture, gtag } = vi.hoisted(() => ({ capture: vi.fn(), gtag: vi.fn() }))
vi.mock('$app/env', () => ({ browser: true }))
vi.mock('#paraglide/runtime.js', () => ({ getLocale: () => 'es' }))
vi.mock('posthog-js', () => ({ default: { capture } }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function browserAt(hostname = 'baeventos.com', privacy = {}) {
  vi.stubGlobal('window', { location: { hostname }, gtag })
  vi.stubGlobal('navigator', privacy)
}

describe('isGoogleAnalyticsOutcome', () => {
  it('limits GA4 to meaningful product outcomes', () => {
    expect(isGoogleAnalyticsOutcome('chat:response_received')).toBe(true)
    expect(isGoogleAnalyticsOutcome('event:saved')).toBe(true)
    expect(isGoogleAnalyticsOutcome('chat:message_sent')).toBe(false)
    expect(isGoogleAnalyticsOutcome('chat:error')).toBe(false)
    expect(isGoogleAnalyticsOutcome('chat:helpfulness_rated')).toBe(false)
    expect(isGoogleAnalyticsOutcome('chat:feedback_shown')).toBe(false)
    expect(isGoogleAnalyticsOutcome('event:link_clicked')).toBe(true)
    expect(isGoogleAnalyticsOutcome('event:agenda_clicked')).toBe(false)
    expect(isGoogleAnalyticsOutcome('agenda:card_clicked')).toBe(false)
  })
})

describe('agenda actions', () => {
  it('reports only the existing ID, surface, link kind, and locale to PostHog', async () => {
    browserAt()
    trackEventAgendaClick('finished', 'barrio')
    trackAgendaCardClick('another', 'discovery', 'event_detail')
    trackAgendaCardClick('another', 'home', 'source')
    trackEventAgendaClick('unlocated', 'city')
    await vi.waitFor(() => expect(capture.mock.calls).toEqual([
      ['event:agenda_clicked', { event_id: 'finished', surface: 'event_detail', link_kind: 'barrio', locale: 'es' }],
      ['agenda:card_clicked', { event_id: 'another', surface: 'discovery', link_kind: 'event_detail', locale: 'es' }],
      ['agenda:card_clicked', { event_id: 'another', surface: 'home', link_kind: 'source', locale: 'es' }],
      ['event:agenda_clicked', { event_id: 'unlocated', surface: 'event_detail', link_kind: 'city', locale: 'es' }],
    ]))
    expect(gtag).not.toHaveBeenCalled()
  })

  it('keeps the existing detail action and optional chat response ID intact', async () => {
    browserAt()
    track('event:link_clicked', { event_id: 'fixture', link_type: 'ticket', response_id: 'opaque-response' })
    await vi.waitFor(() => expect(capture).toHaveBeenCalledExactlyOnceWith('event:link_clicked', {
      event_id: 'fixture', link_type: 'ticket', response_id: 'opaque-response', locale: 'es',
    }))
    expect(gtag).toHaveBeenCalledExactlyOnceWith('event', 'event_link_clicked', { locale: 'es', transport_type: 'beacon' })
  })

  it.each([
    { hostname: 'preview.example.test', privacy: {} },
    { hostname: 'baeventos.com', privacy: { doNotTrack: '1' } },
    { hostname: 'www.baeventos.com', privacy: { globalPrivacyControl: true } },
  ])('does not collect when restricted at $hostname with $privacy', async ({ hostname, privacy }) => {
    browserAt(hostname, privacy)
    trackEventAgendaClick('example', 'city')
    trackAgendaCardClick('example', 'discovery', 'event_detail')
    await Promise.resolve()
    expect(capture).not.toHaveBeenCalled()
    expect(gtag).not.toHaveBeenCalled()
  })
})
