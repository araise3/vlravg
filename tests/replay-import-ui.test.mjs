import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { replayHeader } from '../lib/replay-import.mjs';
import { after } from 'node:test';
import { closeRenderer, renderHtml } from './helpers/react-render.mjs';

after(closeRenderer);

// Pure helpers from the Replay import block, run in isolation.
const html = readFileSync(new URL('../src/engine/core.mjs', import.meta.url), 'utf8');
const start = html.indexOf('const REPLAY_MAGIC=');
const end = html.indexOf('async function loadReplayConfig(', start);
assert.ok(start > 0 && end > start);
const ui = runInNewContext(html.slice(start, end) + '\n({replayFileMatchId,replayFileBuild,replayStatusView,replayProgressSteps,replayBuildRange,replayDuration,replaySpeed})', {
  PUUID_RE: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, TextDecoder, DataView, Uint8Array, Map, Set, String, Math, Date, Number, Array, Boolean, Object,
});
const matchId = 'a27d4487-c781-4b73-8a9e-f4a468139bba';

function header(embedded) {
  const bytes = new Uint8Array(2048);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x43f4efdd, true);
  view.setInt32(32, 1784630, true);
  view.setInt32(44, -257, true);
  view.setInt32(704, 26, true);
  [...'++Ares-Core+release-13.09\0'].forEach((c, i) => { bytes[708 + i] = c.charCodeAt(0); });
  const name = embedded.padEnd(256, ' ') + '\0';
  for (let i = 0; i < name.length; i++) view.setUint16(48 + i * 2, name.charCodeAt(i), true);
  return bytes;
}

test('the browser header check agrees with the server header check', () => {
  assert.equal(ui.replayFileMatchId(header(matchId)), matchId);
  assert.equal(ui.replayFileMatchId(header(matchId)), replayHeader(header(matchId)).matchId);
  assert.equal(ui.replayFileMatchId(new Uint8Array(2048)), null);
  assert.equal(ui.replayFileMatchId(header(matchId).subarray(0, 64)), null);
});

test('status labels name the source state without inventing results', () => {
  assert.equal(ui.replayStatusView({ status: 'none', eligible: false }).text, 'Not in the verified archive');
  assert.equal(ui.replayStatusView({ status: 'none', eligible: true }).text, 'No replay');
  assert.deepEqual({ ...ui.replayStatusView({ status: 'pending' }) }, { text: 'Queued', tone: 'busy' });
  assert.equal(ui.replayStatusView({ status: 'rejected' }).text, 'Rejected');
  assert.equal(ui.replayFileBuild(header(matchId)), '13.09');
  assert.equal(ui.replayBuildRange(['13.08', '11.06', '13.06']), '11.06–13.08');
  assert.equal(ui.replayDuration(72_000), '1 min 12 s');
});

const plain = steps => JSON.parse(JSON.stringify(steps)).map(({ key, state, label }) => `${key}:${state}:${label}`);
const base = { uploaded_at: '2026-10-29T10:00:00Z', progress: { header_build: '13.09', dispatch: { requested: true, ok: true, at: '2026-10-29T10:00:01Z' } } };

test('queued replays show their position and whether a parser run was requested', () => {
  const steps = ui.replayProgressSteps({ ...base, status: 'pending', progress: { ...base.progress, queue_position: 2 } });
  assert.deepEqual(plain(steps), ['upload:done:Uploaded', 'queue:active:Queued']);
  assert.match(steps[0].detail, /^build 13\.09 per the replay header; /);
  assert.match(steps[1].detail, /^position 2; parser run requested /);
  assert.equal(steps[1].since, base.uploaded_at, 'elapsed time runs from the upload');
  const noToken = ui.replayProgressSteps({ ...base, status: 'pending', progress: { dispatch: { requested: false } } });
  assert.equal(noToken[1].detail, 'waiting for the daily parser run at 04:23 UTC');
});

