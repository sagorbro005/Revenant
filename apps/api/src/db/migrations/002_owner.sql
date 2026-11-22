-- REVENANT migration 002: process ownership of running collections.
-- A running collection records which importer owns it and when that owner last showed it was alive.
-- Recovery may only interrupt collections whose owner is gone or has stopped sending heartbeats.
ALTER TABLE collections ADD COLUMN owner_id TEXT;
ALTER TABLE collections ADD COLUMN owner_pid INTEGER;
ALTER TABLE collections ADD COLUMN owner_host TEXT;
ALTER TABLE collections ADD COLUMN heartbeat_at TEXT;
