-- A PC with access to Vesper may send, instead of an account on a list
-- (docs/lobby-ranks.md). This drops the three tables of 0024, so check first
-- that nothing was sent yet: SELECT COUNT(*) FROM lobby_ranks
DROP TABLE IF EXISTS lobby_rank_accounts;
DROP TABLE IF EXISTS lobby_rank_keys;
DROP TABLE IF EXISTS lobby_ranks;
-- The PCs that have sent, by the SHA-256 of their key (scripts/lobby-ranks.mjs).
CREATE TABLE IF NOT EXISTS lobby_rank_pcs (
  pc TEXT PRIMARY KEY,
  first_used TEXT NOT NULL,
  day TEXT NOT NULL,               -- UTC day the uploads are counted for
  uploads INTEGER NOT NULL,
  blocked INTEGER NOT NULL DEFAULT 0
);
-- One row per match and PC.
CREATE TABLE IF NOT EXISTS lobby_ranks (
  match_id TEXT NOT NULL,
  pc TEXT NOT NULL,
  player TEXT NOT NULL,            -- the account that played there
  seen INTEGER NOT NULL,           -- when their app first saw the match, ms since 1970
  received_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting','verified','rejected')),
  reason TEXT,
  players TEXT NOT NULL,           -- JSON: id, ours, tier, rr
  differences TEXT NOT NULL,       -- JSON: ranks that aren't the match's
  PRIMARY KEY (match_id, pc)
);
