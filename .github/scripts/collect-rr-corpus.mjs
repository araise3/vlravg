// RR corpus collector (docs/rr-corpus.md, docs/rr-collector-gap-healing.md).
//
// One run is a continuous scheduler for up to ~5.5 hours. Four workers share
// the site's paced proxy and always take the most important task:
//   1. polls that are due, most overdue first relative to each player's own
//      interval (lib/rr-activity.mjs pollingPolicy). A poll reads HenrikDev's
//      stored RR history (1 unit) and goes on to the live window (2 units)
//      only when that page proves nothing; one stored poll in AUDIT_POLLS is
//      checked against the live window (docs/rr-collector-stored-polls.md);
//   2. gap heals: a poll whose live window did not reach the saved history
//      queued an rr_gaps row; /api/rr-heal fills it from HenrikDev's stored
//      RR history. While polls are due, every HEAL_EVERY-th task is a heal;
//   3. with calls to spare: match features for recent payouts and discovery
//      probes of recent opponents.
// Players are re-read from D1 every RELOAD_MS (new enrolments and visitors'
// own fetches count as polls): only the accounts that may have changed, with a
// full read at the start and every few hours (createTrackedLoader). Once a day
// the run also scans the players whose saved history changed for rank
// discontinuities; once a week it scans every player and writes the act/tier
// census (D1 only, paced).
//
// Failures never end the run: a failed poll or heal is retried later in the
// same run, and anything unfinished stays in D1 for the next one. Only a
// configuration error (pacing not deployed, key mismatch) or D1 refusing
// writes stops it, and only those fail the workflow.
import {pathToFileURL} from 'node:url';
import {mkdir,writeFile,appendFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {refreshPlayer,requestJSON,createStorageBreaker} from './refresh-rr-history.mjs';
import {createRequestScheduler} from './request-scheduler.mjs';
import {d1Query,retryOnD1Overload,assertD1Headroom,pacedQuery,PACE_FACTOR,d1Governor,forEachPuuidRange,SLICE_TARGET_MS} from './d1-query.mjs';
import {readQuotaAudit,quotaCheckReport} from './workflow-quota-check.mjs';
import {createTrackedLoader,loadCandidates} from './rr-activity-query.mjs';
import {loadFeatureQueue} from './rr-feature-plan.mjs';
import {loadOpenGaps,gapSummary,readState,writeState,scanGaps,historyMarks,changedHistoryPlayers} from './rr-gap-queries.mjs';
import {pollingPolicy,comparePolling,selectDiscoveryCandidates} from '../../lib/rr-activity.mjs';
import {RR_PROBE_REGIONS,rrRegionGroup} from '../../lib/rr-corpus.mjs';

const MINUTE=60000,HOUR=60*MINUTE;
export const RELOAD_MS=30*MINUTE;
export const PLAN_MS=MINUTE;          // due list recomputed at most this often
export const HEAL_EVERY=5;            // while polls are due, one task in five heals
export const RETRY_MS=10*MINUTE;      // a failed poll or heal waits this long in the same run
export const AUDIT_POLLS=10;          // one stored poll in ten is checked live
// Stored polls stop for the rest of a run once this many checks found games
// stored history lacked, if they are also over this share of all checks.
export const AUDIT_MISSES=3,AUDIT_MISS_SHARE=0.05;
const ROSTER_MARGIN_MS=5*MINUTE;
export const FEATURE_BATCH=500;
export const FEATURE_RELOAD_MS=15*MINUTE;
export const DISCOVERY_LIMIT=40;
export const AUDIT_EVERY_MS=24*HOUR;
export const FULL_GAP_SCAN_EVERY_MS=7*24*HOUR;
export const CENSUS_EVERY_MS=7*24*HOUR;
const REGIONS=['eu','na','ap','kr','latam','br'];
const fatal=error=>['WORKFLOW_CONFIGURATION','WORKFLOW_STORAGE'].includes(error?.code);
const budget=error=>error?.code==='WORKFLOW_BUDGET';

// One poll through /api/rr-collect. Returns {status:'ok',receipt} |
// {status:'unavailable'} | {status:'failed',reason,retryable}; throws only
// fatal and budget errors.
// `stored`: read stored RR history first. The result then has source:'stored',
// or fallback: why the live window was needed after all. A good stored poll is
// checked against a live one when `audit` asks for it, or when a trusted match
// roster shows a ranked game the page does not have; `missed` is then the
// number of games only the live window had (null: the live poll failed).
export async function capturePlayer(player,{stored=false,audit=false,...options}){
  if(!stored||player.platform!=='pc'||!player.region)return captureLive(player,options);
  const {origin,fetchImpl,deadline=Infinity,now=Date.now,sleepImpl}=options;
  try{
    const result=await requestJSON(`${origin}/api/rr-collect/${player.region}/${player.platform}/${player.puuid}?stored=1`,fetchImpl,sleepImpl,{deadline,now});
    const receipt=result.data;
    if(!result.ok||receipt?.puuid!==player.puuid||(!receipt.live&&!receipt.checked_at))
      return {status:'failed',reason:result.reason||'invalid collection receipt',retryable:Boolean(result.retryable)};
    // A proxy from before stored polls ignores the parameter and polls live.
    if(!receipt.stored)return {status:'ok',receipt};
    if(receipt.live)return {...await captureLive(player,options),fallback:receipt.live};
    const rosterNewer=Date.parse(player.candidate_played_at)>Date.parse(receipt.newest_date)+ROSTER_MARGIN_MS;
    if(!audit&&!rosterNewer)return {status:'ok',source:'stored',receipt};
    const live=await captureLive(player,options);
    if(live.status!=='ok')return {status:'ok',source:'stored',receipt,missed:null};
    const missed=Number(live.receipt.new_games)||0;
    return {status:'ok',source:'stored',missed,receipt:{...live.receipt,new_games:(Number(receipt.new_games)||0)+missed}};
  }catch(error){
    if(fatal(error)||budget(error))throw error;
    return {status:'failed',reason:error.message,retryable:true};
  }
}

async function captureLive(player,{origin,fetchImpl,log=console.log,deadline=Infinity,now=Date.now,sleepImpl}){
  try{
    let region=player.region,platform=player.platform;
    if(!region||!platform){
      const discovered=await refreshPlayer(player,{origin,fetchImpl});
      region=discovered.name.data?.region||region;
      platform=discovered.rr.platform||platform;
    }
    if(!region||!platform)return {status:'failed',reason:'region/platform unavailable',retryable:false};
    const collect=()=>requestJSON(`${origin}/api/rr-collect/${region}/${platform}/${player.puuid}`,fetchImpl,sleepImpl,{deadline,now});
    let result=await collect();
    if(result.status===404){
      // The PUUID survives a region transfer; the stored shard may not. This
      // route forces an upstream account refresh. Retry only the reported shard.
      const account=await requestJSON(`${origin}/api/account-by-puuid/${player.puuid}`,fetchImpl,sleepImpl,{deadline,now});
      if(account.ok){
        const fresh=account.data?.region?.toLowerCase();
        if(account.data?.puuid?.toLowerCase()!==player.puuid||!REGIONS.includes(fresh))
          return {status:'failed',reason:'invalid account region response',retryable:false};
        if(fresh!==region){
          log(`RR region changed ${player.puuid}: ${region} -> ${fresh}`);
          region=fresh;player.region=fresh;
          result=await collect();
        }
      }else if(account.status!==404)return {status:'failed',reason:`Region lookup: ${account.reason}`,retryable:Boolean(account.retryable)};
      // The proxy durably recorded the failed probe; polling retries after it.
      if(result.status===404)return {status:'unavailable',region,platform};
    }
    if(!result.ok||result.data?.puuid!==player.puuid||!result.data.checked_at)
      return {status:'failed',reason:result.reason||'invalid collection receipt',retryable:Boolean(result.retryable)};
    player.platform=platform;
    if(result.data.transfer_probe){
      const moved=await probeRegions(player,region,platform,result.data.transfer_probe,{origin,fetchImpl,log,deadline,now,sleepImpl});
      if(moved)return {status:'ok',receipt:moved};
    }
    return {status:'ok',receipt:result.data};
  }catch(error){
    if(fatal(error)||budget(error))throw error;
    return {status:'failed',reason:error.message,retryable:true};
  }
}

// A stale window (docs/rr-collector-region-transfer.md): the account's
// newest saved payout is missing from its region's live window. Ask one
// region of every other group whether its window holds that payout; the
// first that does is saved and becomes the account's region. The proxy
// offers one probe round per saved head, so a failed round is not retried.
export async function probeRegions(player,region,platform,matchId,{origin,fetchImpl,log=console.log,deadline=Infinity,now=Date.now,sleepImpl}){
  for(const candidate of RR_PROBE_REGIONS){
    if(rrRegionGroup(candidate)===rrRegionGroup(region))continue;
    const result=await requestJSON(`${origin}/api/rr-collect/${candidate}/${platform}/${player.puuid}?probe=${matchId}`,fetchImpl,sleepImpl,{deadline,now});
    if(!result.ok){log(`RR region probe ${player.puuid} ${candidate} failed: ${result.reason}`);return null;}
    if(result.data?.puuid!==player.puuid)return null;
    if(result.data.found&&result.data.checked_at){
      log(`RR region changed ${player.puuid}: ${region} -> ${candidate} (live window holds ${matchId})`);
      player.region=candidate;
      return result.data;
    }
  }
  log(`RR region probe ${player.puuid}: no region holds ${matchId}`);
  return null;
}

// A list sweep (discovery probes, tests): every player once, workers in
// parallel, one retry pass for transient failures.
export async function collectPlayers(players,{origin,fetchImpl,log=console.log,concurrency=4,
  deadline=Infinity,now=Date.now,retryPass=true,sleepImpl}){
  let index=0,checked=0,gaps=0;
  const failures=[],unavailable=[];
  async function worker(){
    while(index<players.length&&now()<deadline){
      const player=players[index++];
      let result;
      try{result=await capturePlayer(player,{origin,fetchImpl,log,deadline,now,sleepImpl});}
      catch(error){if(budget(error))break;throw error;}
      if(result.status==='ok'){checked++;gaps+=result.receipt.possible_gap?1:0;}
      else if(result.status==='unavailable'){
        unavailable.push({puuid:player.puuid,region:result.region,platform:result.platform,reason:'upstream_account_unavailable'});
        log(`RR unavailable ${player.puuid}: ${result.region}/${result.platform}; retry after cooldown`);
      }else{failures.push({puuid:player.puuid,reason:result.reason,retryable:result.retryable});log(`RR FAILED ${player.puuid}: ${result.reason}`);}
    }
  }
  await Promise.all(Array.from({length:Math.min(concurrency,players.length)},worker));
  const retryIds=new Set(failures.filter(f=>f.retryable).map(f=>f.puuid));
  if(retryPass&&retryIds.size&&now()<deadline){
    const retried=await collectPlayers(players.filter(p=>retryIds.has(p.puuid)),{
      origin,fetchImpl,log,concurrency,deadline,now,retryPass:false,sleepImpl});
    for(let i=failures.length-1;i>=0;i--)if(retryIds.has(failures[i].puuid))failures.splice(i,1);
    failures.push(...retried.failures);unavailable.push(...retried.unavailable);checked+=retried.checked;gaps+=retried.gaps;
  }
  return {players:players.length,checked,gaps,failures,unavailable,deferred:players.length-checked-failures.length-unavailable.length};
}

// Fills one gap, page by page. {status} is the gap's new state, 'gone' when
// it was resolved elsewhere, or 'failed' (retried later).
export async function healGap(gap,{origin,fetchImpl,deadline=Infinity,now=Date.now,sleepImpl}){
  let recovered=0;
  for(let page=1;;){
    const result=await requestJSON(`${origin}/api/rr-heal/${gap.puuid}/${gap.after_match_id}?page=${page}`,fetchImpl,sleepImpl,{deadline,now});
    if(result.status===404)return {status:'gone',recovered};
    const data=result.data;
    if(!result.ok||data?.puuid!==gap.puuid||data.after_match_id!==gap.after_match_id)
      return {status:'failed',reason:result.reason||'invalid heal receipt',retryable:result.retryable!==false,recovered};
    recovered+=Number(data.recovered)||0;
    if(data.done)return {status:data.status,recovered,breaks:data.breaks};
    if(!(data.next_page>page))return {status:'failed',reason:'invalid heal page',retryable:true,recovered};
    page=data.next_page;
  }
}

async function collectFeature(row,{origin,fetchImpl,deadline,now,discover}){
  const result=await requestJSON(`${origin}/api/rr-feature/${row.region}/${row.puuid}/${row.match_id}${discover?'?discover=1':''}`,fetchImpl,undefined,{deadline,now});
  const valid=result.ok&&result.data?.match_id===row.match_id&&result.data?.puuid===row.puuid;
  if(valid&&result.data.saved===true)return {outcome:'saved',also:Array.isArray(result.data.also)?result.data.also:[]};
  if(valid&&result.data.deferred===true&&result.data.reason==='upstream_match_not_found'&&result.data.retry_at)return {outcome:'deferred',also:[]};
  return {outcome:'failed',also:[]};
}

// Matches of listed accounts (docs/rank-healing.md, "Listed accounts") that
// miss exact ranks and aren't planned yet, newest first. A match whose sent
// ranks are complete needs none.
export const RANK_PLAN_MATCHES=50,RANK_PLAN_BATCH=10; // batch: HEAL.matches in lib/rank-heal.mjs
const UNPLANNED_SQL=`SELECT a.player,h.match_id FROM lobby_rank_heal_players a
  CROSS JOIN rr_history h ON h.puuid=a.player AND h.date>=a.since
  WHERE EXISTS (SELECT 1 FROM match_archive m WHERE m.match_id=h.match_id)
    AND NOT EXISTS (SELECT 1 FROM lobby_rank_heals d WHERE d.match_id=h.match_id)
    AND NOT EXISTS (SELECT 1 FROM lobby_ranks l WHERE l.match_id=h.match_id AND l.status='verified'
      AND NOT EXISTS (SELECT 1 FROM json_each(l.players) p WHERE json_extract(p.value,'$.tier') IS NULL
        OR (json_extract(p.value,'$.tier')>=3 AND json_extract(p.value,'$.rr') IS NULL))
      AND NOT EXISTS (SELECT 1 FROM json_each(l.differences) d WHERE json_extract(d.value,'$.match')>=3))
  ORDER BY h.date DESC LIMIT 500`;

// Has the site plan some of them. Costs no HenrikDev request. `tried` keeps a
// match that cannot be planned from being sent again in the same run.
export async function planListedRanks(env,{origin,fetchImpl,tried,sleepImpl,deadline=Infinity,now=Date.now,query=retryOnD1Overload(d1Query)}){
  const rows=(await query(env,UNPLANNED_SQL,[])).filter(r=>!tried.has(r.player+r.match_id)).slice(0,RANK_PLAN_MATCHES);
  let planned=0;
  for(const player of new Set(rows.map(r=>r.player))){
    const ids=rows.filter(r=>r.player===player).map(r=>r.match_id);
    for(let i=0;i<ids.length;i+=RANK_PLAN_BATCH){
      const batch=ids.slice(i,i+RANK_PLAN_BATCH);
      const {ok,data,reason}=await requestJSON(`${origin}/api/lobby-ranks/heal`,fetchImpl,sleepImpl,{deadline,now,post:{player,ids:batch}});
      if(!ok||!data.available)throw new Error(reason||'the site does not heal this account');
      for(const id of batch)tried.add(player+id);
      planned+=batch.length;
    }
  }
  return planned;
}

// The scheduler. All D1 reads are injected so tests can run it offline.
// The browser persists the plan. Only the proxy advances a page or closes
// a lookup, so an interrupted workflow can resume from this same index.
export async function loadRankHeals(env,query=retryOnD1Overload(d1Query)){
  return query(env,`SELECT player FROM lobby_rank_heals
    WHERE next_try IS NOT NULL AND next_try<=?1
    GROUP BY player ORDER BY MAX(started) DESC,player LIMIT 500`,[Date.now()]);
}

export async function runCollector({origin,fetchImpl,deadline,now=Date.now,log=console.log,
  sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),concurrency=4,
  loadPlayers,loadGaps,loadRanks=async()=>[],loadFeatures=async()=>[],loadCandidates:loadProbes=async()=>[],
  featureLimit=FEATURE_BATCH,discoveryLimit=DISCOVERY_LIMIT,reloadMs=RELOAD_MS,sleepImpl}){
  const stats={
    polls:{done:0,failed:0,unavailable:0,newGames:0,gapsFound:0},
    // Polls answered by stored history alone, those that went on to the live
    // window by reason, and the live checks of stored answers.
    stored:{done:0,fallbacks:{},audits:0,auditsFailed:0,auditsMissed:0,missedGames:0,stopped:false},
    heals:{done:0,failed:0,recovered:0,healed:0,connected:0,incomplete:0,unresolved:0,gone:0},
    ranks:{pages:0,recovered:0,failed:0},
    features:{saved:0,shared:0,deferred:0,failed:0},
    discovery:{probed:0,enrolled:0,failed:0},
    reloads:0,failures:[],
  };
  const players=new Map();
  let gaps=[],features=[],probes=null,due=[],planned=0,loaded=0,reloading=false,featuresLoadedAt=-Infinity;
  const busy=new Set(),healing=new Set(),cooling=new Map();
  let ranks=[],readRanksAt=0,rankBusy=false,pollsSinceRank=0;
  const rankStorage=createStorageBreaker();
  let sinceHeal=0,sinceAudit=0;
  const keep=list=>stats.failures.length<200&&stats.failures.push(list);

  async function reload(){
    const rows=await loadPlayers();
    for(const row of rows){
      if(!row?.puuid)continue;
      const mine=players.get(row.puuid);
      // A poll this run made may be newer than the D1 read replica.
      if(mine&&Date.parse(mine.checked_at)>(Date.parse(row.checked_at)||0))
        players.set(row.puuid,{...row,checked_at:mine.checked_at,window_from:mine.window_from,
          last_played_at:mine.last_played_at>(row.last_played_at||'')?mine.last_played_at:row.last_played_at});
      else players.set(row.puuid,{...row});
    }
    const open=await loadGaps();
    const key=g=>`${g.puuid}:${g.after_match_id}`;
    const pending=new Set(gaps.map(key));
    for(const gap of open)if(!pending.has(key(gap))&&!healing.has(key(gap)))gaps.push(gap);
    if(probes==null&&discoveryLimit>0){
      try{probes=selectDiscoveryCandidates(await loadProbes(),[...players.values()],discoveryLimit,now());}
      catch(error){probes=[];log(`::warning::Discovery candidates unavailable: ${error.message}`);}
    }
    loaded=now();stats.reloads++;planned=0;
  }
  function plan(){
    const t=now();
    due=[];
    for(const player of players.values()){
      if(busy.has(player.puuid)||(cooling.get(player.puuid)||0)>t)continue;
      const policy=pollingPolicy(player,t);
      if(policy.due)due.push({...player,policy});
    }
    due.sort(comparePolling);
    planned=t;
  }
  async function next(){
    const t=now();
    // One reload at a time: `loaded` moves only when it finishes, so without
    // this every worker that asked meanwhile started its own copy of the
    // player read, and three at once overloaded D1 (24 Nov 2026,
    // docs/rr-collector-d1-load.md). Other workers carry on with the last plan.
    if(!reloading&&t-loaded>=reloadMs){
      reloading=true;
      try{await reload();}catch(error){if(fatal(error))throw error;log(`::warning::Player reload failed: ${error.message}`);loaded=t;}
      finally{reloading=false;}
    }
    if(t-planned>=PLAN_MS)plan();
    if(!rankBusy&&!ranks.length&&t>=readRanksAt){
      readRanksAt=t+5*MINUTE;
      try{ranks=(await loadRanks()).map(row=>row.player);}
      catch(error){log(`::warning::Lobby rank queue unavailable: ${error.message}`);}
    }
    // At most one page per 20 polls while busy. Spend spare slots before
    // feature work. Keep one rank request in flight across all workers.
    const gapReady=g=>(cooling.get(`gap:${g.puuid}:${g.after_match_id}`)||0)<=t&&!busy.has(g.puuid);
    if(!rankBusy&&ranks.length&&(pollsSinceRank>=20||(!due.length&&!gaps.some(gapReady)))){
      rankBusy=true;pollsSinceRank=0;
      return {type:'rank',id:ranks.shift()};
    }
    const healDue=()=>{const i=gaps.findIndex(gapReady);
      return i<0?null:gaps.splice(i,1)[0];};
    if(due.length&&sinceHeal<HEAL_EVERY-1){
      while(due.length){const p=due.shift();if(!busy.has(p.puuid)){sinceHeal++;return {type:'poll',player:players.get(p.puuid)||p};}}
    }
    const gap=healDue();
    if(gap){sinceHeal=0;return {type:'heal',gap};}
    while(due.length){const p=due.shift();if(!busy.has(p.puuid)){sinceHeal++;return {type:'poll',player:players.get(p.puuid)||p};}}
    if(!features.length&&featureLimit>0&&t-featuresLoadedAt>=FEATURE_RELOAD_MS){
      featuresLoadedAt=t;
      try{features=await loadFeatures(featureLimit);}catch(error){features=[];log(`::warning::Feature queue unavailable: ${error.message}`);}
    }
    if(features.length){
      // One fetch fills every tracked player of its match, so the match's
      // other rows wait for it instead of going to other workers.
      const row=features.shift(),others=features.filter(f=>f.match_id===row.match_id);
      if(others.length)features=features.filter(f=>f.match_id!==row.match_id);
      return {type:'feature',row,others};
    }
    if(probes?.length)return {type:'probe',player:probes.shift()};
    return null;
  }

  async function rankPage(id){
    try{
      const {ok,data,reason,storage}=await requestJSON(`${origin}/api/rank-heal/${encodeURIComponent(id)}`,fetchImpl,sleepImpl,
        {deadline,now,storageBreaker:rankStorage});
      if(!ok||typeof data.open!=='boolean'||!data.matches){
        stats.ranks.failed++;
        keep({type:'rank',reason:reason||'invalid rank response'});
        if(storage===false){
          // Includes LOBBY_RANKS_DISABLED. Leave other collection running.
          ranks=[];readRanksAt=now()+RETRY_MS;rankStorage.ok();
        }
        return;
      }
      stats.ranks.pages++;
      stats.ranks.recovered+=Object.keys(data.matches).length;
      if(data.open)ranks.push(id);
    }finally{rankBusy=false;}
  }

  async function poll(player){
    pollsSinceRank++;
    // Never polled, or missing at its last live poll: only the live window
    // (and the region check behind it) can tell.
    const stored=!stats.stored.stopped&&Date.parse(player.checked_at)>(Date.parse(player.failed_probe_at)||0);
    const audit=stored&&sinceAudit>=AUDIT_POLLS-1;
    if(audit)sinceAudit=0;
    const result=await capturePlayer(player,{stored,audit,origin,fetchImpl,log,deadline,now,sleepImpl});
    const t=now();
    countStored(player,result);
    if(result.status==='ok'){
      const r=result.receipt;
      stats.polls.done++;stats.polls.newGames+=Number(r.new_games)||0;
      const p=players.get(player.puuid)||player;
      p.checked_at=r.checked_at;p.window_from=r.window_from??null;p.failed_probe_at=null;
      if(r.newest_date&&(!p.last_played_at||r.newest_date>p.last_played_at))p.last_played_at=r.newest_date;
      // Until the next reload counts them from D1, new games raise the
      // weekly count so a binge shortens the next interval right away.
      p.games_7d=(Number(p.games_7d)||0)+(Number(r.new_games)||0);
      players.set(p.puuid,p);
      if(r.gap){
        stats.polls.gapsFound++;
        gaps.unshift({puuid:p.puuid,...r.gap,region:p.region,platform:p.platform,source:'window',status:'open',attempts:0,recovered:0});
      }
      if(stats.polls.done%250===0)log(`Polled ${stats.polls.done}; ${due.length} still due; ${gaps.length} gaps queued.`);
    }else if(result.status==='unavailable'){
      stats.polls.unavailable++;
      const p=players.get(player.puuid);if(p)p.failed_probe_at=new Date(t).toISOString();
    }else{
      stats.polls.failed++;keep({type:'poll',puuid:player.puuid,reason:result.reason});
      cooling.set(player.puuid,t+(result.retryable?RETRY_MS:6*HOUR));
      log(`Poll failed ${player.puuid}: ${result.reason}${result.retryable?'; retrying later':''}`);
    }
  }
  function countStored(player,result){
    const s=stats.stored;
    if(result.fallback)s.fallbacks[result.fallback]=(s.fallbacks[result.fallback]||0)+1;
    if(result.source!=='stored')return;
    s.done++;
    if(result.missed===undefined){sinceAudit++;return;}
    if(result.missed===null){s.auditsFailed++;return;}
    s.audits++;
    if(!result.missed)return;
    s.auditsMissed++;s.missedGames+=result.missed;
    log(`Stored history lacked ${result.missed} live games of ${player.puuid}.`);
    if(!s.stopped&&s.auditsMissed>=AUDIT_MISSES&&s.auditsMissed>s.audits*AUDIT_MISS_SHARE){
      s.stopped=true;
      log(`::warning::Stored history lacked live games in ${s.auditsMissed} of ${s.audits} checks; polling live for the rest of this run.`);
    }
  }
  async function heal(gap){
    const key=`${gap.puuid}:${gap.after_match_id}`;
    healing.add(key);
    try{
      const result=await healGap(gap,{origin,fetchImpl,deadline,now,sleepImpl});
      stats.heals.recovered+=result.recovered||0;
      if(result.status==='failed'){
        stats.heals.failed++;keep({type:'heal',puuid:gap.puuid,after:gap.after_match_id,reason:result.reason});
        cooling.set(`gap:${key}`,now()+RETRY_MS);gaps.push(gap);
        log(`Heal failed ${key}: ${result.reason}; retrying later`);
      }else{
        stats.heals.done++;
        if(result.status in stats.heals)stats.heals[result.status]++;
        if(result.recovered)log(`Healed ${key}: ${result.recovered} payouts recovered from stored history (${result.status}).`);
      }
    }finally{healing.delete(key);}
  }
  async function feature(row,others=[]){
    const {outcome,also}=await collectFeature(row,{origin,fetchImpl,deadline,now,discover:stats.features.saved+stats.features.deferred<50});
    stats.features[outcome]++;
    const filled=new Set(also),left=others.filter(f=>!filled.has(f.puuid));
    stats.features.shared+=others.length-left.length;
    features.unshift(...left);
    if(outcome==='failed')keep({type:'feature',puuid:row.puuid,match:row.match_id});
  }
  async function probe(player){
    const result=await capturePlayer(player,{origin,fetchImpl,log,deadline,now,sleepImpl});
    stats.discovery.probed++;
    if(result.status==='ok')stats.discovery.enrolled++;else if(result.status==='failed')stats.discovery.failed++;
  }

  let stop=null;
  async function worker(){
    while(!stop&&now()<deadline){
      let task;
      try{task=await next();}catch(error){stop=error;break;}
      if(!task){await sleep(Math.min(30000,Math.max(0,deadline-now())));continue;}
      const owner=task.player?.puuid||task.gap?.puuid||task.row?.puuid||`rank:${task.id}`;
      busy.add(owner);
      try{
        if(task.type==='poll')await poll(task.player);
        else if(task.type==='heal')await heal(task.gap);
        else if(task.type==='rank')await rankPage(task.id);
        else if(task.type==='feature')await feature(task.row,task.others);
        else await probe(task.player);
      }catch(error){
        if(budget(error)){if(task.type==='heal')gaps.push(task.gap);break;}
        if(fatal(error)){stop=error;break;}
        // Anything unexpected stays visible and is retried, never fatal.
        log(`::warning::${task.type} task failed: ${error.message}`);keep({type:task.type,owner,reason:error.message});
        if(task.type==='poll')cooling.set(owner,now()+RETRY_MS);
        if(task.type==='heal'){cooling.set(`gap:${task.gap.puuid}:${task.gap.after_match_id}`,now()+RETRY_MS);gaps.push(task.gap);}
      }finally{busy.delete(owner);}
    }
  }
  // D1 overloads are already retried inside the reads; a network failure at
  // startup gets three more chances before the run gives up.
  for(let attempt=1;;attempt++){
    try{await reload();break;}
    catch(error){
      if(fatal(error)||attempt>=4||now()+30000>=deadline)throw error;
      log(`::warning::Initial player load failed (${error.message}); retrying in 30 s.`);await sleep(30000);
    }
  }
  plan();
  log(`Tracking ${players.size} accounts; ${due.length} due now; ${gaps.length} gaps to heal; ${probes?.length||0} discovery probes.`);
  await Promise.all(Array.from({length:concurrency},worker));
  if(stop)throw stop;
  // What the next run starts with.
  plan();
  const t=now(),cohorts={},overdue={};let late=0;
  for(const player of players.values()){
    const policy=pollingPolicy(player,t);
    cohorts[policy.cohort]=(cohorts[policy.cohort]||0)+1;
    if(policy.urgency>=2){late++;overdue[policy.cohort]=(overdue[policy.cohort]||0)+1;}
  }
  return {...stats,tracked:players.size,cohorts,
    backlog:{due:due.length,overdue2x:late,overdueByCohort:overdue,gapsQueued:gaps.length,
      featuresQueued:features.length,probesLeft:probes?.length||0}};
}

