-- Keep the per-creator UTC daily limit atomic across simultaneous publish requests.
CREATE INDEX IF NOT EXISTS idx_polls_creator_time ON polls(creator_hash, created_at);
CREATE TRIGGER IF NOT EXISTS polls_public_daily_limit
BEFORE INSERT ON polls
WHEN NEW.creator_hash <> '' AND (
  SELECT COUNT(*) FROM polls
  WHERE creator_hash = NEW.creator_hash
    AND created_at >= (NEW.created_at / 86400) * 86400
) >= 5
BEGIN
  SELECT RAISE(ABORT, 'public_daily_limit');
END;
