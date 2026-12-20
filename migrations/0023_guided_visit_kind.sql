-- Leave the 0014 column and CHECK intact for Workers still using them. Catalog readers project both columns as event_kind.
ALTER TABLE events ADD COLUMN extended_event_kind TEXT CHECK (extended_event_kind IN ('guided_visit'));

CREATE TRIGGER events_clear_extended_kind AFTER UPDATE OF scope ON events
WHEN OLD.scope IS NOT NULL AND NEW.scope IS NULL AND NEW.extended_event_kind IS NOT NULL
BEGIN
  UPDATE events SET extended_event_kind = NULL WHERE id = NEW.id;
END;

-- The background fingerprint includes the projected kind, not only the legacy column (0018).
CREATE TRIGGER events_invalidate_background_on_extended_kind AFTER UPDATE OF extended_event_kind ON events
WHEN coalesce(NEW.event_kind, NEW.extended_event_kind) IS NOT coalesce(OLD.event_kind, OLD.extended_event_kind)
BEGIN
  UPDATE event_background
  SET invalidated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE event_id = NEW.id;
END;
