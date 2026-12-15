# Business Brief: BA Eventos (`baeventos.com`)

- **Product / Brand:** BA Eventos (not affiliated with `baeventos.com.ar`, a private/corporate event production vendor in San Fernando)
- **Canonical Domain:** `https://baeventos.com` (also holds redirecting/legacy hostnames `www.baeventos.com`, `baeventos.app`, `www.baeventos.app`, `salidasba.com`, `www.salidasba.com`)
- **Languages & Locales:** Bilingual `es-AR` (Spanish primary) and `en` (English)
- **Geographic Scope:** City of Buenos Aires (CABA) only — all 48 official barrios
- **Site Type:** Programmatic, Directory & Aggregator App
- **Maintainer:** Hanif Carroll (`hanifcarroll.com`), solo developer living in Buenos Aires; MIT-licensed repository (`HanifCarroll/ba-events`)

---

## 1. Core Offers & Product Use Cases

- **Daily cultural agenda (`/`, `/agenda/*`, `/en/*`):** Curated upcoming independent culture events across CABA with confirmed dates, start/door times, venue address, barrio, admission terms (`Gratis`, `A la gorra`, advance/regular ARS price), and direct source/ticket links.
- **Neighborhood & venue discovery (`/agenda/barrios`, `/agenda/barrio/<slug>`, `/en/neighborhoods`, `/en/<barrio>`, `/lugares/<slug>`):** Live local agendas across 48 CABA barrios (with nearby-barrio fallbacks on sparse barrios) and 248+ active cultural venue pages.
- **Individual event listings (`/events/<id>`):** Shareable SSR event pages with formatted descriptions, bilingual summaries, venue details, background enrichment (film/play/artist context where confirmed), related events, and 1-tap visitor issue reporting.
- **Bilingual conversational Event Chat (`/chat`, `/chat/<id>` & Telegram `@BAEventosBot`):** Free, no-account natural-language search by date, barrio, budget, and vibe, plus pinned-event Q&A and background lookup.
- **Public read-only MCP connector (`/mcp`):** Connects Claude or ChatGPT directly to BA Eventos' live catalog without an account.

## 2. Target Audiences & Plain-English Search Behavior

| Audience Segment | Primary Locale | How They Search (Plain Language) | Insider Jargon to Avoid / Explain |
| :--- | :--- | :--- | :--- |
| **Porteños & local residents** | `es-AR` | `qué hacer hoy en buenos aires`, `agenda cultural buenos aires`, `eventos gratis hoy`, `qué hacer en palermo`, `recitales hoy`, `teatro independiente`, `ferias este fin de semana`, `[sala] agenda` | Internal catalog terms (`intake`, `watchlist`, `scope`, `source observation`); explain `a la gorra` vs `gratis` explicitly |
| **Argentine & Spanish-speaking visitors** | `es-AR` / `es` | `qué hacer en buenos aires este fin de semana`, `qué hacer en san telmo`, `museos gratis buenos aires`, `tango en vivo` | Neighborhood nicknames without barrio names when targeting search |
| **English-speaking travelers, expats & digital nomads** | `en` | `things to do in buenos aires today/this weekend`, `free things to do in buenos aires`, `buenos aires live music`, `jazz clubs buenos aires`, `buenos aires markets`, `things to do in palermo/san telmo` | `peña`, `a la gorra`, `teatro off`, `salas chicas` (translate to plain English: pay-what-you-can, independent theater, intimate/small venues) |
| **AI assistant users & developers** | `es` & `en` | Prompts asking ChatGPT, Claude, or Perplexity for tonight's live shows, free events, or an API/MCP for Buenos Aires events | Technical Worker/D1/Vectorize architecture details |

## 3. Verified Differentiators & Proof Points

