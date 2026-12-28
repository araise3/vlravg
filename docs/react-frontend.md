# React + shadcn/ui frontend

Date: 2026-11-14. Replaces the single-file vanilla `index.html` frontend.

## What changed

The site is now a React 19 single-page app built with Vite 8, styled with
Tailwind CSS v4 and shadcn/ui (new-york style, zinc theme, JSX components).
The Cloudflare Pages Function, D1 schema, workflows and research scripts are
unchanged.

| Piece | Where |
| --- | --- |
| App shell | `index.html` (Vite entry, `#root`) |
| Engine: data loading, processing, statistics, UI state | `src/engine/core.mjs` |
| Rank badge data URIs | `src/engine/rank-icons.mjs` |
| Pages and charts | `src/app/` (`App.jsx`, `SearchHeader.jsx`, `MobileShell.jsx`, `pages/*.jsx`, `shared.jsx`) |
| shadcn components | `src/components/ui/` (`components.json`) |
| Theme | `src/index.css` |
| Dev fixtures | `src/dev/fixtures.mjs` (`?fixture=…`, dev builds only) |
| Backup of the old frontend | `legacy/index.html`, served at `/legacy/`; git tag `legacy-vanilla-frontend` |

## Architecture

The pre-React inline script was split in two.

1. **Engine (`src/engine/core.mjs`).** Everything that is not DOM code moved
   over largely verbatim: the HenrikDev client (`apiGet`, the request pool, 429
   handling), `loadAll`, `processMatch`, clutch detection with its empirical
   timing constants, KAST/ADR, RR history ingestion, act metadata, encounters,
   wintrade signals, the RR estimates, the replay upload pipeline and name
   history. The functions that wrote DOM (`render*`, `updateDetailPages`, the
   hidden `<select>`-backed act dropdown, the pro library list) now update
   module state and call `emit()`. `renderStats()`/`renderServers()`/
   `renderRankByRankCard()` keep their names but compute data only.
2. **React (`src/app`).** `useEngine()` subscribes with
   `useSyncExternalStore`. Each page derives its view from the snapshot and
   calls engine actions (`runAnalysis`, `selectSeasonOption`,
   `setServerPartySize`, …). All pages stay mounted and hidden when inactive,
   as before, so open match cards and table sorts survive navigation. Since
   23 Nov 2026 each hidden page sits in a hidden `<Activity>` (`PageSlot` in
   `App.jsx`): it keeps its state and DOM, but React renders its updates only
   when the main thread is idle, and its effects pause until it is shown.
   Re-rendering all nine pages on every engine update had blocked the main
   thread for seconds during a search ([cached-load-speed.md](cached-load-speed.md)).

shadcn components used: Card, Table (with a sortable wrapper that keeps each
table's sort across reloads, as `initTableSorting` did), Tabs (page
navigation and the party size, RR range and duo stat side filters), Switch (count placements), Popover + Command
(act picker, keyboard navigable; the pro library used it until 16 Dec 2026), Collapsible (match
cards), Badge, Button, Input, Progress, Alert, Tooltip (explanations, via
`Hint`), ToggleGroup (RR zoom chips), NativeSelect (phone table sort), Empty,
Item + Avatar (phone lists, replay rows), ScrollArea (duo partners),
Separator and Skeleton. The 20 Nov 2026 pass that moved the remaining
hand-built controls onto these is in [shadcn-components.md](shadcn-components.md).

The ping map (`assets/ping-map/`) is still the standalone D3 script. The
Servers page renders its exact markup and loads the scripts on first visit. The
script also runs the EU/NA switch and loads the US and Canada shapes when NA is
picked. Places are picked on the map only: measured cities have dots, and
countries, states and provinces are clickable.

## Behaviour kept on purpose

- Every number, label, tooltip text and empty-state message is computed by the
  same code as before or ported line for line (clutch outcome definitions,
  win rate = wins / (wins + losses), RR eligibility, Rank Shield shield, quiet
  MVP accolade, lobby rank needs `MIN_RATED`, Immortal+ continuous RR axis).
- URL routes, page titles, the `/lobby-rank` → `/lobbyrank` normalization,
  in-app navigation that keeps the player and act in the URL, Ctrl/⌘+K focus.
- Player links in tables and rosters are full page loads, as before.

## Old look restored (17 Nov 2026)

A side-by-side review of every page against `legacy/index.html` on the same
account found the zinc restyle read worse, almost entirely through styling.
These components now use the legacy values again, as unlayered rules at the
end of `src/index.css` (they outrank Tailwind's utility layer):

- Content column 912 px (`max-w-[960px]` with 24 px gutters), `#141416` cards
  with a solid `#2a2a2e` border and no shadow (`--card`, `--border`).
- Page navigation is the stock shadcn `Tabs` (`src/components/ui/tabs.jsx`),
  each trigger a real link; the list wraps onto more rows on phones so all 8
  pages stay visible at 375 px. One deviation from stock: the active
  background is a single `data-slot="tabs-indicator"` element in `TabsList`
  that measures the active trigger and slides to it (200 ms ease-out,
  off under `prefers-reduced-motion`; it also follows wrapped rows). Lists on
  hidden pages keep their last position and snap, without animating, on first
  show and when their page is shown again (`nextIndicatorBox`). The
  filters (party size, RR range, duo stat side) use the same Tabs. Since
  17 Dec 2026 (on request: on its own the bar looked like it was floating)
  the desktop pill bar is the search card's bottom row: `SearchHeader`
  takes it as `nav` once a page can show. It spans the card's full width,
  from the search field's left edge to the act picker's right edge, with
  equal-width pills; below 900px the eight pills form an even 4 by 2 grid.
  The loading bar runs along the card's bottom edge (`HeaderProgress`,
  absolute, 2px). Since 28 Dec 2026 (on request) a status line slides open
  under the tabs while matches load, with the current step on the left and the
  matches so far on the right (`HeaderStatus`); it closes again when they are
  in and screen readers get every status. Loading never moves the tabs;
  a live load checked this from the first page to the last. An underline
  style, bare pills without the bar's field and a short status at the right
  end of the row were tried the same day and rejected. A notice left after
  loading (for example that the match scan stopped early) is no longer
  shown on desktop.
  Phones keep their bottom tab bar.
