# Repository guidance

Use the [BA Eventos glossary](GLOSSARY.md) when naming domain concepts in plans, tickets, code, or documentation, and [DESIGN.md](DESIGN.md) for visual tokens, page shells, shared UI primitives, and the synced Elyx library under `docs/design/` (enforced by `baeventos/no-raw-design-colors` and `tests/design-system-tokens.test.ts`).

- Before writing or editing user-facing UI copy, onboarding, empty states, error messages, transactional emails, SEO metadata, or bot replies, read [VOICE.md](VOICE.md) (and [GLOSSARY.md](GLOSSARY.md) for canonical domain terms).

## Effect, Alchemy, Traits, and Tear

- **Effect 4.2.1:** Read [the installed Effect guide](node_modules/effect/AGENTS.md) and [Effect 4 architecture](docs/effect-4.md) before writing or refactoring services, layers, schemas, HTTP clients, SQL repositories, or Durable Objects. Reference upstream source in `~/projects/.refs/effect` when installed types leave a detail unclear.
- **Effect UI:** Read [the installed Effect UI guide](node_modules/@effect/ui/AGENTS.md) and [Effect 4 architecture](docs/effect-4.md) before building or migrating UI components, HTTP/RPC boundaries, SSR/hydration, or Story/Scene/Play tests. Reference upstream source in `~/projects/.refs/effect-ui` when installed types leave a detail unclear.
- **Traits:** Durable coding conventions and BA Eventos invariants live in [`.agents/traits/`](.agents/traits/) and are configured by [`traits.ts`](traits.ts) (MCP registered in [`.pi/mcp.json`](.pi/mcp.json)). Review changed TypeScript against `.agents/traits/` before committing.
- **Alchemy:** Infrastructure-as-code definitions follow `~/projects/.refs/alchemy` (Cloudflare Workers, D1, R2, Vectorize, Durable Objects, Workflows, Effect UI Cloudflare target).
- **Tear:** Deterministic property and Durable Object / multi-host concurrency model tests use `@anomaly/tear` and `@anomaly/tear-cloudflare`.

## Tooling, checks, and deployment

Use Bun 1.3.14 and the committed lockfile. Read [the development guide](docs/development.md) and the affected specifications under `openspec/specs/` before changing behavior.

Run `bun run cloudflare:ci` and `bun run build` for changes that affect the application or its setup. Keep provider-backed evaluations separate from deterministic tests; do not use production credentials or run imports/deployments as part of a contributor check.

Production deploys only from the `deploy` job in `.github/workflows/ci.yml`, after the checks pass on a push to `main`. Cloudflare Workers Builds and the Trigger.dev GitHub app are disconnected. See [deployment](docs/deployment.md).

Do not commit credentials, user conversations, telemetry exports, or local scratch output. Use synthetic fixtures. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

**Atlas.** This app's screens are mapped in `atlas/atlas.json` and captured by `atlas/capture.sh` (contract: the Atlas repo's `docs/app-contract.md`). A change that adds, removes, or visibly changes a screen or state updates `atlas/atlas.json` (the state, its `sources`, and its flow steps) and the capture code in the same PR, and keeps the atlas test passing. Visual proof can link to the state's Atlas page, `https://atlas.hanifcarroll.com/#/ba-events/states/<state-id>`. Never commit screenshots or capture metadata; the nightly job publishes them.
