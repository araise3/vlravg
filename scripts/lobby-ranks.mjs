// Which PCs send exact ranks from Vesper, and how well they fit
// (docs/lobby-ranks.md). Run by the owner, signed in to wrangler:
//   node scripts/lobby-ranks.mjs list
//   node scripts/lobby-ranks.mjs block <PC> [--uploads]   nothing more from it
//   node scripts/lobby-ranks.mjs unblock <PC>
//   node scripts/lobby-ranks.mjs report
//   node scripts/lobby-ranks.mjs heal <name#tag> [--since 2026-10-15]   fills in
//     missing ranks without a search (docs/rank-healing.md), from the first saved
//     game of the account's newest act unless --since says otherwise
//   node scripts/lobby-ranks.mjs unheal <name#tag>   plans no more of its matches
//   node scripts/lobby-ranks.mjs fast <hours>   lets healing use the whole site
//     key, the account lookups' reserve included, 12 hours at most; 0 ends it
//   node scripts/lobby-ranks.mjs healed   the listed accounts and how far they are
// <PC> is what list shows, its first 8 characters are enough. --uploads also
// deletes what it has sent.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { FAST_STATE } from '../lib/rank-heal.mjs';

const DATABASE = 'vlravg-calib';

// It goes into the SQL text, so nothing but this shape gets in.
function checkedPc(pc) {
  if (!/^[0-9a-f]{8,64}$/.test(pc || '')) throw new Error('A PC is at least the first 8 characters that list shows.');
  return pc;
}
export const findSql = pc => `SELECT pc FROM lobby_rank_pcs WHERE pc LIKE '${checkedPc(pc)}%'`;
// Blocked first, so nothing can arrive in between.
export const blockSqls = (pc, { blocked = true, uploads = false } = {}) => [
  `UPDATE lobby_rank_pcs SET blocked=${blocked ? 1 : 0} WHERE pc='${checkedPc(pc)}'`,
  ...(uploads ? [`DELETE FROM lobby_ranks WHERE pc='${checkedPc(pc)}'`] : []),
];
export const LIST_SQL = 'SELECT p.pc,p.blocked,p.first_used,p.day AS last_day,p.uploads AS uploads_that_day,COUNT(l.match_id) AS matches,'
  + "COUNT(DISTINCT l.player) AS accounts,COALESCE(SUM(l.status='rejected'),0) AS rejected FROM lobby_rank_pcs p LEFT JOIN lobby_ranks l ON l.pc=p.pc GROUP BY p.pc ORDER BY p.first_used";
export const UPLOADS_SQL = 'SELECT status,reason,COUNT(*) AS uploads,SUM(json_array_length(differences)) AS other_ranks FROM lobby_ranks GROUP BY status,reason ORDER BY status,reason';
export const RANKS_SQL = "SELECT json_extract(d.value,'$.sent') AS sent,json_extract(d.value,'$.match') AS in_match,COUNT(*) AS players FROM lobby_ranks l,json_each(l.differences) d GROUP BY 1,2 ORDER BY players DESC LIMIT 50";
// The RR before the match, for players whose RR history the site has.
export const RR_SQL = "SELECT COUNT(*) AS compared,COALESCE(SUM(sent=before),0) AS same,COALESCE(MAX(ABS(sent-before)),0) AS largest_gap FROM ("
  + "SELECT json_extract(p.value,'$.rr') AS sent,json_extract(h.data,'$.rr_before_update') AS before FROM lobby_ranks l,json_each(l.players) p "
  + "JOIN rr_history h ON h.puuid=json_extract(p.value,'$.id') AND h.match_id=l.match_id WHERE l.status='verified') WHERE sent IS NOT NULL AND before IS NOT NULL";

