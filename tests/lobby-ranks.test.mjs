import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/lobby-ranks/[[path]].js';
import { LOBBY_RANK_LIMITS, addMissing, readBoard } from '../lib/lobby-ranks.mjs';
import { addSql, removeSqls, LIST_SQL, UPLOADS_SQL, RANKS_SQL, RR_SQL } from '../scripts/lobby-ranks.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const matchId = id(500), me = id(1), enemy = id(6);
const key = n => `vsp_${String(n).repeat(64)}`;
const gzip = async value => new Uint8Array(await new Response(new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());

// Players 1 to 5 against 6 to 10. Number 5 is unranked, number 6 Immortal 3.
const tierOf = n => ({ 5: 0, 6: 26 })[n] ?? 20;
const rrOf = n => n === 5 ? null : n === 6 ? 250 : 10 + n;
function board({ player = me, change = {}, ...more } = {}) {
  const mine = Number(player.slice(-12)) <= 5;
  return { seen: 1766800000000, player, queue: 'competitive', map: 'Port', side: 'Red', ...more,
    players: Array.from({ length: 10 }, (_, i) => ({ id: id(i + 1), ours: i < 5 === mine, tier: tierOf(i + 1), rr: rrOf(i + 1), ...change[i + 1] })) };
}
function match({ queue = 'competitive', tiers = {}, teams = {} } = {}) {
  return { metadata: { match_id: matchId, queue: { id: queue } },
    players: Array.from({ length: 10 }, (_, i) => ({ puuid: id(i + 1), team_id: teams[i + 1] ?? (i < 5 ? 'Red' : 'Blue'), tier: { id: tiers[i + 1] ?? tierOf(i + 1) } })) };
}

async function fixture(t, { archived = match(), env: extra = {} } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    async first() { return db.prepare(sql).get(...args) || null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
  });
  const objects = new Map();
  const env = { APP_DB: { prepare: sql => statement(sql) }, MATCH_BUCKET: { async get(key) { const d = objects.get(key); return d ? { arrayBuffer: async () => d.buffer } : null; } }, ...extra };
  const archive = async value => {
    objects.set(`matches/${matchId}.json.gz`, await gzip(value));
    db.prepare("INSERT OR IGNORE INTO match_archive (puuid,season_id,match_id,started_at,payload) VALUES (?,?,?,?,X'')").run(me, id(99), matchId, '2026-12-27T18:00:00Z');
  };
  if (archived) await archive(archived);
  db.exec(addSql(me, 'owner'));
  const call = async (method, path, { body, auth = key(1) } = {}) => {
    const headers = auth ? { Authorization: `Bearer ${auth}` } : {};
    const response = await onRequest({ env, request: new Request(`https://vlravg.test/api/lobby-ranks${path}`, { method, headers, body: typeof body === 'string' ? body : body && JSON.stringify(body) }) });
    return { status: response.status, ...await response.json() };
  };
  const send = (body, auth, to = matchId) => call('POST', `/${to}`, { body, auth });
  const read = async (ids = matchId) => (await call('GET', `?ids=${ids}`)).data;
  const rr = async n => (await read())[matchId]?.find(p => p.id === id(n));
  return { db, env, archive, call, send, read, rr };
}

test('a match that fits is served with exact RR, without its sender', async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.send(board()), { status: 200, data: { status: 'verified', reason: null } });
  const players = (await f.read())[matchId];
  assert.deepEqual(players, Array.from({ length: 10 }, (_, i) => ({ id: id(i + 1), tier: tierOf(i + 1), rr: rrOf(i + 1) })));
  assert.deepEqual(await f.read(id(501)), {});
});

const no = { status: 403, error: 'not_allowed' };

test('only accounts on the list may send, and strangers write nothing', async t => {
  const f = await fixture(t);
  const everything = () => JSON.stringify(['accounts', 'keys', ''].map(n => f.db.prepare(`SELECT * FROM lobby_rank${n ? `_${n}` : 's'}`).all()));
  const before = everything();
  assert.deepEqual(await f.send(board({ player: enemy })), no);
  for (const auth of ['', 'x', key(1).slice(0, -1), `${key(1)}0`, key('A')]) assert.deepEqual(await f.call('POST', `/${matchId}`, { body: board(), auth }), no);
  assert.equal(everything(), before);
});

test('an account belongs to the first key it is used with', async t => {
  const f = await fixture(t);
  assert.equal((await f.send(board(), key(1))).status, 200);
  assert.deepEqual(await f.send(board(), key(2)), no);
  assert.equal((await f.send(board(), key(1))).status, 200);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM lobby_rank_keys').all()).includes(key(1).slice(4)));
  // The same person's other account, with the same app.
  f.db.exec(addSql(enemy, 'owner'));
  assert.equal((await f.send(board({ player: enemy }), key(1))).status, 200);
});

