# Exploring the code

The repository is public so you can inspect the implementation behind [baeventos.com](https://baeventos.com). Start with the [architecture overview](architecture.md) and its code map. The checks and component gallery below let you explore locally without production accounts or credentials.

## 1. Run the checks

Install Bun 1.3.14, clone the repository, and run:

```sh
bun install --frozen-lockfile
bun run cloudflare:ci
```

`cloudflare:ci` runs the deterministic Vitest suite on Node (split into fast `unit`, `unit-isolated`, and pre-migrated Miniflare `d1` projects; run `bun run test:fast` or `bun run test:d1` directly), native `effect-tsgo` type checking and Effect Oxlint, formatting, debt-ledger checks, and whitespace checks. Bilingual copy lives directly in typed TypeScript modules under `src/shared/copy/` with no separate translation generation step. These checks use synthetic fixtures and do not require a real `.env` file. To compile the app without connecting to providers, use placeholder public settings:

```sh
PUBLIC_POSTHOG_KEY= \
PUBLIC_POSTHOG_HOST=https://us.i.posthog.com \
bun run build
```

The build compiles the application; it does not deploy it. These placeholders are for compilation only, not a working app instance.

## 2. Explore the UI

```sh
bun run dev
bun run test:stories
```

`bun run dev` starts the local Effect UI dev server on port 3001 and automatically seeds a persisted local Miniflare D1 database with synthetic Buenos Aires events and PNG posters (`bun run seed:local --reset` recreates the fixture; set `BA_DEV_NO_SEED=1` to opt out). `bun run test:stories` runs deterministic Spanish and English component story suites using synthetic fixtures. See [Component stories](storybook.md) for story testing details.

## Reading the operational code

Deployment files, database migrations, channel integrations, and import jobs are included to show how the hosted product works. They are maintainer references, not a supported installation guide. Self-hosting is outside the project’s scope.

- [Chat streaming](chat-streaming.md) explains durable delivery.
- [The MCP Worker](../src/mcp-worker/index.ts) exposes public event discovery.
- [Import/enrichment](event-import-enrichment.md) describes the catalog pipeline.
- [Deployment](deployment.md) documents the hosted deployment topology.

Deployment and webhook commands target the maintained installation. Live evaluations and imports can call providers, read configured databases, export traces, or incur costs. They are not part of local code exploration. Use the deterministic tests and story fixtures above.

Local environment files, `.dev.vars`, database dumps, traces, and scratch output stay untracked. Production credentials and user data are not needed to inspect or check the code.
