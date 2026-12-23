// Compact RR storage (docs/rr-compact-storage.md): rr_games holds one typed
// row per saved payout, in place of rr_history's JSON and rr_predecessors.
// While both exist, rr_games is always derived from the old tables by the
// statements below: the live writers sync the rows they touched in the same
// batch, and compact-rr-history.mjs syncs everything older.
//
// Encoding and decoding are SQL, so no payload travels through a script. The
// encoder rebuilds the JSON from the columns it is about to store and keeps
// the original text in `raw` whenever the two differ. So any payout reads
// back with the same keys and values, whatever HenrikDev sends.
//
// `shape`: which of the entry's details upstream reported.
//   0 all of them; 1 all null; 2 absent (entries saved before they existed).
const DETAILS_NULL=1,DETAILS_ABSENT=2;

// 16-byte match IDs. An ID that is not a lowercase UUID stays text.
const uuidText=blob=>{
  const hex=`lower(hex(${blob}))`,part=(from,n)=>`substr(${hex},${from},${n})`;
  return `${part(1,8)}||'-'||${part(9,4)}||'-'||${part(13,4)}||'-'||${part(17,4)}||'-'||${part(21,12)}`;
};
export const matchKey=text=>`CASE WHEN ${uuidText(`unhex(replace(${text},'-',''))`)}=${text} THEN unhex(replace(${text},'-','')) ELSE ${text} END`;
const matchText=column=>`CASE WHEN typeof(${column})='blob' THEN ${uuidText(column)} ELSE ${column} END`;
// Milliseconds since 1970, and back in HenrikDev's form (no trailing zeros).
const dateMs=text=>`CAST(ROUND((julianday(${text})-2440587.5)*86400000) AS INTEGER)`;
const dateText=ms=>`strftime('%Y-%m-%dT%H:%M:%S',${ms}/1000,'unixepoch')||CASE WHEN ${ms}%1000 THEN '.'||rtrim(printf('%03d',${ms}%1000),'0') ELSE '' END||'Z'`;
const bool=column=>`json(CASE ${column} WHEN 1 THEN 'true' WHEN 0 THEN 'false' END)`;
const tier=column=>`json_object('id',${column},'name',(SELECT n.name FROM rr_names n WHERE n.kind='tier' AND n.key=CAST(${column} AS TEXT) ORDER BY n.id LIMIT 1))`;
const named=(kind,field,column)=>`(SELECT json_object('id',n.key,'${field}',n.name) FROM rr_names n WHERE n.kind='${kind}' AND n.id=${column})`;

// The entry as HenrikDev writes it, from the columns of `g`.
const rebuilt=g=>`json_object(
    'tier',json(${tier(`${g}.tier`)}),'match_id',${matchText(`${g}.match`)},
    'map',json(${named('map','name',`${g}.map`)}),'season',json(${named('season','short',`${g}.season`)}),
    'rr',${g}.rr,'last_change',${g}.change,
    'elo',CASE WHEN ${g}.tier>=24 THEN 2100+${g}.rr WHEN ${g}.tier>=3 THEN (${g}.tier-3)*100+${g}.rr ELSE 0 END,
    'refunded_rr',${g}.refunded,'was_derank_protected',${bool(`${g}.protected`)},'date',${dateText(`${g}.at`)})`;
const details=g=>`json_object(
    'queue_id',CASE ${g}.shape WHEN 0 THEN 'competitive' END,'match_length',${g}.length,
    'tier_before_update',CASE WHEN ${g}.tier_before IS NOT NULL THEN json(${tier(`${g}.tier_before`)}) END,
    'rr_before_update',${g}.rr_before,'rr_performance_bonus',${g}.bonus,'new_map_incentive_rr_forgiven',${g}.forgiven,
    'competitive_movement',CASE ${g}.shape WHEN 0 THEN 'MOVEMENT_UNKNOWN' END,'afk_penalty',${g}.afk,'rr_penalty',${g}.penalty,
    'is_placement_match',${bool(`${g}.placement`)},'was_derank_protection_replenished',${bool(`${g}.replenished`)})`;
export const entryJSON=g=>`rtrim(${rebuilt(g)},'}')||CASE WHEN ${g}.shape=${DETAILS_ABSENT} THEN '' ELSE ','||trim(${details(g)},'{}') END
    ||CASE WHEN ${g}.stored THEN ',"vlravg_source":"stored-mmr-history"' ELSE '' END||'}'`;

const COLUMNS=['at','season','map','tier','rr','change','refunded','protected','length','tier_before','rr_before',
  'bonus','forgiven','afk','penalty','placement','replenished','shape','stored','previous','raw'];

// The view that reads rr_games in rr_history's shape. migrations/0022 and
// schema.sql hold its text; a test keeps them equal to this.
export const VIEW_SQL=`CREATE VIEW IF NOT EXISTS rr_games_history AS
  SELECT g.id,p.puuid,${matchText('g.match')} AS match_id,
    COALESCE(g.raw,${entryJSON('g')}) AS data,
    COALESCE(json_extract(g.raw,'$.date'),${dateText('g.at')}) AS date,
    ${matchText('g.previous')} AS previous_match_id
  FROM rr_games g JOIN rr_ids p ON p.id=g.player`;

