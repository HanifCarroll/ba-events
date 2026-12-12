-- Calendar-aware Instagram imminent-show polling budget and shared event freshness queue.

ALTER TABLE intake_policy
  ADD COLUMN imminent_slots_per_run INTEGER NOT NULL DEFAULT 60
  CHECK (imminent_slots_per_run BETWEEN 0 AND 250);

CREATE TABLE event_freshness_queue (
  event_id TEXT PRIMARY KEY NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent', 'high', 'normal')),
  reason TEXT NOT NULL CHECK (reason IN (
    'imminent', 'missing_from_catalog', 'blocked', 'js_shell', 'text_changed', 'user_report'
  )),
  needs_tier1 INTEGER NOT NULL DEFAULT 0 CHECK (needs_tier1 IN (0, 1)),
  requested_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', requested_at) IS requested_at),
  claimed_at TEXT CHECK (claimed_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', claimed_at) IS claimed_at),
  updated_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at)
) STRICT;

CREATE INDEX event_freshness_queue_tier_idx
  ON event_freshness_queue (needs_tier1, priority, requested_at);
CREATE INDEX event_freshness_queue_claimed_idx
  ON event_freshness_queue (claimed_at)
  WHERE claimed_at IS NOT NULL;
