# Ping map survey (Tally)

Artwork and wording for the ping map's screenshot survey. Answers are a
screenshot, a city and a country; no name, account or email is asked for. The
form is `VpVPrj` in Tally: https://tally.so/forms/VpVPrj/edit

- `cover.png` (3200x900): the world in dots, coloured by the ping map's own
  estimate to the nearest server of its region. White dots are the measured
  cities, grey is not on the map. The background is the form's own colour and
  the map sits in the part Tally shows on every screen (full width, a quarter of
  the screen high), so no edge shows. `cover.cjs` draws it, so it can be redrawn
  as readings arrive.
- `server-list.png` (738x840): the real in-game server list (the Austin reading),
  cropped and enlarged three times.

## Look

Dark theme, background `#09090b`, text `#fafafa`, button and accent `#62dfb4`
with `#09090b` button text, font Geist. No logo (user, 29 Dec 2026).
Custom CSS only reaches the published form on Tally Pro, so there is none.

## Wording

**What's your ping?**

Every white dot above is one player's real VALORANT ping. Add your city, wherever
you play, and help fill in the rest. It takes about a minute.

(Picture: the live EU map, taken with pingmap's `scripts/screenshots.mjs`.
Caption: "The Europe map so far. Coloured dots are cities players sent in, the
lines are estimates.")

**Your server list** (images, required, up to 3 of 10 MB), with server-list.png
beside these steps:

1. Turn off any VPN or ping booster, such as ExitLag.
2. In VALORANT's lobby, open the signal bars icon above the player cards. The
   list shows your own region's servers.
3. Take a screenshot of the list that opens. A clear photo of your screen works
   too.
4. Crop out everything but the list, so your name and friends stay private.

**City** (required, "Nearest city or town") and **Country** (required dropdown).
Every country can be picked. **State** shows only for the United States, **Province or territory** only for
Canada; both are required when shown.

Your city and pings become part of the public ping map and its open data on
GitHub (link: https://github.com/araise3/pingmap). Your screenshot
is never published, and we don't ask for your name, account or email.

Button: **Send my ping**

**Thanks, your ping is in.**

We check every screenshot by hand before it goes on the map. Links: See the ping map
(https://vlravg1.pages.dev/servers) and Get the data on GitHub
(https://github.com/araise3/pingmap)
