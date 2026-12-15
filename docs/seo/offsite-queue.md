# Phase 7–8 Backlog: Tracking, Crawl Hints & Off-Site Authority Queue

*Items below wait on **Gate 2** (live implementation) and **Gate 4** (external outreach / third-party submissions).*

---

## Phase 7: Tracking, `stats` Integration & Indexing Hygiene (After Technical/Route Changes Ship)

1. **Expand `stats` DataForSEO tracked keywords for `site:ba-events` (`pro:~/projects/stats/src/config/properties.ts`):**
   - Keep the 5 Spanish head terms (`eventos buenos aires`, `que hacer en buenos aires hoy`, `agenda cultural buenos aires`, `recitales buenos aires`, `ferias buenos aires`), and add high-intent barrio, venue, and English benchmarks where BA Eventos already gains impressions:
     - `que hacer en palermo` / `palermo hoy`
     - `que hacer en san telmo`
     - `eventos gratis buenos aires`
     - `teatro independiente buenos aires`
     - `things to do in buenos aires today` (`2840`, `en`)
     - `free things to do in buenos aires` (`2840`, `en`)
2. **Verify Lighthouse snapshot capture in `stats`:** `stats` D1 currently has `0` rows in `lighthouse_snapshots` for `site:ba-events`. Inspect `stats-ops` `PAGESPEED_API_KEY` / Lighthouse push so weekly mobile/desktop metrics populate automatically alongside DataForSEO.
3. **Bing Webmaster Tools & IndexNow (Cloudflare Crawler Hints):**
   - Connect `baeventos.com` in Bing Webmaster Tools via GSC import so Bing's **AI Performance** tab tracks AI citations and cited queries (free).
   - Enable Cloudflare **Crawler Hints** (IndexNow) on the `baeventos.com` zone once Cloudflare bot rules allow `PerplexityBot` and `OAI-SearchBot`.
4. **Re-run AI visibility benchmark (`2026-12-12` 16-question harness):** Measure before/after citation rate across ChatGPT, Claude, Perplexity, and Google AI Overviews after fixing `PerplexityBot`/`ClaudeBot` 403s, adding `Organization` + `Place` schema, and publishing Content Capsule guides.

---

## Phase 8: Off-Site Consensus, Authority & Clean Backlinks (**Stop at Gate 4 Before Executing**)

*Target: Bridge the authority gap (`8` clean referring domains / `DR 7` vs. `116` on `quehacemos.com.ar`, `218` on `oazis.app`, and `2,698` on `alternativateatral.com`).*

1. **Venue attribution & mutual links (highest-trust local link source):**
   - Reach out to 15–20 active independent cultural centers and jazz/theater venues already featured on `/lugares/<slug>` (e.g., `Centro Cultural El Surco`, `La Biblioteca Café`, `Moscú Teatro`, `Bebop Club`, `Café Vinilo`, `Hasta Trilce`) letting them know their verified schedule has a free, live agenda page on `baeventos.com/lugares/<slug>`.
2. **MCP & open-source developer directories:**
   - Submit the read-only BA Eventos MCP connector (`/mcp`) and MIT repo (`HanifCarroll/ba-events`) to curated MCP directories (e.g., PulseMCP, MCP.so, Smithery, Glama) to earn clean tech backlinks and brand mentions in AI developer circles.
3. **Local press, cultural newsletters & community participation (with Hanif's approval):**
   - Pitch independent BA culture newsletters and neighborhood guides (`Indie Hoy`, neighborhood blogs, Buenos Aires expat newsletters/guides like *Buenos Aires Herald*, *Pick Up the Fork* / local culture digests) with a real data-backed story (for example, how many small-room cultural events happen per week across CABA's 48 barrios).
   - Share genuinely useful answers (only when explicitly asked in relevant threads, per community norms) in `r/BuenosAires` and `r/digitalnomad` when users ask where to track small-venue gigs and indie theater beyond Instagram.
4. **Google Search Console `"Validate fix"` / indexing check:** After deploying canonical redirects and `/lugares` + Content Capsule guides, trigger GSC sitemap re-read and inspect top `/lugares/*` and `/en/*` URLs.
