import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequest as lobbyRanks } from '../functions/api/lobby-ranks/[[path]].js';
import { onRequestGet } from '../functions/api/[[path]].js';
import { HEAL } from '../lib/rank-heal.mjs';
import { QUOTA_MARGIN } from '../lib/upstream-pacing.mjs';
import { RANK_PLAN_BATCH, loadRankHeals, planListedRanks, runCollector } from '../.github/scripts/collect-rr-corpus.mjs';
import { HEALED_SQL, accountSql, fastSql, healSql, unhealSql } from '../scripts/lobby-ranks.mjs';
import { createRequestScheduler } from '../.github/scripts/request-scheduler.mjs';
import { exactRanks, healExactRanks, putExactRanks, subscribeExactRanks } from '../src/engine/exact-ranks.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DAY = 86400e3, me = id(1), first = id(500), missed = id(501), sentTiers = n => n === 5 ? 0 : 20;
const gzip = async value => new Uint8Array(await new Response(new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
// Player n was at 20 with 10+n RR before the missed match, and won 18.
const entry = (matchId, n, started, more = {}) => ({ match_id: matchId, date: new Date(started).toISOString(), last_change: 18, tier: { id: 20 }, rr: 28 + n, tier_before_update: { id: 20 }, rr_before_update: 10 + n, ...more });

async function fixture(t, { age = 20, tiers = {} } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    async first() { return db.prepare(sql).get(...args) || null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
  });
  const objects = new Map(), started = Date.now() - age * DAY;
  const env = { HENRIK_KEY: 'k', APP_DB: { prepare: sql => statement(sql), batch: list => Promise.all(list.map(s => s.run())) },
    MATCH_BUCKET: { async get(key) { const d = objects.get(key); return d ? { arrayBuffer: async () => d.buffer } : null; } } };
  const archive = async (matchId, more = {}) => {
    objects.set(`matches/${matchId}.json.gz`, await gzip({ metadata: { match_id: matchId, queue: { id: 'competitive' }, region: 'eu', platform: 'pc', started_at: new Date(started).toISOString(), ...more },
      players: Array.from({ length: 10 }, (_, i) => ({ puuid: id(i + 1), team_id: i < 5 ? 'Red' : 'Blue', tier: { id: tiers[i + 1] ?? sentTiers(i + 1) } })) }));
    db.prepare("INSERT OR IGNORE INTO match_archive (puuid,season_id,match_id,started_at,payload) VALUES (?,?,?,?,X'')").run(me, id(99), matchId, new Date(started).toISOString());
  };
  const sent = (matchId, change = {}, differences = []) => db.prepare("INSERT INTO lobby_ranks VALUES (?,'pc',?,1,'2026-12-01','verified',NULL,?,?)").run(matchId, me,
    JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ id: id(i + 1), ours: i < 5, tier: sentTiers(i + 1), rr: i === 4 ? null : 11 + i, ...change[i + 1] }))), JSON.stringify(differences));
  const save = h => (n, matchId = missed) => db.prepare('INSERT INTO rr_history(puuid,match_id,data,date) VALUES(?,?,?,?)').run(id(n), matchId, JSON.stringify(h(n)), new Date(started).toISOString());
  const plan = async (ids = [missed], player = me) => {
    const res = await lobbyRanks({ env, request: new Request('https://t/api/lobby-ranks/heal', { method: 'POST', body: JSON.stringify({ player, ids }) }) });
    return { status: res.status, ...(await res.json()).data };
  };
  const read = async matchId => (await (await lobbyRanks({ env, request: new Request(`https://t/api/lobby-ranks?ids=${matchId}`) })).json()).data[matchId];
  const row = (n, matchId = missed) => ({ ...db.prepare('SELECT * FROM lobby_rank_heals WHERE match_id=? AND player=?').get(matchId, id(n)) });
  // The proxy with a pretend HenrikDev: `history` answers {live, page, player}.
  const urls = [], old = [globalThis.fetch, globalThis.caches];
  let history = () => [];
  globalThis.caches = { default: { async match() {}, async put() {} } };
  globalThis.fetch = async url => {
    const u = new URL(url); urls.push(u.pathname + u.search);
    const live = !u.pathname.includes('stored'), list = history({ live, page: Number(u.searchParams.get('page')) || 0, player: Number(u.pathname.slice(-12)) });
    return list instanceof Response ? list : Response.json({ data: live ? { account: {}, history: list } : list });
  };
  t.after(() => { [globalThis.fetch, globalThis.caches] = old; });
  const ask = async n => {
    try { db.exec("UPDATE rate_quota SET next_start_at=0,leases='[]'"); } catch { /* Made by the first call. */ }
    const jobs = [], res = await onRequestGet({ request: new Request(`https://t/api/rank-heal/${id(n)}`), env, waitUntil: p => jobs.push(p) });
    await Promise.all(jobs);
    return { status: res.status, cache: res.headers.get('Cache-Control'), ...(await res.json()).data };
  };
  await archive(first); await archive(missed);
  return { db, env, started, archive, sent, save: save(n => entry(missed, n, started)), saveAs: save, plan, read, row, urls, ask, answer: f => { history = f; } };
}