test('two apps at once cannot take one place', async t => {
  const f = await fixture(t);
  const answers = await Promise.all([1, 2, 3, 4].map(n => f.send(board(), key(n))));
  assert.deepEqual(answers.map(a => a.status).sort(), [200, 403, 403, 403]);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM lobby_rank_keys').get().n, 1);
});

test('the owner can allow a second computer, forget keys and take accounts off', async t => {
  const f = await fixture(t), run = sqls => sqls.forEach(sql => f.db.exec(sql));
  await f.send(board(), key(1));
  f.db.exec(addSql(me, 'owner', 2));
  assert.deepEqual([(await f.send(board(), key(2))).status, (await f.send(board(), key(3))).status, (await f.send(board(), key(1))).status], [200, 403, 200]);
  const { last_new_key, last_day, ...row } = f.db.prepare(LIST_SQL).get();
  assert.deepEqual(row, { label: 'owner', player: me, computers: 2, keys: 2, uploads_that_day: 3 });
  f.db.exec(addSql(me, 'owner'));
  run(removeSqls(me, { list: false }));
  assert.deepEqual([(await f.send(board(), key(3))).status, (await f.send(board(), key(1))).status], [200, 403]);
  run(removeSqls(me));
  assert.deepEqual(await f.send(board(), key(3)), no);
  // What was sent stays, unless it is to go too.
  assert.equal((await f.read())[matchId].length, 10);
  run(removeSqls(me, { uploads: true }));
  assert.deepEqual(await f.read(), {});
  for (const bad of [["'", 'x'], [me, "x'); DROP TABLE lobby_ranks;--"], [me, ''], [me, 'x', 0], [me, 'x', 1.5], [me, 'x', NaN]]) assert.throws(() => addSql(...bad));
  assert.throws(() => removeSqls("' OR 1=1"));
});

test('an account has a daily limit', async t => {
  const f = await fixture(t);
  await f.send(board());
  f.db.prepare('UPDATE lobby_rank_accounts SET uploads=?').run(LOBBY_RANK_LIMITS.uploadsPerDay - 1);
  assert.equal((await f.send(board())).status, 200);
  assert.deepEqual(await f.send(board()), { status: 429, error: 'daily_limit' });
  f.db.exec("UPDATE lobby_rank_accounts SET day='2020-01-01'");
  assert.equal((await f.send(board())).status, 200);
  assert.equal(f.db.prepare('SELECT uploads FROM lobby_rank_accounts').get().uploads, 1);
});

test('only a whole ranked match with the sender in it is accepted', async t => {
  const f = await fixture(t);
  const without = board(); without.players.pop();
  const wrong = [without, board({ queue: 'unrated' }), board({ player: id(20) }), board({ change: { 2: { id: me } } }), board({ change: { 2: { ours: false } } }),
    board({ change: { 2: { tier: 28 } } }), board({ change: { 2: { rr: 101 } } }), board({ change: { 2: { rr: -1 } } }), board({ change: { 2: { rr: 1.5 } } }),
    board({ change: { 2: { tier: null } } }), board({ change: { 2: { id: '../x' } } }), board({ seen: 'now' }), null, [], 'text', { ...board(), filler: 'x'.repeat(LOBBY_RANK_LIMITS.bytes) }];
  for (const body of wrong) assert.deepEqual(await f.send(body ?? 'null'), { status: 422, error: 'not_a_ranked_match' }, JSON.stringify(body)?.slice(0, 200));
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM lobby_ranks').get().n, 0);
  assert.equal((await f.send(board(), undefined, 'nothing')).status, 404);
  assert.equal(readBoard(board({ change: { 5: { tier: 0, rr: 0 } } })).players[4].rr, null);
});

test('other people, teams or modes than in the match are never served', async t => {
  const cases = [['other_players', match(), { change: { 9: { id: id(30) } } }], ['other_mode', match({ queue: 'unrated' }), {}],
    ['other_teams', match({ teams: { 2: 'Blue', 7: 'Red' } }), {}]];
  for (const [reason, archived, change] of cases) {
    const f = await fixture(t, { archived });
    assert.deepEqual((await f.send(board(change))).data, { status: 'rejected', reason });
    assert.deepEqual(await f.read(), {});
  }
});

test('a rejected upload can be replaced by a right one', async t => {
  const f = await fixture(t);
  await f.send(board({ change: { 9: { id: id(30) } } }));
  assert.equal((await f.send(board())).data.status, 'verified');
  assert.equal((await f.read())[matchId].length, 10);
});

