// Exact ranks from Vesper (docs/lobby-ranks.md).
//
// Match data has every player's rank but never their RR. Vesper, the owner's
// VALORANT companion app, sees both while a match runs and sends them here
// afterwards. Only a PC that the owner let in may send, whatever account plays
// there. That is still a person's claim, not HenrikDev evidence: it stays in
// lobby_ranks, and only what fits the archived HenrikDev match is ever served.
// Nothing here writes the trusted tables or calls HenrikDev. Ranks that weren't
// sent can come from RR histories instead (lib/rank-heal.mjs).
import { readArchivedMatch } from './match-store.mjs';
import { HEAL, openPlayers, planHeals, readHeals } from './rank-heal.mjs';

export const LOBBY_RANK_LIMITS = { bytes: 8 * 1024, uploadsPerDay: 200, ids: 60, checksPerRead: 10 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROOF = /^Vesper ([\w-]{1,1000})\.([\w-]{86})\.([\w-]{86})$/;
const EC = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
// The public half of the key that Vesper's access server signs with
// (access-server/public-key.txt in the valorant-companion repository).
const ACCESS_KEY = 'BKiem6HyRr59dZJmMBjF5uyVac4gQAxgffLHUSWBtmcGb2VeTIicLeCihhCKCIpQwsrcZK_UwStXvszRnTqQlqQ';
const IMMORTAL = 24, RADIANT = 27;

const reply = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
// `code` is for the app: it tells an upload worth repeating from one that isn't.
const refuse = (code, status) => reply({ error: code }, status);

// One player as sent: rank null means nobody knew it, 0 means unranked. Below
// Immortal a rank is 100 RR wide, above it RR go on counting.
function readPlayer(p) {
  const id = typeof p?.id === 'string' ? p.id.toLowerCase() : '';
  if (!UUID.test(id) || typeof p.ours !== 'boolean') return null;
  const tier = p.tier ?? null, rr = p.rr ?? null;
  if (tier === null) return rr === null ? { id, ours: p.ours, tier, rr } : null;
  if (!Number.isInteger(tier) || tier < 0 || tier > RADIANT) return null;
  if (tier < 3) return { id, ours: p.ours, tier: 0, rr: null };
  if (rr !== null && (!Number.isInteger(rr) || rr < 0 || rr > (tier < IMMORTAL ? 100 : 5000))) return null;
  return { id, ours: p.ours, tier, rr };
}

// The upload as it is stored, or null if it isn't one: a ranked match with
// both teams complete and the sender in their own team.
export function readBoard(body) {
  const player = typeof body?.player === 'string' ? body.player.toLowerCase() : '';
  if (!UUID.test(player) || body.queue !== 'competitive' || !Number.isSafeInteger(body.seen) || body.seen <= 0) return null;
  if (!Array.isArray(body.players) || body.players.length !== 10) return null;
  const players = body.players.map(readPlayer);
  if (players.some(p => !p) || new Set(players.map(p => p.id)).size !== 10) return null;
  if (players.filter(p => p.ours).length !== 5 || !players.find(p => p.id === player)?.ours) return null;
  return { player, seen: body.seen, players };
}

// Adds what `old` lacks. Its own ranks stay, because a later RR can already be
// the one after the match.
export function addMissing(old, fresh) {
  const later = new Map(fresh.map(p => [p.id, p]));
  return old.map(p => {
    const other = later.get(p.id);
    return other && (p.tier === null || (p.rr === null && other.rr !== null)) ? { ...p, tier: other.tier, rr: other.rr } : p;
  });
}

// Compares an upload with the archived HenrikDev match. Wrong people, teams or
// mode reject it as a whole. A rank that differs only withholds that player,
// and is written down so the differences can be counted.
export function compareWithMatch(board, match) {
  const listed = new Map((match?.players || []).map(p => [String(p.puuid || '').toLowerCase(), p]));
  const queue = match?.metadata?.queue?.id;
  if (queue && queue !== 'competitive') return { status: 'rejected', reason: 'other_mode', differences: [] };
  if (listed.size !== board.players.length || board.players.some(p => !listed.has(p.id))) return { status: 'rejected', reason: 'other_players', differences: [] };
  const team = listed.get(board.player).team_id;
  if (board.players.some(p => (listed.get(p.id).team_id === team) !== p.ours)) return { status: 'rejected', reason: 'other_teams', differences: [] };
  const differences = board.players.flatMap(p => {
    const tier = listed.get(p.id).tier?.id;
    if (p.tier === null || !Number.isInteger(tier)) return [];
    return (tier < 3 ? 0 : tier) === p.tier ? [] : [{ id: p.id, sent: p.tier, match: tier }];
  });
  return { status: 'verified', reason: null, differences };
}

async function check(env, matchId, board) {
  const match = await readArchivedMatch(env, matchId);
  // Not archived yet: the next upload or visit looks again.
  return match ? compareWithMatch(board, match) : { status: 'waiting', reason: null, differences: [] };
}

// Everyone's rank and RR from the verified uploads of one match. The first
// upload counts, later ones only add what it lacks. Someone who is unranked in
// the match counts as that: before their first game of an act, Ascend sent the
// rank of an earlier act.
export function mergeBoards(rows) {
  let players = null;
  for (const row of rows) {
    const wrong = new Map(row.differences.map(d => [d.id, d.match]));
    const own = row.players.map(p => wrong.has(p.id) ? { ...p, tier: wrong.get(p.id) < 3 ? 0 : null, rr: null } : p);
    players = players ? addMissing(players, own) : own;
  }
  return players && players.map(({ id, tier, rr }) => ({ id, tier, rr }));
}

const plain = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
const signedBy = async (key, sign, bytes) =>
  crypto.subtle.verify(EC, await crypto.subtle.importKey('raw', key, EC, false, ['verify']), sign, bytes);

// The PC that an upload comes from, as the SHA-256 of its key, or null. With it
// come the last answer of Vesper's access server, which says until when that PC
// has access, the server's signature under it, and the PC's own signature over
// this match and exactly these bytes. So the access server isn't asked, and
// neither a copied pass nor a copied upload is of any use for something else.
async function sender(env, request, matchId, bytes) {
  const parts = PROOF.exec(request.headers.get('Authorization') || '');
  if (!parts) return null;
  try {
    const [pass, passSign, sign] = parts.slice(1).map(plain);
    if (!await signedBy(plain(env.VESPER_ACCESS_KEY || ACCESS_KEY), passSign, pass)) return null;
    const { v, key, until } = JSON.parse(new TextDecoder().decode(pass));
    if (v !== 1 || !(until > Date.now() / 1000)) return null;
    const pc = plain(key), head = new TextEncoder().encode(`vesper ranks 1\n${matchId}\n`);
    const text = new Uint8Array(head.length + bytes.length);
    text.set(head); text.set(bytes, head.length);
    if (!await signedBy(pc, sign, text)) return null;
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', pc))].map(b => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

// Counts the upload, or says why it isn't taken. One write, so parallel uploads
// can't get past the daily limit. A blocked PC gets the same answer as a stranger.
async function admit(db, pc) {
  const now = new Date().toISOString();
  const { meta } = await db.prepare('INSERT INTO lobby_rank_pcs (pc,first_used,day,uploads) VALUES (?1,?2,?3,1) ON CONFLICT(pc) DO UPDATE SET '
    + 'uploads=CASE WHEN day=excluded.day THEN uploads+1 ELSE 1 END,day=excluded.day WHERE blocked=0 AND (day!=excluded.day OR uploads<?4)')
    .bind(pc, now, now.slice(0, 10), LOBBY_RANK_LIMITS.uploadsPerDay).run();
  if (meta.changes === 1) return null;
  const { blocked } = await db.prepare('SELECT blocked FROM lobby_rank_pcs WHERE pc=?1').bind(pc).first();
  return blocked ? refuse('not_allowed', 403) : refuse('daily_limit', 429);
}

async function readBody(request) {
  if (Number(request.headers.get('Content-Length') || 0) > LOBBY_RANK_LIMITS.bytes) return null;
  const bytes = await request.arrayBuffer();
  return bytes.byteLength > LOBBY_RANK_LIMITS.bytes ? null : new Uint8Array(bytes);
}
const parse = bytes => { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } };

async function receive(env, request, matchId) {
  const db = env.APP_DB;
  const bytes = await readBody(request);
  const board = bytes && readBoard(parse(bytes));
  if (!board) return refuse('not_a_ranked_match', 422);
  const pc = await sender(env, request, matchId, bytes);
  if (!pc) return refuse('not_allowed', 403);
  const refused = await admit(db, pc);
  if (refused) return refused;
  const old = await db.prepare('SELECT players,seen,status FROM lobby_ranks WHERE match_id=?1 AND pc=?2').bind(matchId, pc).first();
  if (old && old.status !== 'rejected') {
    const saved = JSON.parse(old.players);
    const people = list => list.map(p => `${p.id}${p.ours}`).sort().join();
    if (people(saved) === people(board.players)) [board.players, board.seen] = [addMissing(saved, board.players), old.seen];
  }
  const { status, reason, differences } = await check(env, matchId, board);
  await db.prepare(
    'INSERT INTO lobby_ranks (match_id,pc,player,seen,received_at,status,reason,players,differences) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) '
    + 'ON CONFLICT(match_id,pc) DO UPDATE SET player=excluded.player,seen=excluded.seen,status=excluded.status,reason=excluded.reason,'
    + 'players=excluded.players,differences=excluded.differences'
  ).bind(matchId, pc, board.player, board.seen, new Date().toISOString(), status, reason, JSON.stringify(board.players), JSON.stringify(differences)).run();
  return reply({ data: { status, reason } });
}

// Verified ranks of the asked matches, by match ID. An upload that came before
// its match was archived is checked here, a few per request.
async function sentRanks(env, ids) {
  const db = env.APP_DB;
  const { results } = await db.prepare(
    `SELECT match_id,pc,player,players,status,differences FROM lobby_ranks WHERE status!='rejected' AND match_id IN (${ids.map(() => '?').join(',')}) ORDER BY received_at,pc`
  ).bind(...ids).all();
  const rows = (results || []).map(r => ({ ...r, stored: r.players, players: JSON.parse(r.players), differences: JSON.parse(r.differences) }));
  await Promise.all(rows.filter(r => r.status === 'waiting').slice(0, LOBBY_RANK_LIMITS.checksPerRead).map(async row => {
    const found = await check(env, row.match_id, row);
    if (found.status === 'waiting') return;
    // Only if no newer upload replaced it in the meantime.
    const { meta } = await db.prepare("UPDATE lobby_ranks SET status=?3,reason=?4,differences=?5 WHERE match_id=?1 AND pc=?2 AND status='waiting' AND players=?6")
      .bind(row.match_id, row.pc, found.status, found.reason, JSON.stringify(found.differences), row.stored).run();
    if (meta.changes) Object.assign(row, found);
  }));
  const data = {};
  for (const id of ids) {
    const players = mergeBoards(rows.filter(r => r.match_id === id && r.status === 'verified'));
    if (players) data[id] = players;
  }
  return data;
}

// What was sent, and the healed ranks where that has none.
async function allRanks(env, ids, sent) {
  let healed = {};
  try { healed = await readHeals(env.APP_DB, ids); }
  catch (error) { console.error('Healed ranks unavailable', error?.message); }
  const data = { ...sent };
  for (const [id, players] of Object.entries(healed)) data[id] = sent[id] ? addMissing(sent[id], players) : players;
  return data;
}

const readIds = (list, most) => {
  const ids = [...new Set(list.map(id => String(id).toLowerCase()))];
  return ids.length && ids.length <= most && ids.every(id => UUID.test(id)) ? ids : null;
};

async function serve(env, url) {
  const ids = readIds((url.searchParams.get('ids') || '').split(',').filter(Boolean), LOBBY_RANK_LIMITS.ids);
  return ids ? reply({ data: await allRanks(env, ids, await sentRanks(env, ids)) }) : refuse('bad_ids', 400);
}

// Plans the healing of some matches of an account that Vesper has sent ranks
// for or that the owner has listed, and says whom to ask /api/rank-heal for.
// Nobody else's matches are healed.
async function heal(env, request) {
  const body = parse(await readBody(request) || new Uint8Array());
  const player = String(body?.player || '').toLowerCase(), ids = Array.isArray(body?.ids) && readIds(body.ids, HEAL.matches);
  if (!ids || !UUID.test(player)) return refuse('bad_ids', 400);
  const uses = await env.APP_DB.prepare("SELECT 1 AS yes WHERE EXISTS (SELECT 1 FROM lobby_ranks WHERE player=?1 AND status='verified') OR EXISTS (SELECT 1 FROM lobby_rank_heal_players WHERE player=?1)").bind(player).first();
  if (!uses) return reply({ data: { available: false, matches: {}, open: [] } });
  const sent = await sentRanks(env, ids);
  await planHeals(env, player, ids, sent);
  return reply({ data: { available: true, matches: await allRanks(env, ids, sent), open: await openPlayers(env.APP_DB, ids) } });
}

export async function handleLobbyRanks(context, path) {
  const { request, env } = context;
  const matchId = path.slice(1).toLowerCase();
  const upload = request.method === 'POST' && UUID.test(matchId);
  const healing = request.method === 'POST' && path === '/heal';
  if (!upload && !healing && !(request.method === 'GET' && path === '/')) return refuse('not_found', 404);
  if (!env.APP_DB || ((upload || healing) && env.LOBBY_RANKS_DISABLED === '1')) return refuse('unavailable', 503);
  try {
    if (healing) return await heal(env, request);
    return upload ? await receive(env, request, matchId) : await serve(env, new URL(request.url));
  } catch (error) {
    console.error('Lobby ranks failed', error?.message);
    return refuse('unavailable', 503);
  }
}
