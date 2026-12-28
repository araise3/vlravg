// Exact ranks and RR from Vesper, for the matches it has them for
// (docs/lobby-ranks.md). Match data has every player's rank but no RR, so the
// averages in core.mjs are estimates. This is a small store of its own. The
// engine asks for every match of the act, for the averages on the other pages.
// A card also asks for its match when it mounts, and an answer re-renders only
// the card it belongs to.
const IDS_PER_REQUEST=60;     // LOBBY_RANK_LIMITS.ids in lib/lobby-ranks.mjs
const GATHER_MS=30;
// A match that has just ended may still be on its way to the archive that the
// upload is compared with, so a recent one is asked for once more.
const RECENT_MS=24*3600e3,AGAIN_MS=15e3;
// An empty answer is kept this long.
const EMPTY_MS=2*60e3;
const IMMORTAL=24,RADIANT=27,MIN_RATED=7;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const known=new Map();        // match id -> Map(puuid -> {tier,rr}), or null
const askedAt=new Map(),listeners=new Set();
let queue=new Set(),timer=null;

const running=new Set();      // requests that haven't answered yet

const keyOf=id=>String(id||'').toLowerCase();
export function subscribeExactRanks(listener){listeners.add(listener);return()=>listeners.delete(listener);}
export function exactRanks(matchId){return known.get(keyOf(matchId))||null;}
export function putExactRanks(matchId,players){
  known.set(keyOf(matchId),players?new Map(players.map(p=>[keyOf(p.id),{tier:p.tier,rr:p.rr}])):null);
  if(players)listeners.forEach(listener=>listener());
}

export function wantExactRanks(matchId,startedAtMs=null){
  const id=keyOf(matchId),now=Date.now();
  if(!UUID.test(id)||known.get(id)||now-(askedAt.get(id)??-Infinity)<EMPTY_MS)return;
  const first=!askedAt.has(id);
  askedAt.set(id,now);
  add(id);
  if(first&&startedAtMs!=null&&now-startedAtMs<RECENT_MS)setTimeout(()=>{if(!known.get(id))add(id);},AGAIN_MS).unref?.();
}
function add(id){
  queue.add(id);
  timer??=setTimeout(()=>{
    const ids=[...queue];
    queue=new Set();timer=null;
    for(let i=0;i<ids.length;i+=IDS_PER_REQUEST){
      const job=ask(ids.slice(i,i+IDS_PER_REQUEST));
      running.add(job);void job.finally(()=>running.delete(job));
    }
  },GATHER_MS);
}
async function ask(ids){
  try{
    const res=await fetch('/api/lobby-ranks?ids='+ids.join(','));
    if(!res.ok)throw new Error('HTTP '+res.status);
    const {data}=await res.json();
    for(const id of ids)putExactRanks(id,data?.[id]);
  }catch{
    // The estimates stay. The next time a card shows, it asks again.
    for(const id of ids)askedAt.delete(id);
  }
}

