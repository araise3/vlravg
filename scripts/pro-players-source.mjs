import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// The pro library lives in its own repository, araise3/valorant-pro-players,
// where people contribute through pull requests and issue forms (5 Dec 2026).
// Every change there publishes a dated release; this is its newest copy.
//
// `npm run build` fetches that file into dist/ (vite.config.mjs). The
// committed pro-players.json is a snapshot of it: the dev server, the tests and
// the workflow scripts read it, and the build falls back to it when the
// release cannot be fetched. Refresh the snapshot with:
//
//   node scripts/pro-players-source.mjs

export const PRO_PLAYERS_RELEASE_URL = 'https://github.com/araise3/valorant-pro-players/releases/latest/download/pro-players.json';
export const PRO_PLAYERS_SNAPSHOT = new URL('../pro-players.json', import.meta.url);

const PUUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A sanity floor, not the real count: a release far smaller than the library
// has ever been is treated as broken rather than served.
const MIN_PLAYERS = 100;

// Returns a reason the payload is unusable, or null when it looks like a pro library.
export function proLibraryProblem(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.players)) return 'no players array';
  if (data.players.length < MIN_PLAYERS) return `only ${data.players.length} players`;
  for (const player of data.players) {
    if (typeof player?.handle !== 'string' || !player.handle.trim()) return 'a player has no handle';
    if (!Array.isArray(player.accounts) || !player.accounts.length) return `${player.handle} has no accounts`;
    if (!player.accounts.every(account => PUUID_RE.test(account?.puuid || ''))) return `${player.handle} has an invalid PUUID`;
  }
  return null;
}

export async function fetchProPlayers({ url = PRO_PLAYERS_RELEASE_URL, fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  const data = await response.json();
  const problem = proLibraryProblem(data);
  if (problem) throw new Error(`The release is not a usable pro library: ${problem}`);
  return data;
}

export const serializeProPlayers = data => `${JSON.stringify(data, null, 2)}\n`;

// The text the build serves: the newest release, or the committed snapshot
// when the release cannot be fetched (offline, GitHub down, broken release).
// PRO_PLAYERS_SOURCE=snapshot skips the network.
export async function resolveProPlayers({ env = process.env, fetchImpl = fetch, log = console } = {}) {
  if (env.PRO_PLAYERS_SOURCE !== 'snapshot') {
    try {
      const data = await fetchProPlayers({ fetchImpl });
      log.info?.(`pro-players.json: release ${data.version || '(unversioned)'}, ${data.players.length} players.`);
      return { source: 'release', version: data.version || null, text: serializeProPlayers(data) };
    } catch (error) {
      log.warn?.(`pro-players.json: could not use the latest release (${error.message}); serving the committed snapshot.`);
    }
  }
  return { source: 'snapshot', version: null, text: await readFile(PRO_PLAYERS_SNAPSHOT, 'utf8') };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const data = await fetchProPlayers();
  await writeFile(PRO_PLAYERS_SNAPSHOT, serializeProPlayers(data), 'utf8');
  console.log(`Updated pro-players.json to release ${data.version}: ${data.players.length} players, ${data.accountCount} accounts.`);
}