test('a player who is unranked in the match counts as that, whatever rank was sent', async t => {
  const f = await fixture(t);
  f.sent(first, { 5: { tier: 22, rr: 45 } }, [{ id: id(5), sent: 22, match: 0 }]);
  assert.deepEqual((await f.read(first))[4], { id: id(5), tier: 0, rr: null });
});

test('a missed match is planned from the match itself and the saved RR histories, without a request', async t => {
  const f = await fixture(t);
  f.sent(first); [1, 2, 3].forEach(n => f.save(n));
  const plan = await f.plan([first, missed]);
  assert.equal(plan.available, true);
  assert.deepEqual(plan.open, [4, 6, 7, 8, 9, 10].map(id));
  const players = new Map(plan.matches[missed].map(p => [p.id, p]));
  assert.deepEqual([1, 5, 6].map(n => players.get(id(n))), [{ id: me, tier: 20, rr: 11 }, { id: id(5), tier: 0, rr: null }, { id: id(6), tier: null, rr: null }]);
  assert.deepEqual([f.row(2).tier_after, f.row(2).rr_after, f.row(2).source, f.row(5).source], [20, 30, 'saved', 'match']);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM lobby_rank_heals WHERE match_id=?').get(first).n, 0, 'nothing is missing there');
  assert.equal(f.urls.length, 0);
  // Everybody sees them, and a second visit asks for the same players.
  assert.deepEqual((await f.read(missed)).find(p => p.id === me), { id: me, tier: 20, rr: 11 });
  assert.deepEqual((await f.plan()).open, plan.open);
});

test('only accounts that Vesper has sent ranks for are healed, and only their own ranked matches', async t => {
  const f = await fixture(t), rows = () => f.db.prepare('SELECT COUNT(*) AS n FROM lobby_rank_heals').get().n;
  assert.deepEqual(await f.plan(), { status: 200, available: false, matches: {}, open: [] });
  f.sent(first);
  assert.equal((await f.plan([missed], id(2))).available, false);
  await f.archive(missed, { queue: { id: 'unrated' } });
  assert.deepEqual((await f.plan()).open, []);
  assert.deepEqual((await f.plan([id(777)])).open, [], 'not archived');
  assert.equal(rows(), 0);
  assert.equal((await f.plan(['x'])).status, 400);
  assert.equal((await f.plan(Array.from({ length: HEAL.matches + 1 }, (_, i) => id(600 + i)))).status, 400);
  f.env.LOBBY_RANKS_DISABLED = '1';
  assert.equal((await f.plan()).status, 503);
});

test('one page of a player fills all their missed matches, and only planned players are asked for', async t => {
  const f = await fixture(t), other = id(502);
  await f.archive(other); f.sent(first);
  assert.deepEqual(await f.ask(2), { status: 200, cache: 'no-store', open: false, matches: {} });
  assert.equal(f.urls.length, 0, 'not planned, so nothing is asked');
  await f.plan([missed, other]);
  f.answer(({ player }) => [entry(missed, player, f.started), entry(other, player, f.started, { rr_before_update: 77 })]);
  assert.deepEqual(await f.ask(2), { status: 200, cache: 'no-store', open: false,
    matches: { [missed]: { id: id(2), tier: 20, rr: 12 }, [other]: { id: id(2), tier: 20, rr: 77 } } });
  assert.deepEqual(f.urls, [`/valorant/v2/by-puuid/stored-mmr-history/eu/pc/${id(2)}?page=1&size=${HEAL.size}`]);
  assert.deepEqual([f.row(2).source, f.row(2).rr_after, f.row(2).next_try], ['stored', 30, null]);
  await f.ask(2);
  assert.equal(f.urls.length, 1, 'finished players cost nothing');
});