test('a rank that differs from the match is withheld and written down', async t => {
  const f = await fixture(t, { archived: match({ tiers: { 6: 24, 5: 1 } }) });
  assert.equal((await f.send(board())).data.status, 'verified');
  assert.deepEqual(await f.rr(6), { id: enemy, tier: null, rr: null });
  assert.equal((await f.rr(7)).rr, 17);
  // Every number for unranked is the same.
  assert.deepEqual(await f.rr(5), { id: id(5), tier: 0, rr: null });
  assert.deepEqual(f.db.prepare(RANKS_SQL).all().map(r => ({ ...r })), [{ sent: 26, in_match: 24, players: 1 }]);
});

test('an upload waits for its match and is checked when somebody looks', async t => {
  const f = await fixture(t, { archived: null });
  assert.equal((await f.send(board())).data.status, 'waiting');
  assert.deepEqual(await f.read(), {});
  await f.archive(match());
  assert.equal((await f.read())[matchId].length, 10);
  assert.equal(f.db.prepare('SELECT status FROM lobby_ranks').get().status, 'verified');

  const g = await fixture(t, { archived: null });
  await g.send(board());
  await g.archive(match({ queue: 'unrated' }));
  assert.deepEqual(await g.read(), {});
  assert.equal(g.db.prepare('SELECT status FROM lobby_ranks').get().status, 'rejected');
});

test('the first ranks count, later uploads only add what was missing', async t => {
  const f = await fixture(t);
  await f.send(board({ change: { 3: { tier: null, rr: null }, 4: { rr: null }, 7: { rr: null } } }));
  assert.deepEqual([await f.rr(3), (await f.rr(4)).rr], [{ id: id(3), tier: null, rr: null }, null]);
  // Sent again, with one RR from after the match.
  await f.send(board({ change: { 1: { rr: 31 }, 4: { rr: null }, 7: { rr: null } } }));
  assert.deepEqual([(await f.rr(1)).rr, (await f.rr(3)).rr, (await f.rr(4)).rr], [11, 13, null]);
  // From an enemy who uses the app too.
  f.db.exec(addSql(enemy, 'friend'));
  await f.send(board({ player: enemy, change: { 1: { rr: 99 } } }), key(2));
  assert.deepEqual([(await f.rr(1)).rr, (await f.rr(4)).rr, (await f.rr(7)).rr], [11, 14, 17]);
  assert.deepEqual(addMissing([{ id: me, tier: 0, rr: null }], [{ id: me, tier: 0, rr: null }]), [{ id: me, tier: 0, rr: null }]);
});

test('uploads can be switched off, and nothing else is answered', async t => {
  const f = await fixture(t);
  await f.send(board());
  f.env.LOBBY_RANKS_DISABLED = '1';
  assert.equal((await f.send(board())).status, 503);
  assert.equal((await f.read())[matchId].length, 10);
  for (const ids of ['', 'x', `${matchId},'`, Array.from({ length: 61 }, (_, i) => id(i)).join()]) assert.equal((await f.call('GET', `?ids=${ids}`)).status, 400);
  assert.equal((await f.call('GET', `/${matchId}`)).status, 404);
  assert.equal((await f.call('DELETE', `/${matchId}`)).status, 404);
  delete f.env.APP_DB;
  assert.equal((await f.call('GET', `?ids=${matchId}`)).status, 503);
});

test('the report compares the RR with the RR history', async t => {
  const f = await fixture(t);
  await f.send(board());
  const history = (n, rr) => f.db.prepare('INSERT INTO rr_history (puuid,match_id,data,date) VALUES (?,?,?,?)').run(id(n), matchId, JSON.stringify({ rr_before_update: rr }), null);
  history(1, 11); history(2, 9); history(3, null); history(5, 0);
  assert.deepEqual({ ...f.db.prepare(RR_SQL).get() }, { compared: 2, same: 1, largest_gap: 3 });
  assert.deepEqual({ ...f.db.prepare(UPLOADS_SQL).get() }, { status: 'verified', reason: null, uploads: 1, other_ranks: 0 });
});

test('the migration makes the same tables as the schema', () => {
  const tables = file => {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(new URL(file, import.meta.url), 'utf8'));
    const rows = db.prepare("SELECT name,sql FROM sqlite_master WHERE name LIKE 'lobby_rank%' ORDER BY name").all().map(r => ({ ...r }));
    db.close();
    return rows;
  };
  assert.equal(tables('../schema.sql').length, 3);
  assert.deepEqual(tables('../migrations/0024_lobby_ranks.sql'), tables('../schema.sql'));
});
