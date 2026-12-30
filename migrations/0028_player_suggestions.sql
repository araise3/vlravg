-- Riot ID suggestions in the search box (docs/player-suggestions.md).
CREATE INDEX IF NOT EXISTS rr_players_riot_id ON rr_players(lower(name),lower(tag));
-- Accounts never suggested (on request). PUUIDs in lower case. Searching for
-- their Riot ID still works.
CREATE TABLE IF NOT EXISTS suggest_exclusions (
  puuid TEXT PRIMARY KEY,
  added_at TEXT NOT NULL
);
