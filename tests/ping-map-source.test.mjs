import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PING_MAP_RELEASE_URL, parsePingDataScript, pingDataProblem, pingDataScript, resolvePingData } from '../scripts/ping-map-source.mjs';

const servers = [{ id: 'frankfurt', region: 'eu', name: 'Frankfurt', country: 'Germany', coords: [8.6821, 50.1109] },
  { id: 'texas', region: 'na', name: 'US Central (Texas)', country: 'United States', coords: [-96.797, 32.7767] },
  { id: 'tokyo', region: 'ap', name: 'Tokyo', country: 'Japan', coords: [139.6917, 35.6895] },
  { id: 'seoul', region: 'kr', name: 'Seoul', country: 'South Korea', coords: [126.978, 37.5665] },
  { id: 'sao-paulo', region: 'br', name: 'São Paulo', country: 'Brazil', coords: [-46.6333, -23.5505] },
  { id: 'miami', region: 'latam', name: 'Miami', country: 'United States', coords: [-80.1918, 25.7617] }];
const reading = (city, coords, ms = 20) => ({ id: city.toLowerCase(), region: 'eu', city, country: 'DEU', state: null, coords, countryReference: false, pings: { frankfurt: ms } });
const austin = { id: 'austin', region: 'na', city: 'Austin', country: 'USA', state: 'US-TX', coords: [-97.7431, 30.2672], countryReference: true, pings: { texas: 7 } };
const release = (extra = {}) => ({
  version: 'v2026.12.06', servers,
  observations: [reading('Berlin', [13.405, 52.52], 13), reading('Munich', [11.582, 48.1351], 9), austin],
  ...extra,
});
const quiet = { info() {}, warn() {} };
const respond = (body, status = 200) => async url => {
  assert.equal(url, PING_MAP_RELEASE_URL);
  return new Response(JSON.stringify(body), { status });
};

test('the build serves the newest pingmap release as data.js', async () => {
  const resolved = await resolvePingData({ env: {}, fetchImpl: respond(release()), log: quiet });
  assert.equal(resolved.source, 'release');
  assert.equal(resolved.version, 'v2026.12.06');
  assert.deepEqual(parsePingDataScript(resolved.text), release());
  const context = {};
  new Function('globalThis', resolved.text)(context);
  assert.equal(context.PING_MAP_DATA.observations.length, 3);
});

test('the build falls back to the committed data.js when the release cannot drive the map', async () => {
  const snapshot = await readFile(new URL('../assets/ping-map/data.js', import.meta.url), 'utf8');
  const failures = [
    respond(release(), 404),
    respond(release({ observations: [reading('Berlin', [13.405, 52.52])] })),
    respond(release({ observations: [reading('Berlin', [13.405, 52.52]), { ...reading('Munich', [11.582, 48.1351]), pings: {} }, austin] })),
    // Releases before the NA servers have no regions, and NA needs a reading.
    respond(release({ servers: servers.slice(0, 1).map(({ region, ...server }) => server) })),
    respond(release({ observations: release().observations.slice(0, 2) })),
    respond(release({ observations: [...release().observations.slice(0, 2), { ...austin, pings: { frankfurt: 120 } }] })),
    respond(release({ servers: [{ ...servers[0], coords: [8.6821] }, ...servers.slice(1)] })),
    // Releases before the other regions lack their servers.
    respond(release({ servers: servers.slice(0, 2) })),
    async () => { throw new TypeError('fetch failed'); },
  ];
  for (const fetchImpl of failures) {
    const warnings = [];
    const resolved = await resolvePingData({ env: {}, fetchImpl, log: { info() {}, warn: message => warnings.push(message) } });
    assert.equal(resolved.source, 'snapshot');
    assert.equal(resolved.text, snapshot);
    assert.equal(warnings.length, 1);
  }
  const offline = await resolvePingData({ env: { PING_MAP_SOURCE: 'snapshot' }, fetchImpl: () => assert.fail('fetched'), log: quiet });
  assert.equal(offline.source, 'snapshot');
});

test('the committed data.js is a usable snapshot in the generated format', async () => {
  const text = await readFile(new URL('../assets/ping-map/data.js', import.meta.url), 'utf8');
  const data = parsePingDataScript(text);
  assert.equal(pingDataProblem(data), null);
  assert.equal(pingDataScript(data), text);
  assert.match(pingDataProblem({ servers, observations: [] }), /fewer than two readings/);
  // Only Europe and North America need readings; a Brazilian one names its state.
  assert.equal(pingDataProblem(release()), null);
  const rio = { id: 'rio', region: 'br', city: 'Rio de Janeiro', country: 'BRA', state: 'BR-RJ', coords: [-43.1729, -22.9068], countryReference: true, pings: { 'sao-paulo': 12 } };
  assert.equal(pingDataProblem(release({ observations: [...release().observations, rio] })), null);
  assert.match(pingDataProblem(release({ observations: [...release().observations, { ...rio, state: null }] })), /no state/);
});

test('both frontends load data.js before map.js, and the build writes it', async () => {
  for (const file of ['../src/app/pages/Servers.jsx', '../legacy/index.html']) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.match(source, /\['d3\.min\.js','countries\.js','data\.js','map\.js'\]/, file);
  }
  const config = await readFile(new URL('../vite.config.mjs', import.meta.url), 'utf8');
  assert.match(config, /const pings=await resolvePingData\(\);\n\s*fs\.writeFileSync\(path\.join\('dist','assets','ping-map','data\.js'\),pings\.text\);/);
});

test('the map heading counts the loaded readings instead of a fixed number', async () => {
  for (const file of ['../src/app/pages/Servers.jsx', '../legacy/index.html']) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.match(source, /informed by <span id="map-reading-count">\d+<\/span> (<span id="map-reading-noun">)?measured locations/, file);
  }
  const map = await readFile(new URL('../assets/ping-map/map.js', import.meta.url), 'utf8');
  assert.match(map, /const count=measured\.length;\n\s*setText\('map-reading-count',count\|\|'distance'\);/);
});
