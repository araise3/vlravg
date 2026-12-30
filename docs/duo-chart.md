# Duos: the teammate wheel

30 Dec 2026, on request. The first card on the Duos page (`DuoChart` in
`src/app/pages/DuoChart.jsx`, numbers and geometry in `src/engine/duo-chart.mjs`).

A pie of who you queue with, and around it every single match: a tick outward for
a win, inward and fainter for a loss, short and grey across the line for a draw.
Within a slice the ticks run clockwise from the oldest match to the newest, so
streaks and how it goes with someone lately are visible.

The idea of a pie came from the Duos chart in the user's Ascend. A first version
also copied its win-rate bars and solo line; the user wanted the pie only and the
rest to be the site's own, so those are gone. Win rates are in the tables below.

- **Data**: the engine's `allTeammates` (with `results`, the time and result of each
  match together) and `partySizeData`: the same matches as the tables below,
  including the placement switch. No requests.
- **Slices**: up to 6 teammates with at least 2 matches and 5% of the total. The
  rest is one grey slice, "4 others". Nobody with 2 matches: no card.
- **Several teammates in one match**: it counts for each of them, so the slices add
  up to more than the matches played. The middle shows the real number of
  matches with a party, out of all, and the card says so when the two differ.
- **Reading it**: pointing at or tapping a slice, its ticks or its name lifts that
  teammate out and puts the record (wins–losses, then draws), matches and total RR
  in the middle. The arrow keys do the same. The group's label gives screen
  readers every number.
- **Names** stand around the wheel; under 800 px of card width they go below it.
- **Colours**: `--duo-1` … `--duo-6`, checked with the dataviz palette validator on
  `--card`: lightness, chroma, neighbours for colour-blind (worst 10.1) and normal
  vision (worst 21.1), contrast.

Ticks get thinner with more matches. Around 1,000 matches in one act they touch,
and the edge reads as a texture rather than single matches.

Checked in the browser with `?fixture=duos` (72 matches, regular and one-off
teammates), `crowd300` and `worst` at 1280 px and `duos` at 375 px. Not checked: a
real account or a real phone. Tests: `tests/duo-chart.test.mjs`.