- Tables (`SortableTable` and Name History get `.rank-table`): uppercase
  header strip, column lines, tinted best-value cell (`.table-best`), sticky
  first column. The sort arrow appears on hover and stays on the sorted
  column with the blue underline.
  Since 20 Nov 2026 `SortableTable` runs on TanStack Table v9
  (`src/app/data-table.jsx`, re-exported from `shared.jsx`; callers kept the
  same `columns`/`rows`/`values`/`maxima`/`pageSize` props). TanStack owns the
  state: one-column sorting (data columns high-to-low first, the row header
  A-to-Z; missing values last in both directions; ties keep the given order),
  paging (page reset only on a sort or search change) and a search over the
  row header for tables long enough to page. Sort is remembered per table for
  the session. On request the desktop table then took shadcn's default
  data-table look instead of `.rank-table`: a bordered rounded frame inside
  the card's content padding, ghost sort buttons with the arrow after the
  label, number columns right-aligned, shadcn `Input` search and outline
  Previous/Next with "Page N of M". The best value per column keeps only its
  tooltip. A "Columns" visibility menu was added and then removed on request.
  Refined the same day: a muted header row with small muted labels whose
  sort arrow appears on hover and stays on the sorted column (labels of
  right-aligned columns put the arrow first); 44px rows with 12px cell
  padding; the best value per column in semibold, but only where rows differ
  (an all-tie column has no best); a search with no match shows a row inside
  the frame; Previous/Next carry chevrons. A table that is a section's only
  content (party size, lobby rank, servers, RR by rank) uses `TableSection`:
  on desktop its frame is the card (12px radius, no card around it), on
  phones the row list sits in a card. Tables inside a titled card
  (Encounters, Wintrading) keep an inset 8px-radius frame.
  Name History's desktop table moved onto the same data table (standalone,
  newest first until a column is sorted, every column left-aligned since they
  are text and dates); phones keep the timeline list. With that, nothing used
  `.rank-table` and its CSS was removed.
  The Overview's recent matches (not sortable) takes the same look through
  the shared class constants in `data-table.jsx` (`TABLE_FRAME`,
  `TABLE_HEAD_ROW`, `TABLE_HEAD`, `TABLE_CELL`): an inset frame in its card on
  desktop; on phones it runs full-bleed with 8px inner cells and a 40px map
  thumbnail, since the inset version was 27px too wide at 375px.
  Phones keep the `MobileRowList` cards, full-bleed in the card.
  Opening that Columns menu first shifted the page 7.5px left: Radix's scroll
  lock puts `overflow: hidden` on body, which takes over the viewport and drops
  html's `scrollbar-gutter: stable`, then adds a scrollbar-width margin. Body
  now reserves the gutter too and the margin is removed (`src/index.css`), so
  no Radix menu, select or dialog moves the page.
  Database-style options (20 Nov 2026, first used on Duos): `pageSizes`
  adds a rows-per-page picker to the pager, `tools` puts controls beside the
  search, `searchable` forces the search on, `emptyText` fills the frame when
  an outside filter leaves no rows, and `detail(index)` makes rows expandable
  (a chevron in the row header opens a full-width detail row; on phones a
  toggle under the card).
