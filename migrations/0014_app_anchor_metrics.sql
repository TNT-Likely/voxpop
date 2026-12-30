-- Zero-fingerprint aggregate discovery request counters and store-anchor calibration config.
-- Replaces IP/UA hash deduplication (app_seen_daily) and client-side open counters with pure
-- per-channel aggregate request counts + optional store-reported active anchors (DAU/WAU/MAU).

DROP TABLE IF EXISTS app_seen_daily;

CREATE TABLE IF NOT EXISTS app_feed_requests_daily (
  day     TEXT NOT NULL,
  app     TEXT NOT NULL,
  channel TEXT NOT NULL,
  os      TEXT NOT NULL,
  bucket  TEXT NOT NULL CHECK (bucket IN ('clean', 'legacy')),
  hits    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, app, channel, os, bucket)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_app_feed_req_app_day ON app_feed_requests_daily(app, day);

CREATE TABLE IF NOT EXISTS app_activity_anchors (
  app             TEXT PRIMARY KEY,
  ios_channel     TEXT NOT NULL DEFAULT 'appstore',
  android_channel TEXT NOT NULL DEFAULT 'googleplay',
  ios_opt_in_pct  REAL NOT NULL DEFAULT 100 CHECK (ios_opt_in_pct > 0 AND ios_opt_in_pct <= 100),
  ios_dau         INTEGER NOT NULL DEFAULT 0 CHECK (ios_dau >= 0),
  ios_wau         INTEGER NOT NULL DEFAULT 0 CHECK (ios_wau >= 0),
  ios_mau         INTEGER NOT NULL DEFAULT 0 CHECK (ios_mau >= 0),
  android_dau     INTEGER NOT NULL DEFAULT 0 CHECK (android_dau >= 0),
  android_wau     INTEGER NOT NULL DEFAULT 0 CHECK (android_wau >= 0),
  android_mau     INTEGER NOT NULL DEFAULT 0 CHECK (android_mau >= 0),
  note            TEXT NOT NULL DEFAULT '',
  updated_at      INTEGER NOT NULL
) WITHOUT ROWID;