// ── Daily audit: act/tier census and gap scan (D1 only) ──
// The census parses every rr_history row. As one statement it overloaded D1
// (7429) and blocked the site's queries; it runs in PUUID slices, paced by
// the D1 time each slice reported (docs/rr-collector-d1-load.md). A PUUID
// falls in exactly one slice, so per-slice distinct players add up.
const RANK_SUMS=['payouts','players','placements','with_features','gains','losses','reported_start','bonus_known',
  'bonus_nonzero','afk_penalty_known','rr_penalty_known','map_forgiveness_known','placement_known','stored'];
export function mergeRankSlices(slices){
  const groups=new Map();
  for(const rows of slices)for(const row of rows){
    const key=JSON.stringify([row.season_id,row.act,row.ending_tier]);
    const group=groups.get(key);
    if(!group){groups.set(key,{...row});continue;}
    for(const field of RANK_SUMS)group[field]=(Number(group[field])||0)+(Number(row[field])||0);
    if(row.first_game!=null&&(group.first_game==null||row.first_game<group.first_game))group.first_game=row.first_game;
    if(row.latest_game!=null&&(group.latest_game==null||row.latest_game>group.latest_game))group.latest_game=row.latest_game;
  }
  // Match SQLite's ORDER BY act,ending_tier: NULLs first, then ascending.
  const order=(a,b)=>a===b?0:a==null?-1:b==null?1:a<b?-1:1;
  return [...groups.values()].sort((a,b)=>order(a.act,b.act)||order(a.ending_tier,b.ending_tier));
}
// The first guess at the number of PUUID ranges; they then resize to about
// SLICE_TARGET_MS of D1 time each (forEachPuuidRange). One 1/64 range
// measured 248 ms on 23 Nov 2026.
export const CENSUS_SLICES=64;
const rankSliceSql=where=>`SELECT json_extract(h.data,'$.season.id') AS season_id,
    json_extract(h.data,'$.season.short') AS act,json_extract(h.data,'$.tier.id') AS ending_tier,
    COUNT(*) AS payouts,COUNT(DISTINCT h.puuid) AS players,
    MIN(h.date) AS first_game,MAX(h.date) AS latest_game,
    SUM(CASE WHEN json_extract(h.data,'$.is_placement_match')=1 THEN 1 ELSE 0 END) AS placements,
    SUM(CASE WHEN f.match_id IS NOT NULL THEN 1 ELSE 0 END) AS with_features,
    SUM(CASE WHEN json_extract(h.data,'$.last_change')>0 THEN 1 ELSE 0 END) AS gains,
    SUM(CASE WHEN json_extract(h.data,'$.last_change')<0 THEN 1 ELSE 0 END) AS losses,
    SUM(CASE WHEN json_type(h.data,'$.tier_before_update.id')='integer' AND json_type(h.data,'$.rr_before_update') IN ('integer','real') THEN 1 ELSE 0 END) AS reported_start,
    SUM(CASE WHEN json_type(h.data,'$.rr_performance_bonus') IN ('integer','real') THEN 1 ELSE 0 END) AS bonus_known,
    SUM(CASE WHEN json_extract(h.data,'$.rr_performance_bonus')<>0 THEN 1 ELSE 0 END) AS bonus_nonzero,
    SUM(CASE WHEN json_type(h.data,'$.afk_penalty') IN ('integer','real') THEN 1 ELSE 0 END) AS afk_penalty_known,
    SUM(CASE WHEN json_type(h.data,'$.rr_penalty') IN ('integer','real') THEN 1 ELSE 0 END) AS rr_penalty_known,
    SUM(CASE WHEN json_type(h.data,'$.new_map_incentive_rr_forgiven') IN ('integer','real') THEN 1 ELSE 0 END) AS map_forgiveness_known,
    SUM(CASE WHEN json_type(h.data,'$.is_placement_match') IN ('true','false') THEN 1 ELSE 0 END) AS placement_known,
    SUM(CASE WHEN json_extract(h.data,'$.vlravg_source')='stored-mmr-history' THEN 1 ELSE 0 END) AS stored
    FROM rr_history h LEFT JOIN rr_match_features f ON f.puuid=h.puuid AND f.match_id=h.match_id
    ${where}
    GROUP BY season_id,act,ending_tier`;

