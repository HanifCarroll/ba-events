ALTER TABLE events ADD COLUMN event_kind TEXT CHECK (event_kind IN (
  'music', 'theater', 'exhibition', 'fair', 'workshop', 'literature', 'film', 'dance', 'talk', 'festival'
));

-- Clearing scope clears event_kind too, without duplicating venue-key trigger logic or advancing updated_at.
DROP TRIGGER events_track_scope_invalidation;
CREATE TRIGGER events_track_scope_invalidation AFTER UPDATE OF scope ON events
WHEN OLD.scope IS NOT NULL AND NEW.scope IS NULL
BEGIN
  UPDATE events SET scope_invalidated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), event_kind = NULL
  WHERE id = NEW.id;
END;