// Fills in the matches Vesper missed, newest first (docs/rank-healing.md):
// the site plans them, then one player after the other is asked for. Only for
// acts that have a match from Vesper, and only until `alive` says no. `get`
// asks the proxy and waits while other searches need its quota.
const HEAL_IDS=10,HEAL_STEPS=12,HEAL_FAILURES=3; // ids: HEAL.matches in lib/rank-heal.mjs
const isWhole=ranks=>ranks?.size===10&&[...ranks.values()].every(r=>r.tier!=null&&(r.tier<3||r.rr!=null));
export async function healExactRanks(player,matchIds,{get,alive,older}){
  while(timer||running.size)await(running.size?Promise.all(running):new Promise(done=>setTimeout(done,GATHER_MS)));
  if(!matchIds.some(exactRanks))return;
  const missing=matchIds.map(keyOf).filter(id=>UUID.test(id)&&!isWhole(known.get(id))),open=new Set();
  for(let i=0;i<missing.length&&alive();i+=HEAL_IDS){
    const res=await fetch('/api/lobby-ranks/heal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({player,ids:missing.slice(i,i+HEAL_IDS)})});
    if(!res.ok)return;
    const {data}=await res.json();
    if(!data.available)return;
    for(const [id,players] of Object.entries(data.matches))putExactRanks(id,players);
    data.open.forEach(id=>open.add(id));
  }
  await older;
  let failures=0;
  for(const id of open){
    try{
      for(let step=0,more=true;more&&step<HEAL_STEPS&&alive();step++){
        const {data}=(await get('/rank-heal/'+id)).j;
        for(const [matchId,rank] of Object.entries(data.matches))putRank(matchId,rank);
        more=data.open;
      }
      failures=0;
    }catch(e){if(++failures>=HEAL_FAILURES)throw e;}
    if(!alive())return;
  }
}
function putRank(matchId,{id,tier,rr}){
  known.set(keyOf(matchId),new Map(known.get(keyOf(matchId))).set(keyOf(id),{tier,rr}));
  listeners.forEach(listener=>listener());
}

// The average of exact ranks, counted as in Vesper: up to Ascendant 3 a rank
// is 100 RR wide, from Immortal 1 on RR go on counting, and they name the
// average: Immortal 2 begins at 100, Immortal 3 at 200 (user, 28 Dec 2026).
// Radiant is a place among a region's best and no number of RR, so it stays if
// the players are Radiant on average. Unranked players don't count. Null if
// anyone's rank or RR is missing.
export function exactAverage(ranks){
  if(ranks.some(r=>!r||r.tier==null||(r.tier>=3&&r.rr==null)))return null;
  const rated=ranks.filter(r=>r.tier>=3);
  if(!rated.length)return null;
  const mean=value=>Math.round(rated.reduce((sum,r)=>sum+value(r),0)/rated.length);
  const points=mean(r=>Math.min(r.tier,IMMORTAL)*100+r.rr);
  if(points<IMMORTAL*100)return{tier:Math.floor(points/100),rr:points%100};
  const rr=points-IMMORTAL*100;
  if(rr>=200&&mean(r=>Math.max(r.tier,IMMORTAL))===RADIANT)return{tier:RADIANT,rr};
  return{tier:IMMORTAL+Math.min(2,Math.floor(rr/100)),rr};
}

function exactLobby(m,ranks){
  const list=m.players.map(p=>ranks?.get(keyOf(p.puuid)));
  return list.filter(r=>r?.tier>=3).length>=MIN_RATED?exactAverage(list):null;
}
// Exact averages over many matches (28 Dec 2026, on request): `ranks` are the
// exact lobbies among `count` rated ones. Only exact lobbies count, so the rank
// and its RR come from the same matches. Below a third of the lobbies there is
// none, because the few could be quite unlike the rest.
const MIN_SHARE=1/3;
export function exactOver(ranks,count){
  if(!ranks?.length||ranks.length<count*MIN_SHARE)return null;
  const average=exactAverage(ranks);
  return average&&{...average,from:ranks.length,count};
}
// One scale for charts and sorting: 100 RR per rank, open-ended from Immortal 1.
export const rankPoints=({tier,rr})=>Math.min(tier,IMMORTAL)*100+rr;

// The average lobby of a day, from its matches that have a lobby average. Null
// unless every one of them is exact: RR beside a partly estimated rank would
// describe neither.
export function exactDay(matches){
  const lobbies=[];
  for(const m of matches){
    const lobby=exactLobby(m,exactRanks(m.matchId));
    if(!lobby)return null;
    lobbies.push(lobby);
  }
  return exactAverage(lobbies);
}

// What a card shows: each player's RR and the three averages, each of them only
// if it is complete. Null without anything from Vesper.
export function exactMatch(m,ranks,myTeamId){
  if(!ranks)return null;
  const of=p=>ranks.get(keyOf(p.puuid));
  const average=players=>exactAverage(players.map(of));
  const mine=m.players.filter(p=>p.team_id===myTeamId),others=m.players.filter(p=>p.team_id!==myTeamId);
  return{
    lobby:exactLobby(m,ranks),
    team:average(mine),
    enemy:average(others),
    rrOf:p=>{const r=of(p);return r?.tier>=3?r.rr:null;},
  };
}
