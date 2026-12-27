// Who may send exact ranks from Vesper, and how well they fit
// (docs/lobby-ranks.md). Run by the owner, signed in to wrangler:
//   node scripts/lobby-ranks.mjs add <label> <Name#TAG or player ID> [more accounts] [--computers 2]
//   node scripts/lobby-ranks.mjs reset <Name#TAG or player ID>    forget its keys: the next app that sends gets it
//   node scripts/lobby-ranks.mjs remove <Name#TAG or player ID>   off the list
//   node scripts/lobby-ranks.mjs list
//   node scripts/lobby-ranks.mjs report
// --uploads with reset or remove also deletes what the account has sent.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const DATABASE = 'vlravg-calib', SITE = process.env.SITE_ORIGIN || 'https://vlravg.com';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Values go into the SQL text, so nothing but these shapes gets in.
function checkedId(id) {
  if (!UUID.test(id)) throw new Error('That is no player ID.');
  return id;
}
export function addSql(player, label, computers = 1, now = new Date().toISOString()) {
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/.test(label || '')) throw new Error('The label needs 1 to 40 letters, digits, spaces, dots, dashes or underscores.');
  if (!Number.isInteger(computers) || computers < 1 || computers > 5) throw new Error('An account can have 1 to 5 computers.');
  return `INSERT INTO lobby_rank_accounts (player,label,computers,created_at) VALUES ('${checkedId(player)}','${label}',${computers},'${now}') `
    + 'ON CONFLICT(player) DO UPDATE SET label=excluded.label,computers=excluded.computers';
}
// Off the list comes first, so no key can be added in between.
export const removeSqls = (player, { list = true, uploads = false } = {}) => [
  ...(list ? [`DELETE FROM lobby_rank_accounts WHERE player='${checkedId(player)}'`] : []),
  `DELETE FROM lobby_rank_keys WHERE player='${checkedId(player)}'`,
  ...(uploads ? [`DELETE FROM lobby_ranks WHERE player='${checkedId(player)}'`] : []),
];
export const LIST_SQL = 'SELECT a.label,a.player,a.computers,COUNT(k.hash) AS keys,MAX(k.first_used) AS last_new_key,a.day AS last_day,a.uploads AS uploads_that_day '
  + 'FROM lobby_rank_accounts a LEFT JOIN lobby_rank_keys k ON k.player=a.player GROUP BY a.player ORDER BY a.label,a.player';
export const UPLOADS_SQL = 'SELECT status,reason,COUNT(*) AS uploads,SUM(json_array_length(differences)) AS other_ranks FROM lobby_ranks GROUP BY status,reason ORDER BY status,reason';
export const RANKS_SQL = "SELECT json_extract(d.value,'$.sent') AS sent,json_extract(d.value,'$.match') AS in_match,COUNT(*) AS players FROM lobby_ranks l,json_each(l.differences) d GROUP BY 1,2 ORDER BY players DESC LIMIT 50";
// The RR before the match, for players whose RR history the site has.
export const RR_SQL = "SELECT COUNT(*) AS compared,COALESCE(SUM(sent=before),0) AS same,COALESCE(MAX(ABS(sent-before)),0) AS largest_gap FROM ("
  + "SELECT json_extract(p.value,'$.rr') AS sent,json_extract(h.data,'$.rr_before_update') AS before FROM lobby_ranks l,json_each(l.players) p "
  + "JOIN rr_history h ON h.puuid=json_extract(p.value,'$.id') AND h.match_id=l.match_id WHERE l.status='verified') WHERE sent IS NOT NULL AND before IS NOT NULL";

function query(sql, local) {
  // npx itself instead of its .cmd, so no shell reads the SQL.
  const npx = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npx-cli.js');
  const [command, first] = existsSync(npx) ? [process.execPath, [npx]] : ['npx', []];
  const out = execFileSync(command, [...first, 'wrangler', 'd1', 'execute', DATABASE, local ? '--local' : '--remote', '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}

async function accountId(text) {
  if (UUID.test(text.toLowerCase())) return text.toLowerCase();
  const [name, tag, more] = text.split('#');
  if (!name || !tag || more !== undefined) throw new Error(`${text} is neither Name#TAG nor a player ID.`);
  const response = await fetch(`${SITE}/api/account/${encodeURIComponent(name)}/${encodeURIComponent(tag)}?track=0`);
  const id = (await response.json().catch(() => null))?.data?.puuid;
  if (!response.ok || !id) throw new Error(`${text} wasn't found (${response.status}).`);
  return id.toLowerCase();
}

async function main(args) {
  const { values, positionals: [command, ...rest] } = parseArgs({ args, allowPositionals: true,
    options: { local: { type: 'boolean' }, uploads: { type: 'boolean' }, computers: { type: 'string', default: '1' } } });
  const run = sql => query(sql, values.local);
  if (command === 'add' && rest.length > 1) {
    const [label, ...accounts] = rest;
    const sqls = (await Promise.all(accounts.map(accountId))).map(id => addSql(id, label, Number(values.computers)));
    sqls.forEach(run);
    console.log(`${label} may send for ${sqls.length} account${sqls.length > 1 ? 's' : ''}, from ${values.computers} computer${values.computers === '1' ? '' : 's'}.`);
  } else if ((command === 'reset' || command === 'remove') && rest.length === 1) {
    removeSqls(await accountId(rest[0]), { list: command === 'remove', uploads: values.uploads }).forEach(run);
    console.log(command === 'remove' ? 'Off the list.' : 'Its keys are forgotten. The next app that sends for it gets it.');
  } else if (command === 'list') {
    console.table(run(LIST_SQL));
  } else if (command === 'report') {
    for (const [title, sql] of [['Uploads', UPLOADS_SQL], ['Ranks that differ from the match', RANKS_SQL], ['RR against the RR history', RR_SQL]]) {
      console.log(title);
      console.table(run(sql));
    }
  } else {
    throw new Error('Use add <label> <account>, reset <account>, remove <account>, list or report.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
