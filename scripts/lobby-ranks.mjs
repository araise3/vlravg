// Which PCs send exact ranks from Vesper, and how well they fit
// (docs/lobby-ranks.md). Run by the owner, signed in to wrangler:
//   node scripts/lobby-ranks.mjs list
//   node scripts/lobby-ranks.mjs block <PC> [--uploads]   nothing more from it
//   node scripts/lobby-ranks.mjs unblock <PC>
//   node scripts/lobby-ranks.mjs report
// <PC> is what list shows, its first 8 characters are enough. --uploads also
// deletes what it has sent.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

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

function query(sql, local) {
  // npx itself instead of its .cmd, so no shell reads the SQL.
  const npx = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npx-cli.js');
  const [command, first] = existsSync(npx) ? [process.execPath, [npx]] : ['npx', []];
  const out = execFileSync(command, [...first, 'wrangler', 'd1', 'execute', DATABASE, local ? '--local' : '--remote', '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}

async function main(args) {
  const { values, positionals: [command, ...rest] } = parseArgs({ args, allowPositionals: true,
    options: { local: { type: 'boolean' }, uploads: { type: 'boolean' } } });
  const run = sql => query(sql, values.local);
  if ((command === 'block' || command === 'unblock') && rest.length === 1) {
    const found = run(findSql(rest[0]));
    if (found.length !== 1) throw new Error(found.length ? 'More than one PC begins like that.' : 'No PC begins like that.');
    const blocked = command === 'block';
    blockSqls(found[0].pc, { blocked, uploads: blocked && values.uploads }).forEach(run);
    console.log(blocked ? `Blocked.${values.uploads ? ' What it sent is deleted.' : ''}` : 'It may send again.');
  } else if (command === 'list') {
    console.table(run(LIST_SQL));
  } else if (command === 'report') {
    for (const [title, sql] of [['Uploads', UPLOADS_SQL], ['Ranks that differ from the match', RANKS_SQL], ['RR against the RR history', RR_SQL]]) {
      console.log(title);
      console.table(run(sql));
    }
  } else {
    throw new Error('Use list, block <PC>, unblock <PC> or report.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
