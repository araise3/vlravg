# Exact ranks from Vesper

28 December 2026. Match cards show it ("On the site"), and the first real matches
arrived. Since migration 0025 every PC with access to Vesper may send. Before that
there was a list of accounts.

## Why

Match data has every player's rank but no RR. So lobby averages are estimated
from ranks, and show no RR
([react-frontend.md](react-frontend.md), "No RR on lobby averages"). Vesper, the
owner's VALORANT companion app, sees everyone's rank and RR while a match runs
and saves them. This is the side of the site that receives them. The whole
plan is `docs/vlravg-sync.md` in the `valorant-companion` repository.

## Trust

Vesper uploads by itself, for whatever account is signed in to the game. Player
IDs are public, so an ID alone proves nothing. What counts is the PC (owner,
28 December 2026: nobody knows beforehand which accounts friends play on):

- Vesper only works on PCs that its access server has let in, with a code from
  the owner. That server signs a pass for the PC, which lasts 7 days.
- Vesper sends this pass along, and signs the match and its ranks with the key
  of the PC, which never leaves Windows' key store.

The site checks both signatures with the access server's public key and doesn't
ask that server. A copied pass is of no use without the PC's key, and a copied
upload only for the same match and ranks. Only the SHA-256 of the PC's key is
kept.

A PC that lost its access can go on until its last pass runs out, 7 days at
most. `block` stops it at once.

An upload is still a person's claim, not HenrikDev evidence. It stays in
`lobby_ranks` and never reaches `match_archive`, `rr_history` or the corpus. It
is compared with the archived HenrikDev match:

| Differs | Result |
| --- | --- |
| Mode, players or teams | The whole upload is rejected |
| A player's rank | That player's rank and RR are withheld, and the difference is saved in `differences` |
| No archived match yet | The upload waits. It is checked when it is sent again or somebody asks for that match |

RR itself can't be proven, because no match data has it, so people with
access are trusted with it. The report compares the RR with `rr_before_update` for
players whose RR history the site has.

Every PC has its own row per match, so nobody can replace what another one sent.
The first upload of a match counts. Another one, from the same PC or somebody
else's, only adds ranks and RR that were missing: a later
RR can already be the one after the match.

## Addresses

`POST /api/lobby-ranks/<match>` with
`Authorization: Vesper <pass>.<signature of the pass>.<signature of the PC>`:

```json
{"seen": 1766800000000, "player": "<the account that played>", "queue": "competitive",
 "players": [{"id": "<player>", "ours": true, "tier": 24, "rr": 143}]}
```

Ten players, five of them `ours`. `tier` null means unknown and 0 unranked.
`seen` is when the app first saw the match, in ms. All three parts of the header
are base64url. The PC signs `vesper ranks 1`, the match ID and the body as it is
sent, one per line, with ECDSA P-256 and SHA-256. Other fields, such as map
and side, are ignored. There are no names.

| Status | Meaning | Send again? |
| --- | --- | --- |
| 200 | `status` is `verified`, `waiting` or `rejected` | No |
| 403 `not_allowed` | No valid pass, a wrong signature, or blocked. Doesn't say which | After the next match |
| 422 `not_a_ranked_match` | Incomplete, malformed or not ranked | No |
| 429 `daily_limit` | More than 200 uploads from this PC on this UTC day | The next day |
| 503 `unavailable` | Switched off, or a storage error | Later |

`GET /api/lobby-ranks?ids=<match>,<match>` (60 at most) returns the verified
ranks by match: `{id, tier, rr}` per player. It doesn't say who sent them.

## On the site

Built on 28 December 2026, on request. `src/engine/exact-ranks.mjs` asks for the
matches whose cards show, up to 60 per request. For a match with verified ranks
the card has:

- the RR of every player beside their rank
- the exact average of your team, the enemy team and, on the closed row, the lobby

A day's header shows the average lobby with RR if every match of that day with a
lobby average is exact (`exactDay`); otherwise it keeps the estimated rank without RR.

Averages count as in Vesper: up to Ascendant 3 a rank is 100 RR wide, from
Immortal 1 on RR go on counting whatever the rank is called. Unranked players
don't count. Each average is exact only if nobody's RR in it is missing, a lobby
needs 7 ranked players, and otherwise the estimate from the ranks stays. All other
matches look as before, and so do Overview and Lobby Rank, which still use the
estimates.

A match that began less than a day ago is asked for once more after 15 seconds,
because its upload is only compared once the match is archived.

Checked with the owner's first two real matches: all 20 ranks fit, the RR of two
players equal the RR history, and the averages are those of Vesper.

## Imported from Ascend

On 28 December 2026, on request, the ranks that the owner's patched Ascend had
saved were put in once: 194 ranked matches from 10 November to 27 December, with
the source `b3ef6d32` instead of a PC. It is blocked, so nothing can be sent under
that name, and `block b3ef6d32 --uploads` would take all of them out again.

Ascend saves everyone's rank and RR as its live board showed them, but leaves out
unranked players. Those are 0 where the match itself says unranked. Before the
import, 972 of 973 RR were the `rr_before_update` of the RR history. The other one
was left out. The site compared every match as usual: 193 are verified, 9 single
ranks differ from the match and are withheld, and one match isn't archived yet.

## PCs and report

Run by the owner, signed in to wrangler. `--local` uses the local database.

```powershell
node scripts/lobby-ranks.mjs list
node scripts/lobby-ranks.mjs block <PC> --uploads
node scripts/lobby-ranks.mjs unblock <PC>
node scripts/lobby-ranks.mjs report
```

- `list` shows every PC that has sent, with its matches, accounts and rejected
  uploads. A PC is a long number here, its first 8 characters are enough. Whose
  it is isn't known on this side.
- `block` takes nothing more from it. `--uploads` also deletes what it has sent.
- `report` counts the uploads, lists the ranks that differ from the match, and
  compares the RR with the RR history.

## Deployment

1. Check that `SELECT COUNT(*) FROM lobby_ranks` is 0: the migration drops the
   three tables of 0024 and makes two new ones.
2. `npx wrangler d1 execute vlravg-calib --remote --file=migrations/0025_lobby_rank_pcs.sql`
3. Push.

`LOBBY_RANKS_DISABLED=1` in the Pages settings refuses new uploads. A row is
about 1 KB, one per match and PC.

## Tested

`tests/lobby-ranks.test.mjs`, and an upload that Vesper itself made and signed.

## Not known yet

- Whether the ranks always agree. Inactive Immortal and Radiant players show
  as Immortal 1 with their high RR in the game, and nobody has checked what
  the match data says. The report lists the differences.
- Whether the RR agree with the RR history in real matches.
