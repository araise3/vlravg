import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {collectRR} from '../lib/rr-corpus.mjs';
import {rrBackfillState,saveRRBackfillPage,BACKFILL_MAX_PAGES,BACKFILL_PAGE_SIZE} from '../lib/rr-backfill.mjs';
import {acquirePublicPermit,acquireBackfillPermit,BACKFILL_RESERVE} from '../lib/upstream-pacing.mjs';
import {onRequestGet} from '../functions/api/[[path]].js';

const puuid='11111111-1111-4111-8111-111111111111',season='33333333-3333-4333-8333-333333333333';
const scope={puuid,region:'na',platform:'pc'};
const at=i=>new Date(Date.UTC(2026,5,1)+i*3600000).toISOString();
const id=i=>`aaaaaaaa-0000-4000-8000-${String(i).padStart(12,'0')}`;
const game=i=>({match_id:id(i),date:at(i),last_change:20,season:{id:season,short:'e11a3'},tier:{id:15},rr:i%100});
// Games to..from, newest first, as HenrikDev lists them.
const list=(from,to)=>Array.from({length:Math.max(0,to-from+1)},(_,k)=>game(to-k));
const payload=history=>({data:{account:{puuid,name:'Alpha',tag:'NA'},history}});

function database(t,{migrated=true}={}){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
  if(!migrated)sql.exec('DROP TABLE rr_backfill');
  const db={prepare(query){let values=[];const s={bind(...v){values=v;return s;},async first(){return execute(true)[0]||null;},async all(){return {results:execute(true)};},async run(){return execute(false);}};
    function execute(rows){const statement=sql.prepare(query);const args=Object.fromEntries(values.map((v,i)=>['?'+(i+1),v]));return rows?statement.all(args):statement.run(args);}return s;},
    async batch(statements){sql.exec('BEGIN');try{for(const s of statements)await s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
  const count=()=>sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n;
  const saved=i=>{const row=sql.prepare('SELECT data FROM rr_history WHERE match_id=?').get(id(i));return row&&JSON.parse(row.data);};
  return {sql,db,count,saved};
}

test('schema.sql and migration 0021 create the same table',t=>{
  const {sql}=database(t),other=new DatabaseSync(':memory:');t.after(()=>other.close());
  other.exec(readFileSync(new URL('../migrations/0021_rr_backfill.sql',import.meta.url),'utf8'));
  const columns=db=>db.prepare('PRAGMA table_info(rr_backfill)').all().map(c=>({...c}));
  assert.deepEqual(columns(sql),columns(other));
});

test('pages add only older payouts, marked as stored, and end at a short page',async t=>{
  const {db,count,saved}=database(t);
  await collectRR(db,payload(list(230,249)),scope);
  let state=await rrBackfillState(db,puuid);
  assert.deepEqual([state.available,state.complete,state.next_page,state.region,state.platform],[true,false,1,'na','pc']);
  state=await saveRRBackfillPage(db,puuid,state,list(150,249));
  assert.deepEqual([state.added,state.complete],[80,false]);
  assert.equal((await rrBackfillState(db,puuid)).next_page,2,'the cursor is saved');
  state=await saveRRBackfillPage(db,puuid,await rrBackfillState(db,puuid),list(50,149));
  state=await saveRRBackfillPage(db,puuid,await rrBackfillState(db,puuid),list(0,49));
  assert.deepEqual([state.added,state.complete,state.saved],[50,true,230]);
  assert.equal(count(),250);
  assert.equal(saved(10).vlravg_source,'stored-mmr-history');
  assert.equal(saved(240).vlravg_source,undefined,'live payouts are not replaced');
  assert.equal((await rrBackfillState(db,puuid)).complete,true);
});

test('a stored payout newer than the saved head is left to the live window',async t=>{
  const {db,saved}=database(t);
  await collectRR(db,payload(list(0,19)),scope);
  await saveRRBackfillPage(db,puuid,await rrBackfillState(db,puuid),[game(45),game(19),game(-3)]);
  assert.equal(saved(45),undefined);
  assert.ok(saved(-3));
  // So the next window still notices the games missing after game 19.
  assert.equal((await collectRR(db,payload(list(40,59)),scope)).gap.after_match_id,id(19));
});

test('unusable entries are skipped; a wholly malformed page saves nothing and keeps the cursor',async t=>{
  const {db,count}=database(t);
  await collectRR(db,payload(list(20,20)),scope);
  const state=await rrBackfillState(db,puuid);
  await assert.rejects(saveRRBackfillPage(db,puuid,state,null),/Invalid stored RR history/);
  await assert.rejects(saveRRBackfillPage(db,puuid,state,[{match_id:'x'}]),/Invalid stored RR history/);
  assert.equal(count(),1);assert.equal((await rrBackfillState(db,puuid)).next_page,1);
  const saved=await saveRRBackfillPage(db,puuid,state,[game(3),{...game(2),last_change:null},game(1),game(1)]);
  assert.equal(saved.added,2);
});

test('two tabs saving the same page move the cursor once; the page limit ends the backfill',async t=>{
  const {db,count}=database(t);
  await collectRR(db,payload(list(300,300)),scope);
  const state=await rrBackfillState(db,puuid);
  await saveRRBackfillPage(db,puuid,state,list(200,299));
  await saveRRBackfillPage(db,puuid,state,list(200,299));
  const after=await rrBackfillState(db,puuid);
  assert.deepEqual([after.next_page,after.saved,count()],[2,100,101]);
  assert.equal((await saveRRBackfillPage(db,puuid,{...after,next_page:BACKFILL_MAX_PAGES},list(0,99))).complete,true);
});

test('a player whose region moves is backfilled in the new region',async t=>{
  const {db}=database(t);
  await collectRR(db,payload(list(0,1)),scope);
  await saveRRBackfillPage(db,puuid,await rrBackfillState(db,puuid),[]);
  assert.equal((await rrBackfillState(db,puuid)).complete,true);
  await db.prepare("UPDATE rr_players SET region='eu'").run();
  const moved=await rrBackfillState(db,puuid);
  assert.deepEqual([moved.region,moved.complete,moved.next_page],['eu',false,1]);
});

test('backfill waits while other site calls may still need the window',async t=>{
  const {db,sql}=database(t);
  let now=1000000;
  const options={now:()=>now,sleepImpl:async ms=>{now+=ms;},units:1};
  await acquirePublicPermit(db,options);
  const window=remaining=>sql.prepare("UPDATE rate_quota SET remaining=?,reset_at=?,next_start_at=0,leases='[]'").run(remaining,now+60000);
  window(BACKFILL_RESERVE+2);
  assert.ok((await acquireBackfillPermit(db,options)).retryAfterMs>0);
  assert.equal((await acquirePublicPermit(db,options)).retryAfterMs,undefined);
  window(BACKFILL_RESERVE+3);
  assert.equal((await acquireBackfillPermit(db,options)).retryAfterMs,undefined);
});

function site(t,db,upstream){
  const oldFetch=globalThis.fetch,oldCaches=globalThis.caches,urls=[],cache=new Map();
  globalThis.caches={default:{async match(key){return cache.get(key.url)?.clone();},async put(key,res){cache.set(key.url,res.clone());}}};
  globalThis.fetch=async url=>{urls.push(String(url).replace('https://api.henrikdev.xyz',''));return upstream(String(url));};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const get=async path=>{
    try{await db.prepare("UPDATE rate_quota SET next_start_at=0,leases='[]'").run();}catch{}
    const jobs=[],res=await onRequestGet({request:new Request(`https://test/api/${path}`),env:{APP_DB:db,HENRIK_KEY:'k'},waitUntil:p=>jobs.push(p)});
    await Promise.all(jobs);return res;
  };
  return {urls,get};
}

test('the routes offer the backfill, run it page by page, then stop spending requests',async t=>{
  const {db,count}=database(t),all=list(0,149);
  const {urls,get}=site(t,db,url=>{
    if(!url.includes('stored-mmr-history'))return Response.json(payload(all.slice(0,20)));
    const page=Number(new URL(url).searchParams.get('page'));
    return Response.json({data:all.slice((page-1)*100,page*100)});
  });
  assert.equal((await (await get(`rr-backfill/${puuid}`)).json()).data.available,false,'an unknown player reaches no upstream');
  assert.equal(urls.length,0);
  const history='mmr-history/na/pc/Alpha/NA';
  const first=await get(history);
  assert.equal(first.headers.get('Cache-Control'),'no-store','an unfinished history is not cached');
  assert.equal((await first.json()).data.vlravg_backfill,true);
  // The caller's query cannot choose a page or size.
  const one=await get(`rr-backfill/${puuid.toUpperCase()}?page=9&size=1`);
  assert.equal(one.headers.get('Cache-Control'),'no-store');
  assert.deepEqual((await one.json()).data,{puuid,available:true,complete:false,saved:80,added:80});
  assert.equal((await (await get(`rr-backfill/${puuid}`)).json()).data.complete,true);
  const stored=urls.filter(url=>url.includes('stored'));
  assert.deepEqual(stored,[1,2].map(page=>`/valorant/v2/by-puuid/stored-mmr-history/na/pc/${puuid}?page=${page}&size=${BACKFILL_PAGE_SIZE}`));
  assert.equal(count(),150);
  const merged=(await (await get(history)).json()).data;
  assert.equal(merged.history.length,150);assert.equal(merged.vlravg_backfill,undefined);
  const calls=urls.length;
  await get(history);await get(`rr-backfill/${puuid}`);
  assert.equal(urls.length,calls,'finished: history is cached again and the backfill answers from D1');
});

test('no stored history finishes the backfill; a malformed or failed answer does not',async t=>{
  const {db}=database(t);
  await collectRR(db,payload(list(0,1)),scope);
  let answer=()=>Response.json({data:{}});
  const {get}=site(t,db,()=>answer());
  assert.equal((await get(`rr-backfill/${puuid}`)).status,502);
  answer=()=>Response.json({errors:[]},{status:503});
  assert.equal((await get(`rr-backfill/${puuid}`)).status,503);
  assert.equal((await rrBackfillState(db,puuid)).complete,false);
  answer=()=>Response.json({errors:[]},{status:404});
  assert.equal((await (await get(`rr-backfill/${puuid}`)).json()).data.complete,true);
});

test('before migration 0021 RR history still loads and is cached, and the route fails closed',async t=>{
  const {db}=database(t,{migrated:false});
  const {urls,get}=site(t,db,()=>Response.json(payload(list(0,19))));
  const res=await get('mmr-history/na/pc/Alpha/NA');
  const {data}=await res.json();
  assert.equal(data.history.length,20);assert.equal(data.vlravg_backfill,undefined);
  await get('mmr-history/na/pc/Alpha/NA');
  assert.equal(urls.length,1);
  const blocked=await get(`rr-backfill/${puuid}`);
  assert.equal(blocked.status,503);assert.equal((await blocked.json()).storage,'unavailable');
  assert.equal(urls.length,1);
});
