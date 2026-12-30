# BA Eventos analytics

BA Eventos uses PostHog for a small, privacy-conscious product funnel. PostHog is enabled only on `baeventos.com` and `www.baeventos.com`.
PostHog is proxied through `/_m` on `baeventos.com`, keeps referring domains while scrubbing full referrer URLs to origin-only, and excludes admin browsers (`ba_events.analytics.internal`), `navigator.webdriver`, Do Not Track, and Global Privacy Control. Session replay runs by default with all form inputs and passwords masked (`maskAllInputs: true`, `maskInputOptions.password: true`), with no consent banner.

## What is collected

| Event | Properties | Why |
| --- | --- | --- |
| `$pageview` | PostHog standard page properties | Initial views and pathname changes on production; query-only and hash-only changes do not trigger another PostHog view |
| `chat:message_sent` | `message_length`, `has_history`, `locale` | Chat demand |
| `chat:response_received` | `duration_ms`, `events_returned`, `response_id`, `response_kind`, `locale` | Completed replies and speed |
| `chat:feedback_shown` | `response_id`, `response_kind`, `events_returned`, `locale` | Completed replies with a visible feedback offer |
| `chat:helpfulness_rated` | `response_id`, `response_kind`, `events_returned`, `rating`, `previous_rating`, `locale` | Explicit helpful/not-helpful feedback |
| `chat:event_clicked` | `event_id`, `position`, `source`, optional `response_id`, `locale` | Recommendation engagement |
| `event:link_clicked` | `link_type` (`ticket` \| `rsvp` \| `register` \| `source` \| `maps` \| `venue_instagram` \| `venue_website`), optional `event_id`, `venue_slug`, `surface` (`event_detail` \| `home` \| `discovery` \| `venue_page`), `response_id`, `locale` | Any outbound action: primary ticket/source CTA, direct source link on an Agenda Card, Maps button, or venue social/website link |
| `event:shared` | `event_id`, `method` (`web_share` \| `clipboard`), `surface`, `locale` | Completed event share or link copy (never fired on cancellation or failure) |
| `event:agenda_clicked` | `event_id`, `surface: event_detail`, `link_kind: barrio \| city`, `locale` | Activation of the standalone detail’s agenda link; `event_id` identifies the detail the visitor left |
| `agenda:card_clicked` | `event_id`, `surface: home \| discovery \| event_detail`, `link_kind: event_detail`, `locale` | Opening an event detail page from an Agenda Card or related-event card; `event_id` identifies the listing the card links to even for grouped cards |
| `event:saved` / `event:unsaved` | `event_id`, `source`, optional `response_id`, `locale` | Saved-event value |
| `newsletter:signup_submitted` | `signup_path`, optional `signup_barrio`, `locale` | Non-honeypot weekly newsletter signup form submission (no email or PII sent) |
| `newsletter:confirmed` | `locale` | Completed double opt-in newsletter confirmation on `/newsletter/confirm` |
| `chat:error` | `error_type`, `locale` | Customer-visible chat failures |
| `feedback:submitted` | `locale` | Feedback volume |
| `mcp:signpost_clicked` | `source`, `locale` | Homepage MCP interest |
| `mcp:endpoint_copied` | `locale` | MCP setup intent |

Authenticated people are identified with their application user ID, locale, and admin status. Email stays in D1 and is not sent in PostHog identity or named-event properties.