export async function corpusReport(env,query=retryOnD1Overload(d1Query),
  {slices=CENSUS_SLICES,targetMs=SLICE_TARGET_MS,pauseMs=500,factor=PACE_FACTOR,sleep}={}){
  const paced=pacedQuery(query,{factor,minPauseMs:pauseMs,sleep});
  const results=[];
  const ranges=await forEachPuuidRange(async(lo,hi)=>{
    const rows=await paced(env,rankSliceSql('WHERE h.puuid>=?1 AND h.puuid<?2'),[lo,hi]);
    results.push(rows);
    return rows;
  },{parts:slices,targetMs});
  const ranks=mergeRankSlices(results);
  const latest=ranks.filter(row=>row.season_id&&row.latest_game).sort((a,b)=>Date.parse(b.latest_game)-Date.parse(a.latest_game))[0];
  const currentRows=latest?ranks.filter(row=>row.season_id===latest.season_id):[];
  const currentAct=latest?{id:latest.season_id,act:latest.act,
    first_game:currentRows.map(row=>row.first_game).sort()[0],latest_game:latest.latest_game,
    payouts:currentRows.reduce((n,row)=>n+row.payouts,0),placements:currentRows.reduce((n,row)=>n+row.placements,0)}:null;
  const competitiveUpdates={};
  for(const field of ['payouts','reported_start','bonus_known','bonus_nonzero','afk_penalty_known','rr_penalty_known','map_forgiveness_known','placement_known','stored']){
    competitiveUpdates[field]=ranks.reduce((sum,row)=>sum+(Number(row[field])||0),0);
  }
  return {at:new Date().toISOString(),currentAct,ranks,competitiveUpdates,ranges,
    note:'Rank buckets use ending tier for collection monitoring. Model evaluation reconstructs starting rank and excludes ambiguous rows. "stored" counts payouts filled from stored RR history.'};
}

