# Reported competitive updates

The frontend reads the v4.10 competitive-update fields from the existing stable
`/api/mmr-history` routes. No beta host, new route, secret or schema migration is
required. Existing server-side quota handling stays in place.

Source: [Henrik release notes](https://docs.henrikdev.xyz/valorant/changes/v4.10.0).
Field names and nullable types were verified against the stable authenticated
OpenAPI schema and live stable history responses on 2026-10-10. Older records may
lack every new field. See [verification results](rr-update-verification.md).

The opened match card shows short notes for only the fields that changed this
update (its rank-change tile, before → after with a 100 RR bar, was removed
later the same day on request; reported starting ranks still feed the RR
charts): a non-zero performance bonus or
new-map forgiveness, reported AFK and party penalties (verbatim), placement,
Rank Shield and its replenishment, and refunds. Zeros, false flags, the queue id
and competitive movement are no longer shown (22 Nov 2026, on request: the
former field grid read as debug output). Match duration uses `match_length` (milliseconds)
only when the match response lacks its own duration. The RR page shows total
reported performance bonus and the number of eligible games with bonus data for
the selected range. A reported zero counts as coverage; null does not.

### Net RR follows the rank

Since 30 Dec 2026 (on request) Net RR is how far the displayed rank moved, not
the sum of `last_change`. `rrMove` in `src/engine/core.mjs` takes the reported
position after a match minus the one before it and names the difference to the
payout:

- **Rank Shield.** A protected loss keeps its negative `last_change`, but the
  rank stays at 0 RR.
- **0 RR and drops.** A loss stops at 0 RR, and a drop starts at no less than
  70 RR in the rank below.
- **Rank-up.** A new rank starts at no less than 10 RR. Immortal and Radiant
  count on past 100 instead.
- **Refunds.** `refunded_rr` comes on top of `last_change`.

Without both reported positions (older records, placements) the payout, the
shield and the refund still count, and nothing is guessed from other games.
Checked against the 28 Dec 2026 export: of 2,523,393 rated updates with both
positions, all but 2 (both −100 RR without a payout) are explained by these
rules, and 269,365 of them moved the rank by something other than their payout.
Of 14,112 drops out of a first tier that was entered in the data, 14,082 came
after exactly two protected losses.

It is used by the day recap, RR by session, the RR trend's running total and
duo runs, the summary's Net RR, and the RR of teammates, party sizes and
servers. The day recap also counts that day's dodges and lists every part in
its hint. The averages per win and loss, RR movement, RR by rank and score
margins stay on `last_change`, because they describe what Riot pays.

### RR penalties and Refunds tiles

Two RR summary tiles show RR moved outside the normal match payout, across
every match in the selected range (placements and 5-stacks included, like Net
RR):

- **RR penalties** sums dodge RR and reported AFK penalties. Its foot only
  counts them ("3 penalties"). The number is a tooltip trigger (hover, or tap
  on phones) with the breakdown: dodges, AFK penalties (each with RR and count)
  and the number of party-penalty games. The label's own tooltip explains what
  is counted.
- **Refunds** sums `refunded_rr`, with the number of refunded matches below.

The summary has seven tiles. Net RR spans two columns: two rows of four from
tablets up, three rows of two below it on phones. The card is capped near 860px
even on wide screens, so one row of seven would wrap every foot line. Each
amount's source:

- **Dodges.** MMR-history entries with `match_length` 0. A read-only D1 query
  (entries dated 8–22 Nov 2026) found 2,004 of them. None had a match in
  `match_archive` or `rr_match_features`, 86 sat in the feature-retry queue
  because their match could not be fetched, and every `last_change` was −6
  (1,907), −10 (78), −16 (18) or −20 (1), never with an AFK or party penalty.
  That fits Riot's escalating queue-dodge penalty. Their RR is exact
  `last_change`. Because no match exists, they never reach `processMatch` and
  the summary's Net RR omits them (the day recap counts them); the engine keeps them apart (`_rrDodges`, filtered to the
  selected act). "All" counts every act dodge; 50/30/20 count dodges on or after
  the oldest scoped match's start. Older records without `match_length` cannot
  be told apart and are not counted.
- **Refunds.** `refunded_rr`, which Riot applies on top of `last_change`. Part of
  Net RR since 30 Dec 2026.
- **AFK penalties.** The sum of reported `afk_penalty` magnitudes; only positive
  values (2, 4, 8, 16) have been observed and the schema gives no sign. In the
  same D1 sample, AFK-penalised players usually lost more than their non-AFK
  teammates in the same match, which suggests (inference, not verified) that the
  penalty is already inside `last_change` and therefore inside Net RR.
- **Party penalties.** `rr_penalty` (or the match's `party_rr_penaltys` entry)
  is a fraction of the payout, almost always 0.25, not RR, so those games are
  counted and never converted to RR or estimated.

**Remakes are not shown.** No short non-placement entry in the sample had a
0 RR change; every short game examined (down to 86 seconds) was an early
surrender with normal win/loss payouts, and AFK penalties sat on ordinary
losses. Neither the history nor the match payout gives a field that marks a
remake, so a remake cannot be told apart from a surrender or a normal loss.

`rr_before_update` and `tier_before_update` take priority over inferred starting
positions. Immortal and higher use cumulative RR, rooted at 2100 for charts.
Reported placement status takes priority over the old act-opening heuristic.

Unranked games (tier 0-2, the placements before a rank) are stored with `elo` 0.
Since 25 Dec 2026 they have no RR position, where the RR trend used to draw them
as Iron 1 with 0 RR. The placement that reveals the rank has an RR after the game
but none before it. A real Iron 1 with 0 RR also has `elo` 0 and is kept.

The payout remains `last_change`. Bonus, penalty and forgiveness fields are not
added to it again. The schema does not document penalty units or whether these
fields overlap, so penalties are displayed verbatim instead of inventing a
base-payout calculation. Refunds and shield protection retain their existing
behavior. Missing competitive-update fields cannot erase saved evidence, while
newly reported zero/false values can correct it.

## Possible next steps

- Bonus frequency by agent/map: calculate bonus games / covered games for each
  group, show coverage and require a useful sample before comparing groups.
- Bonus versus Performance Score: plot only matches with both reported values;
  describe association without treating the score as Riot's payout formula.
- Match-history filters for bonuses, AFK penalties, placements and protected
  losses: filter explicit evidence, keeping unknown records distinguishable.
- Promotion/derank timeline: use reported starting and ending tier rather than
  inferring an event from net payout or adjacent history entries.
- Rank-protection progress: use the new MMR v3 protection fields only after
  verifying their schema and reconciling them with match-level replenishment.
