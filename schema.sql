-- All persistent app state (D1): rate-limit quota, RR history and match
-- archive. Safe to rerun against the existing database when
-- deploying a schema addition:
--   npx wrangler d1 execute vlravg-calib --remote --file=schema.sql
-- (drop --remote for local dev only). See functions/api/[[path]].js's header
-- comment for the APP_DB binding this expects.

-- Rate-limit quota state (was KV key "quota") — single row, id always 1.
CREATE TABLE IF NOT EXISTS rate_quota (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  remaining INTEGER,
  reset_at INTEGER,
  last_request_at INTEGER,
  next_start_at INTEGER NOT NULL DEFAULT 0,
  priority_until INTEGER NOT NULL DEFAULT 0, -- a waiting account lookup's claim on the next slot
  leases TEXT NOT NULL DEFAULT '[]'                -- calls in flight: [{s: start, u: max units, e: expiry}]
);
INSERT OR IGNORE INTO rate_quota (id, remaining, reset_at, last_request_at) VALUES (1, NULL, 0, 0);

-- Dedicated GitHub Actions Henrik key; also created lazily by the proxy for
-- existing deployments. The public site's quota remains in rate_quota.
CREATE TABLE IF NOT EXISTS workflow_rate_quota (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  remaining INTEGER,
  reset_at INTEGER,
  last_request_at INTEGER,
  next_start_at INTEGER NOT NULL DEFAULT 0,
  leases TEXT NOT NULL DEFAULT '[]'                -- calls in flight: [{s: start, u: max units, e: expiry}]
);


-- Public-pool quota diagnostics (lib/public-quota-audit.mjs), no player
-- identity; rows older than 14 days are pruned on write.
CREATE TABLE IF NOT EXISTS public_quota_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  observed_at TEXT NOT NULL,
  event TEXT NOT NULL,            -- upstream-429 | low-window | profile-refused
  route TEXT NOT NULL,            -- first path segment, 'borrowed:' for collector loans
  profile INTEGER NOT NULL DEFAULT 0,
  gate_remaining INTEGER,         -- our count (after admitting this call)
  header_remaining INTEGER,       -- HenrikDev's header
  reset_in_ms INTEGER,
  retry_after_ms INTEGER,
  served_saved INTEGER,           -- 24 Nov 2026 only: 1 when a saved identity answered (removed)
  cost INTEGER                    -- the call's estimated HenrikDev units (lib/upstream-cost.mjs)
);
CREATE INDEX IF NOT EXISTS public_quota_audit_observed ON public_quota_audit(observed_at);

-- Server-only counters; initialized lazily by the workflow proxy on deployment.
CREATE TABLE IF NOT EXISTS workflow_quota_audit (
  run_id TEXT PRIMARY KEY,
  upstream_calls INTEGER NOT NULL DEFAULT 0,
  comparable_samples INTEGER NOT NULL DEFAULT 0,
  skipped_samples INTEGER NOT NULL DEFAULT 0,
  external_usage_events INTEGER NOT NULL DEFAULT 0,
  unexplained_requests INTEGER NOT NULL DEFAULT 0,
  last_observed_at TEXT NOT NULL,
  last_detected_at TEXT
);

-- RR-history persistence (was KV key "rrhist:{puuid}", one JSON blob per
-- player). One row per match instead of one blob per player — a fresh
-- upstream entry for an existing match_id just overwrites via ON CONFLICT,
-- so merging needs no read-modify-write of a whole blob the way KV did.
-- `data` keeps the raw HenrikDev entry as JSON rather than exploding every
-- field into its own column, since that shape isn't ours to control.
CREATE TABLE IF NOT EXISTS rr_history (
  puuid TEXT NOT NULL,
  match_id TEXT NOT NULL,
  data TEXT NOT NULL,
  date TEXT,
  PRIMARY KEY (puuid, match_id)
);
CREATE INDEX IF NOT EXISTS idx_rr_history_puuid_date ON rr_history(puuid, date);
-- Collector startup reads the latest act and its first observed game. Without
-- these, both parse every row's JSON and D1 rejects the statement as
-- overloaded (7429). The expression must match rr-activity-query.mjs exactly.
CREATE INDEX IF NOT EXISTS rr_history_date ON rr_history(date);
CREATE INDEX IF NOT EXISTS rr_history_season_date ON rr_history(LOWER(json_extract(data,'$.season.id')),date);