// Runs at most once a day, recorded in rr_collector_state, beside the polling.
// Both passes read all of rr_history, about 13.5M rows on 25 Nov 2026
// (docs/rr-collector-d1-load.md), so:
// - the gap scan covers only the players whose saved history may have changed
//   since the last scan (changedHistoryPlayers), and every player once a week
//   (FULL_GAP_SCAN_EVERY_MS), which also catches what the change list cannot
//   see: a gap row reset or removed, or a changed scan rule;
// - the census, monitoring only (nothing on the site reads it), runs once a
//   week (CENSUS_EVERY_MS).
// gap_scan_mark holds the marks read before the last scan; without one, or
// with one that does not parse, the scan is full.
export async function dailyAudit(env,{log=console.log,read=readState,write=writeState,scan=scanGaps,census=corpusReport,
  marks=historyMarks,changed=changedHistoryPlayers,now=Date.now}={}){
  const last=await read(env,'audit_at');
  if(last&&now()-Date.parse(last.value)<AUDIT_EVERY_MS)return {skipped:true,last:last.value};
  const due=(state,every)=>!state||!(now()-Date.parse(state.value)<every);
  const mark=await marks(env);
  let previous=null;
  try{previous=JSON.parse((await read(env,'gap_scan_mark'))?.value||'null');}catch{previous=null;}
  let scanned;
  if(!previous?.at||due(await read(env,'gap_scan_full_at'),FULL_GAP_SCAN_EVERY_MS)){
    scanned={mode:'full',...await scan(env)};
    await write(env,'gap_scan_full_at',new Date(now()).toISOString());
  }else scanned={mode:'changed',...await scan(env,undefined,{puuids:await changed(env,previous)})};
  await write(env,'gap_scan_mark',JSON.stringify(mark));
  log(`Gap scan (${scanned.mode}): ${scanned.found} rank discontinuities queued for healing.`);
  const censusAt=await read(env,'census_at');
  let report;
  if(due(censusAt,CENSUS_EVERY_MS)){
    report=await census(env);
    await write(env,'census_at',new Date(now()).toISOString());
  }else report={census:{skipped:true,last:censusAt.value}};
  await write(env,'audit_at',new Date(now()).toISOString());
  return {skipped:false,gapScan:scanned,...report};
}

