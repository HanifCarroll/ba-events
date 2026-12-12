-- Tier 1 verification snapshot metadata and content-change hashing on event_liveness_checks.

ALTER TABLE event_liveness_checks ADD COLUMN content_hash TEXT;
ALTER TABLE event_liveness_checks ADD COLUMN verification_tier TEXT NOT NULL DEFAULT 'tier0' CHECK (verification_tier IN ('tier0', 'tier1'));
ALTER TABLE event_liveness_checks ADD COLUMN availability TEXT CHECK (availability IS NULL OR availability IN ('available', 'sold_out', 'unknown'));
ALTER TABLE event_liveness_checks ADD COLUMN observed_status TEXT CHECK (observed_status IS NULL OR observed_status IN ('scheduled', 'canceled', 'postponed', 'uncertain'));
ALTER TABLE event_liveness_checks ADD COLUMN evidence_excerpt TEXT;
ALTER TABLE event_liveness_checks ADD COLUMN detected_change_json TEXT;
ALTER TABLE event_liveness_checks ADD COLUMN observe_only INTEGER NOT NULL DEFAULT 0 CHECK (observe_only IN (0, 1));
