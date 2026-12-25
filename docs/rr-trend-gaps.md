# Gaps on the RR trend (25 Dec 2026)

On request, the RR trend marks stretches of matches that have no saved RR.
Before this, the line jumped across them as if a single game had done it.

## Example

Shawn Mendes#2001 (eu), act e11a6: 16 archived matches from 17 to 20 December
have no payout. On 25 December HenrikDev's stored RR history (v1 and v2, 81
entries, one page) and its live window (20 entries) held none of them, and his
backfill was already complete. They cannot be recovered. The match payload has
only the tier, not the RR. Before the gap he was Ascendant 1, 73 RR; the next
saved match reports a start of Ascendant 2, 59 RR, so the gap moved him +86 RR.

## Rules (`rrTrendGaps`, `rrTrendSlots` in `src/app/pages/RR.jsx`)

- A gap is one or more loaded matches without a payout between two that have
  one. Nothing is drawn before the first or after the last saved payout.
  Placements (payout 0, or unranked) are not missing games.
- The change across it is the next match's reported starting rank minus the rank
  after the previous one. Without a reported start (common before 6 October
  2026) no change is shown. It covers everything in between, dodges included.
- Each missing match takes one place on the axis, up to a fifth of the points
  shown (at least 4), so a long gap cannot squeeze the rest of the line.
- The solid line and its fill stop; a dashed grey line crosses to the reported
  start, or to the next match when there is none. The label shortens or drops
  out when the gap is narrow; the tooltip and the focus label always have it.
- A duo run ends at a gap.

A rank change with no known match behind it (decay, or a game missing from the
match list too) is not marked.

Tests: `tests/rr-trend-chart.test.mjs`.