- Overview: rebuilt as a shadcn dashboard (see "Overview dashboard" below).
- Match History: the "RR by session" card at the top (moved from the RR
  Breakdown on 22 Nov 2026, on request, replacing the matches / win rate /
  MVP summary strip), a day recap above each day, and the match card. The
  day recap (23 Nov 2026, on request) is one quiet line under the day and
  its match count: the record and net RR, then the average lobby, K/D, ACS,
  ADR, KAST and PS as plain value-and-unit pairs ("160 ADR"). The figures
  come from `dayPerformance` in core.mjs, weighted like the act's Stats
  panel (K/D from summed kills and deaths, ACS and ADR per round played,
  KAST over rounds with round data, PS the mean of reported scores), and
  each hint says when a figure covers only some of the day's matches. A
  boxed eight-tile strip was tried first the same day and dropped as too
  heavy. Narrow lists (under 576px, phones) keep the record and RR beside
  the day and spread the rest over a second line with the lobby's short
  name; on 320px phones the last figures wrap rather than overflow. On 17 Dec
  2026 (on request: the line looked "all over the place") each figure became
  a small column like the match card's cells under it: the cell's muted 9.5px
  uppercase label (`DAY_LABEL`, matching `.mc-performance-lbl`) over a 14px
  semibold value. The day is labelled the same way, with the match count over
  the date. A hairline splits the record and RR from the rest, and there are
  still no boxes. Checked at desktop width, 375px and 320px: no overflow, and
  the performance figures fit one line at 320px. The same day (on request)
  the day's K/D turned red below 1.0 and green above (`kdTone`, judged on the
  two decimals shown, so "1.00" stays plain). The recap is inset 8px on both
  sides, so its last figure no longer looks past the cards' rounded border.
  The card
  was redesigned on 22 Nov 2026 (on request, with agent icons) and slimmed
  the same day because it was too tall. Closed, it is one 64px row of
  labelled cells (a small uppercase label over each value) spread over
  fractional grid columns, so they fill the row and line up from card to
  card: a 44px agent tile (agent colour and icon, see
  [clutches-page.md](clutches-page.md) for the agent art) with your starting
  rank as an icon-only badge (name and RR in its hint), the map over your
  place in the match (agent name until 22 Nov 2026; see
  [match-mvp.md](match-mvp.md)) and the placements badge, the result tag with the quiet MVP
  accolade beside it (trophy only below 760px of card width) over the score,
  K/D/A, ACS and PS, server and the RR change. ADR was a fourth figure from
  23 Nov 2026 and left the whole card (closed row, phone line and opened
  tiles) on 24 Nov 2026, both on request; the day recap keeps it. Spacing follows how related
  the cells are: agent and map share one lead cell (12px), capped at 140px
  (tile plus "Fracture" and "Brimstone") so the result follows 16px after it
  instead of after an empty stretch; K/D/A, ACS and PS form one performance
  group; and the remaining groups (performance, server, RR) are
  32px apart on wide cards, whose fixed columns line up from card to card.
  Since 24 Nov 2026 (on request: after ADR left, the stretched columns put
  21px after K/D/A but 39px after ACS) the result track is a fixed 76px
  (the widest score, "26 : 24", is 56px) and the performance track a fixed
  218px plus the gap, with K/D/A, ACS and PS in 94/44/44px columns 18px
  apart; spare width goes to server, lobby and RR. On a 910px card with a
  long server name the visible gaps run 52, 47, 34, 33, 47, 47 and 43px.
  Cards of 880px and less (800px until ADR joined, when the server column
  would have been squeezed to a few letters; 23 Nov 2026, on request: columns may shift and
  move closer instead of cutting or hiding values) drop the server column
  (it is in the opened card) and become a flex row: each cell takes its own
  width, agent, map and result stay together, and the spare width goes to
  the gaps before the performance group and the lobby, which shrink to
  14px (10px, with every other gap tightened, from 660px down). K/D/A, ACS
  and PS keep their 94/44/44px column widths while those gaps have room (the
  assists sat against the ACS value otherwise) and shrink towards their
  values only after; a column is never narrower than its value. The longest
  values together ("Fracture 10th", "20 / 22 / 14", "Ascendant 3",
  "-30+12") fit whole down to the narrowest desktop card (592px); cells line
  up less from card to card there. (A first slim version kept fixed-width cells packed to
  the right; they looked lost in the empty middle and were spread out on
  request.) The map splash is a faded backdrop on the right
  (opacity .2, .3 on hover or open), and the result colours the left edge and
  a faint wash behind the tile. Opened, `MatchInfo` comes first and repeats
  nothing from the closed row (22 Nov 2026, on request: no agent, no RR
  change, no team rounds; the first tile-less version looked empty). It is
  one strip of hairline tiles (`.mc-stats`, seven columns on wide desktop
  cards, eight with the server below 880px, four under 760px and three on
  phones): K/D and ACS, asked for here although the
  closed row has K/D/A and ACS; DDΔ, the damage delta per round
  (`ddDelta`: enemy damage dealt minus enemy damage taken, from the round
  damage events, else the summary's `damage.received`; green above zero, red
  below); HS%, KAST, clutch win rate (`clutchSummaryText`) and the length,
  always as minutes and seconds ("35:07", `matchLengthText`). The tiles show
  values only (23 Nov 2026, on request): the notes that sat under them
  (kills and deaths, total damage, damage taken, KAST rounds, clutches won)
  are in the label hints (`matchInfoTiles`), and the start ("22 Nov, 21:12")
  moved to the closed row: in small muted text over the map, with your
  place right after the map name ("Bind 8th", on request, from a reference
  layout; the place stays plain text, not a boxed badge, centred on the map
  name's line). Phones show the time alone in the first line's
  spare width, hidden when it does not fit. The server tile shows only where the
  closed row hides its server (`.mc-info-server`: phones and cards under
  640px). A tile without data shows a dash. The Rank tile (rank before →
  after with a 100 RR bar) was removed the same day on request. Of the RR
  details only the performance bonus and refunded RR are shown (`rrExtras`,
  23 Nov 2026, on request), as smaller green or red figures right after the
  closed card's RR change: "+16+4". Each has its own hint, and the card
  button's label names them. The bonus is already part of the RR change and
  is never added to it; a refund is applied on top. Before this, all RR
  notes (placement, forgiveness, AFK and party penalties, a replenished
  shield too) were text lines under the strip, then icons at the RR change
  for an hour; both were too much. A Rank Shield that kept your rank turns
  the RR change blue with a shield. An RR change of zero is grey and
  unsigned, "0" rather than a green "+0" (17 Dec 2026, on request); the
  shared `rrSigned` in core.mjs drops the sign from any figure that shows as
  zero, so net RR, the Overview's RR gained and lost and other signed
  figures read "0" too. The RR column's minimum width grew from
  40px to 56px for the figures on wide cards. The
  old "Your RR details" grid (queue id, "No"/0 rows, payout restated, a
  footnote) was removed on 22 Nov 2026 on request as debug output. Then the
  roster, which puts each player's agent icon before their name; each team
  header carries its average rank over the rank column. Ranks in the roster
  are the short name in the rank colour ("Dia 1", full name in the tooltip)
  on every width (icons were tried the same day and reverted on request);
  the stat columns are only as wide as their numbers, and when a long Riot ID
  still does not fit, its #tag shrinks before the name, and the link's
  tooltip has the full ID. Each team header's rule has 4px below it (24 Nov
  2026): your highlighted row, when it led the list, sat flush on the 1px
  rule and hid it. The 210px map-art panel the redesign
  replaced is gone (`mc-map-panel` and friends).
