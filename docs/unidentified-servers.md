# Matches without a server

Added 18 Dec 2026, on request.

## The problem

HenrikDev sometimes returns a match with no server: `metadata.cluster` is
`null`. vlravg reads the server only from `cluster` (or `server`), so such a
match had no server name. The Servers page left it out of the table, and it
showed only as a lower "Server coverage" figure.

## What was checked (18 Dec 2026)

- Match `f93064ba-1c05-4ea8-8a61-5d69d39c16f3` (Sunset, 14 Nov 2026, EU). A
  player in it says it was played on Istanbul. This is the player's account,
  and it is not verified.
  - HenrikDev v4 match: `region: "eu"`, `cluster: null`. The metadata has no
    other field naming the server.
  - HenrikDev v1 stored-match index (from a player in the match):
    `cluster: null`.
  - HenrikDev v2 match: `cluster: null`, and no `game_pod`. For comparison, a
    Frankfurt match in v2 gives `cluster: "Frankfurt"`, also without
    `game_pod`. So the raw pod ID is not exposed, and vlravg cannot map it
    itself.
  - tracker.gg's match page shows no server.
- Kurdish Cobra#Kurd's last 300 stored competitive matches: Frankfurt 203,
  Stockholm 64, London 28, Warsaw 1, Paris 1, `null` 3. None is named Istanbul.
  The `null` matches are `165e5a17…` and `f93064ba…` (14 Nov, back to back)
  and `d6d4d227…` (6 Dec).

**Inference, not verified:** HenrikDev may not name the Istanbul server at
all. One account and one player's report are not enough to say so, and a
`null` match is not assumed to be Istanbul anywhere in the code.

## What the site does now

`renderServers` (core.mjs) groups every server-less match into one row named
"Unidentified" (`unidentified: true`). That row:

- carries matches, average lobby, K/D, ACS, PS, win rate and total RR like
  any server;
- has no share;
- is left out of "Most played", "Best win rate" and "Servers played";
- always sorts last in the engine's order. The table's own column sorting
  still moves it with the others;
- shows its name muted in the table, with a hint saying HenrikDev returned no
  server for these matches.

"Server coverage" is unchanged: identified matches out of all matches. The
party-size filter now offers every party size that has matches, not only
sizes with an identified server.

Checked live on Kurdish Cobra#Kurd (233 matches this act): the table shows the
four named servers and "Unidentified 3", and the coverage reads 230/233. It
was checked at desktop width and at 375px (card list), with no overflow. The
test is `tests/servers-page.test.mjs`.

## Not done

- Reporting the missing server name to HenrikDev, which is the real fix.
  Once HenrikDev names the server, the row empties by itself.
- Measuring how common `null` clusters are across the D1 match archive.
