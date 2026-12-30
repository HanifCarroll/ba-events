# Effect 4 architecture and service standard

BA Eventos runs on the pinned `effect@4.2.1` release and companion `@effect/*` packages installed in `node_modules/effect/`, plus `@effect/ui`, `@effect/ui-kit`, and `@effect/ui-devtools`. Read `node_modules/effect/AGENTS.md` and `node_modules/@effect/ui/AGENTS.md` (and reference `~/projects/.refs/effect` and `~/projects/.refs/effect-ui` when installed types leave a detail unclear) as the version-matched source of truth. `@effect/tsgo@0.76.2` enforces Effect diagnostics, type checking, and type-aware lint rules in `bun run check`, with `strict` and `exactOptionalPropertyTypes` enabled in `tsconfig.json` and `bun run typecheck:ts6` verifying TypeScript 6 parity in CI.

## Service-Driven Effect standard

Application capabilities, external integrations, and infrastructure bindings are modeled as `Context.Service` interfaces backed by composable `Layer`s (`.layer` for production and `.testLayer` for deterministic tests):

- **Database & storage:** `Db` (`@effect/sql-d1` `D1Client` plus a `DB.batch(...)` helper for atomic multi-statement writes), `Vectorize`, `ArtworkR2`, and `IntakeEvidenceR2`. Never assume interactive SQL transactions in D1 (`SqlClient.withTransaction` is unsupported); use `D1Client.batch([...])` or the repository batch helper.
- **HTTP & time:** All outgoing HTTP uses `effect/http` `HttpClient` (no raw `fetch()` in application services) and all current-time reads inside Effect programs use Effect `Clock` (`Clock.currentTimeMillis`, `DateTime.now`).
- **Domain & external clients:** `ConciergeModel`, `BackgroundProviders` (TMDB, Serper, Wikidata, Alternativa Teatral), `TelegramBotClient`, `ChatDeliveryClient`, and `Telemetry`.
- **Schemas:** All application-owned validation and domain models use Effect `Schema` (`Schema.Struct`, constrained branded schemas, `Schema.TaggedError`, `Schema.TaggedStruct`, `Schema.TaggedUnion`). Third-party SDKs (Vercel AI SDK `ai` and MCP `@modelcontextprotocol/server`) consume Effect `Schema` via `Schema.toStandardSchemaV1` and `Schema.toStandardJSONSchemaV1`; `zod` is not used for app-owned schemas.
- **Tracing & spans:** Reusable effectful functions use `Effect.fn("Domain.operation")` so stack traces and telemetry spans attach cleanly, with `Effect.fnUntraced` reserved for tight internal helpers.

## Worker vs. Durable Object runtime lifetimes

- **Stateless Workers (`web`, `jobs`, `mcp`, `telegram` HTTP):** Never cache request-scoped `env` bindings, D1 clients, HTTP clients, or caller identity in a module-level `ManagedRuntime`. Build and provide request-scoped layers per request (or per `step.do` invocation) and dispose cleanly, collapsing `Effect.runPromise` calls to outer framework/platform entrypoints.
- **Durable Objects (`ChatDelivery`, `TelegramInbox`):** Construct one lazy per-instance `ManagedRuntime` inside `ctx.blockConcurrencyWhile(...)`, backed by a `DoContext` layer wrapping Durable Object `state`, `env`, and DO storage/alarms. Keep DO lifecycle methods decoupled behind exported layers so `@anomaly/tear-cloudflare` can boot and drive them deterministically.

## Cloudflare durability ownership

Cloudflare platform primitives remain the durability authority:

- **Workflows & Queues:** Do not wrap Cloudflare Workflow `step.do` callbacks or Queue consumers in `Effect.retry(...)` or `Schedule` repeat loops; let errors surface so Cloudflare owns durable step retries, backoff, and checkpoints. Use bounded `Effect.retry` / `HttpClient.retryTransient` only on proven-idempotent request-scoped HTTP leaves.
- **Durable Objects & Effect UI target architecture:** DO storage, alarms, and request fences own server-side persistence, while pure transition helpers model explicit state machines without a competing effect runtime. On the frontend, BA Eventos targets `@effect/ui`, `@effect/ui-kit`, and `@effect/ui-devtools` (replacing Svelte 5 runes and XState v6 client actors route-by-route): components declare `Schema`-backed props, Model, messages, and events with pure `init`/`update`/`view`, side effects run as `Command.Service` / `Query.Service` layers, HTTP/RPC boundaries use `effect/http-api` and `effect/rpc`, SSR/hydration runs via `HtmlServerVite` + `HtmlServerHttp`, and behavior is verified with Story/Scene/Play tests (`@effect/ui/testing` and `@effect/ui/html/testing`).

