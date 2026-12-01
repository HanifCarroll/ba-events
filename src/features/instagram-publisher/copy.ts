/** Every word the posts and the Slack messages use, built from copy.md (committed next to this file). */
import { MONTHS_EN, WEEKDAYS_EN, baLocal, dateRange, englishDates, hhmm, longDate, weekdayDay } from './format.ts'
import { FORMATS, type FormatKey, type RunWindow } from './formats.ts'
import type { PostEvent } from './select.ts'
import { threadsPreview, threadsPreviousRevision, type ThreadsPreview } from './threads-copy.ts'

/** The carousels' closing slide. The body names what the post is saved for. */
export const CLOSING = {
  headline: '¿A cuál vas?',
  body: { finde: 'Contanos en los comentarios y guardá el post para el finde.', gratis: 'Contanos en los comentarios y guardá el post para la semana.' },
  lead: 'Usá la agenda gratis y sin registrarte:',
  button: 'baeventos.com',
  footer: 'Link en la bio',
} as const

export const REEL_CLOSING = { headline: 'Encontrá más planes', button: 'baeventos.com', footer: 'Link en la bio' } as const

export const HOY_CLOSING = {
  headline: 'Más planes para hoy',
  body: 'Buscá por día, barrio o presupuesto en baeventos.com. Gratis y sin registrarte.',
  footer: 'baeventos.com',
} as const

/** The site's address, on the right of a Hoy event frame's footer. */
export const SITE = 'baeventos.com'

/** A cover's words. Gratis has two headline lines, the first set much larger. The Reel's cover has no footer. */
export interface Cover { kicker: string; headline: [string, string] | [string]; footer: string | null }

export function cover(format: FormatKey, window: RunWindow, count: number): Cover {
  const range = dateRange(window.from, window.to)
  switch (format) {
    case 'hoy': return { kicker: `Hoy · ${longDate(window.from)}`, headline: [`${count} planes para esta noche`], footer: SITE }
    case 'finde': return { kicker: range, headline: [`${count} planes independientes para este finde`], footer: 'Deslizá →' }
    case 'gratis': return { kicker: range, headline: ['Gratis', `${count} planes esta semana`], footer: 'Deslizá →' }
    case 'reel': return { kicker: range, headline: [`${count} planes para este finde en Buenos Aires`], footer: null }
  }
}

/** The card kicker: "Hoy · 21:00" in a story, "Viernes 20 · 21:00" in a carousel or the Reel. CSS sets it in caps. */
export const cardKicker = (format: FormatKey, event: PostEvent) => `${format === 'hoy' ? 'Hoy' : weekdayDay(event.date)} · ${event.time}`

/** The card footer's tag text: "@handle", or "Vía @handle" when the handle isn't the venue's own account. */
export const footerHandle = (event: Pick<PostEvent, 'handle' | 'via'>) => event.handle ? `${event.via ? 'Vía ' : ''}@${event.handle}` : ''

export function eventLine(format: FormatKey, event: PostEvent): string {
  const where = `${event.handle && !event.via ? `@${event.handle}` : event.venue}, ${event.barrio}.`
  const price = format !== 'gratis' && event.price ? ` ${event.price}.` : ''
  const via = event.handle && event.via ? ` Vía @${event.handle}.` : ''
  return `${weekdayDay(event.date)}, ${event.time}. ${event.title} en ${where}${price}${via}`
}

/** The post caption, or null for a story (stories have no caption). A Reel's is Este finde's, plus its track's credit line. */
export function caption(format: FormatKey, window: RunWindow, events: PostEvent[], credit: string | null = null): string | null {
  if (format === 'hoy') return null
  const free = format === 'gratis'
  const range = dateRange(window.from, window.to)
  return [
    `Qué hacer ${free ? 'gratis en Buenos Aires esta semana' : 'este finde en Buenos Aires'}: ${events.length} planes de cultura independiente, ${range}.`,
    ...events.map(event => eventLine(format, event)),
    `Guardá este post para ${free ? 'la semana' : 'el finde'} y mandáselo a quien te acompañe.`,
    'Más planes en baeventos.com (link en la bio).',
    ...(format === 'reel' && credit ? [credit] : []),
    `#BuenosAires #CulturaIndependiente ${free ? '#EntradaGratis' : '#AgendaCultural'}`,
  ].join('\n\n')
}

export type PreviewGate = 'auto' | 'approval' | 'review-hold'
export const previewGate = (auto: boolean, reviewed: boolean): PreviewGate => !auto ? 'approval' : reviewed ? 'auto' : 'review-hold'

type InstagramPreview = PreviewGate | 'closed' | 'already-previewed' | 'threads-only'
interface PreviewOptions {
  instagram: InstagramPreview
  threads?: ThreadsPreview
  previousThreads?: boolean
  track?: { title: string; artist: string }
  reviewWait?: string
}

