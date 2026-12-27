-- BA Eventos weekly newsletter pilot: double opt-in subscribers, post-confirmation
-- preferences, and idempotent weekly broadcast ledger.

CREATE TABLE newsletter_subscribers (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  locale TEXT NOT NULL CHECK (locale IN ('es', 'en')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'unsubscribed', 'bounced', 'complained')),
  signup_path TEXT,
  signup_barrio TEXT,
  preferred_barrios TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(preferred_barrios) AND json_type(preferred_barrios) = 'array'),
  preferred_kinds TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(preferred_kinds) AND json_type(preferred_kinds) = 'array'),
  prefer_free INTEGER NOT NULL DEFAULT 0 CHECK (prefer_free IN (0, 1)),
  resend_contact_id TEXT,
  needs_resend_suppression INTEGER NOT NULL DEFAULT 0 CHECK (needs_resend_suppression IN (0, 1)),
  resend_sync_lease_until TEXT CHECK (resend_sync_lease_until IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', resend_sync_lease_until) IS resend_sync_lease_until),
  confirm_token_hash TEXT,
  confirm_token_expires_at TEXT CHECK (confirm_token_expires_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', confirm_token_expires_at) IS confirm_token_expires_at),
  prefs_token_hash TEXT,
  prefs_token_expires_at TEXT CHECK (prefs_token_expires_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', prefs_token_expires_at) IS prefs_token_expires_at),
  consented_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', consented_at) IS consented_at),
  confirmed_at TEXT CHECK (confirmed_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', confirmed_at) IS confirmed_at),
  unsubscribed_at TEXT CHECK (unsubscribed_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', unsubscribed_at) IS unsubscribed_at),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at)
) STRICT;

CREATE INDEX idx_newsletter_subscribers_status_locale
  ON newsletter_subscribers (status, locale);

CREATE INDEX idx_newsletter_subscribers_confirm_token
  ON newsletter_subscribers (confirm_token_hash)
  WHERE confirm_token_hash IS NOT NULL;

CREATE INDEX idx_newsletter_subscribers_prefs_token
  ON newsletter_subscribers (prefs_token_hash)
  WHERE prefs_token_hash IS NOT NULL;

CREATE INDEX idx_newsletter_subscribers_needs_suppression
  ON newsletter_subscribers (id)
  WHERE needs_resend_suppression = 1;

CREATE TABLE newsletter_issues (
  id TEXT PRIMARY KEY NOT NULL,
  week_friday TEXT NOT NULL CHECK (length(week_friday) = 10),
  locale TEXT NOT NULL CHECK (locale IN ('es', 'en')),
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'skipped', 'failed')),
  subject TEXT NOT NULL,
  event_ids TEXT NOT NULL CHECK (json_valid(event_ids) AND json_type(event_ids) = 'array'),
  recipient_count INTEGER NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
  resend_broadcast_id TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  sent_at TEXT CHECK (sent_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', sent_at) IS sent_at),
  UNIQUE (week_friday, locale)
) STRICT;

CREATE INDEX idx_newsletter_issues_week_status
  ON newsletter_issues (week_friday, status);