test('older pages are read until the match must have come, then the gap stays', async t => {
  const f = await fixture(t);
  f.sent(first); await f.plan();
  const page = (from, n) => Array.from({ length: HEAL.size }, (_, i) => entry(id(1000 + from * 1000 + i), n, f.started + (5 - from) * DAY));
  f.answer(({ page: p, player }) => p === 1 ? page(1, player) : p === 2 && player === 2 ? [entry(missed, 2, f.started)] : [entry(id(9999), player, f.started - DAY)]);
  assert.equal((await f.ask(2)).open, true);
  assert.deepEqual((await f.ask(2)).matches[missed], { id: id(2), tier: 20, rr: 12 });
  assert.equal((await f.ask(3)).open, true);
  assert.deepEqual(await f.ask(3), { status: 200, cache: 'no-store', open: false, matches: {} });
  assert.deepEqual([f.row(3).tier, f.row(3).next_try], [null, null]);
  assert.ok(!(await f.plan()).open.includes(id(3)), 'nobody asks again');
});

test('a recent match is looked for in the live window first, and again later if it is nowhere yet', async t => {
  const f = await fixture(t, { age: 1 });
  f.sent(first); await f.plan();
  f.answer(({ live, player }) => live && player === 2 ? [entry(missed, 2, f.started)] : []);
  assert.deepEqual((await f.ask(2)).matches[missed], { id: id(2), tier: 20, rr: 12 });
  assert.equal(f.row(2).source, 'live');
  assert.equal((await f.ask(3)).open, true);
  assert.equal((await f.ask(3)).open, false);
  assert.deepEqual(f.urls.slice(1).map(u => u.includes('stored')), [false, true]);
  const again = f.row(3);
  assert.deepEqual([again.page, again.tries], [0, 1]);
  assert.ok(again.next_try > Date.now() + HEAL.again - 60e3);
  for (let i = 0; i < 2; i++) { f.db.exec('UPDATE lobby_rank_heals SET next_try=1 WHERE next_try IS NOT NULL'); await f.ask(3); await f.ask(3); }
  assert.equal(f.row(3).next_try, null, 'it gives up in the end');
});

test('a history that starts at another rank than the match, or without RR, fills nothing', async t => {
  const f = await fixture(t);
  f.sent(first); f.saveAs(n => entry(missed, n, f.started, { tier_before_update: { id: 21 } }))(2); await f.plan();
  assert.equal(f.row(2).tier, null);
  f.answer(({ player }) => [entry(missed, player, f.started, player === 2 ? { tier_before_update: { id: 21 } } : { rr_before_update: null })]);
  for (const n of [2, 3]) { assert.deepEqual((await f.ask(n)).matches, {}); assert.equal(f.row(n).next_try, null); }
});

test('a failure or a broken answer is asked for again, an unknown account is not', async t => {
  const f = await fixture(t);
  f.sent(first); await f.plan();
  f.answer(() => Response.json({}, { status: 503 }));
  assert.equal((await f.ask(2)).status, 503);
  f.answer(() => Response.json({ data: {} }));
  assert.equal((await f.ask(2)).status, 502);
  assert.notEqual(f.row(2).next_try, null);
  f.answer(() => Response.json({ errors: [] }, { status: 404 }));
  assert.equal((await f.ask(2)).open, false);
  assert.equal(f.row(2).next_try, null);
});

test('what Vesper sent stays, healing only adds to it', async t => {
  const f = await fixture(t);
  f.sent(first); f.sent(missed, { 2: { tier: null, rr: null }, 3: { rr: 99 } }); [2, 3].forEach(n => f.save(n));
  await f.plan();
  assert.deepEqual((await f.read(missed)).filter(p => [id(2), id(3)].includes(p.id)), [{ id: id(2), tier: 20, rr: 12 }, { id: id(3), tier: 20, rr: 99 }]);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM lobby_rank_heals').get().n, 1);
});