-- Shared match archive. Only trusted HenrikDev match payloads are stored;
-- gzip keeps kill feeds small enough for D1's per-row limit. Re-run schema.sql
-- on the existing APP_DB before deploying the archive-enabled frontend.
CREATE TABLE IF NOT EXISTS match_archive (
  puuid TEXT NOT NULL,
  season_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  started_at TEXT,
  -- Empty once the payload lives in R2 (MATCH_BUCKET, docs/match-archive-r2.md).
  payload BLOB NOT NULL,
  bytes INTEGER, -- compressed size of the R2 object
  PRIMARY KEY (puuid, match_id)
);
CREATE INDEX IF NOT EXISTS idx_match_archive_player_season
  ON match_archive(puuid, season_id, started_at DESC, match_id DESC);

-- Durable coverage is established from pages observed by the proxy, never
-- from browser-supplied counts or a client "complete" flag. It has no expiry.
CREATE TABLE IF NOT EXISTS match_archive_coverage (
  puuid TEXT NOT NULL,
  season_id TEXT NOT NULL,
  region TEXT NOT NULL,
  platform TEXT NOT NULL,
  match_ids TEXT NOT NULL,
  live_ids TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  PRIMARY KEY (puuid, season_id, region, platform)
);
CREATE TABLE IF NOT EXISTS match_archive_scans (
  scan_id TEXT PRIMARY KEY,
  puuid TEXT NOT NULL,
  season_id TEXT NOT NULL,
  region TEXT NOT NULL,
  platform TEXT NOT NULL,
  base_match_ids TEXT NOT NULL,
  base_live_ids TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_match_archive_scans_created ON match_archive_scans(created_at);
CREATE TABLE IF NOT EXISTS match_archive_scan_pages (
  scan_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('live','stored')),
  page_start INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (scan_id, kind, page_start),
  FOREIGN KEY (scan_id) REFERENCES match_archive_scans(scan_id) ON DELETE CASCADE
);

-- Matches the stored index lists but whose detail is a 404 (migrations/0023).
CREATE TABLE IF NOT EXISTS match_unavailable (
  match_id TEXT NOT NULL,
  region TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  next_attempt_at TEXT NOT NULL,
  PRIMARY KEY (match_id,region)
);

-- Player identity, so the 24h refresh job (refresh-rr-history.mjs) can list
-- who to re-ping without scanning rr_history — replaces the KV-metadata
-- trick the old cheap-listing relied on.
CREATE TABLE IF NOT EXISTS rr_players (
  puuid TEXT PRIMARY KEY,
  region TEXT,
  platform TEXT,
  name TEXT,
  tag TEXT,
  updated_at TEXT,
  region_probe_head TEXT -- saved head last offered for a region probe (migrations/0020)
);
-- Riot ID suggestions in the search box (docs/player-suggestions.md).
CREATE INDEX IF NOT EXISTS rr_players_riot_id ON rr_players(lower(name),lower(tag));
-- Accounts never suggested (on request). PUUIDs in lower case. Searching for
-- their Riot ID still works.
CREATE TABLE IF NOT EXISTS suggest_exclusions (
  puuid TEXT PRIMARY KEY,
  added_at TEXT NOT NULL
);