export async function main(env=process.env){
  if(!env.HENRIK_WORKFLOW_KEY)throw new Error('Missing required secret: HENRIK_WORKFLOW_KEY');
  const origin=new URL(env.SITE_ORIGIN||'https://vlravg1.pages.dev').origin;
  const runtime=Number(env.RUNTIME_MINUTES||330);
  if(!Number.isSafeInteger(runtime)||runtime<10||runtime>345)throw new Error('RUNTIME_MINUTES must be between 10 and 345');
  const featureLimit=Number(env.DETAIL_LIMIT??FEATURE_BATCH);
  if(!Number.isSafeInteger(featureLimit)||featureLimit<0||featureLimit>5000)throw new Error('Invalid DETAIL_LIMIT');
  // A full database rejects every save after the upstream call has spent
  // quota, so do not start.
  await assertD1Headroom(env);
  const started=Date.now();
  const deadline=started+(runtime-5)*MINUTE; // five minutes for the audit tail and report
  const runId=env.GITHUB_RUN_ID?`${env.GITHUB_RUN_ID}:${env.GITHUB_RUN_ATTEMPT||1}:${randomUUID()}`:randomUUID();
  const quotaBefore=await readQuotaAudit(env,runId);
  const fetchImpl=createRequestScheduler({workflowKey:env.HENRIK_WORKFLOW_KEY,origin,runId,serialize:true,inFlight:3,deadline});
  const report={startedAt:new Date(started).toISOString(),runtimeMinutes:runtime};
  await mkdir('.local/rr-corpus',{recursive:true});
  // The daily audit only reads and writes D1 (paced); it runs beside polling.
  const audit=dailyAudit(env).catch(error=>({error:error.message}));
  const tracked=createTrackedLoader(env);
  const tried=new Set();
  const loadRanks=async()=>{
    // Without new plans the queue still holds what is planned already.
    try{
      const planned=await planListedRanks(env,{origin,fetchImpl,tried,deadline});
      if(planned)console.log(`Planned exact ranks of ${planned} matches of listed accounts.`);
    }catch(error){
      if(fatal(error)||budget(error))throw error;
      console.warn(`::warning::Listed accounts could not be planned: ${error.message}`);
    }
    return loadRankHeals(env);
  };
  let fatalError=null;
  try{
    Object.assign(report,await runCollector({origin,fetchImpl,deadline,
      loadPlayers:()=>tracked.load(),loadGaps:()=>loadOpenGaps(env),loadRanks,
      loadFeatures:limit=>loadFeatureQueue(env,limit),loadCandidates:()=>loadCandidates(env),featureLimit}));
  }catch(error){
    if(!fatal(error))throw error;
    fatalError=error;report.fatal={code:error.code,message:error.message};
    console.error(`::error::${error.message}`);
  }
  // Player reloads: full reads, change-only reads and the accounts they re-read.
  report.playerReloads={...tracked.stats};
  report.audit=await audit;
  if(report.audit?.error)console.warn(`::warning::Daily audit failed: ${report.audit.error}`);
  try{report.gaps=await gapSummary(env);}catch(error){report.gaps={error:error.message};}
  report.upstreamPools={...fetchImpl.pools};
  report.quotaCheck=quotaCheckReport(quotaBefore,await readQuotaAudit(env,runId));
  if(['other_proxy_activity','possible_external_usage'].includes(report.quotaCheck.status))
    console.warn(`::warning::Workflow key may be shared: ${report.quotaCheck.otherProxyCalls} other proxy calls; ${report.quotaCheck.unexplainedRequests} unexplained quota units.`);
  if(report.backlog?.overdue2x)console.warn(`::warning::${report.backlog.overdue2x} accounts are more than twice their polling interval overdue; their gaps are healed from stored history.`);
  // Collection is continuous: the next run waits in the concurrency group.
  // A configuration or storage stop does not chain into a loop of failures.
  report.chainNext=!fatalError;
  // This run's D1 statements through the governor: count, D1 time, the slowest.
  report.d1={...d1Governor().stats,busyMs:Math.round(d1Governor().stats.busyMs)};
  report.elapsedMinutes=Math.round((Date.now()-started)/MINUTE);
  report.at=new Date().toISOString();
  if(env.GITHUB_OUTPUT)await appendFile(env.GITHUB_OUTPUT,`chain=${report.chainNext}\n`);
  await writeFile('.local/rr-corpus/collection-report.json',JSON.stringify(report,null,2));
  const {ranks,...summary}=report.audit||{};
  console.log(JSON.stringify({...report,audit:{...summary,ranks:ranks?.length}}));
  if(env.GITHUB_STEP_SUMMARY)await appendFile(env.GITHUB_STEP_SUMMARY,stepSummary(report));
  if(fatalError)process.exitCode=1;
  return report;
}

