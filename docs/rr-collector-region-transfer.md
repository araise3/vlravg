# RR collector: region transfers

6 Dec 2026. Follow-up to [region-transfer-rr.md](region-transfer-rr.md), which fixed the site's display.

## Problem

The collector polls `/api/rr-collect/{region}/…` with the region saved in `rr_players`. Before this change it looked the region up again only when that request returned 404. A transferred account's old region still returns 200 with its old RR window. So the collector kept polling the old region and never picked up the new one.

Evidence, production D1, 6 Dec 2026:

- FUT aspas (`56e7a83e-…`) is saved as `na`. HenrikDev's account lookup also says `na`, even forced. His raw `na` RR window ends on 24 Nov 2026; his `eu` window reaches 6 Dec 2026.
- Four other tracked accounts had saved payouts newer than the newest entry in their last collected window. One saved as `na` had a newest window entry from 14 Mar 2025 and saved payouts up to 9 Oct 2026. These are candidates, not confirmed transfers.

## Detection

`collectRR` (`lib/rr-corpus.mjs`) already reads the newest saved payout, the head, for gap detection. A collector window is **stale** when it does not contain the head and its own newest entry is older than the head. The window can also be empty. A stale window means the newer payouts came from another region's live window. Visitors' requests, and since the site fix, their transfer switches, collect those windows.

For a stale window the receipt carries `transfer_probe: <head match ID>`. In the same batch, `rr_players.region_probe_head` records that head. A head is offered only once, so a region that stays stale costs one probe round per new saved head, not one per poll. Visitor requests never offer a probe.

## Probe

`probeRegions` (`.github/scripts/collect-rr-corpus.mjs`) asks one region from each other group. The groups are `eu`, `na` (`na`, `latam`, `br` share one RR history), `ap` and `kr`. Each probe calls `/api/rr-collect/{candidate}/{platform}/{puuid}?probe={match}`:

- If the candidate's live window contains the probed match, the proxy saves it as a normal collector poll, and `rr_players.region` becomes the candidate.
- Otherwise nothing is written, and the answer is `{found:false}`. An upstream 400/403/404 on a probe is also `{found:false}` and does not write `rr_candidate_checks`.
- A failed probe request ends the round without retrying. That head is not offered again; the next new head is.

Only a live window that holds the payout moves the region. A server cluster or an account lookup never moves it on its own.

## Cost

Each stale head costs at most three extra workflow-key RR requests, one per other group. The probes go through the normal workflow pool and pacing. A merely outdated upstream answer in the right region also looks stale. It then spends one probe round, finds nothing, and is not probed again until a newer head is saved.

## Deployment

Apply `migrations/0020_rr_region_probe.sql` (adds `rr_players.region_probe_head`) before deploying. Until then, a collector poll with a stale window fails at the storage step.

## Not covered

- An account that nobody searches gains no newer head from another region, so it is never detected. The collector alone cannot tell a transfer from inactivity without spending probes on every quiet account.
- A head saved before this change is offered once on the first stale poll after deploy, as intended.

## Tests

`tests/rr-collector-region-transfer.test.mjs` covers:

- the stale-window probe offer, once per head
- no offer for current windows or visitor requests
- probe misses writing nothing, and hits moving the region
- the collector moving a `na` account to `eu`
- a round that skips its own group and keeps the region when nothing is found
- the route mapping a probe's upstream 404 to `{found:false}`
