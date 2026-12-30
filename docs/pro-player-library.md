# Pro player library

`pro-players.json` is the static search index used by the landing page.

## Own repository (5 Dec 2026)

On request, the list moved to its own public repository,
[araise3/valorant-pro-players](https://github.com/araise3/valorant-pro-players)
(local checkout `../valorant-pro-players`), so others can contribute and
download it. Its source is `players.json` there: the same player records as
before, sorted by handle. Contributions come as pull requests, checked by its
Check workflow (valid PUUIDs, no PUUID or handle listed twice, consistent
teams, canonical formatting; the run summary lists the player changes), or as
issue forms (add a player or account, fix a player, remove an account; an owner
asking to remove their own account needs no proof). Every change to
`players.json` on its `main` publishes a dated release (`v2026.12.05`, then
`v2026.12.05.2` the same day) with `pro-players.json` (the records plus
`version`, `playerCount`, `accountCount`, `partnerPlayerCount`),
`pro-players.csv` (one row per account) and a list of the changes. The first
release, `v2026.12.05`, is this repository's list as of 30 Nov 2026 (416
players, 422 accounts). Data is CC BY 4.0, scripts MIT.

How vlravg uses it:

- `npm run build` writes `dist/pro-players.json` from the newest release
  (`resolveProPlayers` in `scripts/pro-players-source.mjs`, called from
  `vite.config.mjs`). If the download fails or the file does not look like a
  library (no players array, fewer than 100 players, a player without a valid
  PUUID), it warns and serves the committed snapshot instead.
  `PRO_PLAYERS_SOURCE=snapshot` skips the download.
- The committed `pro-players.json` is that snapshot. The dev server, the tests
  and `.github/scripts/refresh-rr-history.mjs` read it. Refresh it with
  `node scripts/pro-players-source.mjs`.
- A new release reaches the site at its next build; nothing triggers a deploy
  when the list changes.
