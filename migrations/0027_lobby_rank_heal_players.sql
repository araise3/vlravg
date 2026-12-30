-- Accounts whose missing exact lobby ranks are filled in without a search and
-- without uploads from Vesper (docs/rank-healing.md, "Listed accounts").
CREATE TABLE IF NOT EXISTS lobby_rank_heal_players (
  player TEXT PRIMARY KEY,
  since TEXT NOT NULL,             -- matches from here on, ISO like rr_history.date
  added_at TEXT NOT NULL
);
