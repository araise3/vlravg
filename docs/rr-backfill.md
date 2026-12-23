# RR backfill for searched players (23 Dec 2026)

On request, a player's older RR history is filled in from HenrikDev when
someone searches them. Before this, a player's saved RR began with the first
live window (about 20 games) the site or the collector saw. Gap healing
([rr-collector-gap-healing.md](rr-collector-gap-healing.md)) only fills
stretches between two saved payouts, never what came before the first.

## Source

`v2/by-puuid/stored-mmr-history/{region}/{platform}/{puuid}`: HenrikDev's own
stored history, newest first, the same entry shape as the live window.

Measured on yukky#zzz (na), 23 Dec 2026, through the v1 route: 923 entries
from 25 Oct 2025 to 21 Dec 2026. Against the games per act in `v3/mmr`:

| Act | Stored | Played |
| --- | --- | --- |
| e10a6 | 137 | 180 |
| e11a1 | 166 | 166 |
| e11a2 | 114 | 114 |
| e11a3 | 166 | 168 |
| e11a4 | 66 | 66 |
| e11a5 | 145 | 171 |
| e11a6 | 128 | 128 |

One more entry has no act. This is one player: how far back stored history
reaches, and how complete it is, differs between players. Why HenrikDev has
some games and not others is not known.

## How it works

1. `/api/mmr-history` saves the live window as before. If the player's
   backfill is unfinished, the response carries `vlravg_backfill: true` and is
   not cached (a cached copy would hide the added payouts for 150 s).
2. When the search has finished all its own requests, the client calls
   `/api/rr-backfill/{puuid}` until it reports `complete`
   (`backfillRRHistory`, `src/engine/core.mjs`).
3. Each call fetches one page of 100 and saves it with its cursor in one batch
   (`lib/rr-backfill.mjs`, table `rr_backfill`). Region, platform and page come
   from D1, never from the caller. A closed tab resumes at the next search.
4. If anything was added, the client reads `/api/mmr-history` once more and
   attaches the RR to the matches already shown.

A finished player costs nothing: the flag is absent and the route answers from
D1. The state is per region, so a transferred player is backfilled again once
the saved region moves.

Rules:

- Added payouts are marked `vlravg_source: "stored-mmr-history"`, like healed
  ones. Saved payouts are never overwritten.
- Only payouts older than the newest saved one are added. A newer one would
  become the head that `collectRR` compares the next live window with, and
  could hide missing games.
- An unusable entry is skipped; a page with no usable entry is a 502 and keeps
  the cursor. A 404 means nothing is stored and finishes the backfill.
- At most 50 pages (5,000 games) per player and region.
- The daily gap scan skips a rank break beside a stored payout: stored history
  was already read there. Gaps recorded by a live window are still healed. A
  gap the backfill happened to fill first is reported as `connected`.

## Cost

- One HenrikDev unit per page, once per player, on the site key. The backfill
  has its own admission rule: it runs only while 40 units of the window stay
  free (`BACKFILL_RESERVE`), so another search can still open and read its
  first pages. In a busy minute it waits.
- Two more units for the final RR read, and two for each repeated
  `/api/mmr-history` request while a backfill is unfinished.
- D1 storage grows by the rows added. Only searched players are backfilled;
  doing it for every tracked player could approach D1's 10 GB limit.

## Limits

- Games HenrikDev never stored stay without RR.
- Reported starting ranks, bonuses and penalties are incomplete before
  6 October 2026. Those matches show the RR change and resulting rank, and the
  start is taken from the previous saved game of the act. Where a game is
  missing in between, that start can be wrong.

## Deployment

Apply `migrations/0021_rr_backfill.sql` before deploying. Without it the site
works as before: no flag, no backfill.

```powershell
npx wrangler d1 execute vlravg-calib --remote --file=migrations/0021_rr_backfill.sql
```

Tests: `tests/rr-backfill.test.mjs` (saving, resuming, quota rule, routes,
missing migration), `tests/fetch-efficiency.test.mjs` (client order, refresh,
new search), `tests/rr-gap-healing.test.mjs` (scan rule).
