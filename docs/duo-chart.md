# Duos: matches by teammate

30 Dec 2026, on request. The first card on the Duos page (`DuoChart` in
`src/app/pages/DuoChart.jsx`, numbers and geometry in `src/engine/duo-chart.mjs`).

A donut of who you queue with, and beside it a table: teammate, matches, a bar split
into wins (full colour), losses (the same colour, faint) and draws (grey), the record
and the win rate.

The idea of a pie came from the Duos chart in the user's Ascend. The user turned down
three versions of what stands with it (all 30 Dec 2026): Ascend's win-rate bars and
solo line; every match as a tick around the pie, with names on leader lines; and
every match as a mark in a strip per teammate. So single
matches are not drawn here.

- **Data**: the engine's `allTeammates` and `partySizeData`: the same matches as the tables below,
  including the placement switch. No requests.
- **Slices**: up to 6 teammates with at least 2 matches and 3% of the total. The
  rest is one grey slice, "4 others". It was 5% at first, which left much of the
  donut grey. Nobody with 2 matches: no card.
- **Several teammates in one match**: it counts for each of them, so the slices add
  up to more than the matches played. The middle shows the real number of
  matches with a party, out of all, and the card says so when the two differ.
- **Bars** share one scale: the teammate (or the others) with the most matches fills
  the width. Win rate is wins / (wins + losses), coloured as in the tables below.
- **Reading it**: pointing at or tapping a slice or a row dims the others and puts the
  record (wins–losses, then draws), matches and total RR in the middle. The arrow
  keys do the same. The group's label gives screen readers every number.
- **Under 720 px** of card width the table goes below the donut, each bar under its row.
- **Colours**: `--duo-1` … `--duo-6`, vivid on request (30 Dec 2026; a softer set came
  before), checked with the dataviz palette validator on `--card`: lightness, chroma,
  neighbours for red-green colour-blind (worst 17.1) and normal vision (worst 18.3),
  contrast, and slot 6 beside slot 1. Teal and green are close for the rare blue-yellow
  colour blindness (4.5); the names and the gap tell them apart.

Checked in the browser with `?fixture=duos312` and `worst` at 1280, 768 and 375 px.
Not checked: a real account or a real phone. Tests: `tests/duo-chart.test.mjs`.