test('after the tab closes the workflow recovers due ranks only, using its own pool', async t => {
  const f = await fixture(t);
  f.sent(first);
  await f.plan();
  f.db.prepare('UPDATE lobby_rank_heals SET next_try=? WHERE player<>? AND next_try IS NOT NULL').run(Date.now()+DAY, me);
  const loadRanks = () => loadRankHeals({}, async (_, sql, args) => f.db.prepare(sql).all(...args));
  assert.deepEqual((await loadRanks()).map(r => r.player), [me]);
  f.answer(() => [entry(missed, 1, f.started)]);
  const origin = 'https://t', workflowKey = 'test-workflow';
  f.env.HENRIK_WORKFLOW_KEY = workflowKey;
  delete f.env.HENRIK_KEY;
  const fetchImpl = createRequestScheduler({ origin, workflowKey, fetchImpl: async (url, opts) => {
    if (url.endsWith('/calib-model')) return new Response(null, { headers: { 'X-Workflow-Pacing': 'upstream-v1' } });
    const jobs = [];
    const response = await onRequestGet({ request: new Request(url, opts), env: f.env, waitUntil: p => jobs.push(p) });
    await Promise.all(jobs);
    return response;
  } });
  let time = Date.now();
  const report = await runCollector({ origin, fetchImpl, loadRanks, concurrency: 1, now: () => time, deadline: time+60000,
    sleep: async ms => { time += ms; }, sleepImpl: async ms => { time += ms; }, log: () => {},
    loadPlayers: async () => [], loadGaps: async () => [] });
  assert.deepEqual(report.ranks, { pages: 1, recovered: 1, failed: 0 });
  assert.deepEqual(fetchImpl.pools, { workflow: 1, public: 0 });
  assert.deepEqual(await loadRanks(), []);
  assert.equal((await f.read(missed)).find(p => p.id === me).rr, 11);
});

test('matches of a listed account are planned without a search or an upload from it', async t => {
  const f = await fixture(t), old = id(503), noMatch = id(504), tried = new Set();
  const iso = days => new Date(Date.now() - days * DAY).toISOString();
  const saved = (matchId, date, act = 'now') => f.db.prepare('INSERT INTO rr_history(puuid,match_id,data,date) VALUES(?,?,?,?)')
    .run(me, matchId, JSON.stringify({ ...entry(matchId, 1, f.started), season: { id: act } }), date);
  await f.archive(old);
  saved(first, iso(20)); saved(missed, iso(19)); saved(noMatch, iso(18)); saved(old, iso(90), 'before');
  // A teammate has sent everything for the first match, so only the second is missing.
  f.sent(first); f.db.prepare('UPDATE lobby_ranks SET player=?').run(id(2));
  const posts = [], run = () => planListedRanks({}, { origin: 'https://t', tried, query: async (_, sql, args) => f.db.prepare(sql).all(...args),
    fetchImpl: async (url, opts) => { posts.push(JSON.parse(opts.body)); return lobbyRanks({ env: f.env, request: new Request(url, opts) }); } });
  assert.equal(await run(), 0);
  assert.equal((await f.plan()).available, false, 'not listed');

  f.db.prepare("INSERT INTO rr_players (puuid,region,platform,name,tag) VALUES (?,'eu','pc','It''s Me','Tag')").run(me);
  const [account] = f.db.prepare(accountSql("it's me#TAG")).all();
  assert.equal(account.puuid, me);
  f.db.exec(healSql(me));
  assert.equal(f.db.prepare('SELECT since FROM lobby_rank_heal_players').get().since, f.db.prepare('SELECT date FROM rr_history WHERE match_id=?').get(first).date, 'from the newest act on');
  assert.equal(await run(), 1);
  assert.deepEqual(posts, [{ player: me, ids: [missed] }]);
  assert.equal(f.urls.length, 0, 'planning asks HenrikDev for nothing');
  assert.equal(f.row(1).source, 'saved');
  assert.equal((await loadRankHeals({}, async (_, sql, args) => f.db.prepare(sql).all(...args))).length, 8);
  assert.deepEqual({ ...f.db.prepare(HEALED_SQL).get(), since: 0 }, { account: "It's Me#Tag", since: 0, ranked: 3, planned: 1, complete: 0, open: 1 });
  assert.equal(await run(), 0, 'planned once');

  f.db.exec(healSql(me, '2020-01-01'));
  assert.equal(await run(), 1, 'an earlier date adds the older act');
  f.db.exec(unhealSql(me));
  assert.equal((await f.plan()).available, false);
  for (const bad of ['nobody', '#x', '', undefined]) assert.throws(() => accountSql(bad));
  assert.throws(() => healSql(me, "2020' OR 1"));
});

