---
name: additive-d1-migrations
subject: SQL migration files under migrations/ and schema evolution changes for BA Eventos D1 databases.
requirement: Write every D1 migration as an additive change (`CREATE TABLE`, `ALTER TABLE ... ADD COLUMN`, new indexes, or additive triggers/views) that never drops or rewrites existing rows or columns needed by currently running Workers.
applicability: Destructive cleanup or backfill mutations belong in explicit operator scripts or Workflows after verifying production backups, never in automatic numbered migrations.
purpose: Allows `migrations/` to be applied before deploying new Workers without breaking live Workers or losing production catalog and intake data.
---
