import { json, type RequestHandler } from '@sveltejs/kit'
import {
  RATE_LIMIT_RETRY_SECONDS,
  checkApiRateLimit,
} from '#features/auth/api/rate-limit.server.ts'
import { submitEventIssueReport } from '#features/events/api/report-issue.server.ts'
import { requireD1 } from '#shared/lib/db/d1-binding.server.ts'
import { isReadOnly } from '#shared/lib/db/read-only.ts'
import {
  feedbackAlertConfig,
  type FeedbackMailer,
} from '#shared/lib/feedback/alert.server.ts'

export const POST: RequestHandler = async (event) => {
  const ip =
    event.getClientAddress() ||
    event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    event.request.headers.get('x-real-ip') ||
    'unknown'

  let limit: Awaited<ReturnType<typeof checkApiRateLimit>>
  try {
    limit = await checkApiRateLimit(ip)
  } catch {
    return json(
      { error: 'Unable to submit reports right now. Please try again.' },
      {
        status: 503,
        headers: { 'Retry-After': String(RATE_LIMIT_RETRY_SECONDS) },
      }
    )
  }
  if (!limit.success) {
    return json({ error: 'Please wait before sending another report.' }, { status: 429 })
  }

  const platformEnv = (
    event.platform as { env?: { EMAIL?: FeedbackMailer; DB_READ_ONLY?: string } } | undefined
  )?.env
  if (isReadOnly(platformEnv)) {
    return json(
      { error: 'Issue reports are temporarily paused for maintenance.' },
      { status: 503 }
    )
  }

  let body: unknown
  try {
    body = await event.request.json()
  } catch {
    return json({ error: 'Report body must be valid JSON.' }, { status: 400 })
  }

  const eventId = event.params.id?.trim() ?? ''
  if (!eventId) {
    return json({ error: 'Event ID is required.' }, { status: 400 })
  }

  const outcome = await submitEventIssueReport(requireD1(), eventId, body, {
    ip,
    alertConfig: feedbackAlertConfig(platformEnv),
  })

  return json(outcome.body, { status: outcome.status })
}