test('for a while healing may use the whole site key', async t => {
  const f = await fixture(t), window = left => f.db.prepare("UPDATE rate_quota SET remaining=?,reset_at=?,next_start_at=0,leases='[]'").run(left, Date.now() + 50e3);
  f.sent(first); await f.plan(); f.answer(({ player }) => [entry(missed, player, f.started)]);
  await f.ask(2);
  window(30);
  assert.equal((await f.ask(3)).status, 429, 'waits for a quiet window');
  f.db.exec(fastSql('1'));
  window(30);
  assert.equal((await f.ask(3)).status, 200);
  window(QUOTA_MARGIN);
  assert.equal((await f.ask(4)).status, 429, 'nothing is left');
  window(QUOTA_MARGIN + 1);
  assert.equal((await f.ask(4)).status, 200, 'the last unit counts');
  f.db.exec(fastSql('1', Date.now() - 2 * 3600e3)); window(30);
  assert.equal((await f.ask(6)).status, 429, 'it ends by itself');
  for (const bad of ['13', '-1', 'x', '', undefined]) assert.throws(() => fastSql(bad));
});

test('a match that cannot be planned is sent once per run, and a refusal stops the planning', async t => {
  const f = await fixture(t), tried = new Set();
  assert.equal(RANK_PLAN_BATCH, HEAL.matches);
  await f.archive(missed, { region: 'moon' });
  f.save(1); f.db.exec(healSql(me, '2020-01-01'));
  let posts = 0;
  const run = () => planListedRanks({}, { origin: 'https://t', tried, sleepImpl: async () => {}, query: async (_, sql, args) => f.db.prepare(sql).all(...args),
    fetchImpl: async (url, opts) => { posts++; return lobbyRanks({ env: f.env, request: new Request(url, opts) }); } });
  assert.deepEqual([await run(), await run(), posts], [1, 0, 1]);
  tried.clear(); f.env.LOBBY_RANKS_DISABLED = '1';
  await assert.rejects(run());
  assert.equal(tried.size, 0, 'the next load tries again');
});

test('before migration 0026 the sent ranks are still served', async t => {
  const f = await fixture(t);
  f.sent(first); f.db.exec('DROP TABLE lobby_rank_heals');
  t.mock.method(console, 'error', () => {});
  assert.equal((await f.read(first)).length, 10);
  assert.equal((await f.plan()).status, 503);
});

test('the site plans the incomplete matches, asks for one player after the other, and stops for a new search', async t => {
  const real = globalThis.fetch, posts = [], asked = [];
  t.after(() => { globalThis.fetch = real; });
  const whole = Array.from({ length: 10 }, (_, i) => ({ id: id(i + 1), tier: 20, rr: 5 })), gap = whole.map((p, i) => i ? p : { ...p, tier: null, rr: null });
  globalThis.fetch = async (url, options) => { posts.push(JSON.parse(options.body)); return Response.json({ data: { available: true, matches: { [id(61)]: gap }, open: [id(1), id(2)] } }); };
  const get = async path => { asked.push(path); return { j: { data: { open: false, matches: path.endsWith(id(1)) ? { [id(61)]: { id: id(1), tier: 20, rr: 5 } } : {} } } }; };
  // Without a match from Vesper in the act, nothing is asked.
  await healExactRanks(me, [id(61)], { get, alive: () => true });
  assert.equal(posts.length, 0);
  putExactRanks(id(60), whole);
  // Persist the plan even if RR backfill never finishes before the tab closes.
  const backfill = Promise.withResolvers();
  let active = true;
  const pending = healExactRanks(me, [id(60), id(61)], { get, alive: () => active, older: backfill.promise });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(posts.splice(0), [{ player: me, ids: [id(61)] }]);
  active = false;
  backfill.resolve();
  await pending;
  assert.deepEqual(asked, []);
  let told = 0; t.after(subscribeExactRanks(() => told++));
  await healExactRanks(me, [id(60), id(61), 'x'], { get, alive: () => true });
  assert.deepEqual(posts, [{ player: me, ids: [id(61)] }]);
  assert.deepEqual(asked, [id(1), id(2)].map(p => '/rank-heal/' + p));
  assert.deepEqual(exactRanks(id(61)).get(id(1)), { tier: 20, rr: 5 });
  assert.equal(told, 2);
  putExactRanks(id(61), gap); asked.length = 0;
  let steps = 0;
  await healExactRanks(me, [id(60), id(61)], { get, alive: () => ++steps < 3 });
  assert.equal(asked.length, 1);
  // A few failures in a row end it for this visit.
  putExactRanks(id(61), gap);
  await assert.rejects(healExactRanks(me, [id(60), id(61)], { get: async () => { throw new Error('no'); }, alive: () => true }).then(() => { throw new Error('two failures are fine'); }), /two failures are fine/);
  putExactRanks(id(60), null); putExactRanks(id(61), null);
});
