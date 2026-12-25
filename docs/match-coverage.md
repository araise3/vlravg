# Durable match coverage

Match coverage is stored in `APP_DB`, separately for each player, act, region,
and platform. It has no expiry and survives new tabs and devices. Each search
still checks recent competitive matches and the compact stored index.

The proxy records trusted history and stored-index pages in a scan ledger.
Finishing a scan checks consecutive offsets, chronological order, the act
boundary (or an empty terminal page), and whether every required full match
exists in the archive. A previous verified scan permits stopping after two
known live pages. The browser must also finish reading all previously covered
matches before using that shortcut.

The finish request supplies only a scan ID. Browser counts, match payloads,
and completeness assertions cannot establish coverage. Concurrent valid scans
merge their verified IDs instead of overwriting one another. Missing archived
IDs invalidate coverage; failed or incomplete scans cannot create it.

## Matches HenrikDev lists but no longer has (25 Dec 2026)

The stored index can name a match whose full detail is a 404. Such a match can
never be archived, so the act could never be verified, and every search repeated
the whole live scan and the 404 itself.

The proxy now records that 404 in `match_unavailable`, keyed by match and
region, when the scan's own stored page listed that match in that region. A
request without a scan, for another region or for an unlisted match records
nothing. While the record is current:

- finishing a scan leaves the match out of the required set, but only if the
  live list and earlier coverage do not contain it. It is never counted as saved.
- `match-detail` answers 404 (or serves an old archived copy) without calling
  HenrikDev.
- the archive no longer marks that match as needing a Performance Score refresh,
  which also forced a full scan every time.

The record expires after 1 day, then 3, then 7, because a 404 can be temporary.
The next search after that asks HenrikDev once more.

The earlier tab cache and its five-minute lifetime have been removed. Only
abandoned scan ledgers are cleaned up after a day; this never expires verified
coverage or triggers a full rescan.

## Deployment

Apply the additive tables in `schema.sql` to the existing `APP_DB` before
deploying the frontend and Pages Function together:

```powershell
npx wrangler d1 execute vlravg-calib --remote --file=schema.sql
```

`match_unavailable` came later; for an existing database:

```powershell
npx wrangler d1 execute vlravg-calib --remote --file=migrations/0023_match_unavailable.sql
```

The code runs without that table: a 404 then behaves as it used to.

If the binding or migration is unavailable, ordinary fetching and archive
display still work; durable incremental refresh stays disabled.

## Validation

```powershell
node --test --test-isolation=none tests/match-coverage.test.mjs tests/fetch-efficiency.test.mjs tests/stored-history.test.mjs tests/region-transfer.test.mjs tests/name-backfill-ui.test.mjs
```
