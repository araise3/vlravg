# Recent searches

Focus the search field, use the history button on a loaded profile, or
open the mobile search sheet to see up to eight
recent players. Typing filters the list by Riot ID. Arrow keys move between
players and Enter opens one. The normal search button still submits the text.
Use the × beside a player to remove it or Clear all on the unfiltered list.

Submitted searches and direct profile visits enter the list after the account resolves. Pro handles
and PUUIDs appear under the returned Riot ID. Picking a row searches by PUUID
so the next lookup can refresh a changed name. Changing acts, typing or
failing an account lookup leaves the list alone.

The browser stores name, tag, PUUID, region and the equipped card ID when available
under `vlravg:recent-searches` and
syncs changes across tabs on the same origin. Each row uses the square player
card from media.valorant-api.com and falls back to the player's initial.
Opening the list makes no additional account lookups.
While you type, pros and known accounts follow below the recent searches
([player-suggestions.md](player-suggestions.md)).
The existing archive lookup cache is separate and never populates this list.
If local storage is unavailable, the ordinary search still works.
