# Search suggestions

30 Dec 2026. Typing in the search box suggests, in this order:

1. this browser's recent searches ([search-history.md](search-history.md)),
2. pro players by handle or team (desktop: up to 4, from 2 characters),
3. accounts vlravg already knows, up to 5, from 3 characters of the name.

On phones the search sheet shows the known accounts above the pros, because its
pro list can run to 50 rows. An account is listed once, in the first group that
has it. The browsable pro library that was removed on 16 Dec 2026 stays removed;
pros appear only for typed text.

## What it covers

Names come from `rr_players`: 24,664 accounts on 30 Dec 2026, of which 1,565 had
their name updated in the last 30 days and the rest 30 to 90 days ago. So this
is a help for remembering tags, not a player search: most players are not in it,
and some names will have changed. Picking a row searches by PUUID, so an
outdated name still opens the right account.

## Route

`GET /api/player-suggest?q=<text>` (`lib/player-suggest.mjs`) returns
`{data:[{puuid,name,tag,region}],complete}`.

- D1 only. It never calls HenrikDev and never writes.
- Matches the beginning of the name; after a `#` the name must match in full and
  the tag by its beginning. Letter case is ignored for ASCII only (SQLite's
  `lower()`), so `Ä` does not match `ä`.
- Rows come in index order (`rr_players_riot_id`), an exact name first. The
  query names the index with `INDEXED BY`: if it is missing, the route answers
  503 instead of scanning the table.
- If two accounts were seen with the same Riot ID, the newer sighting is shown.
- `complete` says that these are all the matches. The browser then filters them
  itself for longer text instead of asking again.
- Answers are cached for 5 minutes at the edge and in the browser.
- 60 requests per minute and visitor, else 429. The count is in the Function's
  memory per isolate: no address is stored, but Cloudflare can run several
  isolates, so it slows down copying the list and does not rule it out.
- D1 overloads are not retried here, unlike the site's other queries.

The browser waits until typing has paused for 200 ms, cancels requests that are
no longer needed, and shows nothing on any error. The search itself never
depends on this route.

## Privacy

Riot IDs are public, but opening a profile is what saves most accounts, so a
suggestion hints that someone looked the account up here. That is why the route
needs 3 characters, returns 5 rows, and gives no dates, counts or "popular" list.

To leave an account out (searching for its Riot ID still works):

```bash
npx wrangler d1 execute vlravg-calib --remote --command "INSERT OR IGNORE INTO suggest_exclusions SELECT lower(puuid),datetime('now') FROM rr_players WHERE lower(name)=lower('NAME') AND lower(tag)=lower('TAG')"
```

Cached answers can show it for about 10 more minutes.

## Deployment

Apply the migration first. Until then the route answers 503 and only the known
accounts are missing from the list.

```bash
npx wrangler d1 execute vlravg-calib --remote --file=migrations/0028_player_suggestions.sql
```

## Checked

- `tests/player-suggest.test.mjs`: matching, limits, exclusions, index use,
  migration against schema, caching, visitor limit, reuse in the browser.
- In the browser (Vite with a local Function and a made-up D1): 1280 px on the
  landing page and a loaded profile, 375 px in the search sheet, arrow keys and
  Enter, no sideways scroll.
- Not checked: a real phone, and response times on the production database.
