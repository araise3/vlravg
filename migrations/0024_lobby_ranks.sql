-- Exact ranks from Vesper (docs/lobby-ranks.md). Kept apart from the trusted
-- HenrikDev evidence: a row is a person's claim, and only rows that fit the
-- archived match are served.
-- The accounts that may send (scripts/lobby-ranks.mjs).
CREATE TABLE IF NOT EXISTS lobby_rank_accounts (
  player TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  computers INTEGER NOT NULL,      -- how many keys may belong to it
  created_at TEXT NOT NULL,
  day TEXT,                        -- UTC day the uploads are counted for
  uploads INTEGER NOT NULL DEFAULT 0
);
-- The keys their apps made, as SHA-256. The first ones an account is used with.
CREATE TABLE IF NOT EXISTS lobby_rank_keys (
  player TEXT NOT NULL,
  hash TEXT NOT NULL,
  first_used TEXT NOT NULL,
  PRIMARY KEY (player, hash)
);
-- One row per match and sender.
CREATE TABLE IF NOT EXISTS lobby_ranks (
  match_id TEXT NOT NULL,
  player TEXT NOT NULL,            -- the sender
  seen INTEGER NOT NULL,           -- when their app first saw the match, ms since 1970
  received_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting','verified','rejected')),
  reason TEXT,
  players TEXT NOT NULL,           -- JSON: id, ours, tier, rr
  differences TEXT NOT NULL,       -- JSON: ranks that aren't the match's
  PRIMARY KEY (match_id, player)
);
