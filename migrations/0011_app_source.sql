-- Keep response attribution when short-lived analytics events are pruned.
ALTER TABLE responses ADD COLUMN source_app TEXT NOT NULL DEFAULT '';
ALTER TABLE responses ADD COLUMN source_channel TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN source_app TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN source_channel TEXT NOT NULL DEFAULT '';
