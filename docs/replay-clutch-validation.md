# Clutch detection checked against replays

Measured on 16 Dec 2026: how often the site's clutch detection, which works from HenrikDev's kill feed alone, agrees with the same situations rebuilt from VALORANT replays, and what Riot's own round ceremony says. The three bugs it found were fixed the same day (see [Fixes](#fixes)). On 17 Dec 2026 the check was rerun on 68 matches (41 new replays); that found a fourth case, deaths in one millisecond, and two gaps in the replay checks ([Rerun on 68 matches](#rerun-on-68-matches)). Sections below that name 24 matches describe the first run. The same day the owner changed two rules: a revived player is dead until the revive, and the type is the most enemies at once ([Revives in time](#revives-in-time-17-dec-2026)).

## Result

| Check | Result |
| --- | --- |
| Clutch situations (player × round), site vs replay, all rounds | Before the fixes **612 of 626 agree (97.8 %)**: same player, same 1vX, same win/loss/save. After them **614 of 614 (100 %)**. On 68 matches, with deaths in one millisecond counted together: **1,683 of 1,683**; with revives in time and the most enemies at once ([below](#revives-in-time-17-dec-2026)): **1,713 of 1,713** |
| The 14 disagreements before | Three site bugs, below: phantom clutches for absent players (9), post-round kills (3), a missed Clove self-revive (2) |
| Player presence per round, site (`presentCount`) vs replay (agent respawn) | **519 of 519 rounds** name the same absent players (9 player-rounds absent). On 68 matches: 1,423 of 1,423 played rounds, 17 player-rounds absent |
| Post-round rule from HenrikDev alone (below) vs the replay's round end | **3,905 of 3,905 kills** classified the same; 14 of them post-round. On 68 matches 10,687 of 10,691; the 4 others change no clutch (below) |
| Players who died twice in a round whose site death time is the first death | 34 of 87 |
| Round winners, HenrikDev vs replay | 519 of 519 rounds agree; on 68 matches 1,427 of 1,427 |
| Player teams, HenrikDev vs replay (`AssignedTeamState`) | 240 of 240 agree; on 68 matches 680 of 680 |
| Replay downed events (`TemporaryDeathEvent`) | 64, all Phoenix's ult; none is a kill |
| Kill feed complete: replay death counter (`AggregateDeaths`) vs HenrikDev deaths stat | 240 of 240 players equal; every counted death is in the kill feed. On 68 matches 680 of 680 |
| Kills, HenrikDev vs replay, round by round (killer, victim, order) | **519 of 519 rounds** identical; time offset within a round varies by at most 26 ms. On 68 matches 1,413 of 1,423 identical, 7 with a same-millisecond pair listed the other way round, 3 with a fall death HenrikDev credits to a killer |
| Parser compact version 2 vs this report's timeline (27 replays) | teams 240/240 with HenrikDev, round results and presence 590/590 rounds, clutches 270/270 players. 68 replays: teams 680/680, round results and presence 1,427/1,427 rounds, clutches 680/680 players |
| Upload cross-check and card kill check (68 replays) | all 68 accepted and aligned after the two fixes below; before them, one surrendered match was rejected and 10 were not aligned |
| Riot `ClutchCeremony` rounds | 28 of 28 are a won 1v2+ in the replay timeline; on 68 matches 73 of 75, and 74 of 75 with revives in time (below) |
| Won 1v2+ rounds without a Clutch ceremony | 15: Ace 4, Closer 8, Default 2, Thrifty 1 (all 27 replays) |

## Data

- **Replays:** 27 local `.vrf` files (builds 13.08 ×7, 13.09 ×9, 13.10 ×4, 13.11 ×7), exported with `parser/` (`vrfkit export --require-pass --compact`). All 27 passed the oracle. The six 13.11 replays other than the uploaded `0195a56e` were exported with the transform the workflow solved from that upload (`13.11 0x1a9c_e28d 0x0d: swap, rotl 6, rotl 5, sub 4, rotl 3, swap`) and passed too, so that line is confirmed on independent replays of the build.
- **HenrikDev matches:** 24 of the 27 were in the site's match archive (`/api/match-archive`, D1/R2 only, no HenrikDev quota). The other 3 are compared only for the ceremony table.
- **Site detection:** `computeRealDeaths`, `presentCount`, `detectClutch` and `classifyClutchOutcome`, sliced verbatim from `src/engine/core.mjs` (from `const POST_ROUND_PHASE_MS` to `roundAttackers`, as the tests do) and run for every player and round, including the unresolved-death recheck from `processMatch`.

Scripts and outputs are local evidence under `.local/replay-clutch/` (gitignored): `export-all.sh`, `fetch-archive.mjs`, `site-clutches.mjs`, `replay_truth.py`, `compare.py` (output `compare.txt`), `postround_check.py`, `presence_check.py`, `double_death_check.py`, `replay_facts.py` (output `facts.json`), `probe_fields.py`, `death_counter_check.py`, `align_check.py`, `export-v2.sh`, `check-v2.mjs`, `inspect_round.py`; the movement-presence and kill-graph version is `replay_truth_inferred.py` (before/after: `site-before.json`/`compare.txt`, `site.json`/`compare-after.txt`).

## What the replay records

Besides the compact document's kills, plants and defuses, the export's `fields.parquet` holds, on the `BombGameState` actor:

- `RoundResults[i].WinningTeam` (`Red`/`Blue`) and `.RoundResult` (`elimination`, `defuse`, `time_expired`, `detonate`), written at the moment the round ends. That gives an exact round end.
- `MulticastReceivePlayerResurrectEvent` (resurrector and resurrected player state): Clove's self-revives and other resurrects, so a death that did not stick is known rather than inferred.
- `MulticastReceivePlayerTemporaryDeathEvent_*` (downed player, `bRecoversInstantly`).
- `ChosenCeremonyForRound`, a reference to the ceremony actor shown at the round's end (`DefaultCeremony`, `ClutchCeremony`, `CloserCeremony`, `AceCeremony`, `TeamAceCeremony`, `FlawlessCeremony`, `ThriftyCeremony`).
- `Subject` on each `BombPlayerState`, which maps player-state actors to PUUIDs.
- `AssignedTeamState` on each `BombPlayerState`: a reference to one of the two `BaseTeamState` actors. A team state's colour comes from its `Wins` rising at a round result naming that colour; a team that never won is the other colour.
- `RespawnNumber` on each player's agent (one agent actor per player for the whole match), written when the agent respawns for a round and again on revives.
- `InactivePlayerArray` on `BombGameState`: player states of disconnected players, emptied again on reconnect.

Object references (`AssignedTeamState`, `InactivePlayerArray`) are not decoded by the exporter; they are read from `raw_bits` as packed integers (7 bits per byte, low bit set when another byte follows), which gives the actor GUIDs.

## Replay timeline (method)

Per round, from round start to the next round start: deaths from `characterDeath` events, resurrects from the field above. Teams are `AssignedTeamState`. A player is present in a round when their agent respawned for it (`RespawnNumber` between the previous round's result and this one's); absent players start dead. In the first run a death followed by a resurrect of the same player in the round was dropped, as the site's `computeRealDeaths` did; since 17 Dec 2026 the player is dead until the resurrect ([Revives in time](#revives-in-time-17-dec-2026)). Deaths count toward the trigger only up to the round's end (`RoundResults` time). A player's clutch starts the first time they are their team's last one alive with at least one enemy alive; the type is the enemies alive then. Win: their team won the round. Otherwise loss if they died in the round (post-round included), else save. Sides come from two-colouring the killer–victim graph and are named by elimination rounds; they agree with HenrikDev's teams for all 240 players.

## Player presence and teams

Two replay signals were tried, on all 27 replays (590 rounds):

- **Movement** (first version): the agent moved during the round or died in it. It cannot tell a disconnected player from one who stood still all round.
- **Respawn** (now used): the agent's `RespawnNumber` was written for the round. Every present player-round has at least one (5,891); the 9 absent player-rounds have none. A disconnected player's agent is closed (`da3e418d`, `4ca105c1`, `7d29409f`) and that player appears in `InactivePlayerArray`. Eight other disconnects in the array were reconnects within a round; those players respawned and count as present.

Both give the same 9 absent player-rounds in every round, and on the 24 matched matches both agree with the site's `presentCount` (run on a one-player roster) in all 519 rounds. Teams from `AssignedTeamState` agree with HenrikDev for all 240 players and with the earlier kill-graph inference for all 265 players it placed (5 players in `79397d00` belong to the team that never won a round; they get the other colour). The clutch comparison gives the same result with the inferred and the direct signals.

## Downed events

The replay's 64 `MulticastReceivePlayerTemporaryDeathEvent` rows all have `bRecoversInstantly` set, and every one whose match is in the archive (57) is a Phoenix: his ultimate's death, which returns him to its start. None has a kill of that player in the replay's kill list within 1.5 s, so they are not deaths in either timeline.

## Is the kill feed complete?

A save means surviving the round, so it rests on the kill feed listing every death. The replay has an independent count: `AggregateDeaths` on each player state. Its final value equals HenrikDev's `stats.deaths` for all 240 players. The replay's kill events equal HenrikDev's kill feed per player (240/240) and exceed `AggregateDeaths` for 7 players by one each: a self-kill just after the round ended: 5 in detonation rounds, 18–703 ms after the result (presumably the spike; the killer is the victim), and 2 in elimination rounds (`death_counter_check.py`). Riot does not count those in the deaths stat; they are in the feed, so the timeline counts them, and a survivor killed there is a loss (the weapon is gone). KAST already ignores spike deaths (`weapon.type === 'Bomb'`). So no death the game counts is missing from the feed. Whether a survivor kept their weapon into the next round was not read from the replay's inventory; it follows from surviving.

## Do the replay's kills belong to the match?

Per round, HenrikDev's kills sorted by time and the replay's kill events between round starts have the same killer and victim in the same order in all 519 rounds; within a round the replay-minus-HenrikDev time offset varies by at most 26 ms (`align_check.py`). Swapping two victims in a round makes every match fail the check (24 of 24). This is the gate the site uses before it trusts an upload's round facts.

## Parser output (compact version 2)

`parser/` now writes the facts this report reads into the compact document every upload gets: each player's `team`, `round_results`, `revives` and `respawns` (format in [replay-import.md](replay-import.md#compact-format-version-2)). Re-exported, all 27 local replays validate, and the document gives the same teams, round results, presence and clutches as this report's Python timeline (`check-v2.mjs`). `src/engine/replay-clutches.mjs` rebuilds clutches from the document with the rules above.

On an opened match card whose replay is parsed as version 2, the engine loads the document, checks its kills against the match (`alignReplayKills`), and compares the rebuilt clutches with the kill-feed detection. The card's Clutches tile then says the replay shows the same situations, or shows the replay's situations and names what the kill feed alone gives, or says the replay was not used because its kills differ. The Clutches and Overview pages still count from the kill feed. The 13.11 transform line is now in `parser/transforms.txt`, so 13.11 uploads no longer need an 8-minute solve.

## Bug 1: absent players get clutches

`processMatch` runs `detectClutch` for every player, present or not. An absent player never dies, so when their present teammates fall they become the "last one alive" and are credited a clutch, usually a save. 9 such situations: `4ca105c1` round 2, `7d29409f` round 7, and `da3e418d` rounds 17–23 (one player who disconnected). The present teammate's own clutch is still detected correctly beside it, because `presentCount` already lowers the team's starting count. Fix: skip players `presentCount` finds absent in the round.

## Bug 2: post-round kills

`detectClutch` lets any kill in the feed start a clutch. Kills in the 7 s post-round phase are in HenrikDev's feed with real timestamps (`POST_ROUND_PHASE_MS`, already used for the Clove bounds), so in a round that ended on time a late kill can make a survivor "last alive":

- `26a5da5b` round 18 (time expired, no plant): a kill at 101.2 s makes a red player a 1v1 "win". The replay ends the round at 100.0 s of combat.
- `ef8f37e5` round 14 (time expired): kills at 104.9 s and 105.9 s give a 1v2 "save" and a 1v1 "win".

A cutoff computed from HenrikDev alone matched the replay on every kill in the 24 matches: round end = defuse time if defused, else plant + 45 s if planted, else 100 s (all in `time_in_round_in_ms`, which starts after the buy phase: replay minus HenrikDev time is 29.7–30.0 s, up to 45.0 s on rounds with the longer opening buy phase). Kills after it should not start or change a clutch.

## Bug 3: a second death does not undo the first

`computeRealDeaths` walks a revivable player's deaths and calls one final when no later positional snapshot shows them alive. A Clove who revives herself and dies again a few seconds later is often in no snapshot in between: the next snapshot is her own second death, and a victim is not listed in it. So the first death is kept and the second ignored. A second death in the same round proves the first did not stick. 34 of the 87 players who died twice in a round have the earlier time as their final death. In this sample it changed one clutch: `da3e418d` round 20, where Clove `b329c015` died at 59.3 s, revived (replay), and died again at 66.4 s; the site read a 1v1 as 1v2 and a 1v2 as 1v1. `realDeath` also feeds other per-round checks (`died` near the KAST code), which this does not measure. Fix: a death followed by another death of the same player in the round is undone.

## Fixes

Applied in `src/engine/core.mjs` on 16 Dec 2026, tested in `tests/clutch-detection.test.mjs`:

1. **Absent players:** `processMatch` skips a player whose one-player `presentCount` is 0 in the round.
2. **Post-round kills:** `roundEndMs(roundData)` (defuse, else plant + 45 s, else 100 s) is passed to `detectClutch` as `endMs`. A kill after it changes nothing except the tracked player's own death, which still makes a lost clutch a loss (dying there loses the gun). Kills the player makes after it no longer count as clutch kills.
3. **Repeated deaths:** in `computeRealDeaths`, a revivable player's death followed by another death of theirs in the round is undone (step 0 of the walk). Players nobody could revive still keep their first death, since the function's notes record two entries that were one ordinary death.

Rerun with the fixed code on the same 24 matches: 614 situations, all 614 agree with the replay timeline; none of the 612 that agreed before changed. In the replays, each of the 87 players with two deaths in a HenrikDev round has exactly one resurrect of that player in that round (`double_death_check.py`; counted per round, not aligned to the gap between the two deaths).

## Rerun on 68 matches

On 17 Dec 2026 the owner added 41 replays (all build 13.11, all exported with `--solve-unknown`; the registry line decoded every one). 25 of their matches were in the match archive; the other 19, including 3 old ones, were fetched once through the site's `match-detail` route (`fetch-detail.mjs`). The 68 matches: 67 competitive, 1 custom game (`4b33e775`), 6 into overtime, 1 surrendered (`291a3ce1`, 8–0).

**Deaths in one millisecond.** The only disagreement left was `92e9a405` round 21: the player's kill and their last teammate's death share a millisecond in both sources, and the two sources list them in opposite order. Checked death by death, that gave 1v4 one way and 1v5 the other. Both now apply every death of an instant before checking who is last alive (`detectClutch` and `replayClutches`, and `replay_truth.py`; `INSTANT=0` reproduces the old rule). The player's kills in the instant that starts their clutch are not clutch kills. Dying in the same instant as the last teammate is no clutch. The change moves this one situation in the replay timeline and in the site; all 1,683 then agree.

**Kill order on the card.** 10 of 68 matches failed the card's kill check (`alignReplayKills`). In 7, two kills share a millisecond (multikills: Sheriff, Classic, Bandit, Showstopper) and the sources list them in different orders. In 3, a fall death that the replay records as a self-kill is credited by HenrikDev to the last player who damaged the victim (`weapon.type === 'Fall'`: 14 fall deaths are self-kills in HenrikDev too, 3 name a killer). The check now accepts kills the replay has in one millisecond in any order when HenrikDev also has them in one millisecond, and a replay self-kill against a HenrikDev killer only for a fall death; the victim must always match. All 68 align, and swapping two victims still fails every match (68 of 68).

**Surrender.** The upload cross-check compared the replay's round count with the score. A surrendered match leaves the round the vote ended out of the score (8–0) while the replay has it (9 rounds), so `291a3ce1` was rejected as `rounds_mismatch`. `matchMismatch` now allows one round more when HenrikDev lists surrendered rounds. Rounds a surrender left unplayed have a result in the replay but no start; `replayRounds` gives them nobody present (the site has no kills in them either way).

**Death counter.** `AggregateDeaths` equals HenrikDev's deaths stat for all 680 players; the kill events exceed it for 18 players by one each, and each of the 18 is that player's spike death (`weapon.type === 'Bomb'`; HenrikDev's 68 feeds have exactly 18). That settles the earlier "presumably the spike".

**Post-round rule.** 4 of 10,691 kills are classified differently from the replay's round end. 3 are kills after an elimination ended the round (one is a fall death); the HenrikDev-only end (defuse, plant + 45 s, 100 s) does not model an elimination ending, but by then the losing side has nobody alive, so no clutch can start, and a clutcher's team has already won. 1 is a spike death 13 ms after plant + 45 s, which the replay writes at the detonation itself. No clutch changed.

**Idle players.** Three player-rounds had an agent with movement samples that never moved all round (`4b33e775` round 7, `a34a0d8c` round 19, `ef581ae4` round 13). The site and the replay both count them present, as the owner decided; two of the three were gone the next round.

## Riot's ceremony is not a clutch label

In the first 27 replays every Clutch ceremony is a won 1v2+, but the ceremony is one per round, and 15 won 1v2+ rounds showed another one. In 68 replays 73 of 75 Clutch ceremonies are a won 1v2+. The other two, examined on 17 Dec 2026:

- **`a34a0d8c` round 20, a won 1v1 with a Clutch ceremony.** The losing team's fifth player (`562814d8`) was AFK: HenrikDev marks them `was_afk` that round and the one before, with a penalty this round. Their agent actor was closed at the exact millisecond the round started, so they were not spawned. The only enemy alive was a real 1v1. Riot's ceremony appears to count the removed player as an enemy still alive (inference from one round). The owner's rule (17 Dec 2026): an AFK player who is spawned counts, one who is not does not. So this stays a 1v1.
- **`d3ed9724` round 14, no won clutch but a Clutch ceremony.** `5bd86873` was their team's last one alive, 1v3, from 65.1 s; they killed two, revived the teammate who had just died (`040462d4`, replay resurrect event at 69.0 s) and made the last kill. The timeline then dropped a revived death as if it never happened (the site's old definition in `computeRealDeaths`), so it never saw `5bd86873` alone. The enemy left alone, `ece59f4b`, was 1v1 when it started and faced two after the revive. The owner's call: a 1v3 win for `5bd86873` and a 1v2 loss for `ece59f4b`. That led to the rule change below.

Beyond these two, Riot shows Ace, Closer, Default or Thrifty on many won 1v2+ rounds, including rounds where the clutcher made every kill, and Ace took precedence in all 4 such rounds of the first 27 replays (inference). Its selection rule for the others is unknown. So the ceremony can confirm a clutch but its absence does not deny one.

## Revives in time (17 Dec 2026)

Owner's decisions after `d3ed9724`:

1. **A revived player is dead from the death until the revive.** Before, a death followed by a revive was dropped, so the moments a teammate lay dead never counted.
2. **The type is the most enemies alive at once while the clutcher is alive.** An enemy revived mid-clutch raises it; the count at the start is kept as `startType`.

On the replay timeline (`replay_truth.py`, now the default; `REVIVE=drop TYPE=start` reproduces the old rules) rule 1 changes 56 situations: 46 in rounds with only self-revives (Clove), 8 with only revives by another player, 2 with both. 13 of them become won 1v2+ rounds. Rule 2 then differs from the start count in 9 of 1,713 situations, every one an enemy revived during the clutch. With both, 74 of 75 Clutch ceremonies are a won 1v2+; the 75th is the AFK round above. Other ceremonies sit on 39 won 1v2+ rounds (28 under the old rules), so the ceremony neither confirms nor refutes the change beyond `d3ed9724`.

**On the site.** HenrikDev has no revive events, so `computeRealDeaths` now returns each death that did not stick with a window for the revive. The window opens at the death, or later at any positional snapshot that still misses the player. It closes at the first sign they are back: a snapshot listing them, a kill of theirs, or their next death. `reviveEstimate` takes the middle. `detectClutch` counts those deaths and revives in time, with every death and revive of one millisecond counted together, and takes the type as the most enemies at once. Checked on the 68 matches (`revive-window.mjs`, `site-clutches.mjs` with `REVIVE_EST`):

| Revive time on the site | Situations agreeing with the replay (1,713) |
| --- | --- |
| Middle of the window (used) | **1,713** |
| End of the window | 1,707 |
| Start of the window | 1,674 |

All 313 replay resurrects of revived deaths the site found fell inside their window, and every window closed. The middle was a median 1.0 s from the resurrect (90 % within 3.8 s, at most 9.9 s). The choice among the three was made on the same 68 matches it was measured on.

On the card, `replayClutches` applies the same rules to the parsed replay's resurrect events, and gives the same clutches as `replay_truth.py` for all 680 players (`check-v2.mjs`).

## Limits

- **Idle but connected players.** Decided 16 Dec 2026 (owner): a connected player who stands still all round counts as present. The replay counts them, because their agent respawns, and so does the site's `presentCount`, because a positional snapshot lists every living player wherever they stand. Three such player-rounds in the 68 matches confirm both. One exception on the site, untested: in a round with no positional snapshot at all, `presentCount` falls back to Riot's `received_penalty`, so a player penalised for being AFK would count as absent there.
- **Revives by other players.** 124 self-revives but only 5 revives of one player by another in the 27 replays. In 68 matches, each of the 246 players with two or more deaths in a HenrikDev round has one resurrect fewer than deaths in that round.
- **Weapon kept.** A save is checked as surviving the round, not by reading the next round's inventory. HenrikDev's next-round economy cannot settle it either: of 13 saves followed by a round in the same half, 9 started it with the same weapon and 4 with a different, more expensive one (bought or picked up), while 153 of 445 losses also started with the same weapon again (bought again). Reading the replay's inventory fields is not done.
- **Modes and endings.** 67 competitive matches and 1 custom game; 6 went to overtime; 1 surrender. No remake, Swiftplay or Premier match is in the sample, so those modes' timers are untested. The custom game has rounds whose replay-minus-HenrikDev offset reaches 79.1 s (elsewhere at most 45.0 s); pauses are possible there (inference).
- **Version 1 uploads.** Replays parsed before 16 Dec 2026 have no round facts and get no replay check on their card until re-uploaded.
- **Sample.** 68 matched matches, 1,423 played rounds, from the owner's own replays (mostly two accounts). The agreement is on this sample, not a population rate. The first three fixes were found on 24 matches and held on the 44 new ones; the same-millisecond rule was found and checked on the same 68.
- **Field semantics.** The oracle validates framing, not meaning. `RoundResults`, the resurrect event and the ceremony reference are read by name; their agreement with HenrikDev (winners 519/519, teams 240/240) is the check on the first, not on every field.
