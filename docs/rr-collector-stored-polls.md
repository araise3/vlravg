# Stored polls: RR polls at half the price (27 Dec 2026)

On request, the RR corpus collector reads HenrikDev's stored RR history
(`v2/by-puuid/stored-mmr-history`) for a due poll, and the live window
(`v2/by-puuid/mmr-history`) only when the stored page proves nothing.

## Evidence (27 Dec 2026)

Units are HenrikDev's own count (`X-RateLimit-Remaining` before and after a
call), site key, PC accounts we had not polled for 8 to 20 hours:

| Call | Units | Time | Samples |
| --- | --- | --- | --- |
| live window | 2 | about 200 ms | 12 accounts (10 comparable) |
| stored history | 1 | about 200 ms | 15 (14) |
| live window right after stored history | 1 | about 22 ms | 15 |

- **It is as fresh as the live window.** In those 15 pairs the stored page
  held every live entry, 8 of them with games newer than our last poll. In a
  separate sample, stored history was read shortly before the collector's own
  poll: 19 accounts had new games at that poll, 103 in total, the newest under
  3 hours old, and stored history already held all 103.
- **Inference, not documented:** the endpoint asks Riot when it is called.
  It takes as long as a live call and leaves the live answer cached.
  HenrikDev's guide says so only for stored *matches*.
- **Same entries.** 100 entries of 5 accounts matched field by field, except
  that stored dates have no fraction of a second.
- It is not limited to the last 20 matches of any mode.

Stored history does have holes. Of the 979 window gaps with missing games or a
changed rank (24 Nov to 27 Dec), it closed 444. Those are games neither a live
poll nor anyone else's call saw in time; a stored poll cannot recover them
either, so the polling intervals did not change.

## How a poll works

`/api/rr-collect/{region}/pc/{puuid}?stored=1` reads one page of 100 entries
(`collectStoredRR`, `lib/rr-corpus.mjs`). It saves the payouts newer than the
saved head and moves the checkpoint only if the page holds that head and every
reported start since then equals the previous ending rank. Otherwise it writes
nothing and answers `live` with the reason, and the collector polls live as
before. HenrikDev has that answer cached by then, so both calls together cost
2 units, the price of a live poll.

| `live` | Meaning |
| --- | --- |
| `head_missing` | the newest saved payout is not on the page: a gap, a transfer or a stale answer |
| `rank_break` | a game is missing, or the rank changed without one (decay) |
| `first_poll`, `empty_window` | nothing saved to connect to, or no live window size to keep |
| `region_changed` | the account once had a region probe (7 accounts); not tested |
| `http_…`, `invalid_page` | HenrikDev did not answer with a usable page |

Never polled accounts, accounts whose last live poll failed, console accounts
(none are tracked) and discovery probes go straight to the live window.

Saved payouts carry `vlravg_source: "stored-mmr-history"`, like healed ones,
and record no witnessed adjacency (`rr_predecessors`). A later live poll that
lists the payout replaces it with the live entry and drops the mark. Until
then the date lacks its fraction of a second. The weekly census's `stored`
count therefore grows, and no longer counts only recovered games.

The live window's length sets how soon a mixed-mode player is polled again
(`pollingPolicy`). Stored history lists ranked games only, so a stored poll
keeps the number of ranked games the last live window held and dates that many
of the newest ones. A player who starts mixing modes is noticed at the next
live poll.

## Live checks

HenrikDev's stored matches guide says failed fetches are not reported. A
failed refresh here would look like a player who has not played. So:

- one stored poll in ten (`AUDIT_POLLS`) is followed by a live one;
- so is a stored page older than a ranked game a trusted match roster shows
  for that player.

New games in the live answer are games stored history lacked. They are saved
and counted in the run report (`stored.auditsMissed`, `missedGames`). After 3
such checks, if they are also over 5% of all checks, the run polls live for
the rest of its time and warns.

## What it should save

The last full run before this (26 Dec, 17:15 UTC, 5.4 hours) made 3,584 polls,
about 15,900 a day or 31,700 of the workflow key's 43,200 units, and saved 812
match features for 8,569 new payouts. With one check in ten and no fallbacks,
the same polls cost about 17,500 units. The rest goes to match features (2
units each), which already take every call polls and heals leave: roughly
11,000 fetches a day instead of about 4,000. This is an estimate; fallbacks
lower it, and the run report shows them.

The price rests on HenrikDev charging the call as stored data. Its rate-limit
page says a background Riot request costs 1 unit; if it starts to charge that
here, the saving is gone and nothing else changes. The quota gate follows
HenrikDev's own count.

Tests: `tests/rr-stored-polls.test.mjs`.
