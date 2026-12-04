-- Passive app activity metrics aggregated from GET /api/app/polls.
-- Primary mode (Scheme B, zero-ID): client sends non-identifying period flags (nd/nw/nm)
-- and local open counts (including offline backfill). Server stores only aggregate counters.
-- Legacy fallback (older clients without Scheme B flags): app_seen_daily stores a daily-rotated
-- irreversible HMAC digest (never raw IP/UA) and is pruned after 2 days by the daily cron job.
CREATE TABLE IF NOT EXISTS app_metrics_daily (
  day      TEXT NOT NULL,
  app      TEXT NOT NULL,
  channel  TEXT NOT NULL,
  os       TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  est_dau  INTEGER NOT NULL DEFAULT 0,
  opens    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, app, channel, os)
);
CREATE INDEX IF NOT EXISTS idx_app_metrics_app_day ON app_metrics_daily(app, day);

CREATE TABLE IF NOT EXISTS app_metrics_period (
  granularity TEXT NOT NULL CHECK (granularity IN ('week', 'month')),
  period      TEXT NOT NULL,
  app         TEXT NOT NULL,
  channel     TEXT NOT NULL,
  os          TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 0,
  opens       INTEGER NOT NULL DEFAULT 0,
  requests    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (granularity, period, app, channel, os)
);
CREATE INDEX IF NOT EXISTS idx_app_metrics_period_app ON app_metrics_period(app, granularity, period);

CREATE TABLE IF NOT EXISTS app_seen_daily (
  day      TEXT NOT NULL,
  app      TEXT NOT NULL,
  channel  TEXT NOT NULL,
  os       TEXT NOT NULL,
  day_hash TEXT NOT NULL,
  PRIMARY KEY (day, app, channel, os, day_hash)
);
CREATE INDEX IF NOT EXISTS idx_app_seen_day ON app_seen_daily(day);
