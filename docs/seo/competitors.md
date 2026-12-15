# Phase 2: Competitor & AI Citation-Gap Analysis

## 1. Realistic Direct & SERP Competitors (`es-AR` & `en`)

We excluded broad ticket marketplaces (`passline.com`, `ticketek.com.ar`), global event generics (`eventbrite.com.ar`, `allevents.in`), and social networks (`instagram.com`, `reddit.com`) from primary domain comparisons, focusing on the cultural agendas, aggregators, and publishers dominating Buenos Aires search and AI answers.

### Domain Comparison (DataForSEO `2026-12-15`)

| Domain | Type | `es-AR` Ranked KWs | `es-AR` ETV | Top 1–3 (`es-AR`) | `en-US` Ranked KWs | Domain Rank | Clean Ref Domains (`<=30` spam) | Role in SERP & AI Answers |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| **`baeventos.com`** | Bilingual independent culture aggregator | **8** | **9** | **0** | **0** | **7** | **8** (of 248 raw) | Baseline site; strong in GSC barrio long tail (`244` clicks/30d), absent in broad heads |
| **`quehacemos.com.ar`** | Programmatic events & venues aggregator | 6,615 | 23,546 | 76 | — | 300 | 116 (of 168 raw) | Direct programmatic rival (`/venues/*`, `/buenos-aires/este-fin-de-semana`, `/eventos-gratis`) |
| **`bairessecreta.com`** | Bilingual editorial city guide | 7,853 | 78,538 | 544 | 1,002 | 303 | 308 (of 1,235 raw) | Wins broad "qué hacer" / "planes" + **3× Claude citations** + Google grounded |
| **`alternativateatral.com`** | Independent theater directory & ticketing | 9,286 | 156,936 | 1,789 | — | 441 | 2,698 (of 6,341 raw) | Owns independent theater SERPs, ChatGPT citations, and Reddit recommendations |
| **`indiehoy.com`** | Indie music & culture publisher + `/lugares/*` | 18,687 | 121,471 | 836 | — | 378 | 4,833 (of 8,735 raw) | Ranks #5–#15 on CABA venue queries via `/lugares/*`; cited in Claude & ChatGPT |
| **`turismo.buenosaires.gob.ar`** | Official GCBA tourism & agenda portal | 18,186 | 1,245,423 | 4,394 | 4,843 | — | — | #1 ChatGPT citation winner (**7/16** questions) alongside `buenosaires.gob.ar` |
| **`timeout.com`** (`*/buenos-aires*`) | Global bilingual city guide | 13,197 | 182,231 | 1,248 | 2,789 (BA URLs) | — | — | #1 Claude citation winner (**9/16** questions), dominates English cultural & venue guides |
| **`oazis.app`** | Modern events aggregator | 906 | 6,276 | 4 | — | 273 | 218 (of 528 raw) | Emerging aggregator already cited **3× by Claude** on weekend/tonight/live music |
| **`planazo.lat`** | Event agenda app | 54 | 168 | 0 | — | — | — | Cited by ChatGPT on Q12 ("mejor app o página") with 94 programmatic category/month pages |
| **`bandashoy.com` / `tocanhoy.com`** | Indie live music map & agenda | 120 | 1,195 | 1 | — | — | — | Highlighted on `r/BuenosAires`; `1,339` URLs in sitemap |

*(Note: `vamoseventos.com` has `6,266` ranked keywords and `38,819` ETV in `es-AR`, focused primarily on stadium/ticketing venue pages; full top-200 exports for 6 competitors sit in `docs/seo/competitor-ranked-keywords.csv`.)*

---

## 2. Multi-Engine AI Citation & Search Gap Analysis

Combining the `2026-12-12` 16-question ChatGPT + Claude visibility audit (`reviews/ai-search-visibility-2026-12-12/`) with live `2026-12-15` Google Search (`serp/google/organic/live/advanced`) and Google Grounded AI checks (`search_web`) exposes distinct engine citation patterns:

| Engine | Non-Brand BA Eventos Citations | Top Cited Domains | Key Gap for `baeventos.com` |
| :--- | :--- | :--- | :--- |
| **ChatGPT (`gpt-6.2-sol`)** | **1 / 15** cited (`/`), **6 / 15** read-not-cited | `buenosaires.gob.ar` (7), `turismo.buenosaires.gob.ar` (7), `linda.buenosaires.gob.ar` (5), `malba.org.ar` (3), `alternativateatral.com` (4 subdomains), `passline.com` (2) | ChatGPT reads `/agenda/teatro`, `/agenda/poesia`, `/agenda/tango`, `/agenda/esta-semana`, `/agenda/gratis`, and `/lugares/niceto-club` but skips citing them because official city portals, venue pages, and editorial guides look more authoritative and explicitly explain what each scene offers. |
| **Claude (`claude-sonnet-5-5`)** | **1 / 15** cited (`/agenda/esta-semana`) | `timeout.com` (9), `argentina.gob.ar` (4), `vidrierabuenosaires.com` (3), `bairessecreta.com` (3), `oazis.app` (3), `turismo.buenosaires.gob.ar` (3) | **Technical blocker:** `ClaudeBot` receives **HTTP 403** from Cloudflare (`Your request was blocked`). Claude leans heavily on editorial listicles (`timeout.com`, `bairessecreta.com`) and modern apps (`oazis.app`) in English and Spanish. |
| **Perplexity (`PerplexityBot`)** | Untracked (blocked) | Niche/regional guides and directories | **Technical blocker:** `PerplexityBot` receives **HTTP 403** from Cloudflare on `/` and `/api/event-artwork/*`, preventing live Perplexity retrieval indexing. |
| **Google AI Overviews & Grounded Search** | Cited on English free/small-venue live music (`2026-12-15`) | `buenosaires.gob.ar`, `alternativateatral.com`, `bairessecreta.com`, `timeout.com`, `indiehoy.com` | Google Grounded Search already cites `baeventos.com`, **but mislabeled it alongside the official government tourism agenda** because English landing copy and schema lack an explicit independent `Organization` / `WebSite` entity definition. |

