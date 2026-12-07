import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProPlayers, mergeTrackedPlayers, proPlayersFromLibrary } from '../.github/scripts/refresh-rr-history.mjs';

test('the committed pro library supplies every resolved account to the refresh queue', async () => {
  const { readFile } = await import('node:fs/promises');
  const library = JSON.parse(await readFile(new URL('../pro-players.json', import.meta.url), 'utf8'));
  const players = await loadProPlayers();
  assert.equal(players.length, library.accountCount);
  assert.ok(players.length >= 446);
  assert.equal(new Set(players.map(player => player.puuid)).size, players.length);
  assert.ok(players.every(player => player.platform === 'pc'));
  assert.ok(players.some(player => player.pro_handle === 'zekken'
    && player.puuid === '57bf3aff-d0e2-5ef3-a446-1fcfe199853d'));
  assert.ok(players.some(player => player.pro_handle === 'zekken'
    && player.puuid === '452b1f8c-3913-5fa3-85a0-7ab0744b082f'));
  assert.ok(players.some(player => player.pro_handle === 'Boaster'
    && player.puuid === 'c3133fa9-e9a2-578c-a193-b2d3f5aa94c7'));
  assert.ok(players.some(player => player.pro_handle === 'yay'
    && player.puuid === 'f92dd35a-65f3-51fe-9eeb-37585f351587'));
  assert.ok(players.some(player => player.pro_handle === 'tkzin'
    && player.puuid === '4e43fa24-834d-590f-b6e0-aa7244bf9fc7'));
  assert.ok(players.some(player => player.pro_handle === 'aspas'
    && player.puuid === '56e7a83e-b9c0-59c9-8485-0254134dbacf'));
});

test('invalid and duplicate library accounts are ignored', () => {
  const puuid = '57bf3aff-d0e2-5ef3-a446-1fcfe199853d';
  const players = proPlayersFromLibrary({ players: [
    { handle: 'first', accounts: [{ puuid: puuid.toUpperCase(), riotId: 'First#ONE' }] },
    { handle: 'duplicate', accounts: [{ puuid, riotId: 'Duplicate#TWO' }] },
    { handle: 'missing', accounts: [{ puuid: null, riotId: 'Missing#ID' }] },
    { handle: 'bad', accounts: [{ puuid: 'not-a-puuid', riotId: 'Bad#ID' }] },
  ] });
  assert.deepEqual(players, [{ puuid, platform: 'pc', pro_handle: 'first', riot_id: 'First#ONE' }]);
});

test('stored tracking state wins when a pro is already enrolled', () => {
  const puuid = '57bf3aff-d0e2-5ef3-a446-1fcfe199853d';
  const merged = mergeTrackedPlayers(
    [{ puuid, region: 'na', platform: 'pc', name: 'MIBR zekken', tag: '1515' }],
    [{ puuid, platform: 'pc', pro_handle: 'zekken', riot_id: 'MIBR zekken#1515' }],
  );
  assert.deepEqual(merged, [{
    puuid,
    platform: 'pc',
    pro_handle: 'zekken',
    riot_id: 'MIBR zekken#1515',
    region: 'na',
    name: 'MIBR zekken',
    tag: '1515',
  }]);
});

test('the committed pro library lists non-partnered roster players without giving them teams', async () => {
  const { readFile } = await import('node:fs/promises');
  const library = JSON.parse(await readFile(new URL('../pro-players.json', import.meta.url), 'utf8'));
  // Since 5 Dec 2026 the snapshot is a valorant-pro-players release; the
  // rostermania expectation counts are printed by the sync, not stored.
  assert.equal(library.playerCount, library.players.length);
  assert.ok(library.partnerPlayerCount < library.playerCount, 'non-partnered roster players are listed too');
  // kolosha is on NAVI, a non-partnered rostermania roster: expected, but still teamless.
  const kolosha = library.players.find(player => player.handle === 'kolosha');
  assert.equal(kolosha.team, null);
  assert.equal(kolosha.teamCode, null);
  // Zayce and Ryan joined ToBe Gaming (non-partnered) and were added on request, 24 Nov 2026.
  for (const [handle, puuid] of [["Zayce", "462d9d79-41d7-559e-b421-da431d4974cb"], ["Ryan", "ce6dc08a-f6df-5244-8716-b86075933396"]]) {
    const player = library.players.find(entry => entry.handle === handle);
    assert.deepEqual(player.accounts, [{ puuid }]);
    assert.equal(player.teamCode, null);
    assert.equal(player.region, "Pacific");
  }
});
