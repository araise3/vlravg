-- Riot ID suggestions were removed on 30 Dec 2026; this undoes 0028. Run it
-- only after the code without /api/player-suggest is live.
DROP INDEX IF EXISTS rr_players_riot_id;
DROP TABLE IF EXISTS suggest_exclusions;
