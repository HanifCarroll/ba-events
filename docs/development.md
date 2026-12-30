# Development

BA Eventos uses Effect 4.2.1, Effect UI, Vite 8, and TypeScript 6. Bun is the package manager and command runner.

## Local development server

```sh
bun run dev                # auto-seeds .wrangler/state/local-dev-d1 + PNG artwork on first request
bun run seed:local         # ensure local D1 + synthetic PNG posters exist (pass --reset to recreate)
BA_DEV_NO_SEED=1 bun run dev  # skip local dev seeding
bun run dev:alchemy        # run the Alchemy Cloudflare dev environment
```

By default `bun run dev` attaches a persisted Miniflare 5 SQLite database, synthetic PNG posters served through `ARTWORK`, and a console-logging `EMAIL` binding so pages render with realistic Buenos Aires data without production credentials. Stale (previous Buenos Aires day), incomplete, or schema-outdated local dev databases recreate automatically on startup, and missing synthetic PNG posters are repaired without overwriting local edits. Set `BA_DEV_NO_SEED=1` to skip automatic seeding.

## Checks

```sh
bun run lint               # type-aware Effect rules; warnings fail the check
bun run check              # effect-tsgo tsc, Oxlint, Oxfmt, and debt ledger
bun run typecheck:ts6      # TypeScript 6 parity check (also runs in CI)
bun run test               # deterministic Vitest suite (unit, unit-isolated, and d1 projects)
bun run test:fast          # unit + unit-isolated projects only (skips Miniflare D1)
bun run test:d1            # Miniflare D1 project using a shared pre-migrated SQLite template
bun run test:tear          # real-workerd Durable Object concurrency suites (50 runs, parallel)
bun run test:tear:deep     # deeper concurrency suites (200 runs; also nightly in generative.yml)
bun run test:browser       # all four Playwright checks (three loopback + chat-lifecycle) (--only <name,...>)
bun run deps:check         # verify Bun (incl. workflows), Playwright, Effect, @effect/ui, and Alchemy alignment
bun run wt <slug>          # create .worktrees/<slug> and install locked dependencies
bun run wt:prune           # remove clean, unlocked, non-nested .worktrees/* merged into origin/main (--dry-run)
bunx vitest run <path>     # focused Vitest suite
```

`bun run test` runs Vitest on Node across three projects (`unit` with `isolate: false`, `unit-isolated` for mock/global/env/timer tests, and `d1` with a shared pre-migrated Miniflare 5 SQLite template) and is the same suite CI shards 3 ways (`maxWorkers: 4` on CI, capped at `min(availableParallelism(), 8)` locally). It includes `src/`, `tests/`, `scripts/`, and `evals/concierge/deterministic.test.ts`. Do not use the native `bun test` runner. A few suites launch isolated Bun fixtures with no `.env` access. Tear and the generative workflow keep their own commands.

`bun run check` runs native `effect-tsgo tsc --noEmit`, type-aware Effect Oxlint (`effect-tsgo oxlint --type-aware --deny-warnings`), Oxfmt checks (including `tests/`), and `debt:check`. CI runs `bun run check` alongside `bun run typecheck:ts6` in the parallel `Static checks` job, and `build-and-smoke` runs inside `mcr.microsoft.com/playwright:v1.57.0-noble`. Bilingual UI and cross-surface copy lives in typed TypeScript modules under `src/shared/copy/` and is checked by `src/shared/copy/copy.test.ts`.

Unit tests do not require real provider credentials or staging bindings. Orchestration tests use synthetic repository fixtures.

The Reel layout test uses Google Chrome in headless mode with vendored fonts and synthetic artwork. With Chrome installed, run `bun run test src/features/instagram-publisher/reel/project.layout.test.ts`. To use Playwright's Chromium instead, set `PLAYWRIGHT_BROWSERS_PATH` to its install directory. Set `BA_REEL_LAYOUT_STILL` to an absolute PNG path outside the checkout to save the long-venue test frame.

Run `bun run test:browser` to execute the four active Effect UI Playwright checks sequentially: three built-app HTTPS loopback checks (`recovery`, `event-agenda`, `agenda-start-date`, requiring `bun run build`) plus `chat-lifecycle` (which bundles the chat app and intercepts requests locally, so `--only chat-lifecycle` does not require a prior build). Pass `--only recovery,event-agenda,agenda-start-date,chat-lifecycle` to select a subset. `bun run wt:prune` removes clean, unlocked, non-nested `.worktrees/*` without local `.env`/`.dev.vars` files whose `HEAD` is already an ancestor of `origin/main` (including newly branched worktrees with no commits yet; run `--dry-run` first). `bun run deps:check` checks Bun alignment across `package.json`, `mise.toml`, `.github/workflows/ci.yml`, and `.github/workflows/generative.yml`, along with Playwright, Effect core, `@effect/ui` previews, and Alchemy. The individual browser scripts also remain runnable directly:

Run `node scripts/check-home-paging-browser.mjs <local-url>` with Chrome installed against an isolated local build seeded with at least 25 homepage cards, exactly eight Music cards, and a small Free view that scrolls less than two viewport heights at 390×844. This legacy check still asserts pre-Effect-UI `.back-to-top` overlap, reduced-motion, and focus selectors, so it is excluded from `bun run test:browser` until migrated.

Run `node scripts/check-agenda-start-date-browser.mjs [<local-url> <ongoing-event-id> <start-iso>]` with Playwright Chromium installed. When arguments are omitted it boots a seeded HTTPS fixture with a free, in-scope, scheduled listing with artwork that started on the previous Buenos Aires day and ends after the current time. It verifies that the homepage and `/agenda/gratis` show En curso and its actual start date at 390 and 1440 CSS pixels, with the card under Hoy on mobile with JavaScript disabled.

