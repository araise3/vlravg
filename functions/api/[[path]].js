/**
 * Cloudflare Pages Function — proxies a small, explicit set of routes to the
 * HenrikDev API with the key injected server-side. Lives at
 * functions/api/[[path]].js so it catches every request under /api/ on the
 * same domain as your page.
 *
 * REQUIRED BINDINGS (Pages project → Settings → Variables and Secrets):
 *   HENRIK_KEY (Secret)       your HDEV-... key
 *   HENRIK_WORKFLOW_KEY (Secret) separate HDEV-... key for GitHub Actions;
 *                             save the same secret in GitHub Actions too.
 *                             Optional for the public site. Authenticated jobs
 *                             use their own atomic D1 admission gate, paced at
 *                             >=2.1s per real upstream call, and bypass caching.
 *   APP_DB     (D1 database)  create a D1 database, run schema.sql against
 *                             it, bind it to APP_DB. Holds every piece of
 *                             persistent state this Function keeps: rate-
 *                             limit quota, RR-history persistence and the
 *                             match archive index — see schema.sql.
 *                             Nothing here uses KV; there is no KV binding.
 *
 * Because the page and this function share one origin, no CORS or Origin
 * allowlist is needed — the browser just calls /api/... normally.
 *
 * ROUTES: the public path scheme (/api/account/..., /api/rank/...,
 * /api/history/...) is deliberately its own thing, not a 1:1 mirror of
 * HenrikDev's versioned endpoints. See ROUTES below for the mapping — keeps
 * the public contract decoupled from HenrikDev's own versioning, and means
 * only these explicit routes are reachable (anything else 404s, instead of
 * blindly forwarding arbitrary paths upstream with the key attached).
 *
 * EDGE CACHING: successful (200) GET responses are cached at Cloudflare's edge
 * per exact request URL, shared across ALL visitors (not per-session). TTL
 * varies by endpoint (see ROUTES). This runs independently of rate limiting
 * below — a cache hit never touches HenrikDev or the quota state at all.
 *
 * RR-HISTORY PERSISTENCE: mmr-history's upstream only ever returns a
 * player's most recent ~20 games. Routes flagged persistRRHistory merge
 * every live fetch into durable rows in APP_DB (table rr_history, one row
 * per match — see mergeRRHistory), so the response — and what gets edge-
 * cached — grows to cover everything ever seen for that player, not just
 * today's rolling window. rr_players tracks identity (region/platform/
 * name/tag) per puuid. Profile account lookups enrol players even before RR
 * loads; fresh RR windows commit corpus checkpoints and witnessed predecessors
 * before a successful response can be cached. The activity-based corpus job
 * continues capturing these players and enriching their match evidence.
 *
 * WHY D1 AND NOT KV: this Function used to keep all of the above in a KV
 * namespace. KV's Free-plan write cap (1,000/day) got hit fast once the 24h
 * refresh job's rrhist writes grew past a few hundred tracked players. D1's Free-plan cap is 100,000 rows written/day, and its UPDATEs
 * are atomic, allowing concurrent requests to reserve distinct upstream slots.
 *
 * RATE LIMITING — fully server-side, nothing exposed to the browser:
 * Both keys use atomic D1 admission immediately before real upstream calls.
 * Public quota and scheduling live in rate_quota; workflows use the independent
 * workflow_rate_quota pool. Cache hits and database-only routes bypass both.
 * Workflow admissions retain a 2.1-second minimum for the 30/minute key.
 * Public admissions are spaced 150ms once the window's count is known from
 * that key's remaining/reset headers, and 2.1s before that. Quota is counted
 * in HenrikDev units, and a call is admitted only while the count minus every
 * call in flight leaves a margin (lib/upstream-pacing.mjs,
 * docs/profile-quota-reserve.md).
 *
 * Reservations subtract in-flight requests. Late responses cannot replenish
 * newer reservations; even a late upstream 429 pauses its key's pool. An
 * exhausted or busy gate returns only {error,retryAfterMs}; real quota headers
 * are never forwarded. Failed gate storage blocks upstream work with 503.
 * The next_start_at columns are added automatically for existing databases.
 *
 * Conditional writes, rather than preceding reads, authorize admissions:
 * stale read hints can change wait time but cannot grant a duplicate slot.
 * This coordinates this proxy's callers; independent software using these
 * keys and network timing between admission and arrival can still cause 429s.
 */

import { noteCurrentName, observeName, readNameHistory } from "../../lib/name-history.mjs";
import { backfillState, saveBackfillPage, saveStoredBackfillPage, saveStoredMatchDetail, skipStoredMatchDetail } from "../../lib/name-backfill.mjs";
import { beginCoverageScan, readCoverageScan, recordCoveragePage, finishCoverageScan, noteMissingMatch, unavailableMatches } from "../../lib/match-coverage.mjs";
import { collectRR, collectStoredRR, mergeRRUpdate, saveMatchFeatures, trackRRAccount, healRR, storedGapEntries, HEAL_PAGE_SIZE, HEAL_MAX_PAGES } from "../../lib/rr-corpus.mjs";
import { rrBackfillState, saveRRBackfillPage, BACKFILL_PAGE_SIZE } from "../../lib/rr-backfill.mjs";
import { HEAL, healPath, healsFast, healStep, saveHeal } from "../../lib/rank-heal.mjs";
import { discoverMatchPlayers } from "../../lib/rr-activity.mjs";
import { workflowAuthorized } from "../../lib/workflow-auth.mjs";
import { SITE_NAME_LOOKUP_RUN } from "../../lib/workflow-quota-audit.mjs";
import { maintenance } from "../../lib/site-flags.mjs";
import { matchKey, hasInlinePayload, readArchivedPayload, mapLimit } from "../../lib/match-store.mjs";
import { acquireWorkflowPermit, observeWorkflowQuota, acquirePublicPermit, acquireProfilePermit, acquireBackfillPermit, acquireFastHealPermit, observePublicQuota, releaseWorkflowLease, releasePublicLease, RESET_GUARD_MS, NO_HEADER_429_WAIT_MS } from "../../lib/upstream-pacing.mjs";
import { maxUnits, MATCH_LIST_MAX_SIZE } from "../../lib/upstream-cost.mjs";
import { publicQuotaEvent, recordPublicQuotaEvent } from "../../lib/public-quota-audit.mjs";
import { withD1RetryContext } from "../../lib/d1-retry.mjs";
import { handleSuggest } from "../../lib/player-suggest.mjs";

const UPSTREAM = "https://api.henrikdev.xyz";
const PREFIX = "/api";
const APP_ORIGIN = "http://tauri.localhost";
const ACCOUNT_LOOKUP = /^\/api\/account\/[^/]+\/[^/]+$/;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const MATCH_ARCHIVE_ROUTE = new RegExp(`^/match-archive/(${UUID})/(${UUID})$`, 'i');
const MATCH_ARCHIVE_PAGE_SIZE = 10;
const MATCH_ARCHIVE_MAX_PAGE_SIZE = 50;
const MATCH_ARCHIVE_COMPRESSED_BUDGET = 512 * 1024;
const MATCH_ARCHIVE_JSON_BUDGET = 8 * 1024 * 1024;
const MATCH_ARCHIVE_COUNTS_ROUTE = new RegExp(`^/match-archive-counts/(${UUID})$`, 'i');
const MATCH_ARCHIVE_PAGES_ROUTE = new RegExp(`^/match-archive-pages/(${UUID})/(${UUID})$`, 'i');
// R2 objects stored at once when a page of matches is archived.
const MATCH_ARCHIVE_SAVE_PARALLEL = 5;
const MATCH_COVERAGE_ROUTE = new RegExp(`^/match-coverage/(eu|na|ap|kr|latam|br)/(pc|console)/(${UUID})/(${UUID})$`, 'i');
const coverageScope=m=>({region:m[1].toLowerCase(),platform:m[2].toLowerCase(),puuid:m[3].toLowerCase(),season_id:m[4].toLowerCase()});

async function observeCoverageResponse(env,scanId,route,match,url,bodyText){
  if(!scanId||!env.APP_DB)return;
  const scan=await readCoverageScan(env.APP_DB,scanId);
  if(!scan)return;
  const payload=JSON.parse(bodyText);
  if(route.historyByPuuid&&match[1]===scan.region&&match[2]===scan.platform&&match[3].toLowerCase()===scan.puuid){
    await saveMatchArchivePage(env,bodyText,scan.puuid);
    await recordCoveragePage(env.APP_DB,scan,'live',Number(url.searchParams.get('start')||0),payload);
  }else if(route.storedMatches&&match[1]===scan.region&&match[2].toLowerCase()===scan.puuid){
    await recordCoveragePage(env.APP_DB,scan,'stored',Number(url.searchParams.get('page')),payload);
  }else if(route.matchDetail){
    const row=payload?.data;
    if(row?.metadata?.match_id===match[2]&&(row.metadata.season?.id||row.metadata.season_id)?.toLowerCase()===scan.season_id){
      await saveMatchArchivePage(env,JSON.stringify({data:[row]}),scan.puuid);
    }
  }
}

