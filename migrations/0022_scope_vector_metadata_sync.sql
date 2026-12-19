-- Queue a metadata-only Vectorize sync atomically whenever an event's scope changes
-- (judgments, rule-version retirements, or event/venue/evidence invalidation triggers).
CREATE TRIGGER IF NOT EXISTS events_queue_scope_vector_metadata
AFTER UPDATE OF scope ON events
WHEN OLD.scope IS NOT NEW.scope
BEGIN
  INSERT INTO vector_metadata_sync (event_id) VALUES (NEW.id)
  ON CONFLICT (event_id) DO NOTHING;
END;