- The rostermania team sync below now rewrites the sibling's `players.json`
  (validated and formatted with that repository's own `scripts/lib.mjs`);
  commit it there to publish. The rostermania expectation counts are printed by
  the run and no longer stored in the file; the counts recorded below are
  history. The first sync after the move (rostermania updated 5 Dec 2026)
  dropped bud from BLG, put Lysoar on WBG, and counted 396 expected players
  (159 partnered), 269 listed, 127 missing.

## Building and history

The records were built from two sibling repositories; since 5 Dec 2026 the
sync reads and writes `../valorant-pro-players/players.json`:

```bash
node scripts/build-pro-player-library.mjs [valorant-pro-players] [rostermania]
```

- **Accounts** (handles, PUUIDs, countries) came from `vct-2026-data-analysis`
  (`src/lib/trackerLinks.json`). That folder no longer exists there (22 Nov 2026),
  so the script used the current `pro-players.json` as its account base; now it
  is the new repository's `players.json`.
- **Teams** come from `rostermania` (`data/rostermania.json`, the VCT 2027
  off-season tracker; on request, 22 Nov 2026). A pro gets a team, team code and
  region only when they are on a **partnered** team's current roster there
  (status stay, join or open; rumored moves count like announced ones and are
  not marked, on request). Everyone else has no team,
  keeps their 2026 region (`baseRegion`) and is listed under "Other players".
- **Expected players (23 Nov 2026).** On request, every current player on any
  rostermania roster, partnered or not, counts as a pro the library expects.
  Non-partnered teams only count toward that expectation; their players still
  get no team. The index records `expectedPlayerCount` (389 on 23 Nov 2026),
  `expectedPartnerPlayerCount` (153), `expectedListedCount` (262: 112
  partnered, 150 non-partnered) and `expectedMissingCount` (127). The run lists
  the missing partnered and non-partnered players separately (41 and 86).
  Rostermania's spelling of the name replaces the handle when they match. The run
  lists partnered-roster players without a known PUUID; they cannot be opened, so
  they are not in the library (58 on 22 Nov 2026, 41 after the 23 Nov additions).
- **Manual additions (23 Nov 2026).** On request, partnered-roster players
  without a PUUID were looked for on tracker.gg's V26 Act VI ranked
  leaderboards (top 500 in EU, NA, AP, KR, BR and LATAM). Tracker lists Riot
  IDs, not PUUIDs, so candidates were matched by name, team tag and linked
  Twitter/Twitch, then resolved to PUUIDs through `/api/account`. Added:
  aspas (`aspas#naхy`), oroni (`BJK oroni#donk`), Kring (`MIBR kringv1#jska`),
  turkish (`MIBR turkishv1#MIRA`), raised (`raised 11z#chaos`), N4RRATE
  (`KC N4RRATE#otp`), SUYGETSU (`SUYGETSU#dsr6`), canezerra
  (`canezerra#0114`), Aace (`俺でキャリーでtv#aace`), Akame (`호랑수월가#0124`),
  Leviathan (`FS Leviathan#Bell`) and Splash (`TYLOO 안나#spl`); their 2026
  region is their team's. `Jamelinho213#FDB` became a second account of the
  existing "jamelinho", renamed Jamelinho213 to match Team Heretics' roster.
  These identifications are name-based, not confirmed by the players or
  their teams. The Riot IDs are recorded here only; the index stores PUUIDs.
  t3xture (`Be T3xture#GenGB`) was a candidate and was left out on request;
  the user then gave his account as `WelcometotheShow#1111` (GEN), added.
  The user also confirmed `LEV kiNgg#coni` as kiNgg (G2 in rostermania).
- **Teammate-checked additions (23 Nov 2026).** A rescan of tracker's top
  1,000 per region (6,000 accounts) was matched against the expected players
  still missing. For each name-matched candidate, tracker's Teammates panel
  (top five players by games together this act, on the profile's Matches
  page) was read. On request, the 48 candidates whose top five held a player
  from their own rostermania roster or a pro already in the library were
  added, plus 11 more rostermania players found in those panels: sh1ngo,
  Bishepss, Bruxo, Mited, zaj, Pa1nt, Smoke, alexis, Noia, Mystizip and
  Derrek. Handles, countries and regions come from rostermania (region = the
  team's). envex, sh0ut and sorex had been renamed (`PCF envex#1st`,
  `PCF sh0ut#huh`, `sorex#god`); their PUUIDs come from a match payload of the
  renamed account. Left out as unsupported by teammates: Xeppaa, Flora, Spaz,
  solution, Iceyyy and forbanz. Playing with known pros supports an
  identification but does not prove who owns an account. The user then
  confirmed Xeppaa (`NV xpa#XITER`) and Spaz (`M80 spaz#sae`), added, and
  that `NV pks#1738` is paincakes, already his main account.
- **OQ playoff rosters (23 Nov 2026).** The user confirmed Meteor
  (`QTD Meteor#1219`), TenTen (`TenTen#0813`), Cloudy (`ONG Cloudy#00000`)
  and wezzy (`BJK wezzy#133`, seen in influx's and Yigox's teammates); all
  added. Then, on request, every team in the VCT 2027 Kickoff "Qualifier
  Playoffs" events on vlr.gg (Europe, North America, Brazil, LATAM North,
  LATAM South, SEA: 50 teams) had its roster read from its vlr.gg team page
  (staff and inactive players left out; 505, EL LEGADO and MALAJUNTA list no
  roster there). 140 of those 240 players were not in the library. A tracker
  leaderboard scan (top 1,500 in EU, NA, BR and LATAM, top 1,000 in AP)
  name-matched 69 of them, and each candidate's tracker Teammates panel was
  read. Added: 39 whose top five held a player from their own vlr.gg roster,
  5 whose top five held only pros already in the library (nataNk, Kajuks,
  stunna, Weegle, Zoestol), and 11 found as Riot IDs in those panels (nayte,
  wtex, TakaS, Vince, Wolfen, Jow, drakk, Peloncito, RgLM, none, phc). Players
  rostermania lists keep its name, country and region; the rest take the
  vlr.gg alias and flag, and the region of their qualifier. Not added for
  lack of teammate support: adore, moner, Jesse, shawN, wackie, Dragon,
  solution, theory, Kyu, Winter, yearn, Nilo, aztex, nicksz, jotinha, ativik,
  Kimbo, Miyeon, coiZ, duby, KNZY, mabrik, Iceyyy and Laz.
  A second batch, chosen by the user from the same leaderboards, added cNed
  (`burger warrior#cNed`), Sheydos (`Sheydos#7777`), ticey (`DSY ticey#cream`),
  sunflower (`FMG sunfloweR#047`), Favian (`EF Favian#NEXUS`), Fit1nho
  (`FCB Fit1nho#ESP`), kamyk (`UCAM kamyk#pmiss`), reblyik
  (`MIR reblyik#55x55`), kiles (`kiles#734`), s0m (`NRG s0m#ktwon`), xccurate
  (`T1 xccurate#1802`) and SkRossi (`S8UL SkRossiエース#4646`). The user gave
  Karon's account (`Peter Parker#Karon`, GEN). Countries come from rostermania
  where it lists the player, otherwise from tracker's leaderboard; kiles and
  xccurate have none there and stay unknown. Regions are the leaderboard
  server's VCT region (s0m Americas; xccurate, SkRossi and Karon Pacific;
  the rest EMEA). Only Karon is on a partnered roster; the rest are listed
  under "Other players".
