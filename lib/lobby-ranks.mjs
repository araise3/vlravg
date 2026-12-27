// Exact ranks from Vesper (docs/lobby-ranks.md).
//
// Match data has every player's rank but never their RR. Vesper, the owner's
// VALORANT companion app, sees both while a match runs and sends them here
// afterwards. Only accounts on the owner's list may send, each with the key its
// app made itself. That is still a person's claim, not HenrikDev evidence: it
// stays in lobby_ranks, and only what fits the archived HenrikDev match is ever
// served. Nothing here writes the trusted tables or calls HenrikDev.
import { readArchivedMatch } from './match-store.mjs';

export const LOBBY_RANK_LIMITS = { bytes: 8 * 1024, uploadsPerDay: 200, ids: 60, checksPerRead: 10 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^Bearer (vsp_[0-9a-f]{64})$/;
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
// upload counts, later ones only add what it lacks.
export function mergeBoards(rows) {
  let players = null;
  for (const row of rows) {
    const wrong = new Set(row.differences.map(d => d.id));
    const own = row.players.map(p => wrong.has(p.id) ? { ...p, tier: null, rr: null } : p);
    players = players ? addMissing(players, own) : own;
  }
  return players && players.map(({ id, tier, rr }) => ({ id, tier, rr }));
}

// Whether this key may send for this account. An account on the list belongs to
// the first keys it is used with, as many as it has computers. Everybody else
// gets the same answer, so nobody can find out who is on the list, and
// strangers never cause a write.
async function admit(db, request, player) {
  const key = KEY.exec(request.headers.get('Authorization') || '')?.[1];
  const refused = () => refuse('not_allowed', 403);
  if (!key) return refused();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  const known = () => db.prepare('SELECT (SELECT COUNT(*) FROM lobby_rank_keys WHERE player=?1 AND hash=?2) AS known,'
    + 'computers>(SELECT COUNT(*) FROM lobby_rank_keys WHERE player=?1) AS free FROM lobby_rank_accounts WHERE player=?1').bind(player, hash).first();
  const now = new Date().toISOString();
  let account = await known();
  if (account && !account.known && account.free) {
    // Counted again in the write itself, so two at once can't take one place.
    await db.prepare('INSERT OR IGNORE INTO lobby_rank_keys (player,hash,first_used) SELECT player,?2,?3 FROM lobby_rank_accounts '
      + 'WHERE player=?1 AND computers>(SELECT COUNT(*) FROM lobby_rank_keys WHERE player=?1)').bind(player, hash, now).run();
    account = await known();
  }
  if (!account?.known) return refused();
  // One write, so parallel uploads can't get past the daily limit.
  const { meta } = await db.prepare('UPDATE lobby_rank_accounts SET uploads=CASE WHEN day=?2 THEN uploads+1 ELSE 1 END,day=?2 '
    + 'WHERE player=?1 AND (day IS NOT ?2 OR uploads<?3)').bind(player, now.slice(0, 10), LOBBY_RANK_LIMITS.uploadsPerDay).run();
  return meta.changes === 1 ? null : refuse('daily_limit', 429);
}

async function readBody(request) {
  if (Number(request.headers.get('Content-Length') || 0) > LOBBY_RANK_LIMITS.bytes) return null;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > LOBBY_RANK_LIMITS.bytes) return null;
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}

async function receive(env, request, matchId) {
  const db = env.APP_DB;
  const board = readBoard(await readBody(request));
  if (!board) return refuse('not_a_ranked_match', 422);
  const refused = await admit(db, request, board.player);
  if (refused) return refused;
  const old = await db.prepare('SELECT players,seen,status FROM lobby_ranks WHERE match_id=?1 AND player=?2').bind(matchId, board.player).first();
  if (old && old.status !== 'rejected') {
    const saved = JSON.parse(old.players);
    const people = list => list.map(p => `${p.id}${p.ours}`).sort().join();
    if (people(saved) === people(board.players)) [board.players, board.seen] = [addMissing(saved, board.players), old.seen];
  }
  const { status, reason, differences } = await check(env, matchId, board);
  await db.prepare(
    'INSERT INTO lobby_ranks (match_id,player,seen,received_at,status,reason,players,differences) VALUES (?1,?2,?3,?4,?5,?6,?7,?8) '
    + 'ON CONFLICT(match_id,player) DO UPDATE SET seen=excluded.seen,status=excluded.status,reason=excluded.reason,'
    + 'players=excluded.players,differences=excluded.differences'
  ).bind(matchId, board.player, board.seen, new Date().toISOString(), status, reason, JSON.stringify(board.players), JSON.stringify(differences)).run();
  return reply({ data: { status, reason } });
}

// Verified ranks of the asked matches, by match ID. An upload that came before
// its match was archived is checked here, a few per request.
async function serve(env, url) {
  const ids = [...new Set((url.searchParams.get('ids') || '').toLowerCase().split(',').filter(Boolean))];
  if (!ids.length || ids.length > LOBBY_RANK_LIMITS.ids || ids.some(id => !UUID.test(id))) return refuse('bad_ids', 400);
  const db = env.APP_DB;
  const { results } = await db.prepare(
    `SELECT match_id,player,players,status,differences FROM lobby_ranks WHERE status!='rejected' AND match_id IN (${ids.map(() => '?').join(',')}) ORDER BY received_at,player`
  ).bind(...ids).all();
  const rows = (results || []).map(r => ({ ...r, stored: r.players, players: JSON.parse(r.players), differences: JSON.parse(r.differences) }));
  await Promise.all(rows.filter(r => r.status === 'waiting').slice(0, LOBBY_RANK_LIMITS.checksPerRead).map(async row => {
    const found = await check(env, row.match_id, row);
    if (found.status === 'waiting') return;
    // Only if no newer upload replaced it in the meantime.
    const { meta } = await db.prepare("UPDATE lobby_ranks SET status=?3,reason=?4,differences=?5 WHERE match_id=?1 AND player=?2 AND status='waiting' AND players=?6")
      .bind(row.match_id, row.player, found.status, found.reason, JSON.stringify(found.differences), row.stored).run();
    if (meta.changes) Object.assign(row, found);
  }));
  const data = {};
  for (const id of ids) {
    const players = mergeBoards(rows.filter(r => r.match_id === id && r.status === 'verified'));
    if (players) data[id] = players;
  }
  return reply({ data });
}

export async function handleLobbyRanks(context, path) {
  const { request, env } = context;
  const matchId = path.slice(1).toLowerCase();
  const upload = request.method === 'POST' && UUID.test(matchId);
  if (!upload && !(request.method === 'GET' && path === '/')) return refuse('not_found', 404);
  if (!env.APP_DB || (upload && env.LOBBY_RANKS_DISABLED === '1')) return refuse('unavailable', 503);
  try {
    return upload ? await receive(env, request, matchId) : await serve(env, new URL(request.url));
  } catch (error) {
    console.error('Lobby ranks failed', error?.message);
    return refuse('unavailable', 503);
  }
}
