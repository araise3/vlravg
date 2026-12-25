-- Matches HenrikDev's stored index lists but whose detail is a 404
-- (docs/match-coverage.md). Without this table they are asked for again on
-- every search and the act is never certified, as before.
CREATE TABLE IF NOT EXISTS match_unavailable (
  match_id TEXT NOT NULL,
  region TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  next_attempt_at TEXT NOT NULL,
  PRIMARY KEY (match_id,region)
);