-- Safe to re-run; records observed dates, never an inferred account-creation date.
CREATE TABLE IF NOT EXISTS player_name_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  puuid TEXT NOT NULL,
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  ended_at TEXT,
  CHECK (first_seen <= last_seen),
  CHECK (ended_at IS NULL OR ended_at >= last_seen)
);
CREATE UNIQUE INDEX IF NOT EXISTS player_name_history_current
  ON player_name_history(puuid) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS player_name_history_player_dates
  ON player_name_history(puuid,first_seen DESC);

-- The old player index only retained its latest identity observation.
-- Preserve that evidence without claiming knowledge of earlier names/dates.
INSERT INTO player_name_history (puuid,name,tag,first_seen,last_seen)
SELECT puuid,name,tag,updated_at,updated_at FROM rr_players p
WHERE name IS NOT NULL AND name<>'' AND tag IS NOT NULL AND tag<>''
  AND updated_at IS NOT NULL AND julianday(updated_at) IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM player_name_history h WHERE h.puuid=p.puuid);
-- Historical evidence is separate from authoritative current-account checks.
CREATE TABLE IF NOT EXISTS player_name_matches (
  puuid TEXT NOT NULL,
  match_id TEXT NOT NULL,
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  played_at TEXT NOT NULL,
  PRIMARY KEY (puuid, match_id)
);
CREATE INDEX IF NOT EXISTS player_name_matches_dates ON player_name_matches(puuid,played_at);
CREATE TABLE IF NOT EXISTS player_name_backfill (
  puuid TEXT NOT NULL,
  region TEXT NOT NULL,
  platform TEXT NOT NULL,
  next_start INTEGER NOT NULL DEFAULT 0,
  complete INTEGER NOT NULL DEFAULT 0,
  stored_page INTEGER NOT NULL DEFAULT 1,
  stored_scanned INTEGER NOT NULL DEFAULT 0,
  stored_complete INTEGER NOT NULL DEFAULT 0,
  stored_pending TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (puuid,region,platform)
);
-- Additive: preserve every raw payout and existing match archive.
CREATE TABLE IF NOT EXISTS rr_collection (
  puuid TEXT NOT NULL,
  platform TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  head_match_id TEXT,
  window_ids TEXT NOT NULL,
  checks INTEGER NOT NULL DEFAULT 0,
  possible_gaps INTEGER NOT NULL DEFAULT 0,
  window_from TEXT, -- oldest payout date of the last live window (migrations/0012)
  PRIMARY KEY (puuid,platform)
);
-- Gap-free RR history (migrations/0012_rr_gap_healing.sql,
-- docs/rr-collector-gap-healing.md): a poll whose live window does not reach
-- the newest saved payout records a gap; the collector fills it from
-- HenrikDev's stored RR history.
CREATE TABLE IF NOT EXISTS rr_gaps (
  puuid TEXT NOT NULL,
  after_match_id TEXT NOT NULL,
  after_date TEXT NOT NULL,
  before_match_id TEXT,
  before_date TEXT NOT NULL,
  region TEXT NOT NULL,
  platform TEXT NOT NULL,
  source TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  recovered INTEGER NOT NULL DEFAULT 0,
  resolved_at TEXT,
  PRIMARY KEY (puuid,after_match_id)
);
CREATE INDEX IF NOT EXISTS rr_gaps_queue ON rr_gaps(status,next_attempt_at);
-- One-time RR backfill per searched player (migrations/0021_rr_backfill.sql,
-- docs/rr-backfill.md).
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
-- Compact RR storage (migrations/0022_rr_games.sql, docs/rr-compact-storage.md).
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
CREATE TABLE IF NOT EXISTS rr_collector_state (
  name TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rr_match_features (
  puuid TEXT NOT NULL,
  match_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  started_at TEXT,
  data TEXT NOT NULL,
  collected_at TEXT NOT NULL,
  PRIMARY KEY (puuid,match_id)
);
CREATE INDEX IF NOT EXISTS rr_features_season ON rr_match_features(season_id,puuid);
CREATE TABLE IF NOT EXISTS rr_feature_retry (
  puuid TEXT NOT NULL,
  match_id TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  next_attempt_at TEXT NOT NULL,
  PRIMARY KEY (puuid,match_id)
);
CREATE TABLE IF NOT EXISTS rr_predecessors (
  puuid TEXT NOT NULL,
  match_id TEXT NOT NULL,
  previous_match_id TEXT NOT NULL,
  PRIMARY KEY (puuid,match_id)
);
-- A bounded discovery budget records only participants of recent trusted
-- ranked matches. Duplicate fetches never count as additional games.
CREATE TABLE IF NOT EXISTS rr_candidate_games (
  puuid TEXT NOT NULL,
  platform TEXT NOT NULL,
  match_id TEXT NOT NULL,
  region TEXT NOT NULL,
  tier INTEGER NOT NULL,
  played_at TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  PRIMARY KEY (puuid,platform,match_id)
);
CREATE INDEX IF NOT EXISTS rr_candidate_recent ON rr_candidate_games(played_at,puuid,platform);
CREATE TABLE IF NOT EXISTS rr_candidate_checks (
  puuid TEXT NOT NULL,
  platform TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  PRIMARY KEY(puuid,platform)
);

-- User-uploaded VALORANT replays (migrations/0007_replay_imports.sql,
-- docs/replay-import.md). Kept apart from trusted HenrikDev evidence.
CREATE TABLE IF NOT EXISTS replay_imports (
  match_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('uploading','pending','parsing','parsed','failed','rejected')),
  uploads INTEGER NOT NULL DEFAULT 1,
  token_hash TEXT,
  upload_id TEXT,
  raw_key TEXT,
  declared_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  uploaded_at TEXT,
  claim_id TEXT,
  claimed_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  parsed_at TEXT,
  error TEXT,
  summary TEXT,
  compact_key TEXT,
  compact_sha256 TEXT,
  compact_bytes INTEGER,
  export_bytes INTEGER,
  decoder_id TEXT,
  progress TEXT
);
CREATE INDEX IF NOT EXISTS idx_replay_imports_queue ON replay_imports(status, uploaded_at);

