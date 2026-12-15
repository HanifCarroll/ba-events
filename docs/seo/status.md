# BA Eventos — SEO, AEO & GEO Audit Status

- **Domain:** `https://baeventos.com` (`HanifCarroll/ba-events`)
- **Mode:** Existing site audit and optimization (bilingual `es-AR` and `en`)
- **Site Type Overlay:** Programmatic, Directory & Aggregator Apps
- **Branch / Worktree:** `docs/seo-audit` (`.worktrees/seo-audit` on base commit `95ba6a15`)
- **Last Updated:** 2026-12-15

## Completed Phases & Gates

- [x] **Baseline Pull (`stats` + GSC):** Pulled 90d/30d PostHog, Cloudflare Web Analytics, GSC (`sc-domain:baeventos.com` top 250 queries/pages/countries/sitemaps), DataForSEO domain snapshots & 5 tracked keywords from `stats`.
- [x] **Phase 0 (`docs/seo/business-brief.md`):** Drafted — **open at Gate 1** for Hanif's confirmation.
- [x] **Phase 1A (`docs/seo/keywords-transactional.csv`):** 337 bilingual (`es-AR` & `en-US`) structured pattern keywords mapped from DataForSEO (`keyword_overview`, `related_keywords`, `keyword_suggestions`).
- [x] **Phase 1B–1C (`docs/seo/keywords-informational.csv`):** 86 questions/clusters merged from DataForSEO PAA depth-3, DataForSEO AI Keyword Data (`es-AR` & `en-US`), `r/BuenosAires` Reddit discussions, 2026-12-12 AI search visibility benchmark, and live GSC query data.
- [x] **Phase 2 (`docs/seo/competitors.md` + `docs/seo/competitor-ranked-keywords.csv`):** Audited 10 local/regional competitors, extracted 1,200 top ranked keywords across 6 direct/adjacent leaders, inspected 10 competitor sitemaps, pulled spam-filtered backlink gaps (`backlinks_spam_score <= 30`), and synthesized ChatGPT, Claude, and Google grounded AI citation gaps.
- [x] **Phase 3 (`docs/seo/sitemap-plan.csv`):** Drafted master sitemap covering existing routes + prioritized additions/consolidations — **open at Gate 2** before editing live routes or visible copy.
- [x] **Phase 6 (`docs/seo/audit-report.md`):** Completed automated raw SSR `curl` across 46 route checks, 8 crawler User-Agents, 5 hostnames, internal link reachability across all 1,294 sitemap URLs, and Lighthouse Mobile + Desktop audits on 5 templates.
- [x] **Phase 7–8 Backlog (`docs/seo/offsite-queue.md`):** Queued `stats` keyword additions, Cloudflare Crawler Hints/IndexNow, Bing Webmaster Tools import, and post-indexing outreach items behind Gate 2/4.

## Open Stop Gates

1. **Gate 1 (End of Phase 0 — `docs/seo/business-brief.md`):** Confirm positioning boundaries, audience split (`es-AR` locals vs. `en` visitors/expats), explicit exclusions, and whether to expose/unblock `PerplexityBot` and `ClaudeBot`.
2. **Gate 2 (End of Phase 3 — `docs/seo/sitemap-plan.csv` & `docs/seo/audit-report.md`):** Approve prioritized template/URL additions (`/lugares` venue directory index, English topic/barrio hubs, Content Capsule evergreen guides, `/events` `noindex`, expired event/venue retention policy, and host canonical redirects) before editing code or visible copy.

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

## Next Action

Wait for Hanif's **Gate 1** and **Gate 2** approvals on `business-brief.md`, `sitemap-plan.csv`, and `audit-report.md` before modifying live routes, visible copy, or Cloudflare/bot rules.
