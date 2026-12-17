<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:15171a,100:3b82f6&height=200&section=header&text=vlravg&fontColor=ffffff&fontSize=64&fontAlignY=30&desc=Valorant%20stats%20that%20look%20past%20your%20own%20rank&descSize=18&descAlignY=57" alt="vlravg" width="100%">

<a href="https://vlravg1.pages.dev">
  <img src="https://readme-typing-svg.demolab.com?font=Inter&weight=600&size=18&duration=2600&pause=900&color=3B82F6&center=true&vCenter=true&width=560&lines=Average+lobby+rank%2C+not+just+your+rank;RR+gains%2C+losses+and+trends;Duos%2C+encounters+and+clutches;Servers+and+an+EU+ping+map;Match+and+name+history" alt="What vlravg shows">
</a>

<p>
  <a href="https://vlravg1.pages.dev"><img src="https://img.shields.io/website?url=https%3A%2F%2Fvlravg1.pages.dev&style=flat-square&label=vlravg1.pages.dev&up_message=online&up_color=3b82f6" alt="Site status"></a>
  <a href="https://github.com/araise3/vlravg/commits/main"><img src="https://img.shields.io/github/last-commit/araise3/vlravg?style=flat-square&color=3b82f6" alt="Last commit"></a>
  <a href="https://github.com/araise3/vlravg/graphs/commit-activity"><img src="https://img.shields.io/github/commit-activity/m/araise3/vlravg?style=flat-square&color=3b82f6" alt="Commit activity"></a>
  <img src="https://img.shields.io/badge/data-HenrikDev%20API-ff4655?style=flat-square" alt="Data from the HenrikDev API">
  <img src="https://img.shields.io/badge/hosted%20on-Cloudflare%20Pages-f38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Hosted on Cloudflare Pages">
</p>

<p>
  <a href="https://github.com/araise3/vlravg/actions/workflows/collect-rr-corpus.yml"><img src="https://github.com/araise3/vlravg/actions/workflows/collect-rr-corpus.yml/badge.svg" alt="RR corpus collector"></a>
  <a href="https://github.com/araise3/vlravg/actions/workflows/parse-replays.yml"><img src="https://github.com/araise3/vlravg/actions/workflows/parse-replays.yml/badge.svg" alt="Replay parser"></a>
</p>

