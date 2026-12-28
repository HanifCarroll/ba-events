# Docs

Start with [exploring the code](getting-started.md), [architecture](architecture.md), and [contributing](../CONTRIBUTING.md).

**Decision history:** [`decisions.md`](./decisions.md) — a newest-first log of architectural decisions; older entries describe historical implementations.

## Current

- [`../DESIGN.md`](../DESIGN.md) — design system source of truth (semantic OKLCH tokens in `src/effect-ui/app.css`, shared primitives, page shells, and the synced Elyx library in `docs/design/`)
- [`../VOICE.md`](../VOICE.md) — brand and voice guide (core values, Rioplatense `es-AR` and `en` dialect rules, audience anchor, anti-vocabulary, and tone matrix)
- [`development.md`](./development.md) — stack, checks, chat diagnosis, search configuration, and canonical contracts
- [`effect-4.md`](./effect-4.md) — version-matched Effect boundaries and deliberate exceptions
- [`state-machines.md`](./state-machines.md) — XState ownership, audit coverage and persistence boundaries
- [`applied-ai-engineering-work.md`](./applied-ai-engineering-work.md) — remaining work and verification receipts

Canonical chat contract and trust model:

- [`canonical-response.md`](./canonical-response.md) — the field-by-field v4 chat response schema
- [`chat-trust-boundary.md`](./chat-trust-boundary.md) — what the server validates vs. trusts
- [`chat-streaming.md`](./chat-streaming.md) — streaming/token lifecycle
- [`chat-persistence-migration.md`](./chat-persistence-migration.md) — guest reply + reasoning persistence
- [`follow-up-display-groups.md`](./follow-up-display-groups.md) — follow-up reference rendering

Broader architecture and planning:

- [`agent-native-architecture.md`](./agent-native-architecture.md)
- [`constrained-semantic-retrieval-plan.md`](./constrained-semantic-retrieval-plan.md)
- [`simplification-plan.md`](./simplification-plan.md)
- [`analytics.md`](./analytics.md)
- [`concierge-evals.md`](./concierge-evals.md)
- [`event-import-enrichment.md`](./event-import-enrichment.md)
- [`deployment.md`](./deployment.md)
- [`d1.md`](./d1.md) — the D1 baseline schema, triggers, test harness, and staging database for the move off Supabase
- [`seo.md`](./seo.md)

## Archived

Pre-SvelteKit planning docs from the React (TanStack Start) era live in [`archive/`](./archive/). They are kept for history only — do not treat them as current spec.