CREATE TABLE IF NOT EXISTS replay_import_parts (
  match_id TEXT NOT NULL,
  part_number INTEGER NOT NULL,
  etag TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (match_id, part_number)
);

-- Full vrfkit exports (all tables, with checkpoints) of parsed replays, stored
-- opaque in R2 under export/<match>/ for offline line-of-sight research.
CREATE TABLE IF NOT EXISTS replay_export_files (
  match_id TEXT NOT NULL,
  name TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  upload_id TEXT,
  object_key TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, name)
);
CREATE TABLE IF NOT EXISTS replay_export_parts (
  match_id TEXT NOT NULL,
  name TEXT NOT NULL,
  part_number INTEGER NOT NULL,
  etag TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (match_id, name, part_number)
);

-- Daily upload budgets: scope is 'global' or a day-salted hash of the IP.
CREATE TABLE IF NOT EXISTS replay_import_quota (
  day TEXT NOT NULL,
  scope TEXT NOT NULL,
  uploads INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
);

-- Upload eligibility looks a match up by ID alone.
CREATE INDEX IF NOT EXISTS idx_match_archive_match ON match_archive(match_id);

-- Exact ranks from Vesper (migrations/0024 and 0025, docs/lobby-ranks.md). Kept apart from the trusted
-- HenrikDev evidence: a row is a person's claim, and only rows that fit the
-- archived match are served.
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

-- Accounts whose missing exact lobby ranks are filled in without a search and
-- without uploads from Vesper (docs/rank-healing.md, "Listed accounts").
CREATE TABLE IF NOT EXISTS lobby_rank_heal_players (
  player TEXT PRIMARY KEY,
  since TEXT NOT NULL,             -- matches from here on, ISO like rr_history.date
  added_at TEXT NOT NULL
);
