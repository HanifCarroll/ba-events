# Phase 6: Automated Technical, SSR, Schema, Crawler & Lighthouse Audit

- **Target:** `https://baeventos.com` (`HanifCarroll/ba-events` commit `95ba6a15`, Effect UI + Alchemy Workers)
- **Audited:** `2026-12-15` programmatically via `curl`/Python across 46 route checks, 8 crawler User-Agents, 5 hostnames, internal link reachability across all 1,294 `/sitemap.xml` URLs, and Lighthouse v13.8.0 (Mobile + Desktop) across 5 representative routes.

---

## Executive Summary

BA Eventos' core SSR content rendering, `/robots.txt` artwork exception, Blogger `410 Gone` rules, and homepage speed (`100` Mobile / `100` Desktop) are working well, driving rapid GSC impression growth (`7,094` impressions and `135` clicks in the last 7 days, up ~3× WoW).

However, the audit uncovered **five high-impact technical and structural blockers** (several introduced during the PR #214 Effect UI migration) plus **template/schema/metadata gaps** that suppress rankings, AI citations, and inner-page mobile Core Web Vitals:

1. **AI Search Crawlers Blocked (`403`):** Cloudflare blocks `PerplexityBot`, `ClaudeBot`, and `GPTBot` with HTTP `403` (`"Your request was blocked."`).
2. **Duplicate Host & HTTP Serving (`200` instead of `301`):** `http://baeventos.com/`, `https://baeventos.app/`, `https://www.baeventos.app/`, and `https://salidasba.com/` return `200 OK` full HTML instead of `301` redirecting to `https://baeventos.com/`.
3. **248 Orphaned Venue Pages (`/lugares/*`):** Zero top-level hubs link to `/lugares/<slug>`, `/lugares` returns `404`, and **11 of 48** quiet barrios lose their SSR `<a href>` links inside collapsed UI panels on `/agenda/barrios` and `/en/neighborhoods`.
4. **Inner-Page Mobile LCP Regression (`4.4–4.8 s`):** Mobile Lighthouse drops from `100` (`1.18 s`) on `/` to `82–85` (`4.45–4.75 s` LCP) on `/agenda/barrio/palermo`, `/en/free-events-this-week`, `/events/:id`, and `/que-es-ba-eventos` (plus `CLS 0.137` on desktop `/que-es-ba-eventos` and A11y `98` from missing `#main-content` skip-link target and `aria-label` text mismatch).
5. **Metadata, Schema & Lifecycle Gaps:** Missing `og:*`/`twitter:*`/JSON-LD on `/`, missing `Place` schema on `/lugares/*`, missing `BreadcrumbList`/`CollectionPage`/`FAQPage` on hubs, English-hardcoded meta descriptions on Spanish `/events/:id` pages, `>65`-char English barrio titles, `past` events emitting `EventScheduled` without `noindex`, and paused venues flipping to `404`.

---

## 1. Raw SSR HTML, Metadata & Heading Audit (by Template)

| Route / Template | HTTP | `lang` | Title (len) | Meta Desc (len) | Canonical | `hreflang` | OG / TW | JSON-LD | Headings | Robots | Key Findings |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `/` (`?lang=es`) | 200 | `es` | 47 chars | **71** (short) | `/` | **0** | **0 / 0** | **None** | 1 `H1`, clean `H2` | — | Missing OG, Twitter, JSON-LD (`WebSite`/`Organization`/`ItemList`), and thin 71-char meta description |
| `/?lang=en` | 200 | `en` | 48 chars | **75** (short) | `/` | **0** | **0 / 0** | **None** | 1 `H1`, clean `H2` | — | Shares URL with ES `/` (canonical `/`); needs clean link to `/en/this-week` & `Organization` schema |
| `/?f=gratis`, `/?f=musica&n=48` | 200 | `es` | 47 chars | 71 chars | `/` | 0 | 0 / 0 | None | 1 `H1` | — | Canonicalizes to `/` cleanly, **yet 5 `?f=`/`?n=` variants still surfaced in GSC impressions** |
| `/agenda/{hoy,fin-de-semana,esta-semana,gratis}` | 200 | `es` | 42–60 | 140–149 | Self | **2** | 7 / **0** | `ItemList` | 1 `H1`, clean | — | Missing `twitter:*`, `CollectionPage`, `BreadcrumbList`, and `FAQPage` (despite visible FAQs) |
| `/agenda/{8 topic slugs}` | 200 | `es` | 47–60 | 119–144 | Self | **0** | 7 / **0** | `ItemList` | 1 `H1`, clean | — | Missing `twitter:*`, `CollectionPage`, `BreadcrumbList`, `FAQPage`; no EN pairs yet. **Note:** `/agenda/poesia` intermittently returned fallback `<title>BA Eventos</title>` (10 chars) on one probe while body rendered, suggesting near-1500ms SSR head timeout risk |
| `/agenda/barrios` | 200 | `es` | 46 | 121 | Self | 2 | 6 / **0** | **None** | 1 `H1`, clean | — | Missing JSON-LD (`CollectionPage`/`ItemList`/`BreadcrumbList`), missing `twitter:*`, **omits 11 quiet barrio links from SSR HTML** inside closed `Collapsible` |
| `/agenda/barrio/{slug}` | 200 | `es` | 51–56 | 135–140 | Self | 2 (3 only) / **0** (45) | 7 / **0** | `ItemList` | 1 `H1`, clean | — | Missing `CollectionPage`, `BreadcrumbList`, `FAQPage`, `twitter:*` |
| `/en/{today,weekend,this-week,free}` | 200 | `en` | 47–**66** | 128–**154** | Self | 2 | 7 / **0** | `ItemList` | 1 `H1`, clean | — | `/en/free-events-this-week` title `66` chars (`>65`), desc `154` (`>150` target); `/en/this-week` desc `151` |
| `/en/neighborhoods` | 200 | `en` | **66** | 113 | Self | 2 | 6 / **0** | **None** | 1 `H1`, clean | — | Title `66` chars (`>65`), no JSON-LD, omits quiet barrio links from SSR |
| `/en/{palermo,recoleta,san-telmo}` | 200 | `en` | **70–72** | 144–146 | Self | 2 | 7 / **0** | `ItemList` | 1 `H1`, clean | — | All 3 titles exceed 65 chars (`70–72`); missing `CollectionPage`/`BreadcrumbList`/`FAQPage` |
| `/que-es-ba-eventos` & `/en/about` | 200 | `es`/`en` | 57 / 52 | **158 / 160** | Self | 2 | 6 / **0** | **None** | 1 `H1`, clean | — | Meta descriptions exceed 155-char max (`158`/`160`); missing `AboutPage` + `Organization` JSON-LD (causes AI engines to conflate BA Eventos with `buenosaires.gob.ar`) |
| `/lugares/{slug}` (`teatro-flores`) | 200 | `es` | 53 | 123 | Self | 0 | 7 / **0** | `ItemList` | 1 `H1`, clean | — | Missing `Place` / `MusicVenue` / `PerformingArtsTheater` schema (`geo`, `address`, `sameAs` IG/site), `BreadcrumbList`, `FAQPage`; flips to `404` when upcoming count = 0 |
| `/events/{id}` | 200 | `es` | 27 | **110 (in EN!)** | Self | 0 | 9 / 5 | `Event` | 1 `H1`, clean | — | **`event-detail-data.ts` calls `buildEventSummary(publicEvent)` without locale, emitting English meta descriptions & JSON-LD `description` on Spanish pages**; `past` events still emit `EventScheduled` and have no `noindex` |
| `/mcp` & `/privacy` | 200 | `es` | 58 / 35 | 104 / 136 | **None** | 0 | **0 / 0** | **None** | 1 `H1`, clean | — | Missing `<link rel="canonical">`, OG, Twitter, and `WebAPI`/`SoftwareApplication` schema on `/mcp` |
| `/events` (utility list) | 200 | `es` | **10** (`BA Eventos`) | **0** | **None** | 0 | **0 / 0** | **None** | 1 `H1` | **None** | Unlinked legacy route returning 200 with empty description, no canonical, and no `noindex` |
| `/chat`, `/login` | 200 | `es` | 41 / 27 | 0 | `/chat` / none | 0 | 0 / 0 | None | 1 `H1` | `noindex, nofollow` | Correctly noindexed (`/login` lacks canonical, minor) |
| `/saved`, `/profile` | **302** | — | — | — | — | — | — | — | — | — | Correctly `302` to `/login?redirect=...` when logged out |
| Missing `/events/*`, `/lugares/*`, `/agenda/*` | **404** | `es` | — | — | — | — | — | — | — | — | True HTTP `404` returned (`onNotFound` works) |

---

## 2. Crawler Access, `robots.txt`, Host Redirects & Sitemap Hygiene

### Crawler User-Agent Matrix (Tested Live on `/` and `/api/event-artwork/...`)

| Crawler / Client | `/` Status | `/api/event-artwork/...` Status | Diagnosis |
| :--- | :---: | :---: | :--- |
| `Googlebot` | `200` (H1 present) | `200` | Allowed |
| `Bingbot` | `200` (H1 present) | `200` | Allowed |
| `OAI-SearchBot` | `200` (H1 present) | `200` | Allowed |
| `ChatGPT-User` | `200` (H1 present) | `200` | Allowed |
| `curl/8.7.1` | `200` (H1 present) | `200` | Allowed |
| **`PerplexityBot`** | **`403` Blocked** | **`403` Blocked** | Cloudflare blocks (`server: cloudflare`, `"Your request was blocked."`) — breaks Perplexity AI search retrieval |
| **`ClaudeBot`** | **`403` Blocked** | **`403` Blocked** | Cloudflare blocks (`server: cloudflare`, `"Your request was blocked."`) |
| **`GPTBot`** | **`403` Blocked** | **`403` Blocked** | Cloudflare blocks training crawler (keep blocked only if Hanif chooses search-only AI policy in `robots.txt` + Cloudflare) |

### Host & Protocol Canonicalization Regression (Introduced in PR #214)

- `https://www.baeventos.com/` → **`301`** → `https://baeventos.com/` (handled by Cloudflare Zone Redirect Rule; lacks CSP headers).
- **`http://baeventos.com/` → `200 OK`** (Cloudflare `always_use_https` is `"off"` AND `src/effect-ui/server/security.ts` line 146 checks `url.hostname !== canonical` without checking `url.protocol !== "https:"`).
- **`https://baeventos.app/`, `https://www.baeventos.app/`, `https://salidasba.com/` → `200 OK`** (serving full duplicate `160 KB` HTML!). Root cause in code: `alchemy.run.ts` uses `Cloudflare.Website.EffectUI("Web", ...)` which dispatches through `entry.server.ts` (`BaEventosSecurityMiddleware` in `src/effect-ui/server/BaEventosServerLive.ts:2206`), calling `checkRequestSecurity(webRequest)` **without passing `canonicalHost`**, bypassing `src/effect-ui/worker.ts`!
- Legacy redirects `/en/today` (`301` → `/en/things-to-do-today`), `/register` (`301` → `/login`), and Blogger `410 Gone` (`/2024/05/post-viejo.html`, `/search/label/teatro`, `/feeds/posts/default`, `/p/acerca.html`) all work in one hop (`isRetiredBloggerPath` runs inside `checkRequestSecurity`).

### `/robots.txt` & `/sitemap.xml` Hygiene

- `https://baeventos.com/robots.txt` returns `200`, explicitly includes `Allow: /api/event-artwork/` above `Disallow: /api/`, and declares `Sitemap: https://baeventos.com/sitemap.xml`.
- `https://baeventos.com/sitemap.xml` returns `200` with **1,294** URLs (`973` `/events/*`, `248` `/lugares/*`, `48` `/agenda/barrio/*`, `12` `/agenda/*`, `9` `/en/*`, `/`, `/mcp`, `/que-es-ba-eventos`, `/agenda/barrios`).
- **Internal linking / orphan audit (94 unique hub links checked, 0 broken `!= 200`):**
  - **248 / 248 `/lugares/*` venue pages** have **0 links** from `/`, `/agenda/*`, or `/agenda/barrios` (`/lugares` returns `404`).
  - **11 / 48 `/agenda/barrio/*` pages** (including `parque-avellaneda` and `mataderos`, which drive top GSC clicks) had **0 SSR `<a>` links** from `/agenda/barrios` because `BarrioIndexPage.ts` puts quiet barrios inside a closed `@effect/ui-kit` `Collapsible` that omits closed panel DOM nodes in SSR.
  - **566 / 973 `/events/*` pages** sit beyond page 1 of hubs (reachable only via `/sitemap.xml` or deeper barrio/venue pages).

### Images & Structured Data Details

- **WebP delivery:** Event cards render `<picture><source type="image/webp" srcset="/api/event-artwork/.../320.webp ... 1280.webp"><img src="....jpg" alt></picture>`. **Note:** fallback `<img src>` URLs still point to raw `.jpg` originals, event card `<img>` tags have empty `alt=""` (decorative inside titled card links; standalone `EventDetailPage` hero should carry descriptive `alt`), and `og-image-2026.jpg` (`185 KB`) + unused `hero-rooftop-buenos-aires.jpg` (`412 KB`) remain `.jpg` in `static/`.
- **JSON-LD validity:** Every emitted `application/ld+json` block parses cleanly with timezone-aware ISO datetimes on `Event`. However, `ItemList` on `/agenda/*` embeds `.jpg` artwork URLs instead of `.webp`, `Event.location` on `/agenda/*` lacks `streetAddress` (present on `/events/:id`), and `buildEventJsonLd` maps `past` status to `https://schema.org/EventScheduled` rather than distinguishing ended events.

---

## 3. Lighthouse Audit (`2026-12-15`, Live Production)

| Route | Strategy | Perf | A11y | BP | SEO | FCP | LCP | TBT | CLS | Primary Bottlenecks |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `/` | Mobile | **100** | **100** | 92 | **100** | 1.18 s | **1.18 s** | 38 ms | 0.000 | BP 92 = CF Bot Fight Mode inline script + `cloudflareinsights.com/cdn-cgi/rum` CORS console noise |
| `/` | Desktop | **100** | **100** | 92 | **100** | 0.37 s | **0.37 s** | 0 ms | 0.001 | Clean |
| `/agenda/barrio/palermo` | Mobile | **83** | 98 | 92 | **100** | 1.25 s | **4.70 s** | 78 ms | 0.000 | Inner-page mobile LCP +3.5 s slower than `/` (`TTFB 859 ms` uncached edge + lazy chunk hydration / font swap); A11y 98 = `#main-content` skip-link missing |
| `/agenda/barrio/palermo` | Desktop | 98 | 98 | 92 | **100** | 0.49 s | 0.87 s | 0 ms | 0.007 | A11y 98 = `#main-content` skip-link missing + `EN` `aria-label="In English"` mismatch |
| `/en/free-events-this-week` | Mobile | **83** | 98 | 92 | **100** | 1.14 s | **4.59 s** | 71 ms | 0.000 | Same mobile LCP bottleneck + `#main-content` skip-link |
| `/en/free-events-this-week` | Desktop | 99 | 98 | 92 | **100** | 0.38 s | 0.76 s | 0 ms | 0.008 | Same A11y 98 (`skip-link` + `label-content-name-mismatch`) |
| `/events/11590976-...` | Mobile | **82** | 98 | 92 | **100** | 1.00 s | **4.75 s** | 66 ms | 0.000 | Same mobile LCP bottleneck + `#main-content` skip-link |
| `/events/11590976-...` | Desktop | 99 | 98 | 92 | **100** | 0.41 s | 0.79 s | 0 ms | 0.000 | `#main-content` skip-link |
| `/que-es-ba-eventos` | Mobile | **85** | 98 | 92 | **100** | 1.00 s | **4.45 s** | 22 ms | 0.000 | Same mobile LCP bottleneck (even with zero event images!) |
| `/que-es-ba-eventos` | Desktop | 95 | 98 | 92 | **100** | 0.33 s | 0.33 s | 0 ms | **0.137** | **CLS `0.137` (>0.10)** from async `Newsreader`/`DM Sans` font swap after paint; A11y 98 (`skip-link` + `EN` label) |

---

## 4. Prioritized Fix Table (Technical-Only vs. Approval Required)

### Track A — Technical-Only Fixes (No Visible Copy or URL Structure Changes)

| Priority | Issue | Affected Files / Layer | Fix |
| :---: | :--- | :--- | :--- |
| **P0** | Duplicate HTTP & non-canonical host 200 responses (`http://baeventos.com`, `baeventos.app`, `salidasba.com`) | `src/effect-ui/server/BaEventosServerLive.ts`, `src/effect-ui/server/security.ts`, Cloudflare zone settings | Pass `CANONICAL_HOST` inside `BaEventosSecurityMiddleware` (and enforce `url.protocol !== "https:"` → `301`); enable Cloudflare `Always Use HTTPS` on `baeventos.com`, `baeventos.app`, and `salidasba.com`. |
| **P0** | `PerplexityBot` & `ClaudeBot` blocked with HTTP `403` | Cloudflare WAF / Bot Fight Mode / AI Crawl Control | Allow `PerplexityBot` (and `ClaudeBot`/`Claude-SearchBot` per Gate 1 decision) through Cloudflare so AI search engines can read public HTML & `/api/event-artwork/*`. |
| **P0** | Quiet barrio links omitted from SSR HTML (`11/48` barrios) | `src/effect-ui/pages/BarrioIndexPage.ts` | Render all `48` barrio `<a href>` links in SSR HTML (use native `<details>` or CSS-hidden disclosure rather than omitting closed `Collapsible` children), so all 48 barrios always keep internal links. |
| **P1** | Inner-page Mobile LCP (`4.4–4.8 s`) & About Desktop CLS (`0.137`) | `src/effect-ui/entry.server.ts`, `src/effect-ui/App.ts`, `index.html` | Emit `<link rel="modulepreload">` for the active route's lazy JS chunk in SSR `<head>`, align `Discovery` route `Cache-Control` with `HOME_FEED_HEADERS` (`stale-while-revalidate=300`), and adjust font-fallback metrics / `font-display: optional` or size-adjust for `Newsreader`/`DM Sans` to bring CLS `< 0.05` and mobile LCP `< 2.5 s`. |
| **P1** | Spanish `/events/:id` emits English meta descriptions & JSON-LD descriptions | `src/features/events/lib/event-detail-data.ts`, `src/features/events/lib/event-summary.ts` | Pass the resolved request `locale` into `buildEventDetailData` / `buildEventSummary` and `buildEventJsonLd`. |
| **P1** | Missing schema & meta completeness across existing pages | `HomePage.ts`, `AboutPage.ts`, `AgendaPage.ts`, `BarrioIndexPage.ts`, `StaticPages.ts`, `place-page.server.ts` | Add `WebSite` + `Organization` JSON-LD + `og:*` + `twitter:*` on `/`; add `AboutPage` + `Organization` on `/que-es-ba-eventos` & `/en/about`; add `Place` + `BreadcrumbList` on `/lugares/*`; add `CollectionPage` + `BreadcrumbList` + `FAQPage` on `/agenda/*`, `/en/*`, `/agenda/barrios`; add self-canonicals + `og:*` on `/mcp` and `/privacy`; add `twitter:*` across discovery pages. |
| **P1** | Lighthouse A11y `98` (`skip-link` & `label-content-name-mismatch`) | `src/effect-ui/App.ts`, `src/effect-ui/components/MainLayout.ts` | Add `id="main-content"` to `<main>` (or `DiscoveryShell` / `AboutPage` / `EventDetailPage` wrapper) and update switcher `aria-label` to include visible text (`"In English (EN)"` / `"En castellano (ES)"`). |
| **P2** | Orphan `/events` utility route & `/agenda/poesia` near-budget head fallback | `src/effect-ui/App.ts`, `src/effect-ui/entry.server.ts` | Add `noindex, nofollow` (or redirect to `/`) on `/events`; raise SSR render budget slightly or cache `readDiscoveryAgenda()` in isolate for 60s so cold discovery renders never fall back to `<title>BA Eventos</title>`. |
| **P2** | `og-image-2026.jpg` & unused `hero-rooftop-buenos-aires.jpg` `.jpg` assets | `static/` | Convert `og-image-2026.jpg` -> WebP (keep PNG/JPG only if a social scraper explicitly requires JPG for `og:image`, otherwise WebP; remove unused `hero-rooftop-buenos-aires.jpg` or convert to WebP). |

### Track B — Visible Copy, URL & Navigation Changes (Requires Gate 1 / Gate 2 / Gate 3 Approval)

| Gate | Priority | Proposed Change | Rationale |
| :---: | :---: | :--- | :--- |
| **Gate 2** | **P0** | Add **`/lugares`** venue directory hub (and link from nav/footer/barrios) | Connects all **248** high-performing `/lugares/<slug>` pages (`pos 6–10` in GSC) into top-level crawl depth and targets `[venue] agenda` searches (`Thelonious` 6,600/mo, `Teatro San Martín` 4,400/mo, `Palacio Libertad` 2,900/mo, `Timbre 4` 480/mo). |
| **Gate 2** | **P0** | Keep paused `/lugares/<slug>` venues `200` (with past highlights + nearby events) instead of `404`; add `noindex` (or archive handling) on expired/past `/events/<id>` | Prevents venues from losing accumulated Google authority during brief scheduling gaps and prevents stale past event URLs from diluting crawl quality. |
| **Gate 2** | **P1** | Add 5 high-intent English hubs (`/en/live-music`, `/en/jazz`, `/en/markets`, `/en/theater`, `/en/art-exhibitions`) + 3 EN barrios (`/en/villa-crespo`, `/en/la-boca`, `/en/puerto-madero`) with bidirectional `hreflang` | Captures verified EN demand (`buenos aires markets` 320/mo, `concerts` 210/mo, `live music`, `jazz clubs`, `la boca`, `villa crespo`) where ChatGPT/Claude currently default to `timeout.com`. |
| **Gate 2/3** | **P1** | Trim >65-char EN titles (`/en/palermo`, `/en/recoleta`, `/en/san-telmo`, `/en/free-events-this-week`, `/en/neighborhoods`), trim >155-char about descriptions, and expand thin 71-char `/` meta description | Brings 100% of titles within `<=65` chars and meta descriptions within `120–150` chars, improving SERP CTR and clarifying non-government entity identity. |
| **Gate 2/3** | **P1** | Publish 6 Content Capsule evergreen bilingual guides (`/guia/*` & `/en/guides/*`) linking into live agenda/barrio hubs | Closes the AI citation gap against `bairessecreta.com` and `timeout.com` on informational/recommendation prompts (`teatro independiente`, `salas chicas de música`, `agenda gratis`, `ferias`). |
