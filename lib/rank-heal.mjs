// Fills in ranks and RR of matches that Vesper missed (docs/rank-healing.md).
//
// HenrikDev's RR history has everyone's rank and RR before each of their ranked
// games. A match is planned once: a row for every player whose rank is missing,
// with what the match and the saved RR histories already say. The rest is asked
// for one player and one page at a time by /api/rank-heal/<player> in the proxy.
import { readArchivedMatch } from './match-store.mjs';

export const HEAL = { matches: 10, size: 100, pages: 5, tries: 3, young: 3 * 86400e3, again: 6 * 3600e3 };
const REGIONS = ['eu', 'na', 'ap', 'kr', 'latam', 'br'], PLATFORMS = ['pc', 'console'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isKnown = p => p.tier !== null && (p.tier < 3 || p.rr !== null);
export const isComplete = players => players?.length === 10 && players.every(isKnown);

// The rank before and after a game, or null unless it starts at the rank that
// the match itself shows.
function readEntry(entry, expected) {
  const tier = entry?.tier_before_update?.id, rr = entry?.rr_before_update;
  if (tier !== expected || !Number.isInteger(rr) || rr < 0) return null;
  const whole = value => Number.isInteger(value) ? value : null;
  return { tier, rr, tier_after: whole(entry.tier?.id), rr_after: whole(entry.rr) };
}

// The healed ranks of the asked matches, by match ID.
export async function readHeals(db, ids) {
  const { results } = await db.prepare(`SELECT match_id,player AS id,tier,rr FROM lobby_rank_heals WHERE match_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  const found = {};
  for (const { match_id, id, tier, rr } of results || []) (found[match_id] ??= []).push({ id, tier, rr });
  return found;
}

function rowsOf(match, matchId, player, known, now) {
  const { metadata = {}, players = [] } = match || {};
  const started = Date.parse(metadata.started_at), region = String(metadata.region || '').toLowerCase(), platform = String(metadata.platform || 'pc').toLowerCase();
  const people = players.map(p => ({ id: String(p.puuid || '').toLowerCase(), expected: p.tier?.id }));
  if (metadata.queue?.id !== 'competitive' || !Number.isFinite(started) || !REGIONS.includes(region) || !PLATFORMS.includes(platform)) return [];
  if (people.length !== 10 || people.some(p => !UUID.test(p.id) || !Number.isInteger(p.expected)) || !people.some(p => p.id === player)) return [];
  const sent = new Set((known || []).filter(isKnown).map(p => p.id));
  return people.filter(p => !sent.has(p.id)).map(({ id, expected }) => {
    const row = { match_id: matchId, player: id, started, region, platform, expected, page: now - started < HEAL.young ? 0 : 1, next_try: now };
    return expected < 3 ? { ...row, tier: 0, source: 'match', next_try: null } : row;
  });
}

// Plans the matches among `ids` that still miss a rank. `known` has what was
// sent for them. Costs no HenrikDev request.
export async function planHeals(env, player, ids, known, now = Date.now()) {
  const db = env.APP_DB, planned = await readHeals(db, ids);
  const rows = (await Promise.all(ids.filter(id => !planned[id] && !isComplete(known[id]))
    .map(async id => rowsOf(await readArchivedMatch(env, id), id, player, known[id], now)))).flat();
  if (!rows.length) return;
  // One seek per player: json_each has to stay the outer loop.
  const { results } = await db.prepare(`SELECT h.puuid,h.match_id,h.data FROM json_each(?1) j CROSS JOIN rr_history h
    ON h.puuid=json_extract(j.value,'$.player') AND h.match_id=json_extract(j.value,'$.match_id')`)
    .bind(JSON.stringify(rows.filter(r => r.next_try !== null).map(r => ({ player: r.player, match_id: r.match_id })))).all();
  const saved = new Map((results || []).map(h => [h.match_id + h.puuid, JSON.parse(h.data)]));
  for (const row of rows) {
    const entry = readEntry(saved.get(row.match_id + row.player), row.expected);
    if (entry) Object.assign(row, entry, { source: 'saved', next_try: null });
  }
  const columns = ['match_id', 'player', 'started', 'region', 'platform', 'expected', 'tier', 'rr', 'tier_after', 'rr_after', 'source', 'page', 'next_try'];
  await db.prepare(`INSERT INTO lobby_rank_heals (${columns}) SELECT ${columns.map(c => `json_extract(value,'$.${c}')`)} FROM json_each(?1) WHERE 1 ON CONFLICT DO NOTHING`)
    .bind(JSON.stringify(rows)).run();
}

// The players to ask for, those of the newest matches first.
export async function openPlayers(db, ids, now = Date.now()) {
  const { results } = await db.prepare(`SELECT player FROM lobby_rank_heals WHERE match_id IN (${ids.map(() => '?').join(',')}) AND next_try<=? GROUP BY player ORDER BY MAX(started) DESC,player`)
    .bind(...ids, now).all();
  return (results || []).map(r => r.player);
}

const openRows = async (db, player, now) => (await db.prepare(
  'SELECT match_id,started,region,platform,expected,page,tries FROM lobby_rank_heals WHERE player=?1 AND next_try IS NOT NULL AND next_try<=?2 ORDER BY page,started DESC'
).bind(player, now).all()).results || [];

// What to ask HenrikDev for next about this player, or null if nothing is open.
export async function healStep(db, player, now = Date.now()) {
  const [first] = await openRows(db, player, now);
  return first ? { page: first.page, region: first.region, platform: first.platform } : null;
}
// While this time lies ahead, healing may spend the whole site key,
// the account lookups' reserve included, instead of waiting for a quiet window. The owner
// sets it for a while (scripts/lobby-ranks.mjs fast) and it ends by itself.
export const FAST_STATE = 'rank_heal_fast_until';
export async function healsFast(db, now = Date.now()) {
  try { return Date.parse((await db.prepare('SELECT value FROM rr_collector_state WHERE name=?1').bind(FAST_STATE).first())?.value) > now; }
  catch { return false; }
}
export const healPath = (player, { page, region, platform }) => `/valorant/v2/by-puuid/${page ? 'stored-mmr-history' : 'mmr-history'}/${region}/${platform}/${player}`;

// Saves an answer for every open match of the player that is in it.
export async function saveHeal(db, player, step, list, now = Date.now()) {
  if (!Array.isArray(list)) throw new Error('Invalid RR history');
  const games = new Map(list.map(h => [String(h?.match_id || '').toLowerCase(), h]));
  const oldest = Math.min(...list.map(h => Date.parse(h?.date)).filter(Number.isFinite));
  const matches = {}, statements = [];
  const set = (row, v) => statements.push(db.prepare('UPDATE lobby_rank_heals SET tier=?3,rr=?4,tier_after=?5,rr_after=?6,source=?7,page=?8,tries=?9,next_try=?10 WHERE match_id=?1 AND player=?2 AND next_try IS NOT NULL')
    .bind(row.match_id, player, v.tier ?? null, v.rr ?? null, v.tier_after ?? null, v.rr_after ?? null, v.source ?? null, v.page ?? row.page, v.tries ?? row.tries, v.next_try ?? null));
  for (const row of await openRows(db, player, now)) {
    if (row.region !== step.region || row.platform !== step.platform) continue;
    const entry = games.get(row.match_id), found = readEntry(entry, row.expected);
    if (found) {
      matches[row.match_id] = { id: player, tier: found.tier, rr: found.rr };
      set(row, { ...found, source: step.page ? 'stored' : 'live' });
    } else if (row.page !== step.page) continue;
    else if (!step.page) set(row, { page: 1, next_try: now });
    // The histories go from new to old, so an older game means it isn't there.
    else if (!entry && list.length >= HEAL.size && oldest >= row.started && step.page < HEAL.pages) set(row, { page: step.page + 1, next_try: now });
    // A new match may only appear there later.
    else if (now - row.started < HEAL.young && row.tries + 1 < HEAL.tries) set(row, { page: 0, tries: row.tries + 1, next_try: now + HEAL.again });
    else set(row, {});
  }
  if (statements.length) await db.batch(statements);
  return { open: !!await healStep(db, player, now), matches };
}