- **spikeziN (24 Nov 2026).** The user confirmed `articuno#ayra` as
  spikeziN. Its PUUID was already listed under the handle "spike", without a
  team, because rostermania spells him spikeziN. Renamed to spikeziN; the
  rebuild matched him to Leviatán's roster (113 partnered players listed;
  263 expected listed, 126 missing). The account's region is AP.
- **ToBe Gaming (24 Nov 2026).** On request, `2B Zayce#KOR` and
  `2B Ryan#2009` were added as Zayce and Ryan, both on ToBe Gaming's
  rostermania roster (ONS, joined 20 Nov 2026). PUUIDs from `/api/account`
  (both AP); country KR, region Pacific. ToBe Gaming is not partnered, so like
  Cloudy they have no team here and are listed under "Other players". The
  rebuild read a newer rostermania copy (updated 24 Nov 2026), which also put
  killua on FULL SENSE: 418 accounts, 114 partnered players listed; 391
  expected (154 partnered), 266 listed, 125 missing.
  Rostermania's tracker.gg links need no change there: its daily cron
  (06:00 UTC) reads the deployed `pro-players.json` and links rows by folded
  name, so Zayce and Ryan get links on the first sync after this deploys.
- **Boaster, yay, zekken alt and tkzin (30 Nov 2026).** On request, added
  Boaster (`BossBoi#1010`, EU, GB, matched to Gentle Mates `M8` in
  rostermania), yay (`yay#661`, NA, US, listed under "Other players"),
  zekken's alt (`NJ SUPERSOLDIER#5193`, NA, appended to `zekken` on `NRG`), and
  tkzin (`LOUD t k#7777`, NA, BR, matched to `LOUD` in rostermania). PUUIDs
  from `/api/account`. Rebuild against rostermania: 416 players / 422
  accounts, 119 on partnered rosters; 403 expected (160 partnered), 273 listed,
  130 missing.
- Partner team logos are rostermania's team icons, shrunk to 48px in
  `assets/teams/<code>.png`.

Each player has a pro handle and one or more permanent Riot PUUIDs. Generated
accounts contain no Riot IDs or Tracker links. Accounts without a valid PUUID
are omitted until the source project resolves them.

Pro search runs on handles, teams and PUUIDs without account API requests.
Choosing a phone search result or submitting an exact pro handle opens the profile
by PUUID; its account lookup resolves the current Riot ID. The act picker also
uses that PUUID when explicitly requested. The loaded profile retains its current
Riot ID and Tracker link.

There is no scheduled pro-name refresh or automatic library enrollment. Opening
a profile enrolls the account in D1, where the remaining `Collect act RR corpus`
workflow can capture its RR history under the usual activity policy. Historical
name scans remain available through the profile's Load older names button.

## Library removed (16 Dec 2026)

On request, the browsable pro library is gone: the desktop "Pro players"
popover beside the search input, and the phone search sheet's full list of
partnered teams with team logos, a VCT region filter and deferred rendering of
the ~400 rows. Pros are found by name only:

- **Search box** (desktop and the phone landing page): type a pro's handle and
  press Enter. An exact handle (case and accents ignored) opens that pro's main
  account by PUUID (`findExactProAccount` in `src/engine/core.mjs`, unchanged).
- **Phone search sheet**: once something is typed, pros whose handle, team or
  PUUID match are listed live under the field (first 50, in match order), each
  on one line: handle, Main/Alt badge, team and country, or the PUUID when the
  search matched it. (The circles with the first letter in the league colour
  were removed on 30 Dec 2026, on request.) An empty field lists nothing.

`src/app/pro-library.jsx` now holds only that result row (`ProAccount`,
`proAccountLabel`). The 22–24 Nov 2026 list design
(team groups, region tabs and logos, one-line desktop rows, the
`PRO_FIRST_ROWS` opening-speed fix) is in git history before this date.
`assets/teams/` and `assets/regions/` are no longer shown by the site.

## No suggestions in the search box

For one day (30 Dec 2026) the search box also suggested accounts from
`rr_players` and up to four matching pros while you typed. The user had both
removed: saved names can be out of date (of 24,664 accounts, 1,565 had their name
updated in the last 30 days and the rest 30 to 90 days ago). The route
`/api/player-suggest`, its index and its exclusion list are gone
(`migrations/0029_drop_player_suggestions.sql`); commit `1b6fce6` has the code.
The phone search sheet still lists pros, as it did before.