- Clutches (22 Nov 2026): see [clutches-page.md](clutches-page.md).
- Name History marks the current Riot ID in blue text.

Kept from the rewrite: the larger team and enemy rank chart, keyboard
pickers, and every toggle.

## Overview dashboard (17 Nov 2026)

`src/app/pages/Overview.jsx` follows shadcn's dashboard blocks, top to bottom:

- Lobby rank beside top teammates (`KpiCards`). Both cards share one header
  shape: an h2 title and an outline link to the full page (Lobby Rank,
  Duos). The lobby rank card (`LobbyRankCard`, the site's namesake,
  redesigned 20 Nov 2026) sets `--lobby-rank` to the average's rank colour
  (`rColor`), tints the card from the top-left with it and draws a hairline
  accent along its top edge. Its hero is the 64px rank badge over a soft
  blurred glow, the division in rank colour (its bar went on 28 Dec
  2026; RR only from exact ranks, see "No RR on lobby averages"), and the rated-lobby
  count (a hint explains the 7-rated-player rule). A shadcn `Separator` then
  splits off two uppercase-labelled sections. "Lobby spread" (`lobbySpread`;
  no rank range beside the heading since 22 Nov 2026, on request) appears when the lobbies cover more than one division: one slim rounded bar
  per division from the lowest to the highest, empty divisions as stubs, each
  in its own division's rank colour with only the average's division solid
  (one shared hue was tried and dropped on 20 Nov 2026: an Immortal average
  painted its Ascendant bars red); labels under
  every bar up to eight, else the ends and the average. "By party size" is a
  shadcn table in the shared data-table look (as Top teammates): one row per
  size played with party icon and label, lobby rank (icon and label) and
  lobby count; the row's title has the full summary. There is no RR column
  (removed on request): the RR into an averaged division is interpolated
  and added nothing per party size. A container query on the table frame
  (`@container`, 19rem) handles the narrow two-column card on tablets
  (640–~800px): the Lobbies column hides, the count goes under the party
  label, and the rank shows its short label. Phones fit all three columns. No badges. The `demo`
  fixture spreads lobbies from Platinum 2 to Ascendant 1 and mixes solo, duo
  and trio queues so the card has something to show. Top teammates took the slot of the former
  "Net RR (last 20)" card on request (17 Nov 2026): up to four party
  teammates as table rows (name, matches together, win rate, your net RR
  with them), with a link to Duos. A solo player gets a dashed empty note
  so the row keeps both cards. From 20 Nov 2026 the list fills the height
  the lobby rank card sets (from sm up): the table sits out of flow in a
  flex-1 box, and `useRowsThatFit` measures how many whole rows fit (at least
  `TEAMMATES_MIN_ROWS`, 4) whenever the box resizes. Phones stack the cards
  and keep four.
- Act stats: the eight act figures (K/D, ACS, PS, ADR, KAST, playtime,
  matches, win rate) as one 4×2 hairline grid, 2×4 on phones. The match
  count lost its W/L/D split on 24 Nov 2026, on request.
- Clutch stats: 1v1–1v5 win rate with a `Progress` bar and counts (five
  columns at every width), the attempted share as a badge, and the
  won/lost/saved split as one segmented bar. The tiles have the pre-React
  colours again (`CLUTCH_COLORS`: 1v1 green `#22c55e`, teal, blue, indigo,
  1v5 purple `#a855f7`, white text); a tile with no situations stays neutral.
  Like the cards above, it links to its full page (Clutches, beside the
  attempted badge); the Clutches page shows the same card at the top without
  the link (22 Nov 2026). On phones the attempted share moves from the badge
  into the description line, so the title stays on one line beside the link.
- RR trend, last 20 matches (`RecentRRCard`), replacing the full trend chart
  on request (17 Nov 2026). Since 28 Dec 2026 it uses the shared `ChartCard`
  header, teal `TrendGradient` and two-line tooltip. The SVG needs
  `.lobby-chart` for the win, loss and draw fills on both dots and cursor.
  The scale shows cumulative RR from zero. Below it are avg gain, avg loss, RR gained and RR
  lost. Net and the gained/lost totals sum every recorded RR change in the
  window; the averages use RR-eligible matches only (no placements or
  5-stacks), as the footnote says. No range tabs; the RR page keeps the
  rank-axis chart and the longer ranges.
- Card actions link to the full pages. The Recent matches table (latest 8
  with map art) was removed on 23 Nov 2026, on request; the Matches page
  lists every match.

`RankIcon` keeps each icon's aspect ratio (`object-contain`; the embedded
Immortal 3 icon is 40×37) and switches to the 256px PNG from 32px up.

Average lobby ranks in tables (22 Nov 2026, on request) show the rank icon
followed by the rank name in its rank colour (the icon was removed earlier
the same day, then asked back), through one shared
`LobbyRankText` in `src/app/shared.jsx` (`rColor`, the engine's `RANK_COLORS`,
the same palette as the `--rank` accent). It covers `LobbyValue` (the Party
size, Teammates and Servers tables), the Performance by lobby rank table and
the Overview lobby card's party table. Rank icons outside tables (the lobby
card hero, the header, match cards, charts) are unchanged.

