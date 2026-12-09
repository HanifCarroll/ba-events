-- Cultural background enrichment: canonical work/artist entities, per-event background context, and reusable venue profiles.

CREATE TABLE cultural_entities (
  entity_key TEXT PRIMARY KEY NOT NULL,
  entity_kind TEXT NOT NULL CHECK (entity_kind IN ('work', 'artist')),
  work_type TEXT CHECK (work_type IS NULL OR work_type IN (
    'film', 'theater', 'music', 'exhibition', 'dance', 'literature', 'talk', 'festival', 'fair', 'workshop', 'other'
  )),
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  creator TEXT,
  year INTEGER,
  country TEXT,
  original_title TEXT,
  runtime_minutes INTEGER,
  original_language TEXT,
  genres TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(genres) AND json_type(genres) = 'array'),
  summary_es TEXT,
  summary_en TEXT,
  external_links TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(external_links) AND json_type(external_links) = 'object'),
  sources TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sources) AND json_type(sources) = 'array'),
  match_confidence TEXT NOT NULL CHECK (match_confidence IN ('confirmed', 'unverified_title')),
  enrichment_version TEXT NOT NULL,
  refreshed_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', refreshed_at) IS refreshed_at),
  expires_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', expires_at) IS expires_at),
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  updated_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at)
) STRICT;

CREATE INDEX cultural_entities_lookup_idx ON cultural_entities (entity_kind, normalized_name);
CREATE INDEX cultural_entities_expires_idx ON cultural_entities (expires_at);

CREATE TABLE event_background (
  event_id TEXT PRIMARY KEY NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('completed', 'no_match', 'skipped', 'failed')),
  match_confidence TEXT CHECK (match_confidence IS NULL OR match_confidence IN ('confirmed', 'unverified_title')),
  match_signals TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(match_signals) AND json_type(match_signals) = 'array'),
  entity_keys TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(entity_keys) AND json_type(entity_keys) = 'array'),
  context_es TEXT,
  context_en TEXT,
  structured_facts TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(structured_facts) AND json_type(structured_facts) = 'object'),
  sources TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sources) AND json_type(sources) = 'array'),
  search_text TEXT,
  source_fingerprint TEXT NOT NULL,
  enrichment_version TEXT NOT NULL,
  error TEXT,
  enriched_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', enriched_at) IS enriched_at),
  updated_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
  CHECK (search_text IS NULL OR (status = 'completed' AND match_confidence = 'confirmed'))
) STRICT;

CREATE INDEX event_background_status_idx ON event_background (status, match_confidence);
CREATE INDEX event_background_version_idx ON event_background (enrichment_version);

CREATE TABLE venue_profiles (
  venue_id TEXT PRIMARY KEY NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('completed', 'no_match', 'failed')),
  summary_es TEXT,
  summary_en TEXT,
  space_type TEXT CHECK (space_type IS NULL OR space_type IN (
    'independent_theater', 'music_venue', 'jazz_club', 'cultural_center', 'cinema',
    'gallery', 'museum', 'bookstore', 'bar_cultural', 'community_space', 'other'
  )),
  logistics TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(logistics) AND json_type(logistics) = 'object'),
  sources TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sources) AND json_type(sources) = 'array'),
  enrichment_version TEXT NOT NULL,
  enriched_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', enriched_at) IS enriched_at),
  expires_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', expires_at) IS expires_at),
  updated_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at)
) STRICT;

CREATE INDEX venue_profiles_expires_idx ON venue_profiles (expires_at);
