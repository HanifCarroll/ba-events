---
name: use-d1-batch-for-atomic-writes
subject: Multi-statement atomic database writes against Cloudflare D1 (`@effect/sql-d1` or `D1Database`).
requirement: Use `D1Client.batch([...])` (or the repository D1 batch helper wrapping native `DB.batch(...)`) for atomic multi-statement writes instead of `SqlClient.withTransaction` or interactive `BEGIN`/`COMMIT` SQL transactions.
applicability: All production, staging, and Miniflare D1 write paths.
purpose: Cloudflare D1 does not support interactive multi-roundtrip SQL transactions; `DB.batch` is the single-request atomic execution primitive.
---