async function gzipMatch(match) {
  const source = new Blob([JSON.stringify(match)]).stream();
  return new Uint8Array(await new Response(source.pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}

async function gunzipMatch(payload) {
  const bytes = new Uint8Array(payload);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

// Copy Performance Scores a fresh copy reports onto a saved match without
// replacing its stats. Returns null when nothing would change.
function mergePerformance(saved, fresh) {
  const reported = new Map((fresh.players || []).filter(p => p.puuid && Object.hasOwn(p, 'performance'))
    .map(p => [p.puuid.toLowerCase(), p.performance]));
  let changed = false;
  const players = (saved.players || []).map(p => {
    const key = p.puuid?.toLowerCase();
    if (!reported.has(key) || Number.isFinite(p.performance?.score)) return p;
    const performance = reported.get(key);
    if (Object.hasOwn(p, 'performance') && !Number.isFinite(performance?.score)) return p;
    changed = true;
    return { ...p, performance };
  });
  return changed ? { ...saved, players } : null;
}

// Merge copies of one match into its shared R2 object, creating it if absent.
// The first copy is the base when nothing is stored; later copies only add
// scores. Conditional writes make a concurrent newer update win: a lost race
// re-reads and merges onto it. Returns the stored size, or null if unusable.
async function storeMatchPayload(env, matchId, copies) {
  let key;
  try { key = matchKey(matchId); } catch { return null; }
  for (let attempt = 0; attempt < 3; attempt++) {
    const stored = await env.MATCH_BUCKET.get(key);
    let match = stored ? await gunzipMatch(await stored.arrayBuffer()) : null;
    let changed = false;
    for (const copy of copies) {
      if (!match) { match = copy; changed = true; continue; }
      const merged = mergePerformance(match, copy);
      if (merged) { match = merged; changed = true; }
    }
    if (!changed) return stored.size;
    const payload = await gzipMatch(match);
    const put = await env.MATCH_BUCKET.put(key, payload, {
      onlyIf: stored ? { etagMatches: stored.etag } : new Headers({ 'If-None-Match': '*' }),
      httpMetadata: { contentType: 'application/gzip' },
    });
    if (put) return put.size ?? payload.byteLength;
  }
  return (await env.MATCH_BUCKET.head(key))?.size ?? null;
}

async function saveMatchArchivePage(env, bodyText, puuid) {
  // Payloads go to R2 only. Without the bucket nothing is archived, so the
  // D1 database cannot fill up again (docs/d1-storage-full-2026-11.md).
  if (!env.APP_DB || !env.MATCH_BUCKET || !puuid) return;
  let rows;
  try { rows = JSON.parse(bodyText)?.data; } catch { return; }
  if (!Array.isArray(rows)) return;
  const eligible = rows.filter(row => row?.metadata?.match_id
    && (row.metadata.season?.id || row.metadata.season_id)
    && row?.players?.some(p => p.puuid?.toLowerCase() === puuid));
  if (!eligible.length) return;
  const ids = [...new Set(eligible.map(row => row.metadata.match_id))];
  const placeholders = ids.map(() => '?').join(',');
  const { results: existing } = await env.APP_DB.prepare(
    `SELECT match_id, payload FROM match_archive WHERE puuid=? AND match_id IN (${placeholders})`
  ).bind(puuid, ...ids).all();
  const indexed = new Map((existing || []).map(row => [row.match_id, row.payload]));
  const seen = new Set();
  const unique = eligible.filter(row => !seen.has(row.metadata.match_id) && seen.add(row.metadata.match_id));
  // Matches are independent R2 objects, so they are stored a few at a time.
  // One at a time, a ten-match scan page spent about a second here before
  // its response could be sent (23 Nov 2026).
  const statements = (await mapLimit(unique, MATCH_ARCHIVE_SAVE_PARALLEL, async row => {
    const meta = row.metadata;
    const matchId = meta.match_id;
    const seasonId = meta.season?.id || meta.season_id;
    const legacy = indexed.get(matchId);
    // A pre-R2 copy of this row keeps its stats; the fresh row adds scores.
    const copies = hasInlinePayload(legacy) ? [await gunzipMatch(legacy), row] : [row];
    const bytes = await storeMatchPayload(env, matchId, copies);
    if (bytes == null) return null;
    if (!indexed.has(matchId)) {
      return env.APP_DB.prepare(
        "INSERT OR IGNORE INTO match_archive (puuid,season_id,match_id,started_at,payload,bytes) VALUES (?1,?2,?3,?4,X'',?5)"
      ).bind(puuid, seasonId.toLowerCase(), matchId, meta.started_at || null, bytes);
    }
    if (hasInlinePayload(legacy)) {
      // Now in R2: empty the D1 copy. Compare-and-swap keeps a concurrent
      // migration or refresh from being undone.
      return env.APP_DB.prepare(
        "UPDATE match_archive SET payload=X'',bytes=?1 WHERE puuid=?2 AND match_id=?3 AND payload=?4"
      ).bind(bytes, puuid, matchId, legacy);
    }
    return null;
  })).filter(Boolean);
  if (statements.length) await env.APP_DB.batch(statements);
}

// One migration step (POST /api/match-archive-migrate, workflow key only):
// move inline D1 payloads with after < rowid < before into R2 and empty
// them in D1. R2 writes run a few at a time; D1 gets one batch per step.
async function migrateMatchArchive(env, after, limit, before = Number.MAX_SAFE_INTEGER) {
  const { results } = await env.APP_DB.prepare(
    'SELECT rowid AS id, match_id, payload FROM match_archive WHERE rowid>?1 AND rowid<?3 ORDER BY rowid LIMIT ?2'
  ).bind(after, limit, before).all();
  const rows = results || [];
  const sizes = await mapLimit(rows, 8, async row => hasInlinePayload(row.payload)
    ? storeMatchPayload(env, row.match_id, [await gunzipMatch(row.payload)]) : null);
  // Compare-and-swap: a row a concurrent visit already changed is left alone.
  const statements = rows.flatMap((row, i) => sizes[i] == null ? [] : [env.APP_DB.prepare(
    "UPDATE match_archive SET payload=X'',bytes=?1 WHERE rowid=?2 AND payload=?3").bind(sizes[i], row.id, row.payload)]);
  if (statements.length) await env.APP_DB.batch(statements);
  return { moved: statements.length, skipped: rows.length - statements.length,
    last: rows.at(-1)?.id ?? after, done: rows.length < limit };
}

// bounded: the request named its size, so the page stops at the compressed
// and JSON budgets and returns a cursor. Without a size (the oldest clients)
// it serves ten rows unbounded.
async function readMatchArchive(env, puuid, seasonId, start, size, bounded = false) {
  if (!env.APP_DB) return json({ error: 'Match archive unavailable' }, 503);
  try {
    const { results } = await env.APP_DB.prepare(
      'WITH candidates AS (SELECT match_id, payload, bytes, started_at FROM match_archive '
      + 'WHERE puuid=?1 AND season_id=?2 ORDER BY started_at DESC, match_id DESC LIMIT ?3 OFFSET ?4), '
      + 'page AS (SELECT match_id, payload, ROW_NUMBER() OVER (ORDER BY started_at DESC, match_id DESC) AS n, '
      + 'COUNT(*) OVER () AS total, SUM(CASE WHEN length(payload)>0 THEN length(payload) ELSE COALESCE(bytes,0) END) OVER '
      + '(ORDER BY started_at DESC, match_id DESC ROWS UNBOUNDED PRECEDING) AS size FROM candidates) '
      + 'SELECT match_id, payload, total FROM page WHERE n<=?5 AND (size<=?6 OR n=1) ORDER BY n'
    ).bind(puuid, seasonId, size + 1, start, size,
      bounded ? MATCH_ARCHIVE_COMPRESSED_BUDGET : Number.MAX_SAFE_INTEGER).all();
    const rows = results || [];
    // Fetch a few R2 objects at a time; decode sequentially below.
    const stored = await mapLimit(rows, 6, row => readArchivedPayload(env, row));
    const matches = [];
    let jsonBytes = 0, consumed = 0;
    // Decode sequentially: 50 large kill feeds must not all inflate at once.
    // The first row always makes progress even if it exceeds the page budget.
    for (let i = 0; i < rows.length; i++) {
      // A missing object (bucket unbound) is skipped, never invented.
      if (!stored[i]) { consumed++; continue; }
      const match = await gunzipMatch(stored[i]);
      // Missing property means a pre-4.10 payload; explicit null means the
      // current API checked this player and has no score to supply.
      match._performanceRefreshNeeded = (match.players || []).some(p => !Object.hasOwn(p, 'performance'));
      const bytes = new TextEncoder().encode(JSON.stringify(match)).byteLength;
      if (bounded && matches.length && jsonBytes + bytes > MATCH_ARCHIVE_JSON_BUDGET) break;
      matches.push(match);
      jsonBytes += bytes;
      consumed++;
    }
    // A detail HenrikDev no longer has cannot supply the scores: asking again
    // would repeat the whole scan on every search.
    const outdated = matches.filter(match => match._performanceRefreshNeeded);
    if (outdated.length) {
      const gone = await unavailableMatches(env.APP_DB, outdated.map(match => ({ id: match.metadata?.match_id, region: match.metadata?.region })));
      for (const match of outdated) if (gone.has(match.metadata?.match_id)) match._performanceRefreshNeeded = false;
    }
    const nextStart = consumed < (rows[0]?.total || 0) ? start + consumed : null;
    const res = json({ data: matches, nextStart }, 200);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch {
    return json({ error: 'Match archive unavailable' }, 503);
  }
}

// One match from the shared archive, whichever player it was saved for.
// `current` is false for a copy saved before HenrikDev reported Performance
// Scores: such a copy is only a stand-in when upstream has no newer one.
async function archivedMatchDetail(env, matchId) {
  if (!env.APP_DB) return null;
  const id = matchId.toLowerCase();
  const row = await env.APP_DB.prepare(
    'SELECT match_id,payload FROM match_archive WHERE match_id=?1 ORDER BY length(payload) DESC LIMIT 1').bind(id).first();
  const payload = await readArchivedPayload(env, row);
  if (!payload) return null;
  const match = await gunzipMatch(payload);
  if (match?.metadata?.match_id?.toLowerCase() !== id || !match.players?.length) return null;
  return { match, current: match.players.every(p => Object.hasOwn(p, 'performance')) };
}

// The page plan for one player's act (23 Nov 2026): where each bounded
// archive page starts and how many rows it holds, from the D1 index alone.
// It applies the same row and compressed-size cut as readMatchArchive, so a
// client can request every page at once instead of discovering each page's
// end from the previous response. A page can still stop early at the JSON
// budget; the client finishes it from the returned cursor.
async function readMatchArchivePages(env, puuid, seasonId) {
  if (!env.APP_DB) return json({ error: 'Match archive unavailable' }, 503);
  try {
    const { results } = await env.APP_DB.prepare(
      'SELECT CASE WHEN length(payload)>0 THEN length(payload) ELSE COALESCE(bytes,0) END AS size '
      + 'FROM match_archive WHERE puuid=?1 AND season_id=?2 ORDER BY started_at DESC, match_id DESC LIMIT ?3'
    ).bind(puuid, seasonId, 5000 + MATCH_ARCHIVE_MAX_PAGE_SIZE).all();
    const sizes = (results || []).map(row => Number(row.size) || 0);
    const pages = [];
    for (let start = 0; start < sizes.length;) {
      // The first row always makes progress, as in readMatchArchive.
      let end = start + 1, bytes = sizes[start];
      while (end < sizes.length && end - start < MATCH_ARCHIVE_MAX_PAGE_SIZE
        && bytes + sizes[end] <= MATCH_ARCHIVE_COMPRESSED_BUDGET) bytes += sizes[end++];
      pages.push([start, end - start]);
      start = end;
    }
    const res = json({ data: { total: sizes.length, pages } }, 200);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch {
    return json({ error: 'Match archive unavailable' }, 503);
  }
}

async function readMatchArchiveCounts(env, puuid) {
  if (!env.APP_DB) return json({ error: 'Match archive unavailable' }, 503);
  try {
    const { results } = await env.APP_DB.prepare(
      'SELECT season_id, COUNT(*) AS matches FROM match_archive WHERE puuid=?1 GROUP BY season_id'
    ).bind(puuid).all();
    const counts = Object.fromEntries((results || []).map(row => [row.season_id, row.matches]));
    const res = json({ data: counts }, 200);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch {
    return json({ error: 'Match archive unavailable' }, 503);
  }
}

// mmr-history's upstream only ever returns the most recent ~20 games. Every
// live (cache-miss) fetch is merged into per-match rows in APP_DB (table
// rr_history) — keyed by puuid, not name/tag, since a Riot ID rename
// shouldn't orphan history — so the client's view accumulates past that
// window across repeated
// searches instead of being capped at whatever upstream feels like handing
// back today. One row per match, so there's no single-value size cap to
// manage the way the old KV blob needed — storage is cheap (D1's 5 GB free
// tier) and unbounded per-player growth here is a non-issue at this scale.

// Public route -> real upstream HenrikDev path + this route's cache TTL.
const ROUTES = [
  {
    // One collector poll. `?stored=1` reads stored RR history instead of the
    // live window (docs/rr-collector-stored-polls.md); PC accounts only.
    match: new RegExp(`^/rr-collect/(eu|na|ap|kr|latam|br)/(pc|console)/(${UUID})$`,'i'),
    upstream: m=>`/valorant/v2/by-puuid/${m.stored?'stored-mmr-history':'mmr-history'}/${m[1]}/${m[2]}/${m[3]}`,
    rrCollect: true,
  },
  {
    // Collector-only: fills a recorded RR gap (rr_gaps) from HenrikDev's
    // stored RR history, one page per request. Region and platform come from
    // the gap row, never from the caller (docs/rr-collector-gap-healing.md).
    match: new RegExp(`^/rr-heal/(${UUID})/(${UUID})$`,'i'),
    upstream: m=>`/valorant/v2/by-puuid/stored-mmr-history/${m.gap.region}/${m.gap.platform}/${m[1]}`,
    rrHeal: true,
  },
  {
    // One stored RR page of a searched player per call, until everything
    // HenrikDev holds is saved (docs/rr-backfill.md). Region, platform and
    // page come from D1, never from the caller.
    match: new RegExp(`^/rr-backfill/(${UUID})$`,'i'),
    upstream: m=>`/valorant/v2/by-puuid/stored-mmr-history/${m.state.region}/${m.state.platform}/${m[1]}`,
    rrBackfill: true,
  },
  {
    // One page of a player's RR history per call, for the ranks before matches
    // that Vesper missed (docs/rank-healing.md). Only players of planned
    // matches; region and page come from D1, never from the caller.
    match: new RegExp(`^/rank-heal/(${UUID})$`,'i'),
    upstream: m=>healPath(m[1],m.step),
    rankHeal: true,
  },
  {
    match: new RegExp(`^/rr-feature/(eu|na|ap|kr|latam|br)/(${UUID})/(${UUID})$`,'i'),
    upstream: m=>`/valorant/v4/match/${m[1]}/${m[3]}`,
    rrFeature: true,
  },
  {
    match: new RegExp(`^/history-by-puuid/([^/]+)/([^/]+)/(${UUID})$`, 'i'),
    upstream: m=>`/valorant/v4/by-puuid/matches/${m[1]}/${m[2]}/${m[3]}`,
    cacheTtl:150,
    historyByPuuid:true,
    matchList:true,
  },
  {
    match: /^\/name-backfill\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    upstream: (m) => m.state.phase==='stored-detail'
      ? `/valorant/v4/match/${m.state.region}/${encodeURIComponent(m.state.stored_match.match_id)}`
      : m.state.phase==='stored'
        ? `/valorant/v1/by-puuid/stored-matches/${m.state.region}/${m[1]}?mode=competitive&size=100&page=${m.state.stored_page}`
        : `/valorant/v4/by-puuid/matches/${m.state.region}/${m.state.platform}/${m[1]}?mode=competitive&size=10&start=${m.state.next_start}`,
    nameBackfill: true,
  },
  {
    // Fresh Riot ID by permanent account ID, then persist and return its timeline.
    match: /^\/name-history\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    upstream: (m) => `/valorant/v1/by-puuid/account/${m[1]}?force=true`,
    cacheTtl: 3600,
    nameHistory: true,
  },
  {
    match: /^\/mmr-history-by-puuid\/([^/]+)\/([^/]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    upstream: (m) => `/valorant/v2/by-puuid/mmr-history/${m[1]}/${m[2]}/${m[3]}`,
    noQuery: true,
    cacheTtl: 150,
    persistRRHistory: true,
    byPuuid: true,
  },
  {
    // /api/account/{name}/{tag}
    match: /^\/account\/([^/]+)\/([^/]+)$/,
    upstream: (m) => `/valorant/v1/account/${m[1]}/${m[2]}`,
    cacheTtl: 86400, // name/tag -> puuid: only changes on a Riot ID rename
    trackAccount: true,
  },
  {
    // /api/account-by-puuid/{puuid}
    match: /^\/account-by-puuid\/([^/]+)$/,
    upstream: (m) => `/valorant/v1/by-puuid/account/${m[1]}?force=true`,
    cacheTtl: 300, // A searched profile's current Riot ID: refresh every five minutes.
    teammateTtl: 86400, // Duo names: Riot allows a rename every 90 days, so a day is recent enough.
    trackAccount: true,
    accountByPuuid: true,
  },
  {
    // /api/rank/{region}/{platform}/{name}/{tag}
    match: /^\/rank\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/,
    upstream: (m) => `/valorant/v3/mmr/${m[1]}/${m[2]}/${m[3]}/${m[4]}`,
    noQuery: true,
    cacheTtl: 90, // current rank/RR: changes the moment a match finishes
  },
  {
    // /api/mmr-history/{region}/{platform}/{name}/{tag} — per-match RR gained/
    // lost (the `last_change` field), correlated to a match via `match_id`.
    // Upstream only ever returns the most recent ~20 games regardless of any
    // size/start param (confirmed empirically). persistRRHistory below is
    // what lets the client see further back than that.
    match: /^\/mmr-history\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/,
    upstream: (m) => `/valorant/v2/mmr-history/${m[1]}/${m[2]}/${m[3]}/${m[4]}`,
    noQuery: true,
    cacheTtl: 150, // matches /history's TTL: the "latest 20" window shifts as new games finish
    persistRRHistory: true,
  },
  {
    // /api/history/{region}/{platform}/{name}/{tag}?size=&start= (competitive only)
    match: /^\/history\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/,
    upstream: (m) => `/valorant/v4/matches/${m[1]}/${m[2]}/${m[3]}/${m[4]}`,
    historyByName: true,
    cacheTtl: 150, // individual matches are immutable, but the list grows as new ones finish
    matchList: true,
  },
  {
    // Compact stored records provide IDs and season IDs for games missing
    // from the live v4 match list. Page and size are fixed below so callers
    // cannot turn this into an unbounded upstream query.
    match: /^\/stored-matches\/([^/]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    upstream: (m) => `/valorant/v1/by-puuid/stored-matches/${m[1]}/${m[2]}`,
    cacheTtl: 3600,
    storedMatches: true,
  },
  {
    // Stored RR history (tier and RR after each game), for the ML simulation pilot
    // (docs/ml-sim-pilot.md): a player's rank as it stood before a past match. Page fixed at 100,
    // like stored-matches, so callers cannot turn it into an unbounded upstream query.
    match: /^\/stored-mmr-history\/([^/]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    upstream: (m) => `/valorant/v1/by-puuid/stored-mmr-history/${m[1]}/${m[2]}`,
    cacheTtl: 3600,
    storedMmr: true,
  },
  {
    // A stored record is only a summary. The existing stats UI needs the
    // full match payload, fetched only for archived IDs absent from v4.
    match: /^\/match-detail\/([^/]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    upstream: (m) => `/valorant/v4/match/${m[1]}/${m[2]}`,
    cacheTtl: 86400,
    matchDetail: true,
  },
];

// Successful profile resolution enrols the permanent account even when
// the subsequent RR request is unavailable or the account has no games.
async function trackAccountResponse(env,bodyText,route,match){
  if(!env.APP_DB)return;
  const account=JSON.parse(bodyText)?.data;
  if(route.accountByPuuid&&account?.puuid?.toLowerCase()!==match[1].toLowerCase())throw new Error('Wrong account');
  await trackRRAccount(env.APP_DB,account);
}

// Merges a fresh mmr-history response with whatever's already persisted in
// APP_DB (table rr_history) for this player, returns the (possibly
// rewritten) body text to send to both the client and the edge cache.
// Only fresh upstream windows establish predecessor/collection evidence;
// the accumulated response may contain gaps and must never be recollected.
async function mergeRRHistory(env, bodyText, route) {
  if(!env.APP_DB)return {body:bodyText,backfill:false}; // Local development without dashboard bindings.
  const parsed=JSON.parse(bodyText);
  const puuid=parsed?.data?.account?.puuid?.toLowerCase();
  if(route.puuid&&puuid!==route.puuid)throw new Error('Wrong RR account');
  // The visitor's URL chose this region; it never replaces a saved one.
  await collectRR(env.APP_DB,parsed,{puuid,region:route.region,platform:route.platform,regionFromRequest:true});

  const stored = new Map();
  const { results } = await env.APP_DB
      .prepare("SELECT match_id, data FROM rr_history WHERE puuid=?1")
      .bind(puuid).all();
  for (const r of results || [])stored.set(r.match_id,JSON.parse(r.data));
  // Keep this response current even if a D1 read replica trails the write.
  for(const h of parsed.data.history)stored.set(h.match_id,mergeRRUpdate(stored.get(h.match_id),h));

  // The fresh upstream window's IDs, apart from the accumulated set: saved
  // payouts are shared across regions, so only this window shows which
  // region's RR history is live for the account (region transfers).
  parsed.data.vlravg_window = parsed.data.history.map(h => h.match_id);
  // Always hand back the full accumulated set (could already be more than
  // these ~20 from a prior visit). The fresh window has already committed.
  parsed.data.history = [...stored.values()].sort(
    (a, b) => new Date(b.date || 0) - new Date(a.date || 0)
  );

  // Older payouts HenrikDev stores may still be missing: the client then asks
  // /api/rr-backfill for them. A failed check only skips that offer.
  let backfill=false;
  try{
    const state=await rrBackfillState(env.APP_DB,puuid);
    backfill=state.available&&!state.complete;
  }catch{/* Before migration 0021, or D1 unavailable. */}
  if(backfill)parsed.data.vlravg_backfill=true;

  return {body:JSON.stringify(parsed),backfill};
}

function rankHealResponse(data){
  const res=json({data},200);
  res.headers.set('Cache-Control','no-store');
  return res;
}

function rrBackfillResponse(puuid,{available,complete,saved,added=0}){
  const res=json({data:{puuid,available,complete,saved,added}},200);
  res.headers.set('Cache-Control','no-store');
  return res;
}

// Parses HenrikDev's real rate-limit headers into {remaining, resetAt}.
// Same header set as before, just read server-side now instead of forwarded.
// Reset times come in whole seconds, so the real reset can be up to a second
// after the stated one; resetAt adds RESET_GUARD_MS so the first call of the
// next window does not arrive early (lib/upstream-pacing.mjs).
function parseUpstreamQuota(headers) {
  let remaining = null, resetSeconds = null, resetEpoch = null;
  const rl = headers.get("ratelimit");
  if (rl) {
    const mr = rl.match(/(?:^|[;\s])r=(\d+)/i);
    const mt = rl.match(/(?:^|[;\s])t=(\d+)/i);
    if (mr) remaining = parseInt(mr[1], 10);
    if (mt) resetSeconds = parseInt(mt[1], 10);
  }
  if (remaining == null) {
    const legacy = headers.get("x-ratelimit-remaining");
    if (legacy != null) remaining = parseInt(legacy, 10);
  }
  if (resetSeconds == null) {
    const reset = headers.get("x-ratelimit-reset");
    if (reset != null) {
      const n = parseInt(reset, 10);
      if (!Number.isNaN(n)) { if (n > 1e6) resetEpoch = n; else resetSeconds = n; }
    }
  }
  return {
    remaining: Number.isNaN(remaining) ? null : remaining,
    resetAt: resetSeconds != null && !Number.isNaN(resetSeconds) ? Date.now() + resetSeconds * 1000 + RESET_GUARD_MS
      : resetEpoch != null ? Math.max(Date.now(), resetEpoch * 1000) + RESET_GUARD_MS : null,
  };
}

const NAME_HISTORY_REFRESH_MS = 24 * 60 * 60 * 1000;

async function savedNameHistory(env, puuid) {
  const history = await readNameHistory(env.APP_DB, puuid);
  const backfill = await backfillState(env.APP_DB, puuid);
  return { puuid, region: backfill.region || null, history, backfill };
}

function hasFreshCurrentName(snapshot, now = Date.now()) {
  const current = snapshot.history.find((row) => row.ended_at == null);
  const lastSeen = Date.parse(current?.last_seen);
  return Number.isFinite(lastSeen) && lastSeen >= now - NAME_HISTORY_REFRESH_MS;
}

// The gate fails closed (503) when D1 fails. Log what D1 said, so bursts of
// "Upstream quota storage unavailable" can be diagnosed from the Function
// logs (24 Nov 2026: two bursts during load tests, cause unknown). Only the
// route's first path segment, never names or PUUIDs.
function logGateFailure(stage, requestPath, error) {
  const route = String(requestPath).split('/')[1] || 'other';
  const message = String(error?.message || error).replace(/\s+/g, ' ').slice(0, 300);
  console.error(`Quota gate ${stage} failed on ${route}: ${message}`);
}

function savedNameHistoryResponse(snapshot, source, refreshDeferred = false) {
  const data = refreshDeferred ? { ...snapshot, refreshDeferred: true } : snapshot;
  const res = json({ data }, 200);
  res.headers.set('Cache-Control', 'no-store');
  res.headers.set('X-Name-History-Source', source);
  return res;
}

// Every D1 query of a request retries a brief D1 overload (lib/d1-retry.mjs).
export async function onRequestGet(rawContext) {
  const context = withD1RetryContext(rawContext);
  const { request, env } = context;
  const workflow=request.headers.has('X-Workflow-Key');
  if(workflow){
    if(!env.HENRIK_WORKFLOW_KEY)return json({error:'Workflow proxy misconfigured: HENRIK_WORKFLOW_KEY secret not set'},503);
    if(!await workflowAuthorized(request,env.HENRIK_WORKFLOW_KEY))return json({error:'Unauthorized workflow request'},401);
  }
  // Maintenance (lib/site-flags.mjs): visitors get a 503; the ML pilot job (X-Sim-Pilot = the
  // switch's token) has the public key to itself; collectors keep their own pool.
  const maint=await maintenance(env.APP_DB,{binding:rawContext.env.APP_DB});
  if(maint&&!workflow&&request.headers.get('X-Sim-Pilot')!==maint.token){
    const res=json({error:'vlravg is offline for maintenance. Please try again later.',maintenance:true,until:maint.until},503);
    res.headers.set('Cache-Control','no-store');res.headers.set('Retry-After','3600');
    return res;
  }
  // Search suggestions: D1 only, on the binding without overload retries.
  if(new URL(request.url).pathname===PREFIX+'/player-suggest')
    return handleSuggest({request,env:rawContext.env,waitUntil:job=>rawContext.waitUntil?.(job)});
  const henrikKey=workflow?env.HENRIK_WORKFLOW_KEY:env.HENRIK_KEY;
  const admission={pool:null};
  let response=await handleGet(context,{workflow,henrikKey,admission});
  // Ascend Companion (the owner's patched desktop app, page origin http://tauri.localhost) resolves a
  // typed Riot ID to an account for its dodge list. Only this route and only that origin may read
  // the answer cross-origin; every other route stays same-origin.
  if(request.headers.get('Origin')===APP_ORIGIN&&ACCOUNT_LOOKUP.test(new URL(request.url).pathname)){
    response=new Response(response.body,response);
    response.headers.set('Access-Control-Allow-Origin',APP_ORIGIN);
    response.headers.append('Vary','Origin');
  }
  if(workflow){
    response.headers.set('X-Workflow-Pacing','upstream-v1');
    // Pool name only; the public key's quota headers are never forwarded.
    if(admission.pool)response.headers.set('X-Workflow-Upstream-Pool',admission.pool);
  }
  return response;
}

async function handleGet(context,{workflow,henrikKey,admission={}}){
  const {request,env}=context;
  const url = new URL(request.url);
  const requestPath = url.pathname.slice(PREFIX.length);
  const coverageMatch=requestPath.match(MATCH_COVERAGE_ROUTE);
  if(coverageMatch){
    if(!env.APP_DB)return json({error:'Coverage storage unavailable'},503);
    try{
      const res=json({data:await beginCoverageScan(env.APP_DB,coverageScope(coverageMatch))},200);
      res.headers.set('Cache-Control','no-store');return res;
    }catch{return json({error:'Coverage storage unavailable'},503);}
  }
  // The collector's readiness probe (.github/scripts/request-scheduler.mjs)
  // checks the X-Workflow-Pacing header here before it sends traffic. The path
  // is left from the removed hidden-MMR card; a run lasts hours, so renaming it
  // would break runs that are already going.
  if (requestPath === "/calib-model") {
    const res = json({ data: { ready: true } }, 200);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }

  const archiveCountsMatch = requestPath.match(MATCH_ARCHIVE_COUNTS_ROUTE);
  if (archiveCountsMatch) return readMatchArchiveCounts(env, archiveCountsMatch[1].toLowerCase());

  const archivePagesMatch = requestPath.match(MATCH_ARCHIVE_PAGES_ROUTE);
  if (archivePagesMatch) return readMatchArchivePages(env, archivePagesMatch[1].toLowerCase(), archivePagesMatch[2].toLowerCase());

  const archiveMatch = requestPath.match(MATCH_ARCHIVE_ROUTE);
  if (archiveMatch) {
    const startText = url.searchParams.get('start') || '0';
    const sizeText = url.searchParams.get('size') || String(MATCH_ARCHIVE_PAGE_SIZE);
    const start = Number(startText);
    const size = Number(sizeText);
    if (!/^\d+$/.test(startText) || !Number.isSafeInteger(start) || start > 5000) {
      return json({ error: 'Invalid archive offset' }, 400);
    }
    if (!/^\d+$/.test(sizeText) || !Number.isInteger(size) || size < 1 || size > MATCH_ARCHIVE_MAX_PAGE_SIZE) {
      return json({ error: 'Invalid archive page size' }, 400);
    }
    return readMatchArchive(env, archiveMatch[1].toLowerCase(), archiveMatch[2].toLowerCase(), start, size,
      url.searchParams.has('size'));
  }

  let route = null, match = null;
  for (const r of ROUTES) {
    const m = requestPath.match(r.match);
    if (m) { route = r; match = m; break; }
  }
  if (!route) return json({ error: "Unknown route" }, 404);
  // Riot IDs, regions and IDs ignore case, so every spelling shares one cached
  // answer. A path that does not decode is refused before it can cost a call.
  let cachePath;
  try { cachePath = PREFIX + requestPath.split('/').map(part => encodeURIComponent(decodeURIComponent(part).toLowerCase())).join('/'); }
  catch { return json({ error: 'Invalid request path' }, 400); }
  if(route.rrHeal){
    if(!workflow)return json({error:'Unknown route'},404);
    match[1]=match[1].toLowerCase();match[2]=match[2].toLowerCase();
    const pageText=url.searchParams.get('page')||'1';
    const page=Number(pageText);
    if(!/^\d+$/.test(pageText)||!Number.isInteger(page)||page<1||page>HEAL_MAX_PAGES)return json({error:'Invalid heal page'},400);
    if(!env.APP_DB)return json({error:'RR corpus storage unavailable'},503);
    try{
      match.gap=await env.APP_DB.prepare(`SELECT * FROM rr_gaps WHERE puuid=?1 AND after_match_id=?2 AND status IN ('open','incomplete')`)
        .bind(match[1],match[2]).first();
    }catch{return storageFailure('RR gap storage unavailable');}
    if(!match.gap||!['eu','na','ap','kr','latam','br'].includes(match.gap.region)||!['pc','console'].includes(match.gap.platform))
      return json({error:'Unknown RR gap'},404);
    match.page=page;
    url.search=`?page=${page}&size=${HEAL_PAGE_SIZE}`;
  }
  if(route.rrBackfill){
    match[1]=match[1].toLowerCase();
    if(!env.APP_DB)return storageFailure('RR backfill storage unavailable');
    try{match.state=await rrBackfillState(env.APP_DB,match[1]);}
    catch{return storageFailure('RR backfill storage unavailable');}
    if(!match.state.available||match.state.complete)return rrBackfillResponse(match[1],match.state);
    url.search=`?page=${match.state.next_page}&size=${BACKFILL_PAGE_SIZE}`;
  }
  if(route.rankHeal){
    match[1]=match[1].toLowerCase();
    if(!env.APP_DB||env.LOBBY_RANKS_DISABLED==='1')return storageFailure('Rank healing unavailable');
    try{match.step=await healStep(env.APP_DB,match[1]);}
    catch{return storageFailure('Rank healing unavailable');}
    if(!match.step)return rankHealResponse({open:false,matches:{}});
    match.fast=!workflow&&await healsFast(env.APP_DB);
    url.search=match.step.page?`?page=${match.step.page}&size=${HEAL.size}`:'';
  }
  if(route.rrCollect||route.rrFeature){
    match.discover=route.rrFeature&&url.searchParams.get('discover')==='1';
    // A region probe (docs/rr-collector-region-transfer.md): saved only if
    // the window holds this match.
    const probe=url.searchParams.get('probe')||'';
    match.probe=route.rrCollect&&new RegExp(`^${UUID}$`,'i').test(probe)?probe.toLowerCase():null;
    for(let i=1;i<match.length;i++)match[i]=match[i].toLowerCase();
    match.stored=!!route.rrCollect&&!match.probe&&match[2]==='pc'&&url.searchParams.get('stored')==='1';
    url.search=match.stored?`?page=1&size=${HEAL_PAGE_SIZE}`:'';
    if(!env.APP_DB)return json({error:'RR corpus storage unavailable'},503);
    if(route.rrFeature){
      try{
        // Callers can only request trusted RR match IDs already in our database.
        const known=await env.APP_DB.prepare('SELECT h.match_id,p.region,p.platform FROM rr_history h LEFT JOIN rr_players p ON p.puuid=h.puuid WHERE h.puuid=?1 AND h.match_id=?2').bind(match[2],match[3]).first();
        if(!known)return json({error:'Unknown RR match'},404);
        match.discoveryScope={puuid:match[2],region:known.region,platform:known.platform};
        const saved=await env.APP_DB.prepare('SELECT match_id FROM rr_match_features WHERE puuid=?1 AND match_id=?2').bind(match[2],match[3]).first();
        if(saved&&!match.discover)return json({data:{puuid:match[2],match_id:match[3],saved:true}},200);
        // Any player's archived copy holds the whole match.
        const archivedRow=await env.APP_DB.prepare('SELECT match_id,payload FROM match_archive WHERE match_id=?1 ORDER BY length(payload) DESC LIMIT 1').bind(match[3]).first();
        const archived=await readArchivedPayload(env,archivedRow);
        if(archived){
          const record=await gunzipMatch(archived);
          const also=await saveMatchFeatures(env.APP_DB,record,match[2]);
          if(match.discover)await discoverMatchPlayers(env.APP_DB,record,match.discoveryScope);
          return json({data:{puuid:match[2],match_id:match[3],saved:true,also}},200);
        }
        const deferred=await env.APP_DB.prepare("SELECT next_attempt_at FROM rr_feature_retry WHERE puuid=?1 AND match_id=?2 AND julianday(next_attempt_at)>julianday('now')")
          .bind(match[2],match[3]).first();
        if(deferred){
          const res=json({data:{puuid:match[2],match_id:match[3],saved:false,deferred:true,
            reason:'upstream_match_not_found',retry_at:deferred.next_attempt_at}},200);
          res.headers.set('Cache-Control','no-store');return res;
        }
      }catch{return json({error:'RR feature storage unavailable'},503);}
    }
  }
  // The player ID selects trusted match rows for shared storage. It is never
  // sent to HenrikDev and never lets a caller supply match contents.
  const scanId=new RegExp(`^${UUID}$`,'i').test(url.searchParams.get('scan')||'')?url.searchParams.get('scan'):null;
  url.searchParams.delete('scan');
  const archivePuuid = route.historyByPuuid?match[3].toLowerCase():route.matchList && url.searchParams.get('mode') === 'competitive'
    && new RegExp(`^${UUID}$`, 'i').test(url.searchParams.get('puuid') || '')
    ? url.searchParams.get('puuid').toLowerCase() : null;
  if (route.matchList) url.searchParams.delete('puuid');
  if(route.historyByPuuid){
    const startText=url.searchParams.get('start')||'0';
    const start=Number(startText);
    if(!/^\d+$/.test(startText)||!Number.isSafeInteger(start)||start>5000)return json({error:'Invalid history offset'},400);
    url.search=`?mode=competitive&size=10&start=${start}`;
  }else if(route.historyByName){
    const startText=url.searchParams.get('start')||'0',sizeText=url.searchParams.get('size')||String(MATCH_LIST_MAX_SIZE);
    const start=Number(startText),size=Number(sizeText);
    if(!/^\d+$/.test(startText)||!Number.isSafeInteger(start))return json({error:'Invalid history offset'},400);
    if(!/^\d+$/.test(sizeText)||size<1)return json({error:'Invalid history page size'},400);
    url.search=`?mode=competitive&size=${Math.min(size,MATCH_LIST_MAX_SIZE)}&start=${start}`;
  }else if (route.storedMatches) {
    const pageText = url.searchParams.get('page') || '1';
    const page = Number(pageText);
    if (!/^\d+$/.test(pageText) || !Number.isInteger(page) || page < 1 || page > 100) {
      return json({ error: "Invalid stored match page" }, 400);
    }
    url.search = `?mode=competitive&size=100&page=${page}`;
  } else if (route.storedMmr) {
    const pageText = url.searchParams.get('page') || '1';
    const page = Number(pageText);
    if (!/^\d+$/.test(pageText) || !Number.isInteger(page) || page < 1 || page > 100) {
      return json({ error: "Invalid stored RR page" }, 400);
    }
    url.search = `?page=${page}&size=100`;
  } else if (route.accountByPuuid) {
    match[1] = match[1].toLowerCase();
    url.pathname = PREFIX + '/account-by-puuid/' + match[1];
    url.search = ''; // One cache key per account; callers cannot override force.
  } else if (route.matchDetail || route.noQuery) {
    url.search = '';
  } else if (route.trackAccount) {
    // track=0: resolve the Riot ID without enrolling the account into rr_players (the RR corpus).
    // Used by Ascend Companion's dodge list. No query reaches HenrikDev or the cache key.
    match.noTrack = url.searchParams.get('track') === '0';
    url.search = '';
  }
  // One cache key per PUUID: arbitrary query strings must not bypass the
  // hourly refresh or supply their own force/name/timestamp parameters.
  let storedNameHistory = null;
  if (route.nameHistory || route.nameBackfill) {
    if (route.nameHistory) match.platform = ['pc','console'].includes(url.searchParams.get('platform'))
      ? url.searchParams.get('platform') : null;
    match[1] = match[1].toLowerCase();
    url.pathname = PREFIX + (route.nameBackfill ? '/name-backfill/' : '/name-history/') + match[1];
    url.search = '';
    if (!env.APP_DB) return json({ error: "Name history storage unavailable" }, 503);
  }
  if (route.nameHistory) {
    try {
      if (match.platform) await env.APP_DB.prepare(
        'UPDATE rr_players SET platform=?2 WHERE puuid=?1 AND platform IS NULL'
      ).bind(match[1],match.platform).run();
      storedNameHistory = await savedNameHistory(env, match[1]);
      // D1 is the display source. A current identity observed within the last
      // day needs no upstream refresh, so never hold its saved timeline behind
      // quota pacing or an account API call.
      if (storedNameHistory.history.length && hasFreshCurrentName(storedNameHistory)) {
        return savedNameHistoryResponse(storedNameHistory, 'SAVED-FRESH');
      }
    } catch {
      return json({ error: "Name history storage unavailable" }, 503);
    }
  }
  if (route.nameBackfill) {
    try {
      match.state = await backfillState(env.APP_DB,match[1],true);
      if (!match.state.available || match.state.complete || match.state.limited) {
        const res=json({data:{puuid:match[1],backfill:match.state,history:await readNameHistory(env.APP_DB,match[1])}},200);
        res.headers.set('Cache-Control','no-store');return res;
      }
    } catch { return json({error:'Name backfill storage unavailable'},503); }
  }
  if (!henrikKey) return json({ error: "Proxy misconfigured: HENRIK_KEY secret not set" }, 500);
  // Cache responses can still be served before consulting the gate. A cache
  // miss requires APP_DB so an unavailable binding cannot send unpaced traffic.

  const cache = caches.default;
  // Never put workflow credentials in an edge-cache key or cached request.
  const cacheUrl = new URL(url);
  cacheUrl.pathname = cachePath;
  // Teammate-name refreshes are optional display data: they accept a day-old
  // answer, while a searched profile is refreshed every five minutes.
  const teammateLookup=!!route.accountByPuuid&&request.headers.get('X-Name-Lookup')==='teammate';
  const identityKey=identity=>{const key=new URL(cacheUrl);key.searchParams.set('_identity',identity);return new Request(key.toString());};
  if (route.accountByPuuid) cacheUrl.searchParams.set('_identity', teammateLookup ? 'teammate-v1' : 'current-v1');
  // Old details were cached for a day and lists for 150s. Change the namespace
  // once for the new schema; callers cannot supply a cache-bypass token.
  if (route.matchDetail || route.matchList) cacheUrl.searchParams.set('_payload', 'performance-v1');
  const cacheKey = new Request(cacheUrl.toString());
  const cached = workflow || route.rrCollect || route.rrFeature || route.rrHeal || route.rrBackfill || route.rankHeal || route.nameBackfill || (route.nameHistory && !storedNameHistory.history.length)
    ? null : await cache.match(cacheKey) || (teammateLookup ? await cache.match(identityKey('current-v1')) : null);
  if (cached) {
    if(route.trackAccount&&!match.noTrack){
      // Corpus enrolment is a side effect; a failed write must not block a search.
      try{await trackAccountResponse(env,await cached.clone().text(),route,match);}
      catch(e){if(e?.message==='Wrong account')return json({error:'RR account could not be tracked'},503);
        console.error('RR account enrolment failed');}
    }
    if(scanId){
      try{await observeCoverageResponse(env,scanId,route,match,url,await cached.clone().text());}
      catch{/* Never certify a page whose archive/evidence write failed. */}
    }
    // The upstream account check can stay cached, but newly backfilled names
    // and progress must be visible immediately rather than an hour later.
    if (route.nameHistory && storedNameHistory.history.length) {
      try {
        const body = await cached.json();
        body.data.history = storedNameHistory.history;
        body.data.backfill = storedNameHistory.backfill;
        const res = json(body,200); res.headers.set('X-Proxy-Cache','HIT');res.headers.set('Cache-Control','no-store');return res;
      } catch { return json({error:'Name history storage unavailable'},503); }
    }
    if (route.matchList && archivePuuid && !scanId) {
      context.waitUntil(cached.clone().text().then(body => saveMatchArchivePage(env, body, archivePuuid)).catch(() => {}));
    }
    const res = new Response(cached.body, cached);
    res.headers.set("X-Proxy-Cache", "HIT");
    return res;
  }

  // The archive is shared: a match another search already saved costs nothing.
  // A detail HenrikDev recently said it does not have is not bought again.
  let archived=null;
  const archivedResponse=async()=>{
    const body=JSON.stringify({status:200,data:archived.match});
    if(scanId){
      try{await observeCoverageResponse(env,scanId,route,match,url,body);}
      catch{/* Never certify a page whose archive/evidence write failed. */}
    }
    const headers={'Content-Type':'application/json'};
    if(archived.current&&!workflow)context.waitUntil(cache.put(cacheKey,
      new Response(body,{headers:{...headers,'Cache-Control':`public, max-age=${route.cacheTtl}`}})));
    return new Response(body,{headers:{...headers,'X-Proxy-Cache':'ARCHIVE'}});
  };
  if(route.matchDetail&&env.APP_DB){
    try{archived=await archivedMatchDetail(env,match[2]);}catch{/* Upstream still has it. */}
    if(archived?.current)return archivedResponse();
    if((await unavailableMatches(env.APP_DB,[{id:match[2],region:match[1]}])).size){
      if(archived)return archivedResponse();
      const res=json({errors:[{code:0,message:'Match not found'}]},404);
      res.headers.set('Cache-Control','no-store');return res;
    }
  }

  // Cache and D1-only responses have already returned. Reserve a distinct slot
  // atomically for the selected key immediately before a real upstream call.
  // A collector call waits on its own pool only. It used to borrow site-key
  // units while 30 stayed free, which left every visitor window at about 32:
  // too few for a search to reach its first history page (live test, 25 Nov
  // 2026, docs/profile-quota-reserve.md). Teammate-name refreshes spend the
  // collector's workflow key, never the visitors' public quota. Without that
  // key configured (local development) they stay on the public key.
  const namePool=!workflow&&!!env.HENRIK_WORKFLOW_KEY&&teammateLookup;
  // A search's account lookup may use the public reserve
  // (lib/upstream-pacing.mjs PUBLIC_PROFILE_RESERVE); teammate names may not.
  const profileLookup=!workflow&&!!route.trackAccount&&!teammateLookup;
  // The most this call can cost in HenrikDev units, held while it is in
  // flight (lib/upstream-cost.mjs).
  const cost=maxUnits(route,match,url,requestPath);
  let permit;
  try{
    if(namePool||workflow)permit=await acquireWorkflowPermit(env.APP_DB,{units:cost});
    else permit=await (match.fast?acquireFastHealPermit:route.rrBackfill||route.rankHeal?acquireBackfillPermit:profileLookup?acquireProfilePermit:acquirePublicPermit)(env.APP_DB,{units:cost});
  }catch(error){logGateFailure('admission',requestPath,error);return json({error:'Upstream quota storage unavailable'},503);}
  if(workflow&&!permit.retryAfterMs)admission.pool='workflow';
  const upstreamKey=namePool?env.HENRIK_WORKFLOW_KEY:henrikKey;
  const ownPool=namePool||workflow;
  // Public-pool diagnostics (lib/public-quota-audit.mjs): written after the
  // response, and a failed write never affects it.
  const routeLabel=requestPath.split('/')[1]||'';
  const auditPublic=fields=>{
    const job=(async()=>{
      let gateRemaining=fields.gateRemaining;
      if(gateRemaining===undefined)gateRemaining=(await env.APP_DB.prepare('SELECT remaining FROM rate_quota WHERE id=1').first())?.remaining??null;
      await recordPublicQuotaEvent(env.APP_DB,{...fields,gateRemaining,route:routeLabel,profile:profileLookup,cost});
    })().catch(()=>{});
    context.waitUntil?.(job);
  };
  // A search's account lookup is answered live or not at all: a refusal is
  // recorded and the client waits for the quota like any other call.
  const refuseProfile=retryAfterMs=>{
    auditPublic({event:'profile-refused',retryAfterMs});
    return json({error:'Rate limited',retryAfterMs},429);
  };
  if(permit.retryAfterMs){
    if(route.nameHistory&&storedNameHistory.history.length)return savedNameHistoryResponse(storedNameHistory,'SAVED-REFRESH-DEFERRED',true);
    if(profileLookup)return refuseProfile(permit.retryAfterMs);
    return json({error:'Rate limited',retryAfterMs:permit.retryAfterMs},429);
  }

  const upstreamUrl = UPSTREAM + route.upstream(match) + url.search;
  const observedAt = new Date().toISOString();
  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: { Authorization: upstreamKey, Accept: "application/json" },
    });
  } catch (e) {
    // No response will release this call's lease; give the place back now.
    try { await (ownPool ? releaseWorkflowLease : releasePublicLease)(env.APP_DB, permit.startedAt); } catch {}
    if (route.nameHistory && storedNameHistory.history.length) {
      return savedNameHistoryResponse(storedNameHistory, 'SAVED-REFRESH-DEFERRED', true);
    }
    return json({ error: "Upstream fetch failed" }, 502);
  }

  // Learn from this call's real headers regardless of outcome, and persist
  // for every other concurrent/future request to read.
  const parsed = parseUpstreamQuota(upstream.headers);
  const retry=upstream.headers.get('retry-after');
  const retryAfterMs=retry==null?0:/^\d+$/.test(retry)?Number(retry)*1000:Math.max(0,Date.parse(retry)-Date.now())||0;
  let upstreamRetryMs=0;
  try{upstreamRetryMs=await (ownPool?observeWorkflowQuota:observePublicQuota)(env.APP_DB,parsed,
    {startedAt:permit.startedAt,status:upstream.status,retryAfterMs,
      expectedRemaining:permit.quota.remaining,expectedResetAt:permit.quota.resetAt,
      runId:namePool?SITE_NAME_LOOKUP_RUN:ownPool?request.headers.get('X-Workflow-Run'):null});}
  catch(error){
    // The call is already paid for: a 503 here would throw its answer away and
    // have the browser buy it again. The lease stays held until it expires.
    logGateFailure('update',requestPath,error);
    upstreamRetryMs=Math.max(NO_HEADER_429_WAIT_MS,retryAfterMs);
  }
  if(!ownPool){
    const event=publicQuotaEvent(parsed,upstream.status);
    if(event)auditPublic({event,gateRemaining:permit.quota.remaining,headerRemaining:parsed.remaining,
      resetAt:parsed.resetAt,retryAfterMs:upstream.status===429&&retry!=null?retryAfterMs:null});
  }

  if (upstream.status === 429) {
    if (route.nameHistory && storedNameHistory.history.length) {
      return savedNameHistoryResponse(storedNameHistory, 'SAVED-REFRESH-DEFERRED', true);
    }
    if (profileLookup) return refuseProfile(upstreamRetryMs);
    return json({ error: "Rate limited", retryAfterMs: upstreamRetryMs }, 429);
  }

  let bodyText = await upstream.text();
  const contentType = upstream.headers.get("Content-Type") || "application/json";
  if(match.stored){
    // Anything but a page that can be saved as it is sends the collector to
    // the live window. A 404 here is no failed account check.
    let list=null;
    if(upstream.status===200)try{list=JSON.parse(bodyText)?.data;}catch{/* invalid_page */}
    try{
      const data=upstream.status===200
        ?await collectStoredRR(env.APP_DB,list,{region:match[1],platform:match[2],puuid:match[3]})
        :{puuid:match[3],platform:match[2],stored:true,live:`http_${upstream.status}`};
      const res=json({data},200);res.headers.set('Cache-Control','no-store');return res;
    }catch{
      console.error('Stored RR poll could not be saved');
      return storageFailure('RR corpus could not be saved');
    }
  }
  // A probe's miss is not a failed account check.
  if(route.rrCollect&&match.probe&&[400,403,404].includes(upstream.status))
    return json({data:{puuid:match[3],region:match[1],found:false}},200);
  if(route.rrCollect&&[400,403,404].includes(upstream.status)){
    try{await env.APP_DB.prepare('INSERT INTO rr_candidate_checks(puuid,platform,checked_at) VALUES(?1,?2,?3) ON CONFLICT(puuid,platform) DO UPDATE SET checked_at=excluded.checked_at')
      .bind(match[3],match[2],new Date().toISOString()).run();}
    catch{return storageFailure('RR discovery retry could not be saved');}
  }
  if(route.rrHeal&&(upstream.status===200||upstream.status===404)){
    // 404: no stored history for this account; an empty page still lets the
    // gap be verified (or retried later) instead of failing the collector.
    let list=[];
    if(upstream.status===200){
      try{list=JSON.parse(bodyText)?.data;storedGapEntries(list,match.gap);}
      catch{return json({error:'Invalid stored RR history'},502);}
    }
    try{
      const data=await healRR(env.APP_DB,match.gap,list,{page:match.page});
      const res=json({data},200);res.headers.set('Cache-Control','no-store');return res;
    }catch{
      console.error('RR gap healing could not be saved');
      return storageFailure('RR gap could not be saved');
    }
  }
  if(route.rrBackfill&&(upstream.status===200||upstream.status===404)){
    // 404: HenrikDev stores nothing for this account, so there is nothing to add.
    let list=[];
    if(upstream.status===200){
      try{list=JSON.parse(bodyText)?.data;}catch{list=null;}
    }
    try{return rrBackfillResponse(match[1],await saveRRBackfillPage(env.APP_DB,match[1],match.state,list));}
    catch(e){
      if(e?.message==='Invalid stored RR history')return json({error:e.message},502);
      console.error('RR backfill page could not be saved');
      return storageFailure('RR backfill page could not be saved');
    }
  }
  if(route.rankHeal&&[200,400,403,404].includes(upstream.status)){
    // Anything but a list: HenrikDev has no history for this account.
    let list=[];
    if(upstream.status===200){
      try{const {data}=JSON.parse(bodyText);list=match.step.page?data:data.history;}catch{list=null;}
    }
    try{return rankHealResponse(await saveHeal(env.APP_DB,match[1],match.step,list));}
    catch(e){
      if(e?.message==='Invalid RR history')return json({error:e.message},502);
      console.error('Healed ranks could not be saved');
      return storageFailure('Healed ranks could not be saved');
    }
  }
  if(route.rrFeature&&upstream.status===404){
    try{
      await env.APP_DB.prepare("INSERT INTO rr_feature_retry(puuid,match_id,next_attempt_at) VALUES(?1,?2,datetime('now','+1 day')) ON CONFLICT(puuid,match_id) DO UPDATE SET attempts=rr_feature_retry.attempts+1,next_attempt_at=datetime('now',CASE WHEN rr_feature_retry.attempts=1 THEN '+3 days' ELSE '+7 days' END)")
        .bind(match[2],match[3]).run();
      const deferred=await env.APP_DB.prepare('SELECT next_attempt_at FROM rr_feature_retry WHERE puuid=?1 AND match_id=?2').bind(match[2],match[3]).first();
      const res=json({data:{puuid:match[2],match_id:match[3],saved:false,deferred:true,
        reason:'upstream_match_not_found',retry_at:deferred.next_attempt_at}},200);
      res.headers.set('Cache-Control','no-store');return res;
    }
    catch{return storageFailure('RR retry could not be saved');}
  }

  if(route.matchDetail&&upstream.status===404&&scanId){
    try{await noteMissingMatch(env.APP_DB,scanId,match[2],match[1]);}
    catch{/* Before migration 0023, or D1 unavailable: asked again next time. */}
  }
  if(route.matchDetail&&upstream.status===404&&archived)return archivedResponse();

  if (route.nameHistory && upstream.status >= 500 && storedNameHistory.history.length) {
    return savedNameHistoryResponse(storedNameHistory, 'SAVED-REFRESH-DEFERRED', true);
  }

  if (upstream.status === 404 && route.nameBackfill && match.state.phase!=='matches') {
    try {
      const backfill=match.state.phase==='stored-detail'
        ?await skipStoredMatchDetail(env.APP_DB,match[1],match.state)
        :await saveStoredBackfillPage(env.APP_DB,match[1],match.state,{data:[],results:{after:0}});
      const history=await readNameHistory(env.APP_DB,match[1]);
      const res=json({data:{puuid:match[1],backfill,history}},200);
      res.headers.set('Cache-Control','no-store');return res;
    } catch {
      console.error('Unavailable stored history could not be completed');
      return storageFailure('Name backfill page unavailable');
    }
  }

  if (upstream.status === 200 && route.nameBackfill) {
    let payload;
    try { payload=JSON.parse(bodyText); } catch {}
    if (match.state.phase==='stored-detail'?!payload?.data||Array.isArray(payload.data):!Array.isArray(payload?.data))
      return json({error:'Invalid match history response'},502);
    try {
      const backfill=match.state.phase==='stored-detail'
        ?await saveStoredMatchDetail(env.APP_DB,match[1],match.state,payload.data)
        :match.state.phase==='stored'
          ?await saveStoredBackfillPage(env.APP_DB,match[1],match.state,payload)
          :await saveBackfillPage(env.APP_DB,match[1],match.state,payload.data);
      const history=await readNameHistory(env.APP_DB,match[1]);
      const res=json({data:{puuid:match[1],backfill,history}},200);
      res.headers.set('Cache-Control','no-store');return res;
    } catch {
      console.error('Name backfill page could not be saved');
      return storageFailure('Name backfill page unavailable');
    }
  }

  if (upstream.status === 200 && route.nameHistory) {
    let account;
    try { account = JSON.parse(bodyText).data; } catch {}
    if (account?.puuid?.toLowerCase() !== match[1] || !account?.name || !account?.tag) {
      return json({ error: "Invalid account response" }, 502);
    }
    try {
      const history = await observeName(env.APP_DB, { ...account, puuid: match[1], platform: match.platform }, observedAt);
      const backfill = await backfillState(env.APP_DB,match[1]);
      bodyText = JSON.stringify({ data: { puuid: match[1], region: account.region, history, backfill } });
    } catch {
      // Do not report a successful daily check if the observation wasn't saved.
      console.error('Name history persistence failed');
      return storageFailure("Name history storage unavailable");
    }
  }

  if (upstream.status === 200 && route.matchList && archivePuuid && !scanId) {
    context.waitUntil(saveMatchArchivePage(env, bodyText, archivePuuid).catch(() => {}));
  }

  if(upstream.status===200&&scanId){
    try{await observeCoverageResponse(env,scanId,route,match,url,bodyText);}
    catch{/* Match fetching remains available; failed evidence cannot certify coverage. */}
  }

  // Set when a D1 side effect failed but the upstream body is still served:
  // that body must not be edge-cached in place of the merged/tracked one.
  // Also set while an RR backfill is unfinished.
  let unsaved = false;
  if (upstream.status === 200 && route.persistRRHistory) {
    try{
      const merged = await mergeRRHistory(env, bodyText, {
        region: match[1], platform: match[2],puuid:route.byPuuid?match[3].toLowerCase():null,
      });
      bodyText = merged.body;
      // A cached copy would hide the payouts a running backfill adds.
      if (merged.backfill) unsaved = true;
    }catch(e){
      if(e?.message==='Wrong RR account')return json({error:'RR corpus could not be saved'},503);
      // The quota is already spent: serve the fresh upstream window unmerged
      // rather than a 503 the browser would retry against upstream again.
      console.error('Profile RR corpus persistence failed');
      unsaved = true;
    }
  }

  if(upstream.status===200&&route.trackAccount&&!match.noTrack){
    try{await trackAccountResponse(env,bodyText,route,match);}
    catch(e){
      if(e?.message==='Wrong account')return json({error:'RR account could not be tracked'},503);
      console.error('RR account enrolment failed');
      unsaved = true;
    }
    // A PUUID search asks for the name history next. This answer is the same
    // forced lookup that route would buy, so save the name it reports.
    if(route.accountByPuuid&&!workflow&&!teammateLookup&&env.APP_DB){
      try{await noteCurrentName(env.APP_DB,{...JSON.parse(bodyText).data,puuid:match[1]},observedAt,NAME_HISTORY_REFRESH_MS);}
      catch{console.error('Current name could not be saved');}
    }
  }

  if(upstream.status===200&&(route.rrCollect||route.rrFeature)){
    try{
      const payload=JSON.parse(bodyText);
      let data;
      if(route.rrCollect)data=await collectRR(env.APP_DB,payload,{region:match[1],platform:match[2],puuid:match[3],probe:match.probe});
      else{
        if(payload.data?.metadata?.match_id?.toLowerCase()!==match[3])throw new Error('Wrong match');
        const also=await saveMatchFeatures(env.APP_DB,payload.data,match[2]);
        if(match.discover)await discoverMatchPlayers(env.APP_DB,payload.data,match.discoveryScope);
        data={puuid:match[2],match_id:match[3],saved:true,also};
      }
      const res=json({data},200);res.headers.set('Cache-Control','no-store');return res;
    }catch{
      console.error('RR corpus persistence failed');
      return storageFailure('RR corpus could not be saved');
    }
  }

  const res = new Response(bodyText, {
    status: upstream.status,
    headers: { "Content-Type": contentType },
  });
  res.headers.set("X-Proxy-Cache", "MISS");
  if (workflow || unsaved || route.nameHistory || route.nameBackfill) res.headers.set('Cache-Control','no-store');
  // Deliberately no rate-limit headers of any kind on the response — that's
  // the whole point of this rewrite. The client only ever sees success or a
  // 429 with retryAfterMs in the body.

  if (upstream.status === 200 && !workflow && !unsaved && !route.nameBackfill && !route.rrCollect && !route.rrFeature && !route.rrHeal) {
    const cacheCopy = ttl => new Response(bodyText, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": `public, max-age=${ttl}`,
      },
    });
    context.waitUntil(cache.put(cacheKey, cacheCopy(teammateLookup ? route.teammateTtl : route.cacheTtl)));
    // A profile search also renews the name shown to this player's duos.
    if (route.accountByPuuid && !teammateLookup) context.waitUntil(cache.put(identityKey('teammate-v1'), cacheCopy(route.teammateTtl)));
  }

  return res;
}

export async function onRequestPost(rawContext){
  const {request,env}=withD1RetryContext(rawContext);
  const postUrl=new URL(request.url);
  if(postUrl.pathname.slice(PREFIX.length)==='/match-archive-migrate'){
    // Moves already-trusted D1 payloads to R2; nothing is read from the body.
    if(!env.HENRIK_WORKFLOW_KEY||!await workflowAuthorized(request,env.HENRIK_WORKFLOW_KEY))
      return json({error:'Unauthorized workflow request'},401);
    if(!env.APP_DB||!env.MATCH_BUCKET)return json({error:'Match archive storage unavailable'},503);
    const param=(name,fallback)=>Number(postUrl.searchParams.get(name)??fallback);
    const after=param('after',0),limit=param('limit',40),before=param('before',Number.MAX_SAFE_INTEGER);
    if(![after,limit,before].every(Number.isSafeInteger)||after<0||before<=after||limit<1||limit>100)
      return json({error:'Invalid migration request'},400);
    try{
      const res=json({data:await migrateMatchArchive(env,after,limit,before)},200);
      res.headers.set('Cache-Control','no-store');return res;
    }catch(error){
      console.error('Match archive migration step failed');
      return json({error:'Match archive migration step failed',detail:String(error?.message||error).slice(0,200)},503);
    }
  }
  const match=postUrl.pathname.slice(PREFIX.length).match(MATCH_COVERAGE_ROUTE);
  if(!match)return json({error:'Unknown route'},404);
  if(!env.APP_DB)return json({error:'Coverage storage unavailable'},503);
  let body;
  try{
    // No match data, counts, or browser assertions are accepted here.
    const reader=request.body?.getReader();
    if(!reader)return json({error:'Invalid coverage request'},400);
    const decoder=new TextDecoder();
    let text='',bytes=0;
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        bytes+=value.byteLength;
        if(bytes>256){await reader.cancel();return json({error:'Invalid coverage request'},400);}
        text+=decoder.decode(value,{stream:true});
      }
      text+=decoder.decode();
    }finally{reader.releaseLock();}
    body=JSON.parse(text);
  }catch{return json({error:'Invalid coverage request'},400);}
  if(!new RegExp(`^${UUID}$`,'i').test(body?.scanId||'')||Object.keys(body).some(key=>key!=='scanId'))
    return json({error:'Invalid coverage request'},400);
  try{
    const res=json({data:await finishCoverageScan(env.APP_DB,coverageScope(match),body.scanId)},200);
    res.headers.set('Cache-Control','no-store');return res;
  }catch{return json({error:'Coverage storage unavailable'},503);}
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// A D1 write that failed after the upstream call already spent quota (for
// example when the database is at its size limit). Retrying cannot succeed
// sooner and spends another upstream call, so callers are told not to.
function storageFailure(error) {
  const res = json({ error, storage: "unavailable" }, 503);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
