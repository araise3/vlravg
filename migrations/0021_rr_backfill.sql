-- One-time RR backfill per searched player (docs/rr-backfill.md): how far
-- /api/rr-backfill has paged through HenrikDev's stored RR history. Keyed by
-- region too, because RR history is per region and a player can transfer.
-- Apply before deploying the code that uses it.
CREATE TABLE IF NOT EXISTS rr_backfill (
  puuid TEXT NOT NULL,
  region TEXT NOT NULL,
  platform TEXT NOT NULL,
  next_page INTEGER NOT NULL DEFAULT 1,
  complete INTEGER NOT NULL DEFAULT 0,
  saved INTEGER NOT NULL DEFAULT 0, -- payouts this backfill added
  updated_at TEXT NOT NULL,
  PRIMARY KEY (puuid,region,platform)
);