function previewDates(format: FormatKey, window: RunWindow) {
  if (format === 'hoy') return 'today'
  const date = (day: string) => baLocal(`${day}T12:00:00Z`)
  const from = date(window.from), to = date(window.to)
  const month = (n: number) => MONTHS_EN[n]!.slice(0, 3)
  const end = (at: typeof to) => `${WEEKDAYS_EN[at.weekday]!.slice(0, 3)} ${at.day}`
  const first = `${end(from)}${from.month !== to.month ? ` ${month(from.month)}` : ''}`
  return `${first} to ${end(to)} ${month(to.month)}`
}

function previewClock(at: Date, today?: string) {
  const local = baLocal(at)
  return `${local.date === today ? '' : `${WEEKDAYS_EN[local.weekday]!.slice(0, 3)} `}${hhmm(local)}`
}

function previewInstruction(gate: PreviewGate, window: { publishAt: Date; cutoff: Date }, today?: string, subject = 'it') {
  return gate === 'auto' ? `${subject} goes out at ${previewClock(window.publishAt, today)} unless you react ❌.`
    : `react ✅ by ${previewClock(window.cutoff, today)} to publish ${subject}, or ❌ to skip ${subject}.`
}

export function slackPreview(format: FormatKey, window: RunWindow, captionText: string | null,
  { instagram, threads, previousThreads, track, reviewWait = 'The review is waiting for a fact check.' }: PreviewOptions): string {
  const today = format === 'hoy' ? window.from : undefined
  const dates = previewDates(format, window)
  const hasInstagram = instagram === 'auto' || instagram === 'approval' || instagram === 'review-hold'
  const lead = hasInstagram ? previewInstruction(instagram, window, today) : threads ? previewInstruction(threads.gate, threads, today) : ''
  let title = `📸 *${hasInstagram ? FORMATS[format].slackName : 'Threads post'} for ${dates}*: ${lead}`
  let split = ''
  if (hasInstagram && threads) {
    if (instagram !== 'auto' && threads.gate !== 'auto') {
      title += +threads.cutoff === +window.cutoff ? ' The same reaction applies to the Threads post.'
        : ` React by ${previewClock(threads.cutoff, today)} to publish the Threads post too.`
    } else if (instagram === 'auto' && threads.gate === 'auto' && +threads.publishAt === +window.publishAt) {
      title += ' The Threads post goes out with it.'
    } else {
      split = threads.gate === 'auto' ? `The Threads post goes out at ${previewClock(threads.publishAt, today)} unless you react ❌.`
        : `React ✅ by ${previewClock(threads.cutoff, today)} to publish the Threads post. ❌ skips both.`
    }
  }
  const review = instagram === 'review-hold' || threads?.gate === 'review-hold' ? reviewWait : ''
  const note = instagram === 'already-previewed' ? 'Use the earlier preview to approve Instagram.'
    : instagram === 'threads-only' ? 'Instagram is waiting for a correction.' : previousThreads ? threadsPreviousRevision : ''
  const prose = [title, review, [split, note].filter(Boolean).join(' ')].filter(Boolean).join('\n')
  return [prose, captionText, threads && threadsPreview(threads.text), track && `Music: "${track.title}" by ${track.artist}.`].filter(Boolean).join('\n\n')
}

export const delegatedReply = {
  approve: 'Aprobado por Hermes a pedido de Hanif.',
  skip: 'Descartado por Hermes a pedido de Hanif.',
} as const

export type SkipReason = { kind: 'rejected' } | { kind: 'delegated-skip' } | { kind: 'no-approval'; by: Date } | { kind: 'late'; by: Date } | { kind: 'too-few'; count: number }

export function skipText(reason: SkipReason): string {
  switch (reason.kind) {
    case 'rejected': return 'Skipped: you reacted ❌'
    case 'delegated-skip': return delegatedReply.skip
    case 'no-approval': return `Skipped: no ✅ by ${hhmm(baLocal(reason.by))}`
    case 'late': return `Skipped: not published by ${hhmm(baLocal(reason.by))}`
    case 'too-few': return `Skipped: only ${reason.count} events qualified`
  }
}

export const heldEventReason = { cancelled: 'was cancelled', over: 'has already happened', scope: 'is no longer marked in scope' } as const
export const heldText = (title: string, why: keyof typeof heldEventReason = 'cancelled') =>
  `Held: ${title} ${heldEventReason[why]}. Ask Hermes to regenerate it.`

/** Human-readable summary for the CLI dry run, not a Slack notification. */
export function tooFewText(format: FormatKey, window: RunWindow, count: number): string {
  return `Instagram draft: ${FORMATS[format].slackName} for ${englishDates(window.from, window.to)}. ${skipText({ kind: 'too-few', count })}`
}

export const postedText = (permalink: string) => `Posted: ${permalink}`
export const skippedMentionsText = (handles: string[]) => `Skipped Instagram mentions (no exact username match): ${Array.from(new Set(handles), handle => `@${handle}`).join(', ')}.`
