# BA Eventos — SEO, AEO & GEO Audit Status

- **Domain:** `https://baeventos.com` (`HanifCarroll/ba-events`)
- **Mode:** Existing site audit and optimization (bilingual `es-AR` and `en`)
- **Site Type Overlay:** Programmatic, Directory & Aggregator Apps
- **Last Updated:** 2026-12-15

## Completed Phases & Gates

- [x] **Baseline Pull (`stats` + GSC):** Pulled 90d/30d PostHog, Cloudflare Web Analytics, GSC (`sc-domain:baeventos.com` top 250 queries/pages/countries/sitemaps), DataForSEO domain snapshots & 5 tracked keywords from `stats`.
- [x] **Phase 0–3 & 6 Audit Docs (`PR #219`, merged `be47409c`):** Saved `business-brief.md`, `keywords-transactional.csv`, `keywords-informational.csv`, `competitors.md`, `competitor-ranked-keywords.csv`, `sitemap-plan.csv`, `audit-report.md`, and `offsite-queue.md` (`$0.9926` DataForSEO spend).
- [x] **Gate 1 — Positioning, Redirects & AI Crawler Policy (live-verified):** Enabled `always_use_https` and single-hop `301` redirects across `baeventos.com`, `baeventos.app`, and `salidasba.com`; allowed `PerplexityBot`, `ClaudeBot`, `Claude-SearchBot`, `GoogleOther`, `OAI-SearchBot`, and `ChatGPT-User` while blocking `GPTBot` in Cloudflare WAF and `robots.txt`; confirmed Cloudflare Crawler Hints is active.
- [x] **Track A — Technical SEO & Schema (`PR #220`, merged `cb3fd708`, live):** Canonical HTTPS/host middleware redirect, 48-barrio SSR `<details>`, localized Spanish `/events/:id` metadata, full JSON-LD (`WebSite`, `Organization`, `AboutPage`, `CollectionPage`, `ItemList`, `BreadcrumbList`, `FAQPage`, `Place`, `WebAPI`) and OG/Twitter/canonical tags, `noindex, nofollow` on `/events`, `#main-content` + switcher accessibility fixes (`100` A11y across all tested routes), and signed-out SWR edge caching.
- [x] **Gate 2 — Venue Directories, Lifecycle & English Hubs (`PR #221`, merged `3a91d582`, live):** Added `/lugares` and `/en/venues` (248 active venues in SSR HTML), paused known `/lugares/<slug>` at `200` with `Place` schema + nearby/citywide fallbacks (excluded from `/sitemap.xml`), `noindex, follow` on past `/events/<id>`, 5 English topic hubs + 3 English barrio hubs, and trimmed EN titles `<=65` chars.
- [x] **Phase 7 — `stats` Tracking (`stats PR #1`, merged `079d316`, live):** Expanded `site:ba-events` DataForSEO keywords from 5 to 10 and pushed post-deploy Mobile + Desktop Lighthouse snapshots.
- [x] **Gate 3 — Six Bilingual Content Capsule Guides (implemented on `feat/seo-bilingual-guides`):** Built `/guia/teatro-independiente-buenos-aires`, `/guia/salas-musica-en-vivo-buenos-aires`, `/guia/agenda-cultural-gratis-buenos-aires`, `/en/guides/independent-theater-buenos-aires`, `/en/guides/buenos-aires-live-music-venues`, and `/en/guides/free-culture-buenos-aires` with 60%+ Content Capsules, scannable tables, verified venue links, HTTP-200 official sources, `Article`/`Organization`/`BreadcrumbList`/`FAQPage` JSON-LD, bidirectional `hreflang`, `/sitemap.xml` entries, and two-way links with parent discovery hubs.

## Open Stop Gates

1. **Gate 4 (Phase 8 — `docs/seo/offsite-queue.md`):** Off-site venue outreach, MCP directory submissions, and community/press mentions remain paused until Hanif gives approval.

## DataForSEO Spend Log

- **Account balance before run:** `$7.2175`
- **Batch spend cap:** `$5.00` (hard cap `$10.00` without explicit sign-off)
- **Total spent this run:** `$0.9926` (remaining balance `~$6.2249`)

| Date (UTC) | Batch / Endpoint | Purpose | Actual Cost (USD) | Status |
| :--- | :--- | :--- | ---: | :--- |
| 2026-12-15 | `appendix/user_data`, `ai_optimization/*/locations_and_languages` | Balance & AR/ES/US locale check | $0.0000 | Completed |
| 2026-12-15 | Batch 1: `keyword_overview/live` (×3), `related_keywords/live` (×5), `keyword_suggestions/live` (×3) | Bilingual ES-AR + EN-US transactional & pattern demand | $0.1727 | Completed |
| 2026-12-15 | Batch 2: `serp/google/organic/live/advanced` depth-3 PAA (×7), `ai_optimization/ai_keyword_data/keywords_search_volume/live` (×2), `competitors_domain/live` (×5) | Live SERPs, AI Overviews, PAA, AI search volumes, competitor discovery | $0.1247 | Completed |
| 2026-12-15 | Batch 3: `domain_rank_overview/live` (×15), `ranked_keywords/live` top 200 (×6), `backlinks/summary/live` (×6), `backlinks/referring_domains/live` spam <=30 (×6) | Competitor authority, winning templates, and clean backlink gap | $0.6952 | Completed |
| **Total** | | | **$0.9926** | **Under $5 cap** |