export function stepSummary(r){
  const p=r.polls||{},h=r.heals||{},f=r.features||{},b=r.backlog||{},g=r.gaps||{},s=r.stored;
  return `## RR corpus\n\n`+
    (r.fatal?`**Stopped:** ${r.fatal.message}\n\n`:'')+
    `${p.done??0} polls committed (${p.newGames??0} new payouts), ${p.failed??0} failed and retried, ${p.unavailable??0} accounts unavailable. `+
    `${p.gapsFound??0} windows did not reach the saved history.\n\n`+
    (s?`Stored polls: ${s.done} answered from stored history; ${Object.values(s.fallbacks).reduce((a,n)=>a+n,0)} went on to the live window (${JSON.stringify(s.fallbacks)}). `+
      `Live checks: ${s.audits} (${s.auditsFailed} failed), ${s.auditsMissed} found games stored history lacked (${s.missedGames} games).`+
      `${s.stopped?' **Stored polls were stopped for this run.**':''}\n\n`:'')+
    `Gap heals: ${h.done??0} finished (${h.healed??0} healed, ${h.connected??0} had no missing games, ${h.incomplete??0} retry later, ${h.unresolved??0} unresolved), `+
    `${h.recovered??0} payouts recovered from stored history, ${h.failed??0} failed and retried.\n\n`+
    `Lobby ranks: ${r.ranks?.pages??0} requests completed, ${r.ranks?.recovered??0} ranks recovered, ${r.ranks?.failed??0} errors.\n\n`+
    `Match features: ${f.saved??0} saved, ${f.shared??0} more from the same matches, ${f.deferred??0} deferred by upstream, ${f.failed??0} errors. Discovery: ${r.discovery?.enrolled??0} of ${r.discovery?.probed??0} probes enrolled.\n\n`+
    `Next run starts with ${b.due??'?'} polls due (${b.overdue2x??'?'} over twice their interval) and ${b.gapsQueued??'?'} gaps queued, of ${r.tracked??'?'} tracked accounts.\n\n`+
    `All gaps: ${g.total??'?'} (${JSON.stringify(g.byStatus||{})}); ${g.recovered??'?'} payouts recovered in total.\n\n`+
    `Upstream calls: ${r.upstreamPools?.workflow??0} on the workflow key, ${r.upstreamPools?.public??0} on the site key. Quota check: ${r.quotaCheck?.status}.\n`+
    (r.audit&&!r.audit.skipped&&!r.audit.error?`\nDaily audit: ${r.audit.gapScan?.found??0} discontinuities queued (${r.audit.gapScan?.mode==='changed'?`${r.audit.gapScan.players??0} changed players scanned`:'every player scanned'}); `+
      (r.audit.census?.skipped?`weekly census last ran ${r.audit.census.last}.\n`:
        `observed act ${r.audit.currentAct?.act||r.audit.currentAct?.id||'unknown'} with ${r.audit.currentAct?.payouts??0} payouts.\n`):'')+
    (r.playerReloads?`\nPlayer reloads: ${r.playerReloads.full} full, ${r.playerReloads.changed} change-only (${r.playerReloads.accounts} accounts re-read).\n`:'');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error.message);process.exitCode=1;});
