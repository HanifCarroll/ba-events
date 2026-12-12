---
name: no-effect-retry-in-workflow-steps
subject: Effect programs invoked inside Cloudflare Workflow `step.do` callbacks or Queue consumers.
requirement: Do not wrap an entire Cloudflare Workflow `step.do` callback or Queue consumer body in `Effect.retry(...)` or `Schedule` repeat loops; let step/queue failures surface so Cloudflare owns durable retries, backoff, and checkpoints.
applicability: Short-lived, proven-idempotent request-scoped HTTP leaf calls (such as `HttpClient.retryTransient`) are allowed when bounded within a single request attempt.
purpose: Prevents multiplicative retry amplification across Cloudflare Workflow durable retries and inner Effect schedules.
---