PostHog also collects autocaptured interaction metadata, page-leave and scroll-depth data, heatmap positions, and session replays. Automatic interactions explicitly mask element text and attributes (`mask_all_text=true`, `mask_all_element_attributes=true`), and copied-text capture is disabled. Named outcome events remain available. The owner-approved session replay policy keeps replay on by default with no consent banner and masks all form inputs and passwords (`maskAllInputs: true`, `maskInputOptions: { password: true }`, `maskTextSelector: ''`, `maskAllElementAttributes: false`). Visible page content (including submitted chat text rendered on the page) remains visible in recordings, while form controls and password fields stay masked. See [PostHog's replay privacy controls](https://posthog.com/docs/session-replay/privacy). Project settings still control which sessions record. Previously masked recordings cannot recover content that was never sent. PostHog omits page titles and strips automatically captured URL fragments. Known auth/search query names are masked with the SDK’s `mask_personal_data_properties` and `custom_personal_data_properties`; referring domains are kept while full referrer URLs are scrubbed to origin-only in `before_send` and the `/_m` reverse proxy strips incoming HTTP `Referer` headers. This list is explicit: newly introduced query fields need privacy review. Separately supplied custom fields, replay/network URL coverage and historical data remain separate surfaces; verify deployed payloads before claiming complete telemetry redaction.

Replay network performance capture removes query strings, fragments and embedded username/password values from document-navigation and request URLs, preserving host/path, status and timings. Header and body capture are explicitly disabled. This uses the existing SDK's `maskCapturedNetworkRequestFn`; it does not modify requests, page text, inputs or unmasked DOM link attributes. Ordinary event URL masking remains separate, and historical recordings retain their original content. See [network recording](https://posthog.com/docs/session-replay/network-recording).

## What is deliberately not collected

- Chat text, search text, feedback text, error messages, or input values in named product-event properties. Session replays mask all form inputs and passwords, though visible page text (including rendered chat replies) can still appear in recordings.
- PostHog surveys
- Localhost and preview traffic
- Server-side agent, tool, fallback, or execution-trace telemetry

Feedback text is stored separately in the first-party `product_feedback` table when a person explicitly submits the form. It is not sent to PostHog.

## Response helpfulness

Completed web replies offer “Was this helpful?” / “¿Te sirvió esta respuesta?”
with two optional choices. Streaming, stopped, failed, and not-yet-persisted
replies cannot be rated. The control records its first viewport exposure and
explicit votes separately. Selecting the current choice does nothing; changing
it records the new and previous choice. Up to 200 selections/exposures are kept
in the current browser tab's session storage, surviving reloads. Restricted
storage falls back to the current component state. This is best-effort product
analytics, not durable first-party feedback submission or a cross-device ballot.

Use the opaque canonical `response_id` to join votes with completed responses
and their card clicks, saves and external-link actions in PostHog. Custom events
include actions in event details opened from that reply. Attribution is scoped
to the selected event in browser navigation state and never enters link URLs;
unrelated details clear it. Direct links/new tabs may lack that browser context.
Custom events
honor Do Not Track and Global Privacy Control. Ratings contain no prose, free-text
feedback, source content or credentials. Telegram and
external MCP clients do not currently collect this web feedback.

For each reporting cohort, exclude admins and use unique response IDs, never raw
event counts. Use the **latest** vote per response (ordered by event timestamp)
so corrections replace earlier votes. Report these measures separately, with
their numerator, denominator, sample size, date range and English/Spanish split:

- Helpfulness: latest helpful votes / all rated responses.
- Rating coverage: rated responses / responses with a visible feedback offer.
- Offer coverage: responses with a visible feedback offer / completed responses.
- Click, save and external-action rates: responses with the action / completed
  responses. For a satisfaction comparison, also show the same actions within
  rated replies, split by latest vote, rather than assuming unrated replies agree.

Deduplicate even when session storage is unavailable, an old entry was evicted,
or someone returns in another session. Keep unrated replies unknown, not positive
or negative. A ticket/RSVP link click measures intent; purchases/attendance are
unobserved and must not be labeled conversion. No production satisfaction rates
are established until this change is released and real users provide ratings.

## Feedback alerts

Every successfully saved feedback submission can send an immediate email through Cloudflare Email Sending. The `baeventos` Worker's `send_email` binding `EMAIL` (in `wrangler.jsonc`) sends from `BA Eventos <alerts@baeventos.com>`, so `baeventos.com` must be onboarded to Email Sending. Set the recipient as a Worker secret:

| Variable | Purpose |
| --- | --- |
| `FEEDBACK_ALERT_TO` | Alert recipient, for example `hanif@hanifcarroll.com` |

Without `FEEDBACK_ALERT_TO` or the binding, no alert is sent.

If delivery fails, the feedback remains saved and the person sees a successful submission. The alert includes the submitted feedback and is sent only to the configured recipient; it is never sent to PostHog.

## Reporting

Use PostHog directly for detailed product behavior and acquisition reporting, alongside Cloudflare Web Analytics for cookieless edge baselines. Do not build a second analytics dashboard.

Use explicit UTC bounds for receipts timestamped in UTC, for example
`timestamp >= toDateTime('2026-10-14 23:28:40', 'UTC')`. BA's PostHog project
uses Buenos Aires time; an unqualified `toDateTime` interprets that string in
the project timezone. Exclude marked engineering visits and their known session
IDs from customer reporting, including subsequent pages that lose the URL marker.

The core funnel is:

1. `chat:message_sent`
2. `chat:event_clicked`
3. `event:saved` or `event:link_clicked`

For the event-to-agenda funnel in PostHog, use an event-detail `$pageview`, `event:agenda_clicked`, an agenda `$pageview`, `agenda:card_clicked` (`link_kind = 'event_detail'`), and another event-detail `$pageview`, ordered within an existing session. The two click IDs refer to different steps, not a join key between them. Break down the exit from detail by `barrio` vs. `city`, and the card action by `home` vs. `discovery`. Direct source links on Agenda Cards emit `event:link_clicked` with `link_type = 'source'` and `surface = 'home' | 'discovery'`; count them separately from detail opens and alongside outbound clicks by `link_type` and `surface`. The new actions are PostHog-only and add no destination path, Barrio name, referrer, source URL, title, or chat attribution. They measure browser click handlers, not successful arrivals. JavaScript-disabled, opted-out, and blocked SDK traffic is unobserved, as are actions from the browser context menu and non-primary mouse clicks. Homepage header flyers, other barrio links, and chat cards are not Agenda Card actions.

The MCP funnel is:

1. `mcp:signpost_clicked`
2. `/mcp` `$pageview`
3. `mcp:endpoint_copied`
4. Cloudflare Worker `mcp_tool_call`, split by `audience: dogfood | external`

Internal Codex and live smoke-test clients send `X-BA-Eventos-Source: dogfood`. The custom `mcp_tool_call` record contains only the resulting audience label, tool name, success status, and duration. Cloudflare's separate request metadata and the shared search service retain their existing operational fields.

Filter admin users from public-product reporting. Treat historical data as mixed with older local and broader tracking until the new production-only setup has accumulated enough data.
