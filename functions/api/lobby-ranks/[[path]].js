/**
 * Exact ranks from Vesper (docs/lobby-ranks.md). Kept out of the HenrikDev
 * proxy in functions/api/[[path]].js: nothing here calls HenrikDev, and
 * nothing here writes the trusted evidence tables.
 *
 *   POST /api/lobby-ranks/<match>   one match, from a PC with access to Vesper
 *   GET  /api/lobby-ranks?ids=a,b   verified and healed ranks and RR, by match
 *   POST /api/lobby-ranks/heal      plans matches that Vesper missed (docs/rank-healing.md)
 *
 * BINDINGS (Pages project → Settings):
 *   APP_DB (D1)               lobby_rank_pcs, lobby_ranks, lobby_rank_heals, match_archive, rr_history
 *   MATCH_BUCKET (R2)         archived matches the uploads are checked against
 *   LOBBY_RANKS_DISABLED=1    kill switch for new uploads and healing
 */
import { handleLobbyRanks } from '../../../lib/lobby-ranks.mjs';
import { withD1RetryContext } from '../../../lib/d1-retry.mjs';

export async function onRequest(rawContext) {
  const context = withD1RetryContext(rawContext);
  const path = new URL(context.request.url).pathname.replace(/^\/api\/lobby-ranks/, '') || '/';
  return handleLobbyRanks(context, path);
}