- **Instagram-first supply coverage:** Daily AI-assisted intake monitors **856+ enabled Instagram accounts** (out of 1,900+ cataloged CABA venues, organizers, and curators) plus daily imports from Turismo Buenos Aires, Luma, and Meetup — capturing indie/small-room flyers that never reach ticketing marketplaces or tourist blogs.
- **Live catalog footprint (2026-12-15 snapshot):** **1,294 indexable URLs** in `/sitemap.xml`, including **973 upcoming event listings**, **248 active venue pages**, **48 official CABA barrio pages**, **12 Spanish time/topic agendas**, and **9 English discovery pages**.
- **Verified facts & freshness pipeline:** Two-tier liveness verification checks imminent shows (48h window) for cancellations or postponements, keeps door time (`Puerta`) separate from start time, and separates `Gratis` (no charge) from `A la gorra` (pay what you can).
- **Zero friction & independent transparency:** Completely free, no account required to browse or use Event Chat, every listing links back to the original Instagram post or official ticket page, and source code is open under MIT on GitHub.
- **Explicit non-government identity:** Built independently by software engineer Hanif Carroll in Buenos Aires (important to state clearly so AI engines do not conflate `baeventos.com` with `buenosaires.gob.ar`).

## 4. Explicit Exclusions (What We Do NOT Attract or List)

- **Mainstream commercial stadium/arena concerts & big-promoter festivals:** Movistar Arena, Estadio River Plate, Vélez, Hipódromo, Gran Rex, Broadway/Corrientes commercial mega-musicals, and stadium tours.
- **Commercial cinema chains:** Multiplex movie listings (only independent cinema, cineclubs, cultural-center screenings, and retrospectives are in scope).
- **Dedicated tango/milonga-only calendars:** Pure milongas and tango academies are excluded per editorial scope (tango live music in mixed cultural venues stays; `/agenda/tango` explicitly links users to `hoy-milonga.com` for milongas).
- **Nightlife clubbing / boliches / bar crawls & ticket reselling:** Commercial nightclubs, Passline party promoters, and ticket sales/checkout queries.
- **Corporate & social event-hall rentals:** `salón de eventos buenos aires`, wedding/corporate AV production (`baeventos.com.ar`).
- **Outside CABA:** Greater Buenos Aires (Provincia) or other Argentine cities (Mar del Plata, Córdoba, Mendoza, Bariloche).

## 5. Baseline Inventory & Current Performance

### Traffic, Search Console & Authority (`stats` + GSC as of 2026-12-15)

- **Google Search Console (`sc-domain:baeventos.com`):**
  - 59-day totals (`2026-10-16` to `2026-12-13`): **247 clicks**, **11,431 impressions**.
  - 30-day totals (`2026-11-15` to `2026-12-14`): **244 clicks**, **11,356 impressions** — accelerating steeply in the last 7 days (**135 clicks**, **7,094 impressions**, up +193% clicks and +228% impressions week-over-week after Nov 28 discovery pages and Dec 10 SSR/robots fixes).
  - Top organic drivers (30d): `/agenda/barrio/*` (**45** pages, **98** clicks, **3,060** impressions — e.g. Palermo, Belgrano, Parque Chacabuco, Parque Avellaneda, San Telmo), `/events/*` (**165+** pages, **96** clicks, **1,453** impressions), `/agenda/*` (**13** pages, **18** clicks, **754** impressions), `/lugares/*` (**13** pages, **21** clicks, **488** impressions — ranking pos 6–10 when indexed!), `/en/*` (**9** pages, **5** clicks, **546** impressions — weak positions **12.6–39.2**).
  - Geography: Argentina accounts for **92% of clicks** (`225/244`) and **91% of impressions** (`10,330/11,356`); US/UK/LatAm account for small early volume.
  - Sitemap in GSC: `/sitemap.xml` last downloaded `2026-12-15T08:20Z` with `0` errors (`1,106` submitted reported at last API rollup; `1,294` live today; `indexed` field shows `0` lag in API despite `250+` pages getting impressions).
- **PostHog & Cloudflare Web Analytics (`stats`):**
  - PostHog (31d, bot-filtered): **931 visitors**, **1,523 pageviews**, **114 conversions** (`event:link_clicked` outbound ticket/source taps; **60** in the last 7 days).
  - Cloudflare Web Analytics (27d): **2,650 visits**, **3,950 pageviews**.
