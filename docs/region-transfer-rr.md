# Rank and RR after a region transfer

6 Dec 2026. Report: FUT aspas#nаxy (the tag's second letter is Cyrillic `а`, U+0430) switched regions, and the site stopped showing his RR.

## What was wrong

Observed on 6 Dec 2026 (live site, and HenrikDev directly with the site key):

- HenrikDev's account lookup returns `region: "na"` for PUUID `56e7a83e-…`, through v1 and v2, by name and by PUUID, with `force=true` too.
- His competitive matches since about 24 Nov 2026 were played in Frankfurt. HenrikDev's match list returns them whatever region the URL names (`/history/na/…` and `/history/eu/…` give the same matches; `metadata.region` only repeats the request).
- Rank and RR history are per region. The raw `v2/mmr-history` window in `na` ended on 24 Nov 2026; in `eu` it reached 6 Dec 2026. `v3/mmr` returned Radiant 622 RR in `na` and Immortal 3 341 RR in `eu`.

The engine read rank and RR in the region the account lookup reported. So the header showed NA's old Radiant rank, and the matches since the transfer had no RR.

## The fix

`loadAll` (`src/engine/core.mjs`) still starts rank and RR in the account's region. Once the first live history page at offset 0 arrives (the account's newest matches, whatever act is shown), `checkRRTransfer` looks at the newest three:

1. If any of them is in the account region's live RR window, nothing changes.
2. Otherwise the newest match's server cluster suggests a region (`clusterRegion`). If that region shares RR history with the account's (`na`, `latam` and `br` count as one group), or the cluster is unknown, nothing changes.
3. The suggested region's `mmr-history` is read. It replaces the RR data only if its live window contains one of those matches. Then rank is read there too, and the header shows that region.

A cluster alone is not proof: on 6 Dec 2026 two Americas pros on `na` had recent games in Hong Kong. The switch therefore needs the other region's own RR window to contain the match.

The live window has to be told apart from saved payouts. The proxy merges every saved `rr_history` row for the PUUID into each `mmr-history` response, whatever region was asked for. So `mergeRRHistory` now adds `data.vlravg_window`: the match IDs of the fresh upstream window. A response without it (local development without D1, where nothing is merged) is treated as the window itself.

Match history, coverage scans and stored matches keep the account region, `REGION`. They answer in any region, and coverage scans are keyed by region.

Cost: none for an account whose newest matches are in its RR window. A transferred account spends one more `mmr-history` and one more `rank` request per search.

## Cluster names

`RR_CLUSTER_REGIONS` matches substrings of the lower-cased name with accents removed. Names seen from HenrikDev on 6 Dec 2026: `Frankfurt`, `Paris` (eu), `US Central (Illinois)` (na), `Sao Paulo` (br), `Santiago` (latam), `Tokyo`, `Singapore`, `Hong Kong` (ap). The remaining entries come from Riot's server lists and the ping map's EU list. They are not observed HenrikDev names. A name that matches nothing never switches the region.

## Not covered

- The RR corpus collector polls the region saved in `rr_players`. That region comes from the account lookup or the collector's own requests, so a transfer like this one may keep it polling the old region. Visitor requests never overwrite a saved region (`collectRR`, `regionFromRequest`).
- A search for an older act still reads offset 0, so it shows the current region's rank and RR, not the older act's region.

## Verification

- `tests/rr-region-transfer.test.mjs`: cluster mapping, window IDs, when a region is suggested.
- `tests/fetch-efficiency.test.mjs`: `loadAll` switches rank and RR to `eu` when `eu`'s window holds the newest match. It stays on `na` when `eu` holds the match only as a saved payout. Match history stays on `na`.
- `tests/rr-corpus.test.mjs`: the proxy marks only the fresh window.
- Browser, local API (no D1, so unmerged windows) at desktop width, 6 Dec 2026: the search read `mmr-history/na`, then `mmr-history/eu` and `rank/eu`. The header showed EU and Immortal 3. The newest Frankfurt matches had RR (+30, +26, …).
