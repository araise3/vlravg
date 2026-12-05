import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PRO_PLAYERS_RELEASE_URL, proLibraryProblem, resolveProPlayers } from '../scripts/pro-players-source.mjs';

const PUUID = '56e7a83e-b9c0-59c9-8485-0254134dbacf';
const library = (count = 120, extra = {}) => ({
  version: 'v2026.12.06',
  players: Array.from({ length: count }, (_, i) => ({ handle: `p${i}`, accounts: [{ puuid: PUUID }] })),
  ...extra,
});
const quiet = { info() {}, warn() {} };
const respond = (body, status = 200) => async url => {
  assert.equal(url, PRO_PLAYERS_RELEASE_URL);
  return new Response(JSON.stringify(body), { status });
};

test('the build serves the newest valorant-pro-players release', async () => {
  const resolved = await resolveProPlayers({ env: {}, fetchImpl: respond(library()), log: quiet });
  assert.equal(resolved.source, 'release');
  assert.equal(resolved.version, 'v2026.12.06');
  assert.equal(JSON.parse(resolved.text).players.length, 120);
  assert.ok(resolved.text.endsWith('}\n'));
});

test('the build falls back to the committed snapshot when the release is unusable', async () => {
  const snapshot = await readFile(new URL('../pro-players.json', import.meta.url), 'utf8');
  const failures = [
    respond(library(), 404),
    respond(library(3)),
    respond({ players: [{ handle: 'x', accounts: [{ puuid: 'nope' }] }, ...library().players] }),
    async () => { throw new TypeError('fetch failed'); },
  ];
  for (const fetchImpl of failures) {
    const warnings = [];
    const resolved = await resolveProPlayers({ env: {}, fetchImpl, log: { info() {}, warn: message => warnings.push(message) } });
    assert.equal(resolved.source, 'snapshot');
    assert.equal(resolved.text, snapshot);
    assert.equal(warnings.length, 1);
  }
});

test('PRO_PLAYERS_SOURCE=snapshot builds without the network', async () => {
  const resolved = await resolveProPlayers({ env: { PRO_PLAYERS_SOURCE: 'snapshot' }, fetchImpl: () => assert.fail('fetched'), log: quiet });
  assert.equal(resolved.source, 'snapshot');
});

test('the committed snapshot is itself a usable library', async () => {
  const snapshot = JSON.parse(await readFile(new URL('../pro-players.json', import.meta.url), 'utf8'));
  assert.equal(proLibraryProblem(snapshot), null);
  assert.match(proLibraryProblem({ players: [] }), /only 0 players/);
  assert.match(proLibraryProblem(null), /no players array/);
});

test('the build writes the resolved library instead of copying the snapshot', async () => {
  const config = await readFile(new URL('../vite.config.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(config.match(/const STATIC_FILES=\[[^\]]*\]/)[0], /pro-players\.json/);
  assert.match(config, /const pros=await resolveProPlayers\(\);\n\s*fs\.writeFileSync\(path\.join\('dist','pro-players\.json'\),pros\.text\);/);
});