// The statements that bring rr_games up to date for the rr_history rows (h)
// in `scope`, in order. Unchanged rows are not rewritten.
export const syncSQL=scope=>{
  const field=path=>`json_extract(h.data,'$.${path}')`;
  const name=(kind,label)=>`(SELECT n.id FROM rr_names n WHERE n.kind='${kind}' AND n.key=${field(`${kind}.id`)} AND n.name=${field(`${kind}.${label}`)})`;
  return [
    `INSERT OR IGNORE INTO rr_ids(puuid) SELECT DISTINCT h.puuid FROM rr_history h WHERE ${scope}`,
    `INSERT OR IGNORE INTO rr_names(kind,key,name)
      SELECT DISTINCT CASE k.value WHEN 'tier_before_update' THEN 'tier' ELSE k.value END,
        CAST(json_extract(h.data,'$.'||k.value||'.id') AS TEXT),
        json_extract(h.data,'$.'||k.value||CASE k.value WHEN 'season' THEN '.short' ELSE '.name' END)
      FROM rr_history h CROSS JOIN json_each('["season","map","tier","tier_before_update"]') k WHERE ${scope}`,
    `INSERT INTO rr_games(player,match,${COLUMNS.join(',')})
      SELECT e.player,e.match,${COLUMNS.slice(0,-1).map(c=>`e.${c}`).join(',')},
        CASE WHEN ${entryJSON('e')}=e.data THEN NULL ELSE e.data END
      FROM (SELECT p.id AS player,${matchKey('h.match_id')} AS match,${dateMs('h.date')} AS at,json(h.data) AS data,
        ${name('season','short')} AS season,${name('map','name')} AS map,
        ${field('tier.id')} AS tier,${field('rr')} AS rr,${field('last_change')} AS change,
        ${field('refunded_rr')} AS refunded,${field('was_derank_protected')} AS protected,${field('match_length')} AS length,
        ${field('tier_before_update.id')} AS tier_before,${field('rr_before_update')} AS rr_before,
        ${field('rr_performance_bonus')} AS bonus,${field('new_map_incentive_rr_forgiven')} AS forgiven,
        ${field('afk_penalty')} AS afk,${field('rr_penalty')} AS penalty,${field('is_placement_match')} AS placement,
        ${field('was_derank_protection_replenished')} AS replenished,
        CASE WHEN json_type(h.data,'$.queue_id') IS NULL THEN ${DETAILS_ABSENT} WHEN json_type(h.data,'$.queue_id')='null' THEN ${DETAILS_NULL} ELSE 0 END AS shape,
        ${field('vlravg_source')} IS 'stored-mmr-history' AS stored,
        ${matchKey('w.previous_match_id')} AS previous
        FROM rr_history h JOIN rr_ids p ON p.puuid=h.puuid
        LEFT JOIN rr_predecessors w ON w.puuid=h.puuid AND w.match_id=h.match_id
        WHERE ${scope}) e WHERE 1
      ON CONFLICT(player,match) DO UPDATE SET ${COLUMNS.map(c=>`${c}=excluded.${c}`).join(',')}
      WHERE (${COLUMNS.map(c=>`rr_games.${c}`).join(',')}) IS NOT (${COLUMNS.map(c=>`excluded.${c}`).join(',')})`,
  ];
};
const TOUCHED=syncSQL('h.puuid=?1 AND h.match_id IN (SELECT value FROM json_each(?2))');

// For a writer's batch, after its rr_history and rr_predecessors statements.
export const syncGames=(db,puuid,matchIds)=>matchIds.length
  ?TOUCHED.map(sql=>db.prepare(sql).bind(puuid,JSON.stringify(matchIds))):[];

// How the rr_history rows in `scope` compare with rr_games: rows checked, rows
// kept as raw JSON, and the rows that are missing or read back differently.
export const compareSQL=scope=>`SELECT COUNT(*) AS checked,COALESCE(SUM(raw),0) AS raw,COALESCE(SUM(bad),0) AS bad,
    json_group_array(rowid) FILTER (WHERE bad) AS bad_rowids
  FROM (SELECT h.rowid AS rowid,g.raw IS NOT NULL AS raw,
      g.id IS NULL OR COALESCE(g.raw,${entryJSON('g')}) IS NOT json(h.data)
        OR COALESCE(json_extract(g.raw,'$.date'),${dateText('g.at')}) IS NOT h.date
        OR g.previous IS NOT ${matchKey('w.previous_match_id')} AS bad
    FROM rr_history h LEFT JOIN rr_ids p ON p.puuid=h.puuid
    LEFT JOIN rr_games g ON g.player=p.id AND g.match=${matchKey('h.match_id')}
    LEFT JOIN rr_predecessors w ON w.puuid=h.puuid AND w.match_id=h.match_id
    WHERE ${scope})`;