test('a parsing replay follows the parser run\'s real jobs', () => {
  const jobs = [
    { name: 'fetch', status: 'completed', conclusion: 'success', started_at: '2026-10-29T10:01:00Z', completed_at: '2026-10-29T10:01:12Z' },
    { name: 'toolchain', status: 'completed', conclusion: 'success', started_at: '2026-10-29T10:01:13Z', completed_at: '2026-10-29T10:01:20Z', cached: true },
    { name: 'parse', status: 'in_progress', conclusion: null, started_at: '2026-10-29T10:01:21Z', completed_at: null },
  ];
  const progress = { ...base.progress, claimed_at: '2026-10-29T10:01:00Z', attempt: 1, run_url: 'https://github.com/araise3/vlravg/actions/runs/1', jobs };
  const steps = ui.replayProgressSteps({ ...base, status: 'parsing', progress });
  assert.deepEqual(plain(steps), ['upload:done:Uploaded', 'queue:done:Queued', 'download:done:Downloaded by the parser',
    'decoder:done:Decoder ready', 'decode:active:Decoding in the sandbox', 'store:pending:Check and store']);
  assert.equal(steps[1].detail, 'waited 1 min 0 s');
  assert.equal(steps[2].detail, '12 s');
  assert.equal(steps[2].link.href, progress.run_url);
  assert.equal(steps[3].detail, 'from cache');
  assert.equal(steps[4].since, '2026-10-29T10:01:21Z');
  assert.equal(steps.some(step => /%/.test(step.detail || '')), false, 'no invented percentages');

  jobs[2] = { ...jobs[2], status: 'completed', conclusion: 'success', completed_at: '2026-10-29T10:01:51Z' };
  jobs.push({ name: 'submit', status: 'in_progress', started_at: '2026-10-29T10:01:52Z' });
  const storing = ui.replayProgressSteps({ ...base, status: 'parsing', progress: { ...progress, decoded_at: '2026-10-29T10:02:00Z',
    export: { files: 14, files_done: 9, bytes: 24814693, bytes_done: 19000000 } } });
  assert.match(storing.at(-1).detail, /result validated .*; 9 of 14 export files, 18\.1 of 23\.7 MB$/);

  // The snapshot stops refreshing once the row is parsed; its running submit job is stale.
  const parsed = ui.replayProgressSteps({ ...base, status: 'parsed', parsed_at: '2026-10-29T10:02:30Z', progress: { ...progress, decoded_at: '2026-10-29T10:02:00Z' } });
  assert.deepEqual(plain(parsed).slice(-2), ['store:done:Checked and stored', 'stored:done:Stored']);
  assert.equal(parsed.some(step => step.state === 'active' || step.state === 'pending'), false, 'nothing keeps running after the row is parsed');
  assert.equal(parsed.at(-2).detail, '', 'no duration is invented for the unfinished snapshot');
});

test('a failure names the failing step and the reason the pipeline reported', () => {
  const progress = { ...base.progress, claimed_at: '2026-10-29T10:01:00Z', supported_builds: ['11.06', '13.06', '13.08'],
    jobs: [{ name: 'fetch', status: 'completed', conclusion: 'success' }, { name: 'toolchain', status: 'completed', conclusion: 'success' },
      { name: 'parse', status: 'completed', conclusion: 'success' }, { name: 'submit', status: 'completed', conclusion: 'success' }] };
  const steps = ui.replayProgressSteps({ ...base, status: 'failed', error: 'decoder_validate_failed', progress });
  assert.deepEqual(plain(steps).slice(-1), ['decode:failed:Decoded in the sandbox']);
  assert.equal(steps.at(-1).detail, 'Game version 13.09 is not supported by this parser build (it reads 11.06–13.08). It is retried automatically once support is added.');
  const dropped = ui.replayProgressSteps({ ...base, status: 'failed', error: 'decoder_validate_failed', raw_kept: false, progress });
  assert.match(dropped.at(-1).detail, /\(it reads 11\.06–13\.08\)\. The file was not kept, so upload it again once support is added\.$/);
  const kills = ui.replayProgressSteps({ ...base, status: 'rejected', error: 'kills_mismatch', progress });
  assert.deepEqual(plain(kills).slice(-1), ['store:failed:Checked and stored']);
  assert.equal(kills.at(-1).detail, 'The replay’s kills per player do not match HenrikDev’s for this match.');
  const rejected = ui.replayProgressSteps({ ...base, status: 'rejected', error: 'players_mismatch', progress });
  assert.equal(rejected.at(-1).key, 'store');
  assert.equal(rejected.at(-1).state, 'failed');
  const old = ui.replayProgressSteps({ status: 'failed', error: 'timeout', uploaded_at: base.uploaded_at, progress: { claimed_at: '2026-10-29T10:01:00Z' } });
  assert.deepEqual(plain(old), ['upload:done:Uploaded', 'queue:done:Queued', 'run:failed:Parser run'], 'rows without job data still say where it failed');
});

test('upload speed is measured over the last few seconds', () => {
  const samples = [];
  assert.equal(ui.replaySpeed(samples, 0, 0), null, 'no speed before half a second is measured');
  ui.replaySpeed(samples, 1000, 4 * 1048576);
  assert.equal(ui.replaySpeed(samples, 2000, 8 * 1048576), 4 * 1048576);
  assert.equal(ui.replaySpeed(samples, 6000, 12 * 1048576), 4 * 1048576 / 4, 'older samples age out');
});