### Initial page hydration

The browser loads the page for the current route before it starts hydration. If the page script still fails after recovery, or the browser cannot record a retry, it keeps the server-rendered HTML and metadata, including the canonical link and JSON-LD. Native links still work, but controls that need JavaScript do not.

The same lazy page loader handles failures on direct visits, in-app links, and Back and Forward navigation. It retries by reloading the current destination once per pathname in the tab. It records the attempt in session storage before reloading and does not reload if the attempt already exists, storage is unavailable, or the current route no longer needs the failed page script. An in-app failure that cannot retry shows the existing error and **Recargar** link, which requests a fresh document. A successful page script load clears the flag for the current destination only, so a later deploy can recover without a persistent missing script causing a reload loop.

## Unstable-module allowlist

`@effect/tsgo` replaces the old `effect/unstable/*` text rule with the type-aware `effecttsgo/unstable-api-usage` rule. Experimental/unstable modules are disallowed in `src/` unless explicitly allowlisted in `oxlint.config.ts` with a documented rationale:

| File / scope | Allowlisted module | Rationale |
| --- | --- | --- |
| `src/shared/lib/effect/db.ts` | `@effect/sql-d1` (`D1Client`) | Adapter boundary wrapping Cloudflare D1 bindings into the `Db` service + `batch` helper. |
| `src/shared/lib/effect/http.ts`, `src/shared/runtime/{background,concierge,do-runtime,worker-runtime}.ts`, `src/features/telegram/effect-client.ts` | `effect/http` (`HttpClient`, `FetchHttpClient`) | Adapter boundary routing all server HTTP through Effect `HttpClient` with Fiber cancellation and `testHttpClientLayer` injection. |
| `src/effect-ui/**`, `tests/effect-ui/**`, `alchemy.run.ts` | `@effect/ui`, `@effect/ui-kit`, `@effect/ui-devtools`, `effect/http-api`, `effect/rpc`, `alchemy` | Wave 4+ Effect UI shell, SSR/hydration, HTTP API, RPC boundary, and Alchemy Cloudflare IaC stack (allowlisted in `oxlint.config.ts`). |


## Layered module boundaries

Production modules under `src/` form a strict 5-layer DAG enforced in CI by `baeventos/no-layer-inversion` (in `scripts/oxlint-plugin-baeventos.mjs` and `oxlint.config.ts`):

- **Layer 0 (Foundations & Contracts):** `src/shared/copy/` (bilingual copy catalog, zero internal dependencies) <- `src/shared/domain/` <- `src/shared/lib/*` core utilities & `src/shared/config/` <- `src/shared/contracts/` (`primitives.ts`, `agenda.ts`, `canonical-chat.ts`, `chat-delivery.ts`, `public-catalog.ts`, `venue.ts`, `search-filters.ts`, `intake.ts`, `user.ts`, `channels.ts`).
- **Layer 1 (Infrastructure, Persistence & Runtime):** `src/shared/lib/{effect,feedback,client-db}/` <- `src/shared/lib/{search,ai}/` <- `src/shared/lib/db/` (server-only D1) <- `src/shared/lib/background/` <- `src/shared/runtime/` (Worker and Durable Object live layer composition). Browser UI is blocked from importing `src/shared/lib/db/` by `baeventos/no-browser-server-imports`; client IndexedDB/Dexie stores live in `src/shared/lib/client-db/`.
- **Layer 2 (Domain Features & Pipelines):** `src/features/{auth,events,import/scrapers}/` <- `src/features/{discovery,import/core}/` <- `src/features/{sitemap,chat,import/intake}/`.
- **Layer 3 (Channel Surfaces & Web Presentation):** `src/effect-ui/api/` <- `src/effect-ui/{App,pages,components,services,routes,i18n}/`, `src/features/telegram/`, and `src/features/instagram-publisher/`.
- **Layer 4 (Workers & Production Entrypoints):** `src/effect-ui/{worker,entry.server,server}/`, `src/chat-delivery-worker/`, `src/jobs-worker/`, `src/mcp-worker/`, and `src/telegram-worker/`.

## Verification commands

```sh
bun run check            # effect-tsgo typecheck + type-aware oxlint + oxfmt --check + debt:check
bun run typecheck:ts6    # TypeScript 6 parity check
bun run test             # deterministic Vitest suite
bun run test:tear        # real-workerd Durable Object concurrency suites (50 runs, parallel)
bun run test:tear:deep   # deep concurrency suites (200 runs, nightly)
bun run cloudflare:ci    # tests + check + whitespace check
bun run build            # production Cloudflare bundle
```