To check the event-to-agenda funnel, build with `PUBLIC_POSTHOG_KEY=` and `PUBLIC_POSTHOG_HOST=https://analytics.invalid`, then run `node scripts/check-event-agenda-browser.mjs` with Playwright Chromium installed. The script seeds local D1, runs the built app and PostHog SDK with a fixture key, and intercepts every request. It verifies both navigation and named events without using a live analytics property.

Tests of D1 SQL start local Miniflare 5 directly from `tests/support/wrangler.d1-test.jsonc` (`freshD1()` in `tests/support/d1.ts`). During Vitest `d1` project runs, `globalSetup` applies `migrations/` once into a temporary SQLite template that each `freshD1()` copies into its own disposable directory; standalone callers and `freshD1(through)` migration-boundary tests fall back to ephemeral local SQLite managed by Miniflare with migration replay. See [D1 baseline](d1.md).

## Atlas capture

Run the capture from a clean capture worktree on the Pro with Bun 1.3.14, Node 24, and Chrome. Use an output directory outside the checkout or under its ignored `tmp/`.

```sh
atlas/capture.sh --out "$output"
bun run atlas:capture --out "$output" --only home,event-detail,chat-results
bun run atlas:capture --out "$output" --only home --skip-install --skip-build
```

Bun installs locked dependencies (reusing `ATLAS_BUN_CACHE`, defaulting to `~/.bun/install/cache`) and builds the Effect UI app unless `--skip-install` or `--skip-build` is passed for fast local iteration. Node runs the capture with fixture D1 over HTTPS loopback, intercepts model responses, and sends magic links to a fixture outbox. Capture needs access to Google's public font assets: missing styles or failed font loads trigger a retry rather than a fallback screenshot. If the main checkout or `ATLAS_ENV_DIR` has an `.env`, the runner keeps its temporary copy outside Bun and Vite's lookup and removes it on exit. It never moves or loads the original. Use `PLAYWRIGHT_BROWSERS_PATH` to select an installed Playwright Chromium instead of Chrome.

`result.json` records the commit and completed or failed states. Exit status `2` means some requested states failed; other nonzero statuses mean setup failed. Keep the output out of Git. `bun run test tests/atlas/atlas.test.js` checks the map, viewport pairs, and page and capture inventories without launching a browser.

To check recovery from a missing page script, run `bun run atlas:capture --out "$output" --only event-page-script-unavailable,agenda-page-script-unavailable`. The capture blocks page scripts in the production build. It checks that a direct visit keeps the Event Listing visible and that **Recargar** opens the server-rendered Barrio agenda when the tab has already used its automatic retry.

## Chat diagnosis

For a chat URL, extract the conversation ID from `/chat/<conversationId>` and inspect the stored transcript and execution trace:

```sh
bun scripts/guest-chat-debug.ts <conversationId>
```

The D1 read is the primary diagnostic record. A rendered page or screenshot alone does not establish the stored conversation or execution trace. If there is no guest record, inspect the authenticated `conversations` record with the [read-only D1 helper](d1.md#operator-commands). Keep credentials and transcripts out of shared output. The operator view shows each
assistant turn's displayed cards, suggestions, search context, and available
sanitized tool traces. Traces are transient in the browser; the guest debug
row retains them across transcript updates by response ID. It keeps the newest
complete messages and traces within a 256 KiB UTF-8 transcript limit. Traces
from unversioned rows are not displayed: older writes could accept client-supplied traces, so their origin cannot be verified. The visible transcript remains available.

## Search configuration

`VOYAGE_API_KEY` is the optional Voyage AI hosted reranker key for `search_events` stage 2. Without it, search falls back to retrieval order. Other environment variables are documented in [the example environment](../.env.example).

Live catalog evals require Node 24, a Wrangler login with staging access, and the relevant provider keys in the environment or `.env`. Wrangler's remote bindings do not work under Bun 1.3.14, so the package scripts start Node.

```sh
bun run eval:search --staging
bun run eval:search:semantic --staging
bun run eval:concierge --staging [case-id]
bun run eval:concierge:langfuse --staging [case-id]
```

These runs use only staging D1 and Vectorize for catalog reads. The golden search IDs expire; compare scores only with a staging corpus containing the labeled events. Keep these runs out of contributor checks.

To refresh expired golden labels, inspect the first 60 scheduled events in staging with Node 24. This command uses the Wrangler login but makes no model or embedding calls.

```sh
node evals/search/inspect-events.ts --staging
```

## Contracts and architecture

The exact installed `effect@4.2.1` package provides version-matched guidance in `node_modules/effect/AGENTS.md`, `ai-docs/`, and `src/`. [Effect 4](effect-4.md) documents application boundaries and deliberate exceptions.

[The documentation index](README.md) links current architecture, operational runbooks, and historical records under `docs/solutions/`. Changes to observable behavior, persisted shapes, security, compatibility, or channel/search/import/agent contracts belong in the affected docs alongside code and deterministic tests.

[Applied AI engineering work](applied-ai-engineering-work.md) tracks the remaining work for BA Eventos and Casamo, including task status and verification receipts. Local implementation and production release are separate checkpoints. Historical problem-solving records live under `docs/solutions/`; [the documentation index](README.md) links current architecture and archived plans.

## Deployment

Production deploys only from the `deploy` job in `.github/workflows/ci.yml`, after the checks pass on a push to `main`. It deploys the five Cloudflare Workers, including the `baeventos-jobs` Worker that runs the scheduled imports. Cloudflare Workers Builds is disconnected. See [deployment](deployment.md).

## Generative tests

See [generative testing](generative-testing.md) for fast-check properties, Jazzer.js fuzz targets, and local Schemathesis API checks. Run `bun run test:generative` for all three.
