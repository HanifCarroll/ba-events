-- Adaptive per-source polling and profile-scraper support for Instagram intake.
-- Additive columns on instagram_sources plus expanded intake_policy settings.

ALTER TABLE instagram_sources ADD COLUMN poll_interval_days INTEGER NOT NULL DEFAULT 3 CHECK (poll_interval_days BETWEEN 1 AND 14);
ALTER TABLE instagram_sources ADD COLUMN last_polled_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', last_polled_at) IS last_polled_at);
ALTER TABLE instagram_sources ADD COLUMN last_post_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', last_post_at) IS last_post_at);
ALTER TABLE instagram_sources ADD COLUMN next_poll_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', next_poll_at) IS next_poll_at);
ALTER TABLE instagram_sources ADD COLUMN consecutive_empty_polls INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_empty_polls >= 0);

CREATE INDEX instagram_sources_due ON instagram_sources (next_poll_at, last_polled_at, username) WHERE enabled = 1;

-- Rebuild the single-row intake_policy table to widen max_sources (up to 2000) and add profile-scraper policy fields.
ALTER TABLE intake_policy RENAME TO intake_policy_before_profile_polling;

CREATE TABLE intake_policy (
  id INTEGER PRIMARY KEY NOT NULL DEFAULT 1 CHECK (id = 1),
  publishing_enabled INTEGER NOT NULL DEFAULT 0 CHECK (publishing_enabled IN (0, 1)),
  collection_enabled INTEGER NOT NULL DEFAULT 0 CHECK (collection_enabled IN (0, 1)),
  max_sources INTEGER NOT NULL DEFAULT 20 CHECK (max_sources BETWEEN 1 AND 2000),
  posts_per_source INTEGER NOT NULL DEFAULT 20 CHECK (posts_per_source BETWEEN 1 AND 20),
  run_cap_usd REAL NOT NULL DEFAULT 0.35 CHECK (run_cap_usd BETWEEN 0.01 AND 5),
  monthly_cap_usd REAL NOT NULL DEFAULT 5 CHECK (monthly_cap_usd BETWEEN 0.01 AND 100),
  actor_build TEXT NOT NULL DEFAULT '0.0.679',
  data_detail_level TEXT NOT NULL DEFAULT 'detailedData' CHECK (data_detail_level IN ('basicData', 'detailedData')),
  collector_actor TEXT NOT NULL DEFAULT 'apify~instagram-profile-scraper' CHECK (collector_actor IN ('apify~instagram-profile-scraper', 'apify~instagram-post-scraper')),
  profile_actor_build TEXT NOT NULL DEFAULT '0.0.695',
  max_sources_per_run INTEGER NOT NULL DEFAULT 250 CHECK (max_sources_per_run BETWEEN 1 AND 1000)
) STRICT;

INSERT INTO intake_policy (
  id, publishing_enabled, collection_enabled, max_sources, posts_per_source,
  run_cap_usd, monthly_cap_usd, actor_build, data_detail_level
)
SELECT
  id, publishing_enabled, collection_enabled, max_sources, posts_per_source,
  run_cap_usd, monthly_cap_usd, actor_build, data_detail_level
FROM intake_policy_before_profile_polling;

DROP TABLE intake_policy_before_profile_polling;
