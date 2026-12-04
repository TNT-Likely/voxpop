-- Keep anonymous retry receipts for the offline reporting window.
-- Aggregate daily, weekly and monthly counters have independent retention.
CREATE TABLE IF NOT EXISTS app_activity_receipts (
  day         TEXT NOT NULL,
  batch_id    TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (day, batch_id)
) WITHOUT ROWID;