Stat tables share one column order (22 Nov 2026, on request): name, Matches,
Avg Lobby, K/D, ACS, PS, Win rate, Total RR. The Duos party-size and
teammates tables and the Servers table also share fixed column widths
(`STAT_TABLE_WIDTHS` in `src/app/shared.jsx`, passed as `SortableTable`'s
`widths`), so they look the same from page to page and line up where they
stack. Servers gained Total RR: your net recorded RR change on that server
(every match with a recorded change, like the party-size table; the
coverage count is in the cell's tooltip).

Removed: the "Most-played lobbies" preview, the scrolling recent-match list,
the "Net RR (last 20)" KPI card and the full RR trend chart (both folded
into the last-20 RR card).

## Charts (17 Nov 2026)

All hand-built charts follow one system, checked against the dataviz method:

- **Colours** (`--series-1`, `--chart-win/loss/draw/save` in `src/index.css`):
  validated on the `#141416` card surface in dark mode. Win `#1baf7a`, loss
  `#e34948` and draw `#c98500` pass every gate; the win/loss deutan distance
  (6.9) sits in the floor band, so each chart also shows outcome by position
  or a label. Blue `#3987e5` carries single series and "your team" (blue/red
  passes outright). Text keeps the brighter `--win`/`--loss` tokens.
- **Marks**: 2px lines, a ~10% area wash, markers with a 2px surface ring,
  hairline solid grid, bars capped at 24px with a 4px rounded top and square
  baseline, direct labels only where they say something (curve ends, peaks,
  the latest RR), with a surface halo where they cross a line.
- **Frames and cards**: every plot sits in a `ChartFrame` (an inset `#0f0f11`
  panel with a hairline border) inside its card. Chart cards follow one order:
  header (title, one-line description, range control on the right) (20 Nov 2026: a `CardAction` link, badge or figure is centred on the title row; `CardAction` no longer spans the description row), key
  figures, the framed chart, then notes in small muted text. The RR page
  splits its key figures off (20 Nov 2026, on request): an "RR summary" card
  at the top holds five tiles in the Act stats grid look (`RRSummary`): Net RR (with the
  match count it sums), RR / Win and RR / Loss (with the eligible win and
  loss counts), W–L–D (draws always shown, in the draw yellow `text-draw`, even at zero; with a win/loss/draw split bar) and win rate (with a
  shadcn `Progress` bar), then the performance bonus note. Phones put Net RR
  across the full width above two rows of two. `StatStrip` and its
  `.stat-strip` CSS are gone. Since 21 Nov 2026 the summary, "RR trend" and
  "RR by session" cards each have their own match range: a small menu in the
  card header (`RRRangeSelect`: all time with the match count, Last 50 above
  50 matches, Last 30, Last 20). The ranges are kept per card in the engine
  (`rrRanges`, `setRRRange(card, value)`, `rrScopedMatches`), so changing one
  never rescopes another. Until then the summary's range tabs drove the trend
  and session charts too, which was not wanted.
- **Hover/focus**: one shared `ChartTooltip` (value first). RR trend uses a
  crosshair that snaps to the nearest match. Since 24 Nov 2026 (on request)
  its tooltip is two short lines, the RR change with map and score, then the
  rank after ("Rad 666 RR"); result, duo, date and match number stay in the
  point's aria-label. It trails the pointer: moving right it sits left of the
  point, moving left on the right, unless that side lacks room
  (`chartTooltipPlacement`, measured on the tooltip's own width). The
  Overview's RR line (`RecentRRCard`) got the same tooltip and placement the
  same day; its rank line shows only when the match recorded the rank after.
  Since 25 Dec 2026 (on request, after Spell UI's chart) that card's
  crosshair, dot and tooltip glide between matches in 200 ms (`.chart-glide`,
  `ChartTooltip`'s `glide`) instead of jumping; they appear in place on
  entering the chart and jump as before under reduced motion.
  So did RR by session (`RRSessionChart`): the net with games and record
  ("+30  5 games, 4–1"), then the rank after; the date and times stay in the
  bar's aria-label.
  Keyboard focus and the other charts keep the old placement (right,
  flipping left near the right edge). The payout chart has no hover
  readout (removed on request); its curve points keep their aria-labels. The
  score-margin chart had none either from then until 28 Dec 2026; lobby
  dot-plot rows show their own tooltip. All keep their aria-labels.
- **RR trend and Estimated RR payout** have the look of the lobby rank charts
  since 28 Dec 2026 (on request); where the older notes below differ, this
  holds. The shared parts (card, segment buttons, line switches, two-line
  tooltip) are in `src/app/ChartCard.jsx`, the styles under `.lobby-chart`.
  RR trend: a teal area, one scale on the left naming rank and RR on every
  line (no rank column, right RR scale or dashed thresholds), and 20 / 30 / 50
  / All as segment buttons (`RRRangeSegments`). Payout: RR over the plot, rank
  icons below it, Win and Loss switches with their averages in place of the
  legend and end labels, and a tooltip on dots and curves again. Zooming to one
  rank (buttons, double click) is gone since the wheel and the strip zoom. The lobby charts and
  these two share the zoom strip and the wheel zoom (`useWheelZoom`): it zooms
  around the pointer, and scrolling down over a chart that shows everything
  scrolls the page. Switching something moves or fades the marks once
  (`.morph`, `useJustChanged`), not while zooming and not under reduced motion.
- **Per chart**: RR trend (reworked 17 Nov 2026) labels rank bands with icon
  and name on the left, washing every other band so each rank reads as a
  range. Since 21 Nov 2026 (on request, after MIBR zekken#1515's Immortal 1 to
  Radiant 948 RR climb looked lopsided), a chart that reaches Immortal+ drops
  that column. Its rank thresholds are unlabelled dashed lines. Threshold
  labels (icon and name) and ringed rank-up icons on the line were tried
  with it and removed on request on 22 Nov 2026. Charts below Immortal are
  unchanged. Immortal 2/3 and Radiant floors sit between the highest game recorded
  below that tier and the lowest recorded at or above it (no fixed Radiant
  line; tiers never recorded get no band). Immortal+ adds a dashed leaderboard
  RR scale on the right. Dates are evenly spaced, one per day at most; the end
  has no dot (removed on request, 22 Nov 2026), and its label takes the first spot (above, left, below) the line does not cross, and
  a "Peak" label marks a higher earlier point. Result dots show whenever
  matches are at least 8px apart, the hover point takes its result colour, and
  the area uses the gradient wash of the overview line. A range with no
  performance bonus says so instead of "+0 RR across 0 games". The dev
  fixture `?fixture=climb` reproduces a 106-game Immortal 1 to Radiant climb;
  since 20 Nov 2026 its payouts drift (gains about +26 to +16, losses about
  −12 to −20, oldest to newest, with jitter) so payout charts have a trend to
  show. "RR by session" (`RRSessionCard`, 21 Nov 2026) followed the RR trend
  card, replacing "RR payout over time" (20 Nov 2026); since 22 Nov 2026 it
  sits at the top of Match History instead. See
  [rr-sessions.md](rr-sessions.md).
  The payout chart gets
  Win/Loss end labels, an "Even at N RR" label and a "RR per game" axis; the
  score-margin chart shows the count on top of every bar again (exact
  scorelines are in each bar's aria-label); "RR by result" is a diverging bar
  chart instead of a table (`RRResultChart`): one row per exact scoreline,
  closest margin first, average RR per loss growing left in red and per win
  right in green on one shared scale, value and game count at each bar end,
  "OT" on overtime scorelines and a dashed rule between margins; the overview
  clutch outcome split is a thin segmented bar with gaps. (The clutch tiles
  briefly went neutral; their old colours were restored on request.)
  On 15 Dec 2026 "RR by result" became a dumbbell chart: with bars starting at
  0, every bar was 17 to 24 RR long and the rows looked alike. Each scoreline
  now has a red dot (RR lost per loss) and a green dot (RR gained per win) on
  one zoomed RR axis (`rrResultAxis`: steps of 1, 2, 2.5, 5 or 10, at most
  five intervals), joined by a line. Dot area grows with the game count
  (`rrResultDotSize`, smaller on phones), and dots under 3 games are faded.
  Values and counts sit in fixed Loss/Win columns (counts hidden on phones).
  Scorelines whose winner has fewer than 13 rounds are tagged "early" and listed
  last (`buildRRScoreRows` `early`): those games ended early, a surrender or a
  remake, which HenrikDev does not tell apart.
  Since 28 Dec 2026 (on request) "RR by result" is gone. The average RR of each
  score margin stands below its bar in "Score-margin distribution"
  (`rrByMargin`), faded under 3 games; games that ended early have none. That
  chart has the bars and tooltip of the average lobby rank. It has no
  description, no RR averages of the act (the table above has them) and no count
  axis, because every bar carries its count. The tooltip is back, with the exact
  scorelines and their RR; phones leave out the RR row and show it on a tap.

## Intentional differences

- shadcn components replace the hand-written widgets; the pieces listed above
  take the legacy look. The rank-coloured accent
  is still driven by the player's current rank (`--rank`). The search area
  (`SearchHeader.jsx`) is built from shadcn parts (17 Nov 2026): an
  `InputGroup` (search icon, input, Ctrl/⌘ K `Kbd` hint, submit
  `InputGroupButton`) beside the act picker, an outline `Button` opening
  `Popover` + `Command`. The pro library popover that sat beside it was
  removed on 16 Dec 2026 (on request); pros are found by typing their name,
  and the input widens into its space. The act picker stays its own control. The landing page
  keeps the centered intro above it; once a player loads it sits in a `Card`
  with a `Spinner` + `Progress` status line. The account's current rank,
  region and the Tracker.gg link slide into the right end of the input
  (one recessed chip since 17 Dec 2026, see "Account info in the search bar"; before
  that, three separate pills: `PILL`, bordered, `rounded-md` like the other
  controls; 32px tall with 14px text, an 18px rank icon and a 14px Tracker.gg
  logo since 16 Dec 2026, on request. They were 24px/12px; a 28px/13px size
  was tried on 24 Nov 2026 and reverted; its dark-mode border match stayed),
  replacing the shortcut hint: 16px from the right with a fade,
  90ms apart, off under reduced motion. When the typed name no longer fits
  beside them, the Tracker.gg pill shrinks to its square logo and the link
  icon (`useCompactTracker`: the input's text is measured in its own font
  against the input's inner width; it widens again only once the name would
  fit beside the full wordmark, so it does not flicker at the edge). Phones replace this card with the app
  bar described in [mobile-layout.md](mobile-layout.md); the phone landing page
  keeps the full form.
- Landing page (16 Dec 2026, on request: "just the search bar and act
  selector"): the search row and its status line alone, centered, with an
  `sr-only` `<h1>`. The wordmark pill, two-tone headline, intro text, "Try a
  pro" chips, feature line and brand-blue wash added earlier that day were
  removed. Pros are still found by typing their name.
- Landing glass (17 Dec 2026, on request, after the Windows clipboard panel):
  the landing bar is frosted glass (`GLASS` in `SearchHeader.jsx`: 48px tall,
  16px corners, a top-lit white gradient at 9 % to 3 %, a 12 % hairline
  border, an inset top highlight, `backdrop-blur-xl` and a soft drop shadow).
  The Search button and the Ctrl K keys are lighter glass tiles (`GLASS_TILE`).
  The act picker is gone from the landing page; it appears with the profile
  card once a search starts, which keeps the plain bar. Checked at 1280px and
  375px.
- Glass everywhere (17 Dec 2026, on request: "make the whole website in the
  same style"): five Tailwind utilities in `index.css` carry the landing bar's
  look to every shared component, so the markup is unchanged and only classes
  moved.
  - `glass`: panels (Card, Alert, table frames, name history entries). A white
    gradient at 5.5 % to 2 %, a 10 % hairline and an inset top highlight. Cards
    get 16px corners, and so do standalone tables.
  - `glass-field`: sunken controls (inputs, the input group, native and Radix
    select triggers, the tab list, outline toggles and badges).
  - `glass-tile` and `glass-tile-hover`: raised controls (default, outline and
    secondary buttons, the active tab, Kbd, the rank/region/Tracker.gg pills
    (until they became one recessed chip the same day),
    pressed toggles).
  - `glass-overlay`: whatever floats above the page and blurs what is behind
    it (popover, select list, tooltip, sheet, dialog, the phone top bar and tab
    bar). It is 78 % opaque, so text stays legible over charts.
  - Panels do not blur: they sit on the flat page, so a blur would cost paint
    time and show nothing.
  - Table header rows, hover and selection use faint white tints instead of
    `bg-muted`.
  - Charts are untouched. The glass card is about as dark as the old `#141416`
    card that their palette was checked on.
  - Fixed the same day: the input inside the search bar drew its own glass
    box, because `bg-transparent` clears only the colour and `glass-field`'s
    gradient stayed. `InputGroupInput` adds `bg-none`.
  - Landing glow (same day, on request: "a background glow to emphasize the
    glass"): a blurred radial glow behind the landing bar only
    (`LANDING_GLOW`), so its backdrop blur has light to work on. It was blue
    (left) and violet (right) at first and became one neutral zinc-grey glow
    the same day (on request: "more neutral"). The loaded search card has
    none.
  - Act picker (same day, on request: "redo the act selector in the same
    style just as minimal"): the button is the search bar's glass
    (`GLASS_SURFACE`, shared with `GLASS`), 14px corners, with the act name
    and a muted chevron, and no raised tile; open, its border brightens. The
    calendar icon was dropped (same day, on request); a spinner replaces the
    chevron while acts load. The loaded card's search bar takes the same glass
    (`GLASS_LOADED`, 40px tall), so the two match. The phone top bar's 32px
    picker has 10px corners.
  - Act picker, minimal (same day, on request: "only have the width of the
    act, dont show matches found etc, very minimal, remove most recent act"):
    the button is as wide as the act's name (`shrink-0`, no fixed width), and
    the list is exactly as wide as the button. The list holds only the played
    acts, one line each, with no match counts and no "Most recent act" row;
    the current act is the brighter, medium-weight row (`aria-current`), with
    no check. Before the acts load (or after the name is edited) the default,
    the most recent act, reads "Act" (`seasonUi`'s idle label in
    `core.mjs`; screen readers hear "Act: most recent"). The match counts
    still exist in the engine (`seasonOptionCountText`) but are not shown;
    the status line reports the scan.
  - Scrollbar clear of the rows (same day, on request: the thumb collided with
    the highlighted act). The thumb sat 3px from the rounded highlight. Now the
    panel has no right padding (`pr-0`) and the list keeps 6px (`pr-1.5`)
    before its 10px bar, so the 4px thumb is 9px from the rows and 3px from
    the panel's edge; the track is inset 4px top and bottom, clear of the
    corners. With the list as narrow as its button, the bar takes room only
    once the list scrolls (`scrollbar-gutter: auto`; it was `stable`): the
    styled bar is a classic one beside the rows, never over them.
  - Account info in the search bar (same day, on request: the glass pills "look
    a bit out of place" and could be confused with the Search button). Plain
    text with hairline dividers was tried first and rejected. Now it is one
    recessed chip (`ACCOUNT_CHIP`): darker than the bar, with an inner
    shadow, sunk in where Search is raised. Its parts are split by hairlines:
    rank icon with the coloured rank and a muted RR, the muted region, and
    Tracker.gg, the only part that lights up on hover. The chip slides in as
    one piece.
  - Act picker tighter (same day, on request: "more width to save"). The
    button has 10px side padding, a 6px gap and a 14px chevron, about 90px for
    "V26A6". The list has 4px padding and 8px row padding and is `w-max` with
    the button's width as its minimum, so a scrolling list's bar never cuts a
    name short. With 37 acts no name was truncated.
  - Hover clear of the scrollbar (same day, on request: the highlight met the
    thumb). A list that scrolls marks itself (`markScrolling`, a ref callback
    setting `data-scrolls`) and pulls its rows 10px back from the bar
    (`data-[scrolls=true]:pr-2.5`), so the highlight ends about 13px before
    the thumb. A short list keeps even 4px sides. Checked with 31 acts, made
    by a temporary local change that was reverted, and with the fixture's one
    act.
  - Checked: desktop width and 375px; the act list scrolling with 37 acts
    (rows and real act names put in the page for the check); the Tracker.gg
    link shown by a temporary local fixture change that was reverted.
  - Checked: every page at desktop width (800px pane) and at 375px, the act list, a select, a
    tooltip, the More sheet, a match card opened, page switches. No overflow.
- Act picker list (16 Dec 2026, on request): as wide as its button
  (`--radix-popover-trigger-width`). The button was a fixed 192px, then 176px,
  and since 17 Dec 2026 fits the act's name (see above). The phone top bar
  opens the list from its left edge (`align="start"`). The list scrolls on
  `.scrollbar-list` (`index.css`): a 4px thumb in a 10px bar beside the
  items, so it never covers the highlighted act, and no arrow buttons. Chrome on Windows drew arrows for
  the standard `scrollbar-width`/`scrollbar-color` properties and ignores
  `::-webkit-scrollbar` while either is set, so the class resets both where
  the pseudo-elements exist; Firefox keeps `scrollbar-width: thin`.
- Pages have no visible title or description (17 Nov 2026, on request): the
  navigation names the page, so content starts right under it. Each page
  keeps its `<h1>` as `sr-only` (`PageHeading`), since it is the page's
  `aria-labelledby` name and the focus target after a page switch. The
  replay page's note about sandboxed parsing moved into its footnote.
  Cards whose title says it all have no description line either (Act stats,
  both RR trends, Recent matches, Top teammates). Encounters
  and Wintrading signals keep theirs (who counts, and the "heuristic, not
  proof" caveat), and Clutch stats keeps its won-of-opportunities figure.
- Encounters (24 Nov 2026, on request): the same-team / opposing filter is
  the site's `Tabs` (it was an outline `ToggleGroup`), and the table pages
  with numbered buttons between arrow buttons (`SortableTable`'s
  `numberedPages`, `pageNumbers` in `data-table.jsx`): three pages around the
  current one, then an ellipsis and the last page ("1 2 3 … 16"). It shows
  ten rows a page with no rows-per-page picker and no "1–10 of N players"
  count (both removed on request). Other paged tables keep Previous/Next and
  their count.
- No dot (`·`) separators anywhere in the UI (17 Nov 2026, on request; a
  test enforces it). Inline visual lists use `Sep`, a thin vertical rule
  (`shared.jsx`); text, tooltips and screen-reader labels use commas, colons
  or parentheses, and replay step details use semicolons because their
  upload times already contain a comma.
- Text boxes (inputs, the search bar, textareas) show a 1px focus ring
  around the 1px border, fading in with it. The payout chart's individual
  match dots are drawn at 28% opacity (were 55%) so the estimate curves lead.
- Server errors appear in one alert above the pages instead of only on the
  overview.
- The width measurement for match-card badge columns (canvas `measureText`) is
  gone; grid layout handles it.
- Paginated cards with dot navigation were already unused; their helpers were
  dropped.

## Deployment

The site now needs a build. In the Cloudflare Pages project settings, set
**Build command** to `npm run build` and **Build output directory** to `dist`.
The root directory stays the repository root, so `functions/` keeps working.
The build copies `_redirects`, `assets/`, `legacy/`, `pro-players.json`,
`favicon.svg`, `showcase.html` and `riot-probe.html` into `dist/`. Vite's own
files go to `dist/_app/` so `/assets/` URLs are unchanged.

The build also puts a `404.html` into `_app/`, `assets/` and `legacy/`, so a
missing file answers "404, no-store". Without it Cloudflare sends the start page
with "200 OK", which a browser kept for four hours as the style sheet when it
opened the site during a rollout (28 Dec 2026). There must be none at the top:
player pages rely on that fallback.

Without those settings, a push would serve the unbuilt Vite shell, so set them
before deploying this change.

## Tests

`npm test` (the existing `node --test` command) passes: 381 tests.

- Logic tests that slice functions by text markers now read
  `src/engine/core.mjs`. Markers that pointed at removed DOM functions were
  moved to the next declaration.
- The overview stat maths moved into `overviewStatValues()` and the RR-by-rank
  rows into `rrRankRows()`, so tests call them directly.
- Rendering tests now render the real components to static HTML through Vite's
  SSR loader (`tests/helpers/react-render.mjs`): rank icons, the score-margin
  chart, RR payout chart ticks and zoom, the RR details panel, the duo table's
  teammate/you switch, the RR page with RR-less matches, and the name history
  table.
- The `loadAll` harness in `tests/fetch-efficiency.test.mjs` uses the new
  act-picker state instead of a stub `<select>`.

## Verification

- Browser, dev build with fixtures (`?fixture=demo` and `?fixture=worst`):
  every page at desktop width and at 375 px. There is no horizontal page
  overflow on any page (the ping map clips inside its panel), and there are no
  console errors. Match cards expand to the RR details and roster. The ping map
  draws 76 countries and fills its country picker.
- Browser, production build under `wrangler pages dev dist` with the Functions:
  pro-library pick → account lookup → route `/player/Absol/1321?act=…` →
  act picker → progressive match loading → 429 wait message. The local D1 had
  no schema applied, so the D1-only routes (archive, coverage, name history,
  mmr-history persistence) returned 503 and the UI fell back as the old page
  did. A full run against a migrated D1 was not done.

## Known gaps

- The JS bundle is about 600 kB (215 kB gzip), mostly the embedded rank badges
  that were already inline in the old page. They can be lazy-loaded later.
- `scripts/serve-ui-stress.py` now serves `legacy/index.html`. The React app
  uses `?fixture=` instead.
- The production deploy is unverified until the Pages build settings are
  changed.

## No RR on lobby averages

Lobby averages are means of rated players' tier ids; match data carries no
player RR. The "RR" they used to show was only the average's decimal part read
as RR into a division. It was hidden from Immortal 1 up on 20 Nov 2026 and
removed everywhere on 28 Dec 2026 (user decision): the Overview lobby rank card
(with its bar), table lobby values (`LobbyValue`), the Duos matchup, match cards
and their tooltips, the match-history day headers, and the Lobby Rank chart,
whose team gap (`lobbyTeamsGapLabel`) says "Enemy higher", "Team higher" or
"Even". They all go through `lobbyRankText` or `tierRR(v).tier` in `core.mjs`.

Real RR stay: the player's own rank (app bar, RR page, pre-match rank) comes from
the MMR history. Match cards of matches that Vesper sent exact ranks for, and
averages of which at least a third of the lobbies have them, show real averages with RR, also at Immortal+ ([lobby-ranks.md](lobby-ranks.md), "On
the site"). Averaging tier ids still treats Immortal 1 → 2 → 3 → Radiant as equal
steps.
