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

1. When a search has finished, and after the RR backfill, the browser sends the
   matches of the act that still miss a rank to `POST /api/lobby-ranks/heal`,
   newest first, 10 at a time. Only if the act has a match from Vesper.
2. The site refuses accounts that Vesper has never sent ranks for. For the rest
   it plans each match once: a row in `lobby_rank_heals` for every player whose
   rank is missing. Players who are unranked in the match, and those in the RR
   histories saved here, are filled in at once. This costs no HenrikDev request.
3. The browser then calls `GET /api/rank-heal/<player>` for the others, one after
   the other. Each call reads one page and fills every planned match in it.
4. The numbers appear on the page as they arrive. A closed tab goes on at the
   next visit.

Matches younger than 3 days are looked for in the live window first, then in the
stored history, and twice more after 6 hours each. Older ones are looked for in
the stored history, up to 5 pages of 100 games. After that the gap stays.

## Rules

- What Vesper sent comes first. Healing only adds what it lacks.
- A rank only counts if it is the one that the match itself shows.
- An average has RR only if every ranked player in it is known, as before.
- Region, page and player come from the site's own rows, never from the caller.
  A player of no planned match costs no request.
- Requests wait until 40 units of the public key's window are free, like the RR
  backfill, so searches come first.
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
```

Tests: `tests/rank-heal.test.mjs`.
