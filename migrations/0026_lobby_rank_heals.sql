-- Ranks and RR of matches that Vesper missed, from HenrikDev's RR histories
-- (docs/rank-healing.md). One row per match and player whose rank before the
-- match wasn't sent.
CREATE TABLE IF NOT EXISTS lobby_rank_heals (
  match_id TEXT NOT NULL,
  player TEXT NOT NULL,
  started INTEGER NOT NULL,        -- match start, ms since 1970
  region TEXT NOT NULL,
  platform TEXT NOT NULL,
  expected INTEGER NOT NULL,       -- the rank in the match itself
  tier INTEGER,                    -- before the match, like rr; NULL: not known
  rr INTEGER,
  tier_after INTEGER,
  rr_after INTEGER,
  source TEXT,                     -- match (unranked there) | saved | live | stored
  page INTEGER NOT NULL DEFAULT 1, -- to read next: 0 the live window, then stored pages
  tries INTEGER NOT NULL DEFAULT 0,
  next_try INTEGER,                -- ms since 1970; NULL: finished
  PRIMARY KEY (match_id, player)
);
CREATE INDEX IF NOT EXISTS lobby_rank_heals_open ON lobby_rank_heals(player) WHERE next_try IS NOT NULL;
CREATE INDEX IF NOT EXISTS lobby_ranks_player ON lobby_ranks(player);
