-- Visitor issue reports driving urgent freshness verification and deduplicated operator alerts.

CREATE TABLE event_issue_reports (
  id TEXT PRIMARY KEY NOT NULL,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  issue_type TEXT NOT NULL CHECK (issue_type IN ('canceled', 'wrong_time', 'wrong_venue', 'sold_out', 'other')),
  note TEXT,
  ip_hash TEXT NOT NULL,
  locale TEXT CHECK (locale IS NULL OR locale IN ('es', 'en')),
  alerted_at TEXT CHECK (alerted_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', alerted_at) IS alerted_at),
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at)
) STRICT;

CREATE INDEX event_issue_reports_event_created_idx
  ON event_issue_reports (event_id, created_at);

CREATE INDEX event_issue_reports_dedupe_idx
  ON event_issue_reports (event_id, ip_hash, created_at);
