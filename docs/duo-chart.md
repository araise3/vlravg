# Duos: matches by teammate

30 Dec 2026, on request. The first card on the Duos page (`DuoChart` in
`src/app/pages/DuoChart.jsx`, numbers and geometry in `src/engine/duo-chart.mjs`).

A donut of who you queue with, and beside it a row per teammate: name, matches and
every single match as a mark, oldest to newest. A win stands up in the teammate's
colour, a loss hangs down in grey, a draw is a dot on the line. Streaks and how it
goes with someone lately are visible.

The idea of a pie came from the Duos chart in the user's Ascend. A first version
also copied its win-rate bars and solo line; the user wanted the pie only and the
rest to be the site's own. The second put the matches as ticks around the pie, with
names on leader lines; the user found it bad-looking (30 Dec 2026): around a circle
the ticks were noise and could not be compared. Win rates are in the tables below.

- **Data**: the engine's `allTeammates` (with `results`, the time and result of each
  match together) and `partySizeData`: the same matches as the tables below,
  including the placement switch. No requests.
- **Slices**: up to 6 teammates with at least 2 matches and 3% of the total. The
  rest is one grey slice, "4 others". It was 5% at first, which left much of the
  donut grey. Nobody with 2 matches: no card.
- **Several teammates in one match**: it counts for each of them, so the slices add
  up to more than the matches played. The middle shows the real number of
  matches with a party, out of all, and the card says so when the two differ.
- **Strips** share one scale, so a longer strip means more matches. Marks stand 4 to
  11 px apart; a teammate with more matches than fit shows the newest ones, and the
  heading says so ("Last 90 matches").
- **Reading it**: pointing at or tapping a slice or a row dims the others and puts the
  record (wins–losses, then draws), matches and total RR in the middle. The arrow
  keys do the same. The group's label gives screen readers every number.
- **Under 680 px** of card width the rows go below the donut, each strip under its name.
- **Colours**: `--duo-1` … `--duo-6`, vivid on request (30 Dec 2026; a softer set came
  before), checked with the dataviz palette validator on `--card`: lightness, chroma,
  neighbours for red-green colour-blind (worst 17.1) and normal vision (worst 18.3),
  contrast, and slot 6 beside slot 1. Teal and green are close for the rare blue-yellow
  colour blindness (4.5); the names and the gap tell them apart.

Checked in the browser with `?fixture=duos` (72 matches), `duos312`, `duos900` and
`worst` at 1280 px, `duos312` at 768 and 375 px. Not checked: a real account or a real
phone. Tests: `tests/duo-chart.test.mjs`.
