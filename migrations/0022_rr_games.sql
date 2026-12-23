-- Compact RR storage (docs/rr-compact-storage.md): one typed row per payout,
-- about 155 bytes with its indexes instead of about 1,330 in rr_history and
-- rr_predecessors. Additive: both old tables stay the source until every row
-- is copied, compared, and the readers have moved.
-- Apply before deploying the code: every RR save also writes these tables.
-- Player, season, map and rank names, stored once.
CREATE TABLE IF NOT EXISTS rr_ids (
  id INTEGER PRIMARY KEY,
  puuid TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS rr_names (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL, -- season | map | tier
  key TEXT NOT NULL,  -- upstream's ID
  name TEXT NOT NULL,
  UNIQUE (kind,key,name)
);
-- Columns from the entry's JSON have no declared type on purpose: SQLite
-- would convert values to it (0 to 0.0, "5" to 5), and an entry must read
-- back exactly.
CREATE TABLE IF NOT EXISTS rr_games (
  id INTEGER PRIMARY KEY,
  player INTEGER NOT NULL, -- rr_ids.id
  match BLOB NOT NULL,     -- 16-byte UUID
  at INTEGER,              -- match start, ms since 1970
  season INTEGER,          -- rr_names.id
  map INTEGER,             -- rr_names.id
  tier,
  rr,
  change,                  -- last_change
  refunded,                -- refunded_rr
  protected,               -- was_derank_protected
  length,                  -- match_length, ms
  tier_before,
  rr_before,
  bonus,                   -- rr_performance_bonus
  forgiven,                -- new_map_incentive_rr_forgiven
  afk,                     -- afk_penalty
  penalty,                 -- rr_penalty
  placement,               -- is_placement_match
  replenished,             -- was_derank_protection_replenished
  shape INTEGER NOT NULL,  -- details reported: 0 yes, 1 null, 2 absent
  stored INTEGER NOT NULL, -- 1: from stored RR history (vlravg_source)
  previous BLOB,           -- the match a live window listed right before this one (rr_predecessors)
  raw TEXT,                -- the whole entry, only when the columns cannot rebuild it
  UNIQUE (player,match)
);
CREATE INDEX IF NOT EXISTS rr_games_player_at ON rr_games(player,at);
CREATE INDEX IF NOT EXISTS rr_games_at ON rr_games(at);
CREATE INDEX IF NOT EXISTS rr_games_season_at ON rr_games(season,at);
-- rr_games in rr_history's shape. Generated text: VIEW_SQL in lib/rr-games.mjs.
CREATE VIEW IF NOT EXISTS rr_games_history AS
  SELECT g.id,p.puuid,CASE WHEN typeof(g.match)='blob' THEN substr(lower(hex(g.match)),1,8)||'-'||substr(lower(hex(g.match)),9,4)||'-'||substr(lower(hex(g.match)),13,4)||'-'||substr(lower(hex(g.match)),17,4)||'-'||substr(lower(hex(g.match)),21,12) ELSE g.match END AS match_id,
    COALESCE(g.raw,rtrim(json_object(
    'tier',json(json_object('id',g.tier,'name',(SELECT n.name FROM rr_names n WHERE n.kind='tier' AND n.key=CAST(g.tier AS TEXT) ORDER BY n.id LIMIT 1))),'match_id',CASE WHEN typeof(g.match)='blob' THEN substr(lower(hex(g.match)),1,8)||'-'||substr(lower(hex(g.match)),9,4)||'-'||substr(lower(hex(g.match)),13,4)||'-'||substr(lower(hex(g.match)),17,4)||'-'||substr(lower(hex(g.match)),21,12) ELSE g.match END,
    'map',json((SELECT json_object('id',n.key,'name',n.name) FROM rr_names n WHERE n.kind='map' AND n.id=g.map)),'season',json((SELECT json_object('id',n.key,'short',n.name) FROM rr_names n WHERE n.kind='season' AND n.id=g.season)),
    'rr',g.rr,'last_change',g.change,
    'elo',CASE WHEN g.tier>=24 THEN 2100+g.rr WHEN g.tier>=3 THEN (g.tier-3)*100+g.rr ELSE 0 END,
    'refunded_rr',g.refunded,'was_derank_protected',json(CASE g.protected WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),'date',strftime('%Y-%m-%dT%H:%M:%S',g.at/1000,'unixepoch')||CASE WHEN g.at%1000 THEN '.'||rtrim(printf('%03d',g.at%1000),'0') ELSE '' END||'Z'),'}')||CASE WHEN g.shape=2 THEN '' ELSE ','||trim(json_object(
    'queue_id',CASE g.shape WHEN 0 THEN 'competitive' END,'match_length',g.length,
    'tier_before_update',CASE WHEN g.tier_before IS NOT NULL THEN json(json_object('id',g.tier_before,'name',(SELECT n.name FROM rr_names n WHERE n.kind='tier' AND n.key=CAST(g.tier_before AS TEXT) ORDER BY n.id LIMIT 1))) END,
    'rr_before_update',g.rr_before,'rr_performance_bonus',g.bonus,'new_map_incentive_rr_forgiven',g.forgiven,
    'competitive_movement',CASE g.shape WHEN 0 THEN 'MOVEMENT_UNKNOWN' END,'afk_penalty',g.afk,'rr_penalty',g.penalty,
    'is_placement_match',json(CASE g.placement WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),'was_derank_protection_replenished',json(CASE g.replenished WHEN 1 THEN 'true' WHEN 0 THEN 'false' END)),'{}') END
    ||CASE WHEN g.stored THEN ',"vlravg_source":"stored-mmr-history"' ELSE '' END||'}') AS data,
    COALESCE(json_extract(g.raw,'$.date'),strftime('%Y-%m-%dT%H:%M:%S',g.at/1000,'unixepoch')||CASE WHEN g.at%1000 THEN '.'||rtrim(printf('%03d',g.at%1000),'0') ELSE '' END||'Z') AS date,
    CASE WHEN typeof(g.previous)='blob' THEN substr(lower(hex(g.previous)),1,8)||'-'||substr(lower(hex(g.previous)),9,4)||'-'||substr(lower(hex(g.previous)),13,4)||'-'||substr(lower(hex(g.previous)),17,4)||'-'||substr(lower(hex(g.previous)),21,12) ELSE g.previous END AS previous_match_id
  FROM rr_games g JOIN rr_ids p ON p.id=g.player;
