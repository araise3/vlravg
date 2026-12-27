# Exact ranks from Vesper

27 December 2026. Live, but nothing on the site shows it yet, and no real match
has been sent.

## Why

Match data has every player's rank but no RR. So lobby averages are estimated
from ranks, and their RR is hidden from Immortal 1 up
([react-frontend.md](react-frontend.md), "Lobby RR at Immortal+"). Vesper, the
owner's VALORANT companion app, sees everyone's rank and RR while a match runs
and saves them. This is the side of the site that receives them. The whole
plan is `docs/vlravg-sync.md` in the `valorant-companion` repository.

## Trust

Vesper uploads by itself, for the account that is signed in to the game. Player
IDs are public, so an ID alone proves nothing. Two things do (owner,
27 December 2026):

- Only accounts on the owner's list may send.
- Vesper makes a random key for itself and sends it along. An account belongs
  to the first keys it is used with, one per computer it is allowed. Only the
  SHA-256 is kept.

Someone could use a listed account before its owner's first upload. `list`
shows the time of the newest key, and `reset --uploads` puts it right.

An upload is still a person's claim, not HenrikDev evidence. It stays in
`lobby_ranks` and never reaches `match_archive`, `rr_history` or the corpus. It
is compared with the archived HenrikDev match:

| Differs | Result |
| --- | --- |
| Mode, players or teams | The whole upload is rejected |
| A player's rank | That player's rank and RR are withheld, and the difference is saved in `differences` |
| No archived match yet | The upload waits. It is checked when it is sent again or somebody asks for that match |

RR itself can't be proven, because no match data has it, so people on the list
are trusted with it. The report compares the RR with `rr_before_update` for
players whose RR history the site has.

The first upload of a match counts. Another one, from the same sender or
somebody else in the match, only adds ranks and RR that were missing: a later
RR can already be the one after the match.

## Addresses

`POST /api/lobby-ranks/<match>` with `Authorization: Bearer <key>`:

```json
{"seen": 1766800000000, "player": "<sender>", "queue": "competitive",
 "players": [{"id": "<player>", "ours": true, "tier": 24, "rr": 143}]}
```

Ten players, five of them `ours`. `tier` null means unknown and 0 unranked.
`seen` is when the app first saw the match, in ms. Other fields, such as map
and side, are ignored. There are no names.

| Status | Meaning | Send again? |
| --- | --- | --- |
| 200 | `status` is `verified`, `waiting` or `rejected` | No |
| 403 `not_allowed` | Not on the list, or another key than the account's. Doesn't say which | After the next match |
| 422 `not_a_ranked_match` | Incomplete, malformed or not ranked | No |
| 429 `daily_limit` | More than 200 uploads for this account on this UTC day | The next day |
| 503 `unavailable` | Switched off, or a storage error | Later |

`GET /api/lobby-ranks?ids=<match>,<match>` (60 at most) returns the verified
ranks by match: `{id, tier, rr}` per player. It doesn't say who sent them.

## List and report

Run by the owner, signed in to wrangler. `--local` uses the local database.

```powershell
node scripts/lobby-ranks.mjs add <label> "Name#TAG" --computers 2
node scripts/lobby-ranks.mjs reset "Name#TAG"
node scripts/lobby-ranks.mjs remove "Name#TAG"
node scripts/lobby-ranks.mjs list
node scripts/lobby-ranks.mjs report
```

- `add` takes several accounts at once, and one computer each unless
  `--computers` says more. Used again, it changes the label and the number.
- `reset` forgets an account's keys, for a new computer or if somebody else was
  first. The next app that sends for it gets it.
- `remove` takes it off the list.
- `--uploads` with either also deletes what the account has sent.
- `report` counts the uploads, lists the ranks that differ from the match, and
  compares the RR with the RR history.

## Deployment

1. `npx wrangler d1 execute vlravg-calib --remote --file=migrations/0024_lobby_ranks.sql`
   (three new tables, nothing else changes)
2. Push.
3. `add` the owner's accounts, and send from Vesper soon after. The same for
   each friend.

`LOBBY_RANKS_DISABLED=1` in the Pages settings refuses new uploads. A row is
about 1 KB, one per match and sender.

## Tested

`tests/lobby-ranks.test.mjs`. Also run once under `wrangler pages dev` with a
local D1 and R2, with an upload that Vesper itself made: account not on the
list, second and third key, before the match was archived, check on reading,
and every command of the script.

## Not known yet

- Whether the ranks always agree. Inactive Immortal and Radiant players show
  as Immortal 1 with their high RR in the game, and nobody has checked what
  the match data says. The report lists the differences.
- Whether the RR agree with the RR history in real matches.
