import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Syncs teams from rostermania into the pro player list.
//
//   node scripts/build-pro-player-library.mjs [valorant-pro-players] [rostermania]
//
// The list lives in its own repository since 5 Dec 2026
// (araise3/valorant-pro-players, a sibling checkout by default). This script
// rewrites that checkout's players.json; commit it there (or open a pull
// request) and its release workflow publishes the new version. vlravg's build
// serves the newest release; refresh the committed snapshot here with
// `node scripts/pro-players-source.mjs`.
//
// Team info comes from the sibling rostermania project
// (data/rostermania.json, the VCT 2027 off-season tracker), on request
// (22 Nov 2026): a pro gets a team only when they are on a **partnered**
// team's current roster there (status stay, join or open, confirmed or
// rumored; rumored moves count like announced ones, unmarked, on request). Everyone else has no team and the library lists them under
// "Other players", keeping their 2026 region (baseRegion) for the region filter.
//
// Every current player on any rostermania roster, partnered or not, is a pro
// the library expects to have (on request, 23 Nov 2026). The run prints those
// counts and the players still missing; they are no longer stored in the list.

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const listRoot = resolve(process.argv[2] || join(repoRoot, '..', 'valorant-pro-players'));
const rosterRoot = resolve(process.argv[3] || join(repoRoot, '..', 'rostermania'));
const listPath = join(listRoot, 'players.json');
const rosterPath = join(rosterRoot, 'data', 'rostermania.json');

const REGION_NAMES = { AMER: 'Americas', EMEA: 'EMEA', APAC: 'Pacific', CN: 'China' };
const CURRENT = new Set(['stay', 'join', 'open']);
const fold = value => String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('en');

// valorant-pro-players' own validator and formatter, so the written file
// passes its Check workflow unchanged.
const { canonicalize, serialize, validate } = await import(pathToFileURL(join(listRoot, 'scripts', 'lib.mjs')).href);

const [base, roster] = await Promise.all([
  readFile(listPath, 'utf8').then(JSON.parse),
  readFile(rosterPath, 'utf8').then(JSON.parse),
]);
const teams = new Map(roster.teams.map(team => [team.code, team]));
const onPartnerRoster = new Map();
for (const entry of roster.entries) {
  const team = teams.get(entry.team);
  if (entry.kind !== 'player' || !CURRENT.has(entry.status) || !team?.partner) continue;
  if (onPartnerRoster.has(fold(entry.name))) throw new Error(`${entry.name} is on two partnered rosters`);
  onPartnerRoster.set(fold(entry.name), { entry, team });
}
const onAnyRoster = new Map(onPartnerRoster);
for (const entry of roster.entries) {
  const team = teams.get(entry.team);
  if (entry.kind !== 'player' || !CURRENT.has(entry.status) || !team || onAnyRoster.has(fold(entry.name))) continue;
  onAnyRoster.set(fold(entry.name), { entry, team });
}

const players = canonicalize(base.map(player => {
  // Rebuilds start from each pro's own 2026 region, not the team region a previous run set.
  const baseRegion = player.baseRegion ?? null;
  const match = onPartnerRoster.get(fold(player.handle));
  return {
    handle: match?.entry.name || player.handle,
    team: match?.team.name || null,
    teamCode: match?.team.code || null,
    region: match ? REGION_NAMES[match.team.region] || null : baseRegion,
    baseRegion,
    countryCode: match?.entry.country || player.countryCode || null,
    accounts: player.accounts,
  };
}));

const errors = validate(players);
if (errors.length) {
  console.error(`The synced list is invalid; ${listPath} was not changed:`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}
await writeFile(listPath, serialize(players), 'utf8');

const listed = new Set(players.map(player => fold(player.handle)));
const missingFrom = (rosters, partnered) => [...rosters.values()]
  .filter(({ entry, team }) => team.partner === partnered && !listed.has(fold(entry.name)));
const missingPartner = missingFrom(onAnyRoster, true);
const missingOther = missingFrom(onAnyRoster, false);
const expected = onAnyRoster.size;
const missing = missingPartner.length + missingOther.length;
const accountCount = players.reduce((total, player) => total + player.accounts.length, 0);
const listMissing = list => list.map(({ entry, team }) => `${entry.name} (${team.code})`).join(', ');
console.log(`Wrote ${players.length} pros / ${accountCount} accounts to ${listPath}; ${players.filter(player => player.teamCode).length} on partnered rosters (rostermania updated ${roster.updatedAt}).`);
console.log(`Expected ${expected} rostermania players (${onPartnerRoster.size} partnered); ${expected - missing} listed, ${missing} without a known PUUID.`);
console.log(`${missingPartner.length} partnered-roster players have no known PUUID: ${listMissing(missingPartner)}`);
console.log(`${missingOther.length} non-partnered-roster players have no known PUUID: ${listMissing(missingOther)}`);
