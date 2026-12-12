---
name: no-request-scoped-worker-caching
subject: Effect ManagedRuntime instances, layers, and module-level caches in Cloudflare Workers and Durable Objects.
requirement: Do not store request-scoped `env` bindings, D1 clients, HTTP clients, or caller identity inside a module-level `ManagedRuntime` or cache on stateless Workers; construct and dispose request-scoped layers per request. Inside Durable Objects (`ChatDelivery`, `TelegramInbox`), build one lazy per-instance `ManagedRuntime` inside `blockConcurrencyWhile` backed by the instance `state` and `env`.
applicability: Stateless Worker fetch/scheduled handlers and Workflow `step.do` entrypoints vs. stateful Durable Object classes.
purpose: Prevents cross-request binding/identity leaks in stateless isolates while preserving single-instance lifecycle safety and concurrency serialization inside Durable Objects.
---
