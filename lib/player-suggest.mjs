// Riot ID suggestions for the search box, from the accounts in rr_players
// (docs/player-suggestions.md). Only D1 is read, never HenrikDev. The browser
// imports the query rules below too, so both sides agree on what matches.
export const SUGGEST_MIN_CHARS=3;
export const SUGGEST_LIMIT=5;
// Riot's own limits: a name has 3 to 16 characters, a tag 3 to 5.
const MAX_NAME=16,MAX_TAG=5;
// Room for accounts that share a Riot ID (one was renamed since we saw it).
const READ_LIMIT=SUGGEST_LIMIT+3;
const CACHE_SECONDS=300;

// SQLite's lower() only folds ASCII, so this does the same.
export const foldRiotId=value=>String(value).replace(/[A-Z]/g,c=>c.toLowerCase());

// {name, tag, key}, or null when nothing should be looked up. tag is null
// until a "#" is typed; from then on the name must match in full.
export function parseSuggestQuery(raw){
  const text=foldRiotId(String(raw??'').trim());
  const hash=text.lastIndexOf('#');
  const name=(hash<0?text:text.slice(0,hash)).trim();
  const tag=hash<0?null:text.slice(hash+1).trim();
  const length=[...name].length;
  if(length<SUGGEST_MIN_CHARS||length>MAX_NAME||name.includes('#')||[...(tag||'')].length>MAX_TAG)return null;
  return {name,tag,key:tag==null?name:`${name}#${tag}`};
}

export function matchesSuggestQuery({name,tag},query){
  return query.tag==null?foldRiotId(name).startsWith(query.name)
    :foldRiotId(name)===query.name&&foldRiotId(tag).startsWith(query.tag);
}

// INDEXED BY: without the index the query fails instead of reading the whole
// table on every keystroke. Index order puts an exact name first.
const SELECT=`SELECT p.puuid,p.name,p.tag,p.region,p.updated_at FROM rr_players p INDEXED BY rr_players_riot_id`;
const VISIBLE='AND NOT EXISTS (SELECT 1 FROM suggest_exclusions e WHERE e.puuid=lower(p.puuid))';
const END='\u{10FFFF}';

// `complete`: these are all the matches, so a longer query needs no request.
export async function suggestPlayers(db,query){
  const statement=query.tag==null
    ?db.prepare(`${SELECT} WHERE lower(p.name)>=?1 AND lower(p.name)<?2 ${VISIBLE}
      ORDER BY lower(p.name),lower(p.tag) LIMIT ${READ_LIMIT}`).bind(query.name,query.name+END)
    :db.prepare(`${SELECT} WHERE lower(p.name)=?1 AND lower(p.tag)>=?2 AND lower(p.tag)<?3 ${VISIBLE}
      ORDER BY lower(p.tag) LIMIT ${READ_LIMIT}`).bind(query.name,query.tag,query.tag+END);
  const rows=(await statement.all()).results||[];
  const byId=new Map();
  for(const row of rows){
    if(!row.name||!row.tag)continue;
    const id=foldRiotId(`${row.name}#${row.tag}`),seen=byId.get(id);
    // Only one account can hold a Riot ID; the newer sighting is right.
    if(!seen||String(row.updated_at||'')>String(seen.updated_at||''))byId.set(id,row);
  }
  const data=[...byId.values()];
  return {
    data:data.slice(0,SUGGEST_LIMIT).map(({puuid,name,tag,region})=>({puuid,name,tag,region:region||null})),
    complete:rows.length<READ_LIMIT&&data.length<=SUGGEST_LIMIT,
  };
}

// Requests per visitor and minute, counted in this isolate's memory only:
// nothing is stored, and Cloudflare may run several isolates, so it slows
// down copying the list rather than ruling it out.
export const SUGGEST_PER_MINUTE=60;
const MINUTE=60_000,MAX_VISITORS=5000;
export function createVisitorLimit({perMinute=SUGGEST_PER_MINUTE,now=Date.now}={}){
  let started=0,counts=new Map();
  return visitor=>{
    const time=now();
    if(time-started>=MINUTE||counts.size>=MAX_VISITORS){started=time;counts=new Map();}
    const count=(counts.get(visitor)||0)+1;
    counts.set(visitor,count);
    return count<=perMinute;
  };
}
const allowVisitor=createVisitorLimit();

const answer=(body,status,cacheControl='no-store')=>new Response(JSON.stringify(body),{status,
  headers:{'Content-Type':'application/json','Cache-Control':cacheControl}});

// GET /api/player-suggest?q=. Takes the plain D1 binding, not the retrying
// one: when D1 is overloaded a suggestion is not worth another query.
export async function handleSuggest({request,env,waitUntil},{allow=allowVisitor,cache=globalThis.caches?.default}={}){
  const url=new URL(request.url);
  const query=parseSuggestQuery(url.searchParams.get('q'));
  if(!query)return answer({error:'Type at least 3 characters of a name'},400);
  if(!allow(request.headers.get('CF-Connecting-IP')||'unknown')){
    const res=answer({error:'Too many suggestions requested'},429);
    res.headers.set('Retry-After','60');
    return res;
  }
  const key=new Request(`${url.origin}${url.pathname}?q=${encodeURIComponent(query.key)}`);
  const cached=await cache?.match(key).catch(()=>null);
  if(cached)return cached;
  if(!env.APP_DB)return answer({error:'Suggestions unavailable'},503);
  let body;
  try{body=await suggestPlayers(env.APP_DB,query);}
  catch(error){
    console.error('Player suggestions failed:',String(error?.message||error).slice(0,200));
    return answer({error:'Suggestions unavailable'},503);
  }
  const res=answer(body,200,`public, max-age=${CACHE_SECONDS}`);
  if(cache)waitUntil(cache.put(key,res.clone()).catch(()=>{}));
  return res;
}