- **DataForSEO Authority & Rank (`2026-12-13` / `2026-12-15`):**
  - Domain Rank: **7** (very low authority vs. competitors at 273–441).
  - Backlinks: **257** raw / **248** raw referring domains, but only **8 clean referring domains** (`backlinks_spam_score <= 30`: `hanifcarroll.com` + minor scrapers/directories).
  - Tracked keywords in `stats`: all **5** broad Spanish head terms (`eventos buenos aires`, `que hacer en buenos aires hoy`, `agenda cultural buenos aires`, `recitales buenos aires`, `ferias buenos aires`) rank **outside the top 50** (`position: None`).
- **AI Search Visibility (`2026-12-12` benchmark + `2026-12-15` live Google grounded check):**
  - ChatGPT (`gpt-6.2-sol`): **1/15** non-brand citations (`/`), **6/15** read-not-cited (`/agenda/teatro`, `/agenda/poesia`, `/agenda/tango`, `/agenda/esta-semana`, `/agenda/gratis`, `/lugares/niceto-club`).
  - Claude (`claude-sonnet-5-5`): **1/15** non-brand citations (`/agenda/esta-semana`).
  - Google Grounded Search (`2026-12-15`): Cited `baeventos.com` on English free/small-venue live music query, though mislabeled BA Eventos alongside the official city tourism agenda.

### Technical, Crawler, Canonical & `noindex` Baseline

- **Intentional `noindex, nofollow` routes:** `/chat`, `/chat/:id`, `/login`, `/auth/callback`, `/saved`, `/profile` (authenticated routes also `302` to `/login`).
- **Intentional `301` redirects:** `/en/today` → `/en/things-to-do-today`, `/register` → `/login`, `https://www.baeventos.com/*` → `https://baeventos.com/*`.
- **Intentional `410 Gone` rules:** Legacy Blogger URL families (`/YYYY/MM/*.html`, `/search/label/*`, `/feeds/*`, `/p/*.html`).
- **Cloudflare settings:** `browser_check: on`, `security_level: medium`, `always_use_https: off`, `brotli: on`, `http3: on`; Bot Fight Mode inline challenge script intentionally active (causes Lighthouse Best Practices `92`).
- **Critical technical regressions found in Phase 6 (details in `docs/seo/audit-report.md`):**
  1. `PerplexityBot`, `ClaudeBot`, and `GPTBot` receive **HTTP 403** from Cloudflare (`OAI-SearchBot`, `ChatGPT-User`, `Googlebot`, and `Bingbot` receive `200`).
  2. `http://baeventos.com/`, `https://baeventos.app/`, `https://www.baeventos.app/`, and `https://salidasba.com/` currently return **HTTP 200** instead of `301` to `https://baeventos.com/` after the Effect UI migration.
  3. All **248** `/lugares/<slug>` pages have **zero links from any top-level hub** (`/lugares` returns 404), and **11/48** quiet barrios are omitted from SSR HTML on `/agenda/barrios`.
  4. Mobile Lighthouse LCP jumps to **4.4–4.8 s** on inner pages (`Perf 82–85`) vs **1.18 s** on `/` (`Perf 100`).

---

## Gate 1 Confirmation Questions for Hanif

1. **Bilingual priority:** Should primary optimization focus ~80% on `es-AR` (where 92% of GSC traffic sits and barrio/venue pages already rank #3–#10) while expanding targeted `en` topic hubs (`live music`, `jazz`, `markets`, `theater`, `exhibitions`) for tourists/expats?
2. **AI crawler access:** `PerplexityBot` and `ClaudeBot` currently get blocked with HTTP `403` at Cloudflare. Do you want to allow AI search/retrieval crawlers (`PerplexityBot`, `Claude-SearchBot`/`ClaudeBot`) while continuing to block or allow training crawlers (`GPTBot`)?
3. **Past & paused listings:** Should expired `/events/<id>` pages switch to `noindex` (or `EventScheduled` → `EventMovedOnline`/`past` marker + `noindex` after N days), and should paused `/lugares/<slug>` venues stay `200` (with past highlights + nearby venues) instead of flipping to `404` whenever a venue has a temporary 0-event gap?
4. **Content Capsule editorial guides:** Are you open to adding a small set of evergreen bilingual guides (e.g., independent theater guide, small live-music venues guide, free cultural centers guide) once Gate 2 approves the URLs and Gate 3 gathers your first-hand Buenos Aires notes?
