-- Extend the receipt field constraint without replaying historical corrections.
-- D1 applies the migration as a batch. The publisher context is empty outside a receipt INSERT.
DROP TRIGGER publisher_catalog_fix_apply;
DROP TRIGGER publisher_catalog_fix_queue_vector;
DROP TRIGGER publisher_fix_open_context;
DROP TRIGGER publisher_fix_close_context;
DROP TRIGGER events_guard_publisher_fields;
DROP TABLE publisher_fix_context;
ALTER TABLE publisher_catalog_fixes RENAME TO publisher_catalog_fixes_before_end_time;

CREATE TABLE publisher_catalog_fixes (
  operation TEXT PRIMARY KEY NOT NULL,
  field TEXT NOT NULL CHECK (field IN ('description_display_es', 'description_display_en', 'description_summary_es',
    'description_summary_en', 'name', 'starts_at', 'price', 'is_free', 'status', 'ends_at')),
  changes TEXT NOT NULL CHECK (json_valid(changes) AND json_type(changes) = 'array' AND json_array_length(changes) BETWEEN 1 AND 40),
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

INSERT INTO publisher_catalog_fixes (rowid, operation, field, changes, applied_at)
SELECT rowid, operation, field, changes, applied_at FROM publisher_catalog_fixes_before_end_time;
DROP TABLE publisher_catalog_fixes_before_end_time;

-- Keep the clear-only invariant in D1 too. An absent JSON value is not an explicit null.
CREATE TRIGGER publisher_fix_end_time_clear_only BEFORE INSERT ON publisher_catalog_fixes
WHEN NEW.field = 'ends_at' AND EXISTS (
  SELECT 1 FROM json_each(NEW.changes) c
  WHERE json_type(c.value, '$.to') IS NOT 'null' OR NOT EXISTS (
    SELECT 1 FROM events e WHERE e.id = json_extract(c.value, '$.id')
      AND e.status = 'scheduled' AND e.ends_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM event_source_evidence x WHERE x.event_id = e.id)
  )
)
BEGIN
  SELECT RAISE(ABORT, 'Publisher end time correction must clear an existing end time on a scheduled intake event');
END;

CREATE TRIGGER publisher_catalog_fix_apply AFTER INSERT ON publisher_catalog_fixes
BEGIN
  INSERT INTO write_context (intake_commit) VALUES (1);
  UPDATE events SET
    description_display_es = CASE WHEN NEW.field = 'description_display_es' THEN fixes.replacement ELSE events.description_display_es END,
    description_display_en = CASE WHEN NEW.field = 'description_display_en' THEN fixes.replacement ELSE events.description_display_en END,
    description_summary_es = CASE WHEN NEW.field = 'description_summary_es' THEN fixes.replacement ELSE events.description_summary_es END,
    description_summary_en = CASE WHEN NEW.field = 'description_summary_en' THEN fixes.replacement ELSE events.description_summary_en END,
    name = CASE WHEN NEW.field = 'name' THEN fixes.replacement ELSE events.name END,
    starts_at = CASE WHEN NEW.field = 'starts_at' THEN fixes.replacement ELSE events.starts_at END,
    ends_at = CASE WHEN NEW.field = 'ends_at' THEN NULL ELSE events.ends_at END,
    price = CASE WHEN NEW.field = 'price' THEN fixes.replacement ELSE events.price END,
    is_free = CASE WHEN NEW.field = 'is_free' THEN fixes.replacement ELSE events.is_free END,
    status = CASE WHEN NEW.field = 'status' THEN fixes.replacement ELSE events.status END,
    search_document = fixes.document,
    embedding_version = fixes.version
  FROM (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.to') AS replacement,
    json_extract(value, '$.document') AS document, json_extract(value, '$.version') AS version FROM json_each(NEW.changes)) AS fixes
  WHERE events.id = fixes.id;
  DELETE FROM write_context;
END;

CREATE TRIGGER IF NOT EXISTS publisher_catalog_fix_queue_vector AFTER INSERT ON publisher_catalog_fixes
BEGIN
  INSERT INTO vector_sync (event_id)
  SELECT json_extract(value, '$.id') FROM json_each(NEW.changes) WHERE json_extract(value, '$.sync') = 'document'
  ON CONFLICT (event_id) DO NOTHING;
  INSERT INTO vector_metadata_sync (event_id)
  SELECT json_extract(change.value, '$.id') FROM json_each(NEW.changes) change
  WHERE json_extract(change.value, '$.sync') = 'metadata'
    AND NOT EXISTS (SELECT 1 FROM vector_sync q WHERE q.event_id = json_extract(change.value, '$.id'))
  ON CONFLICT (event_id) DO NOTHING;
