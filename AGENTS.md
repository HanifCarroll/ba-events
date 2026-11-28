# Repository guidance

Use the [BA Eventos glossary](GLOSSARY.md) when naming domain concepts in plans, tickets, code, or documentation.

Use Bun 1.3.14 and the committed lockfile. Read [the development guide](docs/development.md) and the affected specifications under `openspec/specs/` before changing behavior.

Run `bun run cloudflare:ci` and `bun run build` for changes that affect the application or its setup. Keep provider-backed evaluations separate from deterministic tests; do not use production credentials or run imports/deployments as part of a contributor check.

Production deploys only from the `deploy` job in `.github/workflows/ci.yml`, after the checks pass on a push to `main`. Cloudflare Workers Builds and the Trigger.dev GitHub app are disconnected. See [deployment](docs/deployment.md).

Do not commit credentials, user conversations, telemetry exports, or local scratch output. Use synthetic fixtures. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

**Atlas.** This app's screens are mapped in `atlas/atlas.json` and captured by `atlas/capture.sh` (contract: the Atlas repo's `docs/app-contract.md`). A change that adds, removes, or visibly changes a screen or state updates `atlas/atlas.json` (the state, its `sources`, and its flow steps) and the capture code in the same PR, and keeps the atlas test passing. Visual proof can link to the state's Atlas page, `https://atlas.hanifcarroll.com/#/ba-events/states/<state-id>`. Never commit screenshots or capture metadata; the nightly job publishes them.