**[Open the site](https://vlravg1.pages.dev)** · [Features](#features) · [How it works](#how-it-works) · [Run it locally](#run-it-locally) · [Docs](docs/)

</div>

---

Search a Riot ID, a pro player or a PUUID and vlravg loads the whole act: how strong your lobbies really were, where your RR came from, who you win with, which servers you play on, and how your clutches go.

<p align="center">
  <img src="docs/readme/matches.png" alt="Match History: RR by session and the match log" width="880">
</p>

<sub>Screenshots show live data for a public pro account (Gentle Mates' Boaster), loaded from the deployed site.</sub>

## Features

| Page | What it shows |
| --- | --- |
| **Overview** | Average lobby rank and its spread, lobby rank by party size, top teammates, act stats (K/D, ACS, Performance Score, ADR, KAST, playtime) |
| **Match&nbsp;History** | RR by session, a match log with a recap for each day, expandable match cards with your place by Performance Score, Rank Shield and a `.vrf` replay upload |
| **RR&nbsp;Breakdown** | Net RR, RR per win and loss, penalties and refunds, the RR trend over all time or the last 50, 30 or 20 games |
| **Duos** | Teammates and opponents you keep meeting, with shared win rate and RR |
| **Lobby&nbsp;Rank** | Your stats by lobby rank, your team against the enemy team |
| **Servers** | Results per server and an EU ping map built from community readings |
| **Clutches** | Your 1vX situations by side, map and agent |
| **Name&nbsp;History** | Riot IDs the account has used |

Also: pro players open by name (type a pro's handle), rank and RR follow region transfers, and phones get their own layout.

<table>
  <tr>
    <td width="50%"><img src="docs/readme/rr.png" alt="RR Breakdown: summary and RR trend"></td>
    <td width="50%"><img src="docs/readme/servers.png" alt="Servers: results per server and the EU ping map"></td>
  </tr>
  <tr>
    <td align="center"><sub>RR Breakdown</sub></td>
    <td align="center"><sub>Servers and the ping map</sub></td>
  </tr>
</table>

## Built with

<p>
  <a href="https://skillicons.dev"><img src="https://skillicons.dev/icons?i=react,vite,tailwind,js,d3,cloudflare,sqlite,rust,nodejs,python,githubactions&theme=dark" alt="React, Vite, Tailwind, JavaScript, D3, Cloudflare, SQLite (D1), Rust, Node.js, Python, GitHub Actions"></a>
</p>

React 19 and shadcn/ui on Vite, Tailwind v4, TanStack Table, hand-built SVG charts, one Cloudflare Pages Function with D1 and R2, and a Rust replay parser.

## How it works

```mermaid
flowchart LR
    U([Browser<br/>React SPA]) -->|/api/*| F[Pages Function<br/>proxy + quota gate]
    F -->|paced requests| H[(HenrikDev API)]
    F <--> D[(D1<br/>quota, RR history,<br/>match index)]
    F <--> R[(R2<br/>match archive,<br/>uploaded replays)]
    G[GitHub Actions<br/>RR collector] -->|workflow key| F
    P[GitHub Actions<br/>replay parser] <-->|fetch, parse, submit| F
```

- **One proxy, no quota leaks.** Only whitelisted routes reach HenrikDev. Rate limits are read server-side; clients only see success or a `429` with a retry time.
- **Paced, not throttled.** Every upstream call is admitted atomically through D1, with a reserve kept for account lookups so cached profiles still open when the quota is spent.
- **History beyond the API window.** Every RR entry the site sees is kept per player, and matches are archived to R2, so profiles keep data past HenrikDev's ~20-game window.
- **Trusted data only.** Shared evidence is written only from server-fetched HenrikDev responses, never from browser payloads. Uploaded replays are parsed in a sandbox and stored apart as user uploads.

More in [`docs/`](docs/): the [React frontend](docs/react-frontend.md), the [quota reserve](docs/profile-quota-reserve.md), the [HenrikDev 429 behaviour](docs/henrikdev-429-behaviour.md) and the [R2 match archive](docs/match-archive-r2.md).

## Run it locally

Needs Node 24.

```bash
npm install
npm run dev          # Vite on :5173, /api forwarded to a local Functions server on :8788
```

Then open one of these:

- `http://localhost:5173/?fixture=demo` for synthetic data without any API (also `crowd`, `climb`, `worst`, `empty`, `error`, …; see [src/dev/fixtures.mjs](src/dev/fixtures.mjs))
- `npm run dev:live` to load real accounts through the deployed site's API

<details>
<summary><b>Local API, tests and build</b></summary>

<br>

Serve the built site and the Function with a local D1 database (needs `HENRIK_KEY` in `.dev.vars` and `schema.sql` applied to the local D1):

```bash
npm run build
npx wrangler pages dev dist --compatibility-date=2026-07-13 --port=8788 --d1=APP_DB
```

Tests:

```bash
npm test                                   # Node tests
cd parser && cargo test --release -p vrf-transform -p vrfkit   # replay parser
```

Deploying to Cloudflare Pages: build command `npm run build`, output directory `dist`, repo root as the root directory. Bindings are set in the dashboard: `HENRIK_KEY` and `HENRIK_WORKFLOW_KEY` (secrets), `APP_DB` (D1, apply `schema.sql` and `migrations/` first) and `MATCH_BUCKET` (R2). See [docs/workflow-api-key.md](docs/workflow-api-key.md) for the collector's key.

</details>

## Research

Two research tracks live next to the site and are not part of it:

> [!NOTE]
> **RR corpus.** A continuous GitHub Actions collector records act-long, per-account RR payouts and heals gaps from stored RR history, to find better payout curves by starting rank. See [docs/rr-corpus.md](docs/rr-corpus.md).

> [!NOTE]
> **Replays.** Uploaded `.vrf` replays are parsed by [`parser/`](parser/), this repo's fork of vrfkit, which solves a new game build's payload transform from the replay itself. See [docs/replay-import.md](docs/replay-import.md) and [docs/replay-parser.md](docs/replay-parser.md).

## Related repositories

- [araise3/valorant-pro-players](https://github.com/araise3/valorant-pro-players): the pro-player search index. Add or fix a player by pull request or issue form.
- [araise3/valorant-ping-map-data](https://github.com/araise3/valorant-ping-map-data): servers and ping readings behind the ping map.

## Credits

Match, rank and account data come from the [HenrikDev API](https://github.com/Henrik-3/unofficial-valorant-api).

> [!IMPORTANT]
> vlravg isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:3b82f6,100:15171a&height=110&section=footer" alt="" width="100%">
