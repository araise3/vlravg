# Compact RR storage (23 Dec 2026)

`rr_history` keeps each payout as HenrikDev's JSON. A typed table, `rr_games`,
holds the same data at about an eighth of the size. This change adds the
table, keeps it in step with every save, and adds a script that copies and
compares the old rows. **Nothing reads `rr_games` yet, and nothing old is
deleted.**

## Why

Production, 23 Dec 2026: D1 is at 4.40 GB of its 10 GB limit. `rr_history` has
at most 2.40 million rows (highest rowid) and gained about 1.2 million between
rowid 1,200,000 (25 Nov) and 2,399,000 (22 Dec), about 44,000 a day.

Bytes per payout, measured in SQLite on sampled production rows:

| | Table | Indexes | Total |
| --- | --- | --- | --- |
| `rr_history` | 821 | 296 | 1,117 |
| `rr_predecessors` | 121 | 96 | 216 |
| **Both, now** | | | **about 1,330** |
| **`rr_games`** | 65 | 89 | **about 155** |

Estimates from these figures: about 3.2 GB now against 0.4 GB, and about
58 MB a day against 7 MB. The first two rows come from a simulated insert
order, so production pages may be fuller or emptier.

Shrinking the JSON inside the existing rows would not help: in the same test
the table kept its size, because the freed space stays inside its pages.

## Format

`migrations/0022_rr_games.sql`; the encoding is SQL in `lib/rr-games.mjs`.

- Players are a number (`rr_ids`); seasons, maps and rank names are stored once
  (`rr_names`). Match IDs are 16 bytes, dates are milliseconds.
- `previous` replaces `rr_predecessors`.
- `elo` is not stored: it follows from rank and RR.
- `shape` records whether the entry's details were reported, null or absent.
- `raw` keeps the whole entry when the columns cannot rebuild it. The encoder
  rebuilds the JSON and compares it before storing, so an unexpected field or
  value falls back to `raw` instead of being lost.
- Columns taken from the JSON have no declared type, because SQLite would
  convert values to it (`0` became `0.0` in a first version).
- The view `rr_games_history` reads the table in `rr_history`'s shape. It looks
  names up per row, about ten rows read per payout, so frequent reads should
  use the columns.

Kept: every key and value, in HenrikDev's key order. Not kept: whitespace in
the JSON text (some early imported rows have it).

## Keeping it in step

`collectRR`, `healRR` and `saveRRBackfillPage` end their batch with
`syncGames`, which derives the compact rows from the rows just written. It is
the same SQL the copy uses. The batch is atomic: if the compact write fails,
the whole save fails. Unchanged rows are not rewritten.

## Evidence

- 7,846 production and local rows (all three shapes, stored and live) read back
  identical; 2 needed `raw` (an empty `queue_id`).
- The real script against a throwaway local D1 (workerd), with those rows
  under five player IDs: 37,401 rows, 0 different. D1 time was about 69 µs a
  row to copy and 38 µs to compare, and 5.3 rows written per payout.
- Not measured: the time on production D1. At the local speed the copy would
  keep D1 busy for about 3 minutes; the governor uses at most a fifth of D1's
  time, so expect at least 15 minutes, and about 13 million rows written.

## Rollout

1. Apply the migration **before** deploying. Without it every RR save fails.

   ```powershell
   npx wrangler d1 execute vlravg-calib --remote --file=migrations/0022_rr_games.sql
   ```

2. Push. New saves now write both.
3. Run the `Compact RR history` workflow with `copy`. It resumes if stopped.
   Only start it once the deployment is live: rows saved by the old code after
   the copy has passed them would be missed.
4. Run it with `compare`. It must report `bad: 0` and
   `orphanPredecessors: 0`; otherwise it exits with an error and lists rowids.
5. Not built yet: move the readers to `rr_games` (the RR route, the collector's
   activity, feature, census and gap queries, the exports), then the writers.
6. Only after that, and only on the owner's word: drop `rr_history` and
   `rr_predecessors`. That is what frees the space. Until then the database is
   about 0.4 GB larger.

Tests: `tests/rr-games.test.mjs`.