### Why Competitors Win Both Organic & AI Citations

1. **Venue pages as top-funnel traffic magnets:** `indiehoy.com/lugares/*` ranks #5 for `c art media` (`90,500/mo`) and #12 for `centro cultural recoleta` (`74,000/mo`); `quehacemos.com.ar/venues/*` indexes `3,778` venue pages and captures massive `[venue]` demand (`paseo la plaza`, `niceto club`, `usina del arte`, `timbre 4`). BA Eventos already has `248` `/lugares/<slug>` pages that rank #6–#10 in GSC when indexed, **yet has 0 top-level links to `/lugares/`** (`/lugares` returns 404).
2. **Editorial "Content Capsule" hubs bridge guide queries to live listings:** `bairessecreta.com` and `timeout.com` capture high-intent informational/commercial queries (`planes para este fin de semana`, `mercados buenos aires`, `puerto madero`, `best live music venues`) with evergreen editorial guides that LLMs love to cite, whereas BA Eventos currently has only pure event-feed hubs and thin intro sentences.
3. **English topic depth:** `timeout.com` wins **9/16** Claude prompts and English queries (`buenos aires markets` 320/mo, `buenos aires concerts` 210/mo, `buenos aires live music`, `jazz clubs buenos aires`) where BA Eventos currently has **zero** English topic pages (`/en/live-music`, `/en/jazz`, `/en/markets`, `/en/theater`, `/en/art-exhibitions`).
4. **Domain authority & venue/publisher cross-links:** `baeventos.com` has **8** clean referring domains (`DR 7`) versus **116** (`quehacemos.com.ar`), **218** (`oazis.app`), **308** (`bairessecreta.com`), **2,698** (`alternativateatral.com`), and **4,833** (`indiehoy.com`). Notice that **`alternativateatral.com` earns clean links directly from the cultural venues themselves** (`cafevinilo.com.ar`, `timbre4.com`, `teatrocervantes.gob.ar`, `escenariosnacionales.ar`), and `oazis.app` / `quehacemos.com.ar` earn links from local cultural aggregators, news mentions, and directory embeds.

---

## 3. Competitor Sitemap & Template Footprint Summary

- **`quehacemos.com.ar` (`10` sitemaps):** Separates `/sitemap-static.xml` (13), `/sitemap-landings.xml` (188 city/time/category combos), `/sitemap-venues.xml` (3,778), `/sitemap-events-today.xml`, `/sitemap-events.xml`, and `/sitemap-events-archive.xml`.
- **`planazo.lat` (`7` sitemaps):** Splits `/hoy`, `/manana`, `/finde`, `/semana`, `/gratis`, `/cine`, `/eventos/<cat>`, `/eventos/<cat>/<month>` (94 hub pages) plus `/sitemap-nuevos.xml` and `/sitemap-proximos.xml`.
- **`bairessecreta.com` (`7` sitemaps):** Clean bilingual `/<category>/` and `/en/<category>/` taxonomy (22 categories) supporting evergreen editorial roundups.
- **`hoy-milonga.com` (`309` URLs):** Multi-language tango niche authority (`es`, `en`, `pt`, `de`, `tr`, `fr`) ranking #1–#5 on `milongas buenos aires` with `ETV 15,055` from a compact 309-URL footprint — demonstrating that focused domain depth + clean structure outperforms bloated indexation.
- **`baeventos.com` (`1,294` URLs today):** Clean single `/sitemap.xml` (`973` events, `248` venues, `48` barrios, `12` ES agendas, `9` EN pages, `/`, `/mcp`, `/que-es-ba-eventos`, `/agenda/barrios`). Missing a `/lugares` venue directory hub, English topic hubs, and evergreen Content Capsule guides; `248` venues flip to `404` during schedule pauses and expired events remain in D1 without `noindex`.

---

## 4. Backlink Gap & Spam Hygiene

| Metric | `baeventos.com` | `quehacemos.com.ar` | `oazis.app` | `bairessecreta.com` | `alternativateatral.com` |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Raw referring domains | 248 | 168 | 528 | 1,235 | 6,341 |
| **Clean referring domains (`spam <= 30`)** | **8** | **116** | **218** | **308** | **2,698** |
| Spam-domain noise ratio | **96.8%** spam | 31.0% spam | 58.7% spam | 75.1% spam | 57.5% spam |
| Notable clean link sources | `hanifcarroll.com` + generic directories | `docta.ar`, `whatson.com.ar`, `fmlaboca.com.ar`, `funcion.ar`, `elevenflow.app` | Local/international event directories & press (`metropolitantelegraph`, `weekendful`) | Secret Media Network (`saopaulosecreto`, `santiagosecreto`), `indiehoy.com` | Venues (`timbre4.com`, `cafevinilo.com.ar`), state theaters (`teatrocervantes.gob.ar`, `escenariosnacionales.ar`) |

**Takeaway:** Disavow is unnecessary (`96.8%` scraper noise is standard for new domains and ignored by Google), **but BA Eventos needs real local authority links**. The highest-leverage clean backlink play matching `alternativateatral.com` and `quehacemos.com.ar` is earning links and brand mentions from featured CABA cultural venues, indie media (`Indie Hoy`, local neighborhood newsletters), GitHub/MCP AI tool directories, and `r/BuenosAires` / Buenos Aires expat community discussions (queued in `docs/seo/offsite-queue.md` for Gate 4).
