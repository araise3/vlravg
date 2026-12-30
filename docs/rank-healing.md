# Rank healing: matches that Vesper missed

28 December 2026, on request: someone forgets to keep Vesper open, and that
match has no exact ranks ([lobby-ranks.md](lobby-ranks.md)). HenrikDev's RR
history lists the rank and RR before each ranked game of a player, so the site
can work the missing ones out from the histories of all ten players.

## Is it the same number?

Measured against the owner's 196 saved matches (1,939 ranked players):

| Source | Knows the player | Same rank and RR as Vesper or Ascend |
| --- | --- | --- |
| RR histories already saved here | 983 | 983 |
| HenrikDev's stored history, 24 of the others | 19 | 19 |

The other 5 games aren't in HenrikDev's stored history. They are probably stored
only when somebody asks for the player soon after the game.

Tried on 8 missed matches of the owner with real histories: 10, 9 and 8 of 10
players for three from 4 December, 8 and 9 for two from 7 and 9 November, 5 or 6
for three from 14 October to 3 November. So only one of them got a lobby average.
All 13 players looked at again were missing because HenrikDev doesn't have that
game, not because of a rule here.

## How it works

1. When a search has finished, alongside the RR backfill, the browser sends the
   matches of the act that still miss a rank to `POST /api/lobby-ranks/heal`,
   newest first, 10 at a time. Only if the act has a match from Vesper.
2. The site refuses accounts that Vesper has never sent ranks for and that
   aren't listed (below). For the rest
   it plans each match once: a row in `lobby_rank_heals` for every player whose
   rank is missing. Players who are unranked in the match, and those in the RR
   histories saved here, are filled in at once. This costs no HenrikDev request.
3. Each saved batch can now finish with the tab closed. The RR collector
   calls `GET /api/rank-heal/<player>` for due players. Each call reads one
   page and fills every planned match in it. The browser can also help after
   RR backfill finishes and display its own results immediately.
4. Reload the player to see results saved by the collector. Closing the tab
   before a batch reaches D1 leaves that batch for the next search.

## Background processing

The continuous GitHub Actions collector reads up to 500 distinct due players
from the existing open index, newest matches first. When the queue drains,
it checks again at most once every five minutes. A player with another page
goes to the back. One request at a time uses the authenticated workflow
pool, with one page per 20 polls while polls are due and spare capacity before
match features otherwise. The workflow summary counts requests, recovered
player ranks and errors. A recovered rank need not complete a lobby.

The proxy rechecks what is due before spending quota. Completed, exhausted
and delayed rows stay out of the queue until eligible. A stopped run leaves
progress in D1 for the next run. No new migration or secrets are needed
after 0026. The first run with the updated script picks up existing work.

Matches younger than 3 days are looked for in the live window first, then in the
stored history, and twice more after 6 hours each. Older ones are looked for in
the stored history, up to 5 pages of 100 games. After that the gap stays.

## Listed accounts

30 December 2026, on request: an account can be filled in without searching it
and without Vesper on its PC. The accounts are rows of
`lobby_rank_heal_players` in D1, not in this public repository.

```powershell
node scripts/lobby-ranks.mjs heal "<name#tag>"
node scripts/lobby-ranks.mjs healed
node scripts/lobby-ranks.mjs unheal "<name#tag>"
```

Whenever the collector's queue is empty, at most every five minutes, it first
looks for their ranked games that are archived, unplanned and not completely
sent by someone else's Vesper, and has the site plan the newest 50. New games
follow once they are polled and archived. That usually is while they are younger
than 3 days, so the live window is asked first, which knows more
players than the stored history.

`heal` starts with the first saved game of the account's newest act and goes on
through later acts. `--since 2026-08-19` starts earlier, but old matches are
rarely complete: of the matches planned until this day, all ranks were
found in 2 of 66 from October, 4 of 76 from November and 7 of 16 from December.
Averages over many matches need a third of the lobbies to be exact.

## Rules

- What Vesper sent comes first. Healing only adds what it lacks.
- A rank only counts if it is the one that the match itself shows.
- An average has RR only if every ranked player in it is known, as before.
- Region, page and player come from the site's own rows, never from the caller.
  A player of no planned match costs no request.
- Browser requests wait until 40 units of the public key's window are free, like the RR
  backfill, so searches come first. `node scripts/lobby-ranks.mjs fast 3` lifts that
  for 3 hours (12 at most, `fast 0` ends it): healing then uses the whole site key,
  the 12 units otherwise kept for account lookups included (owner's decision).
  Searches wait more often meanwhile, even for a saved profile, though a waiting
  account lookup gets the next free slot. Meant for a large backlog (30 December 2026, on request).
  The collector keeps to its own key.
- Other players' histories aren't saved, only the ranks around the planned match.
  Rank and RR after the match are saved too (`tier_after`, `rr_after`), but
  nothing shows them yet. Vesper itself only sends those before the match.
- `LOBBY_RANKS_DISABLED=1` switches it off, together with uploads.

## Unranked players

Before the first ranked game of an act a player has no rank. The patched Ascend
showed the last one they had, which can be from months ago, and the import had it
too. Five players were withheld for that, and their team lost its average. A player
who is unranked in the match now counts as unranked, whatever was sent. Vesper
already does.

## Deployment

Apply the migration first. Without it, ranks from Vesper are still served and
nothing is healed.

```powershell
npx wrangler d1 execute vlravg-calib --remote --file=migrations/0026_lobby_rank_heals.sql
npx wrangler d1 execute vlravg-calib --remote --file=migrations/0027_lobby_rank_heal_players.sql
```

0027 has to be there before its code: without it `POST /api/lobby-ranks/heal`
answers 503.

Tests: `tests/rank-heal.test.mjs`.
