import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { onRequestGet } from '../functions/api/[[path]].js';

// Ascend Companion's dodge-list lookup: /api/account/{name}/{tag}?track=0 from http://tauri.localhost.
const puuid = '22222222-2222-4222-8222-222222222222';
const APP = 'http://tauri.localhost';

function database(t) {
  const sql = new DatabaseSync(':memory:'); t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const db = { prepare(query) {
    let values = [];
    const statement = { bind(...args) { values = args; return statement; }, async all() { return { results: run(true) }; }, async run() { return run(false); }, async first() { return run(true)[0] || null; } };
    function run(rows) { const args = Object.fromEntries(values.map((v, i) => ['?' + (i + 1), v])); const s = sql.prepare(query); return rows ? s.all(args) : s.run(args); }
    return statement;
  }, async batch(statements) {
    sql.exec('BEGIN'); try { const results = []; for (const s of statements) results.push(await s.run()); sql.exec('COMMIT'); return results; } catch (e) { sql.exec('ROLLBACK'); throw e; }
  } };
  return { sql, db };
}

function setup(t) {
  const { sql, db } = database(t);
  const cache = new Map(), calls = [];
  const oldCaches = globalThis.caches, oldFetch = globalThis.fetch;
  globalThis.caches = { default: { async match(req) { return cache.get(req.url)?.clone(); }, async put(req, res) { cache.set(req.url, res.clone()); } } };
  globalThis.fetch = async url => { calls.push(String(url)); return Response.json({ data: { puuid, name: 'Prime', tag: 'BAR', region: 'eu' } }, { headers: { 'x-ratelimit-remaining': '59', 'x-ratelimit-reset': '60' } }); };
  t.after(() => { globalThis.fetch = oldFetch; globalThis.caches = oldCaches; });
  const get = async (path, origin) => {
    const jobs = [];
    const res = await onRequestGet({ request: new Request('https://example.test/api/' + path, origin ? { headers: { Origin: origin } } : {}), env: { APP_DB: db, HENRIK_KEY: 'test' }, waitUntil: p => jobs.push(p) });
    await Promise.all(jobs); return res;
  };
  const tracked = () => sql.prepare('SELECT COUNT(*) AS n FROM rr_players WHERE puuid=?').get(puuid).n;
  return { get, calls, tracked };
}

test('track=0 resolves without enrolling, is not sent upstream, and the app origin may read it', async t => {
  const { get, calls, tracked } = setup(t);
  const res = await get('account/Prime/BAR?track=0', APP);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.puuid, puuid);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), APP);
  assert.match(res.headers.get('Vary') || '', /Origin/);
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].includes('track'), 'track never reaches HenrikDev');
  assert.equal(tracked(), 0);
  // A cache hit with track=0 does not enrol either; the cache key is shared with normal lookups.
  const hit = await get('account/Prime/BAR?track=0', APP);
  assert.equal(hit.headers.get('X-Proxy-Cache'), 'HIT');
  assert.equal(tracked(), 0);
  assert.equal(calls.length, 1);
});

test('a normal lookup still enrols, and other origins and routes get no CORS header', async t => {
  const { get, tracked } = setup(t);
  const res = await get('account/Prime/BAR', 'https://evil.example');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(tracked(), 1);
  const other = await get(`account-by-puuid/${puuid}`, APP);
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
});
