-- Older polls are still managed only by the site administrator.
ALTER TABLE polls ADD COLUMN owner_browser_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE polls ADD COLUMN owner_link_nonce TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_polls_owner ON polls(owner_browser_hash, created_at DESC, id)
  WHERE owner_browser_hash <> '';
