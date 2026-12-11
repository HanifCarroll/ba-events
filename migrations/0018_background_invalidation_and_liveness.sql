-- Background invalidation on source fingerprint changes, plus imminent-event liveness check tracking.

ALTER TABLE event_background
  ADD COLUMN invalidated_at TEXT
  CHECK (invalidated_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', invalidated_at) IS invalidated_at);

CREATE INDEX event_background_invalidated_idx
  ON event_background (invalidated_at)
  WHERE invalidated_at IS NOT NULL;

-- Mirrors buildEventSourceFingerprint (src/shared/lib/background/enrich-event.ts).
-- Writes only to event_background so events.updated_at and intake revision checks stay untouched.
CREATE TRIGGER events_invalidate_background AFTER UPDATE OF
  name, event_kind, venue_id, location_hidden, location_tba,
  ticket_url, performers, organizer_name, description_es
ON events
WHEN NEW.name IS NOT OLD.name
  OR NEW.event_kind IS NOT OLD.event_kind
  OR NEW.venue_id IS NOT OLD.venue_id
  OR NEW.location_hidden IS NOT OLD.location_hidden
  OR NEW.location_tba IS NOT OLD.location_tba
  OR NEW.ticket_url IS NOT OLD.ticket_url
  OR NEW.performers IS NOT OLD.performers
  OR NEW.organizer_name IS NOT OLD.organizer_name
  OR NEW.description_es IS NOT OLD.description_es
BEGIN
  UPDATE event_background
  SET invalidated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE event_id = NEW.id;
END;

CREATE TABLE event_liveness_checks (
  event_id TEXT PRIMARY KEY NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  checked_url TEXT NOT NULL,
  check_kind TEXT NOT NULL CHECK (check_kind IN ('luma_api', 'meetup_page', 'ticket_or_event_page')),
  outcome TEXT NOT NULL CHECK (outcome IN (
    'ok', 'canceled', 'postponed', 'sold_out', 'not_found', 'blocked', 'error'
  )),
  http_status INTEGER,
  signal TEXT,
  consecutive_not_found INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_not_found >= 0),
  status_applied INTEGER NOT NULL DEFAULT 0 CHECK (status_applied IN (0, 1)),
  checked_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', checked_at) IS checked_at),
  updated_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at)
) STRICT;

CREATE INDEX event_liveness_checks_checked_at_idx ON event_liveness_checks (checked_at);
CREATE INDEX event_liveness_checks_outcome_idx ON event_liveness_checks (outcome, checked_at);