END;

CREATE TABLE IF NOT EXISTS publisher_fix_context (
  operation TEXT PRIMARY KEY NOT NULL REFERENCES publisher_catalog_fixes(operation) DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TRIGGER IF NOT EXISTS publisher_fix_open_context BEFORE INSERT ON publisher_catalog_fixes
WHEN NOT EXISTS (SELECT 1 FROM publisher_catalog_fixes WHERE operation = NEW.operation)
BEGIN
  INSERT INTO publisher_fix_context (operation) VALUES (NEW.operation);
END;

CREATE TRIGGER IF NOT EXISTS events_guard_publisher_fields BEFORE UPDATE OF
  name, starts_at, ends_at, price, is_free, status, description_display_es, description_display_en,
  description_summary_es, description_summary_en ON events
WHEN NOT EXISTS (SELECT 1 FROM publisher_fix_context c JOIN publisher_catalog_fixes f USING (operation))
  AND EXISTS (SELECT 1 FROM publisher_field_lock WHERE event_id = OLD.id AND CASE field
    WHEN 'name' THEN NEW.name IS NOT OLD.name
    WHEN 'starts_at' THEN NEW.starts_at IS NOT OLD.starts_at
    WHEN 'ends_at' THEN NEW.ends_at IS NOT OLD.ends_at
    WHEN 'price' THEN NEW.price IS NOT OLD.price OR NEW.is_free IS NOT OLD.is_free
    WHEN 'is_free' THEN NEW.price IS NOT OLD.price OR NEW.is_free IS NOT OLD.is_free
    -- Only elapsed time can bypass the status lock. A write that changes any aging input is not aging.
    -- Mirror markPastEvents: explicit end first, then the timed/date-only fallback. CABA midnight is 03:00 UTC.
    WHEN 'status' THEN NEW.status IS NOT OLD.status AND NOT (
      OLD.status = 'scheduled' AND NEW.status = 'past'
      AND NEW.starts_at IS OLD.starts_at AND NEW.ends_at IS OLD.ends_at
      AND NEW.time_tba IS OLD.time_tba AND NEW.is_all_day IS OLD.is_all_day
      AND EXISTS (
        SELECT 1 FROM (SELECT (OLD.time_tba = 1 OR coalesce(OLD.is_all_day, 0) = 1) AS date_only)
        WHERE (OLD.ends_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND (NOT date_only OR
          OLD.starts_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-3 hours', 'start of day', '+3 hours')))
          OR (OLD.ends_at IS NULL AND NOT date_only AND OLD.starts_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-4 hours'))
          OR (OLD.ends_at IS NULL AND date_only AND OLD.starts_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-28 hours'))
      ))
    WHEN 'description_display_es' THEN NEW.description_display_es IS NOT OLD.description_display_es
    WHEN 'description_display_en' THEN NEW.description_display_en IS NOT OLD.description_display_en
    WHEN 'description_summary_es' THEN NEW.description_summary_es IS NOT OLD.description_summary_es
    WHEN 'description_summary_en' THEN NEW.description_summary_en IS NOT OLD.description_summary_en
    ELSE 0 END)
BEGIN
  -- Abort unfiltered writes (including old Workers) before any catalog or vector queue changes can commit.
  SELECT RAISE(ABORT, 'Publisher-corrected event field is locked');
END;

-- The legacy receipt trigger clears write_context just after updating the event. Make the lock durable and close
-- the publisher override at that point, inside the same receipt INSERT. No sibling trigger ordering is needed.
CREATE TRIGGER IF NOT EXISTS publisher_fix_close_context AFTER DELETE ON write_context
WHEN EXISTS (SELECT 1 FROM publisher_fix_context)
BEGIN
  INSERT INTO publisher_field_lock (event_id, field, operation)
  SELECT e.id, f.field, f.operation FROM publisher_fix_context p
  JOIN publisher_catalog_fixes f USING (operation), json_each(f.changes) c
  JOIN events e ON e.id = json_extract(c.value, '$.id') WHERE true
  ON CONFLICT (event_id, field) DO UPDATE SET operation = excluded.operation;
  DELETE FROM publisher_fix_context;
END;