const text = value => `'${String(value).replaceAll("'", "''")}'`;
export function accountSql(riotId) {
  const [, name, tag] = /^(.+)#([^#]+)$/.exec(riotId?.trim() || '') || [];
  if (!name) throw new Error('An account is name#tag.');
  return `SELECT puuid,name,tag FROM rr_players WHERE lower(name)=lower(${text(name.trim())}) AND lower(tag)=lower(${text(tag.trim())})`;
}
export function healSql(puuid, since) {
  if (since !== undefined && (!/^\d{4}-\d\d-\d\d$/.test(since) || Number.isNaN(Date.parse(since)))) throw new Error('--since is a date like 2026-10-15.');
  const act = `SELECT json_extract(data,'$.season.id') FROM rr_history WHERE puuid=${text(puuid)} AND date IS NOT NULL ORDER BY date DESC LIMIT 1`;
  const from = since ? text(since) : `COALESCE((SELECT MIN(date) FROM rr_history WHERE puuid=${text(puuid)} AND json_extract(data,'$.season.id')=(${act})),strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
  return `INSERT INTO lobby_rank_heal_players (player,since,added_at) VALUES (${text(puuid)},${from},strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(player) DO UPDATE SET since=excluded.since`;
}
export function fastSql(hours, now = Date.now()) {
  if (!/^\d+(\.\d+)?$/.test(hours || '') || Number(hours) > 12) throw new Error('From 0 to 12 hours.');
  return `INSERT INTO rr_collector_state (name,value,updated_at) VALUES (${text(FAST_STATE)},${text(new Date(now + hours * 3600e3).toISOString())},strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(name) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`;
}
export const unhealSql = puuid => `DELETE FROM lobby_rank_heal_players WHERE player=${text(puuid)}`;
// ranked: saved ranked games since then. planned: those with healed rows.
// complete: planned ones without a missing rank. open: still being asked for.
export const HEALED_SQL = `SELECT p.name||'#'||p.tag AS account,a.since,COUNT(*) AS ranked,SUM(g.n IS NOT NULL) AS planned,
  COALESCE(SUM(g.missing=0),0) AS complete,COALESCE(SUM(g.open>0),0) AS open FROM lobby_rank_heal_players a
  LEFT JOIN rr_players p ON p.puuid=a.player JOIN rr_history h ON h.puuid=a.player AND h.date>=a.since
  LEFT JOIN (SELECT match_id,COUNT(*) AS n,SUM(tier IS NULL) AS missing,SUM(next_try IS NOT NULL) AS open FROM lobby_rank_heals GROUP BY match_id) g ON g.match_id=h.match_id
  GROUP BY a.player ORDER BY a.added_at`;

function query(sql, local) {
  // npx itself instead of its .cmd, so no shell reads the SQL. On one line,
  // because wrangler got only the first of several on Windows.
  const npx = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npx-cli.js');
  const [command, first] = existsSync(npx) ? [process.execPath, [npx]] : ['npx', []];
  const out = execFileSync(command, [...first, 'wrangler', 'd1', 'execute', DATABASE, local ? '--local' : '--remote', '--json', '--command', sql.replace(/\s*\n\s*/g, ' ')],
    { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}

async function main(args) {
  const { values, positionals: [command, ...rest] } = parseArgs({ args, allowPositionals: true,
    options: { local: { type: 'boolean' }, uploads: { type: 'boolean' }, since: { type: 'string' } } });
  const run = sql => query(sql, values.local);
  if ((command === 'block' || command === 'unblock') && rest.length === 1) {
    const found = run(findSql(rest[0]));
    if (found.length !== 1) throw new Error(found.length ? 'More than one PC begins like that.' : 'No PC begins like that.');
    const blocked = command === 'block';
    blockSqls(found[0].pc, { blocked, uploads: blocked && values.uploads }).forEach(run);
    console.log(blocked ? `Blocked.${values.uploads ? ' What it sent is deleted.' : ''}` : 'It may send again.');
  } else if ((command === 'heal' || command === 'unheal') && rest.length === 1) {
    const found = run(accountSql(rest[0]));
    if (found.length !== 1) throw new Error(found.length ? 'More than one saved account has this name.' : 'No saved account has this name. Search it on the site once.');
    const [{ puuid, name, tag }] = found;
    run(command === 'heal' ? healSql(puuid, values.since) : unhealSql(puuid));
    console.log(command === 'heal' ? `${name}#${tag} is listed.` : `${name}#${tag} is no longer listed. What is filled in stays.`);
  } else if (command === 'fast' && rest.length === 1) {
    run(fastSql(rest[0]));
    console.log(Number(rest[0]) ? `Healing may use the site key for ${rest[0]} hours.` : 'Healing waits for quiet windows again.');
  } else if (command === 'healed') {
    console.table(run(HEALED_SQL));
  } else if (command === 'list') {
    console.table(run(LIST_SQL));
  } else if (command === 'report') {
    for (const [title, sql] of [['Uploads', UPLOADS_SQL], ['Ranks that differ from the match', RANKS_SQL], ['RR against the RR history', RR_SQL]]) {
      console.log(title);
      console.table(run(sql));
    }
  } else {
    throw new Error('Use list, block <PC>, unblock <PC>, report, heal <name#tag>, unheal <name#tag>, fast <hours> or healed.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