test('the Replays page is gone and its links lead to Match History', () => {
  const redirects = readFileSync(new URL('../_redirects', import.meta.url), 'utf8');
  for (const from of ['/replays', '/replays/', '/replays.html']) assert.ok(redirects.includes(`\n${from} /matches 301\n`), from);
  const player = redirects.indexOf('/player/:name/:tag/replays /player/:name/:tag/matches 301');
  assert.ok(player >= 0 && player < redirects.indexOf('/player/* /index.html 200'), 'the specific player rule comes before the catch-all');
  assert.ok(!existsSync(new URL('../src/app/pages/Replays.jsx', import.meta.url)));
  const app = readFileSync(new URL('../src/app/App.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /replays/i);
  assert.doesNotMatch(readFileSync(new URL('../src/app/MobileShell.jsx', import.meta.url), 'utf8'), /page:'replays'/);
  assert.match(html, /path==='\/replays'\?'matches'/);
  assert.match(html, /segments\[4\]==='replays'\?'matches'/);
  assert.doesNotMatch(html, /replays:'replays'/);
  assert.match(html, /if\(activePage!=='matches'\)return;/, 'statuses poll while Match History is shown');
});

test('an opened match card carries the replay row: match ID, status and upload', async () => {
  const PAGE = '/src/app/pages/Matches.jsx';
  const player = (puuid, team) => ({ puuid, name: puuid, tag: 'EU', team_id: team, agent: 'Jett', _tier: 18, _label: 'Diamond 1', _acs: 200, _kd: 1 });
  const m = { matchId: matchId.toUpperCase(), mapName: 'Abyss', won: true, myR: 13, opR: 7, myRR: 20, startedAtMs: Date.UTC(2026, 10, 1), players: [player('p1', 'red'), player('p2', 'blue')], myStats: { kills: 1, deaths: 1, assists: 1, acs: 200 } };
  const s = { PUUID: 'p1', PLAYER: 'p1', TAG: 'EU', mhIncludeReset: false };
  // Server rendering always takes the desktop branch, so the phone card is rendered by name.
  for (const card of ['MatchCard', 'MobileMatchCard']) {
    const render = props => renderHtml(PAGE, card, { s, maps: null, agents: null, onOpenChange() {}, ...props });
    const opened = await render({ m, open: true });
    assert.match(opened, /data-slot="match-replay"/);
    assert.match(opened, new RegExp(`data-slot="match-id"[^>]*>${matchId}<`), 'the ID, lowercase, in the opened card');
    assert.match(opened, /data-slot="wip-badge"/, 'still marked work in progress');
    assert.match(opened, /role="status"[^>]*>Checking…</);
    assert.doesNotMatch(await render({ m, open: false }), /data-slot="match-(replay|id)"/, 'a closed card shows no replay row');
    assert.doesNotMatch(await render({ m: { ...m, matchId: 'fixture-1' }, open: true }), /match-replay/, 'no row without a real match ID');
  }
  const source = readFileSync(new URL('../src/app/pages/Matches.jsx', import.meta.url), 'utf8');
  assert.equal(source.match(/<ReplaySection m=\{m\}\/>/g)?.length, 2, 'desktop and phone cards');
});

test('the replay row is one compact line with the match ID truncated, not wrapped', () => {
  // 16 Dec 2026, on request: the row took more height than it needed.
  const source = readFileSync(new URL('../src/app/replay-section.jsx', import.meta.url), 'utf8');
  // A bordered strip like the stat tiles (.mc-stats), not a rule above a line.
  // A flex gap, not space-y: Tailwind v4's space-y puts margin below the row
  // when the hidden Turnstile box follows it, adding 8px.
  assert.match(source, /<section className="-mt-1 -mb-1\.5 flex flex-col gap-2 rounded-\[10px\] border border-\[#27272a\] bg-\[#18181b\] px-3 py-1\.5 text-sm"/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.mc-stats \{[^}]*border: 1px solid #27272a; border-radius: 10px;/);
  assert.match(css, /\.mc-stat-tile \{[^}]*background: #18181b;/);
  assert.match(source, /<div className="flex min-h-6 items-center gap-x-3">/);
  assert.match(source, /className="min-w-0 flex-1 truncate font-mono text-xs [^"]*select-all" data-slot="match-id" title=\{id\}/);
  assert.doesNotMatch(source, /break-all|flex-wrap/);
  assert.doesNotMatch(source, /size="sm"/, 'xs controls');
  assert.equal(source.match(/<Button variant="(ghost|outline)" size="xs" /g)?.length, 2);
});

test('a stored replay shows its full export finishing after Stored', () => {
  const base = { status: 'parsed', parsed_at: '2026-11-26T03:46:02Z', counts: { rounds: 28, kills: 211 }, progress: {} };
  const plain = value => JSON.parse(JSON.stringify(value));
  const keys = status => plain(ui.replayProgressSteps(status).map(step => [step.key, step.state]));
  assert.deepEqual(keys({ ...base, export_complete: true, export_bytes: 1048576 }).at(-1), ['stored', 'done']);
  const uploading = ui.replayProgressSteps({ ...base, export_complete: false,
    progress: { export: { files: 14, files_done: 3, bytes: 60 * 1048576, bytes_done: 20 * 1048576 } } });
  assert.deepEqual(plain(uploading.slice(-2).map(step => [step.key, step.state])), [['stored', 'done'], ['export', 'active']]);
  assert.equal(uploading.at(-1).detail, '3 of 14 files, 20.0 of 60.0 MB');
  assert.deepEqual(keys({ ...base, export_complete: false }).at(-1), ['export', 'pending'], 'waiting for a retry');
  assert.deepEqual(keys({ ...base, export_complete: null }).at(-1), ['stored', 'done'], 'records stored before this change');
});
