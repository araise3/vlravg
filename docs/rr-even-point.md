# RR payout even point

The RR page's "Estimated RR payout by starting rank" chart can draw one dashed vertical line,
labelled **Even at N RR**, where a player's wins and losses paid the same RR for a sustained
stretch of games. Where there are several such stretches, only the one with the most games is
drawn (user decision, 30 Dec 2026); without one there is no line. The line's accessible label
gives its stretch: how many games in a row, the average win and loss, the dates and the starting
ranks it covered.

Definition (user decision, 22 Nov 2026): the even point is when a player's RR gained and RR lost
are equal for a sustained period of time.

## Why it matters

Riot pays more for a win than it takes for a loss while a player's hidden MMR sits above their
displayed rank, and the reverse once the rank is above it. Wins and losses paying the same game
after game therefore usually means the rank has met hidden MMR. That is an inference from this
behaviour; the chart says "usually" and reports no MMR value. The corpus neither confirms nor
refutes it: from Ascendant up, players won 51–53% of their next 20 games whatever the payout gap
of the 20 before.

## Method (`rrPayoutEvenPoint` in `src/engine/core.mjs`, 28 Dec 2026)

- Rows: the chart's own eligible matches (`rrMovementRows`: RR present, tier 3+, not a placement,
  not a five-stack, win or loss), in the selected act, in play order. Party-penalized games are
  left out because their payout is scaled down. Rank Shield losses stay in: their `last_change`
  is the normal payout.
- Each payout is evened out to a 4-round margin (`rrMarginAdjusted`), as the chart's curves are,
  and its performance bonus to the player's average bonus for that outcome.
- **The gap, game by game** (`rrPayoutGap`). A local-level model (Kalman filter and smoother)
  follows the gap between win and loss payout. Each game is one reading of it: how far the payout
  lies above (win) or below (loss) the player's payout level, doubled. The model learns from the
  player's own games how noisy their payouts are and how fast the gap drifts (the likeliest of
  eight drift rates, with a mild preference for the usual one). So steady payouts are followed
  closely, and erratic ones are averaged over more games. Unusual payouts lose weight (Student t,
  5 degrees of freedom).
- **Stretches.** Consecutive games with an estimated gap within 2.5 RR form a stretch. It is
  trimmed, one game at a time from the side that is further apart, until the average gap of each
  half is within 1.5 RR. It counts if at least 20 games are left and the gap is within 2 RR with
  at least 60% probability on average.
- The line is at the median starting RR of its games. The chart is by rank, not by
  time, so all the act's games starting within 50 RR of the line must pay within 2.5 RR of each
  other on average too. If they do not, the line moves to the nearest starting RR in the stretch's
  middle half where they do; a stretch without one is left out. Of the stretches left, the one
  with the most games gets the line, the later one if two are equally long.

A crossing of the two drawn curves is not an even point by itself. Each curve point holds at most
5 games, so the curves often cross by chance: among acts of 40+ games with known scores they cross
twice or more in 14–35% (Platinum up) and 59% (Iron–Gold), and a crossing came back within 15 RR
in the other half of the act's games in 24–40% of cases, against 15–35% for a random starting rank.

## Evidence

Export of the whole corpus on 28 Dec 2026 (read-only; 2,619,972 payouts, 24,618 players;
`.local/rr-corpus/snapshots/2026-12-28-compact`, local only). 22,197 player-acts have 20+ clean
games. Settings were chosen on one half of the players; the figures are from the other half.
Each act of 80+ clean games is split into random halves; the lines come from one half and the gap
between win and loss payout is measured in the other (sampling error removed).
The "now" figures are the output of `scripts/rr-even-point-holdout.mjs` on the export, run again on
30 Dec 2026 with the single line; "before" is
the previous rule on the same acts with another shuffle.

| | Acts | With a line, before → now | Same line in the other half (50 RR) | True gap in lines, RR | True gap outside, RR |
| --- | --- | --- | --- | --- | --- |
| Iron–Gold | 522 | 34% → 43% | 30% → 47% | 2.11 → 1.70 | 4.16 → 4.73 |
| Platinum–Diamond | 649 | 67% → 64% | 62% → 77% | 1.20 → 0.91 | 4.37 → 4.59 |
| Ascendant | 1,811 | 62% → 57% | 78% → 85% | 1.10 → 0.95 | 4.10 → 4.25 |
| Immortal | 2,376 | 56% → 51% | 73% → 82% | 1.05 → 0.89 | 4.27 → 4.42 |
| Radiant | 260 | 63% → 58% | 74% → 78% | 0.86 → 0.72 | 6.72 → 7.18 |

- The gap curve is also closer to held-out single payouts than a 16-game window in every group.
- Among whole acts of 40+ games, 45% (Iron–Gold) to 67% (Radiant) get a line; 3–6% have two or
  more stretches, of which one is drawn.
- The drawn curves are more than 3 RR apart at the line less often than before: 23% against 29%
  (Iron–Gold), 2–6% against 5–10% (Platinum up). Measured on 28 Dec with every stretch drawn.
- `last_change` includes the performance bonus: in 97.6% of 53,130 bonus games that stayed in
  their rank, RR moved by exactly `last_change`. Bonuses are much of the payout noise below
  Platinum.

## Cases

- **Reference player** (`tests/fixtures/rr-even-point-player.json`, one anonymous EU player, act
  e11a6): a 34-game stretch from 588 to 774 RR, wins +18.9 and losses −18.7 on average, line at
  670 RR. The previous rule found the same stretch.
- **Apart player** (`tests/fixtures/rr-even-point-apart.json`, one anonymous Radiant player, Nov
  2026): wins fell from about +32 to +21 and losses rose from −8 to about −18 over the act, but
  they stayed apart. No line.
- Synthetic play is in `tests/rr-movement.test.mjs`.

## Previous methods

- 17–22 Nov 2026: the crossing of two straight lines fitted over the act. Replaced because it
  extrapolated: a player whose payouts converge and then flatten still got a crossing.
- 22 Nov – 28 Dec 2026: windows of 16 consecutive games whose average win and loss were within
  1.5 RR, joined into stretches; only the longest was drawn. Replaced because a fixed window
  ignores how noisy a player's payouts are.
- 28–30 Dec 2026, never live: today's method with a line for every stretch. A second stretch was
  about as even as the first (true gap 1.0–1.5 against 0.8–1.1 RR, Platinum up), but only one line
  is wanted.

## Limits

- The curves need not meet at the line: they average the games nearest each rank from the whole
  act, the line one stretch in play order. On the owner's act of 30 Dec 2026 the line stands for
  118 games, wins +17.8 and losses −18.5, while the curves are 2.1 RR apart there.
- Only 13.5% of the corpus' payouts have a saved score, so most of the evidence is without the
  round-margin correction that the site has. In the 525 test acts with scores
  (measured before the check of the rank was added), lines were more
  repeatable than before except in Ascendant (75% against 79%), but the gap inside them was
  slightly larger in four of the five groups (by 0.03–0.28 RR; Immortal 0.11 RR smaller). With 59–158
  acts per group, that is too few to settle.
- Iron–Gold stays the least certain: a line there comes back in about half of the cases.
- A stretch spans many ranks (typically over 100 RR); the line marks its middle.
- A player who is even from the first game to the last gets one line in the middle of everything
  they played; that is the definition, not a fault.
