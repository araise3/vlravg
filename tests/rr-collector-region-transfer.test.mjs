import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {collectRR,rrRegionGroup} from '../lib/rr-corpus.mjs';
import {collectPlayers} from '../.github/scripts/collect-rr-corpus.mjs';
import {onRequestGet} from '../functions/api/[[path]].js';

// docs/rr-collector-region-transfer.md: FUT aspas, saved as na, ranked in
// eu since 24 Nov 2026; visitors collect his eu payouts, the collector's na
// window stops growing.
const puuid='11111111-1111-4111-8111-111111111111',season='33333333-3333-4333-8333-333333333333';
const id=i=>`aaaaaaaa-0000-4000-8000-${String(i).padStart(12,'0')}`;
const at=i=>new Date(Date.UTC(2026,10,20)+i*3600000).toISOString();
const game=i=>({match_id:id(i),date:at(i),last_change:20,tier:{id:20},rr:50,season:{id:season,short:'e11a6'}});
const newestFirst=(from,to)=>Array.from({length:to-from+1},(_,k)=>game(to-k));
const payload=history=>({data:{account:{puuid,name:'FUT aspas',tag:'naxy'},history}});
const NA_WINDOW=newestFirst(0,4),EU_WINDOW=newestFirst(5,9);

function database(t){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
  const db={prepare(query){let values=[];const s={bind(...v){values=v;return s;},async first(){return execute(true)[0]||null;},async all(){return {results:execute(true)};},async run(){return execute(false);}};
    function execute(rows){const statement=sql.prepare(query);const args=Object.fromEntries(values.map((v,i)=>['?'+(i+1),v]));return rows?statement.all(args):statement.run(args);}return s;},
    async batch(statements){sql.exec('BEGIN');try{for(const s of statements)await s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
  return {sql,db};
}
// Collector polls in na; a visitor then collected the eu window.
async function transferred(db){
  await collectRR(db,payload(NA_WINDOW),{puuid,region:'na',platform:'pc'});
  await collectRR(db,payload(EU_WINDOW),{puuid,region:'eu',platform:'pc',regionFromRequest:true});
}
const region=sql=>sql.prepare('SELECT region FROM rr_players WHERE puuid=?').get(puuid).region;

test('na, latam and br count as one RR region',()=>{
  assert.deepEqual(['na','latam','br','eu','ap','kr'].map(rrRegionGroup),['na','na','na','eu','ap','kr']);
});

test('a stale collector window offers one region probe per saved head',async t=>{
  const {sql,db}=database(t);
  await transferred(db);
  assert.equal(region(sql),'na','a visitor request never moves the saved region');
  const first=await collectRR(db,payload(NA_WINDOW),{puuid,region:'na',platform:'pc'});
  assert.equal(first.transfer_probe,id(9));
  const again=await collectRR(db,payload(NA_WINDOW),{puuid,region:'na',platform:'pc'});
  assert.equal(again.transfer_probe,undefined,'the same head is not offered twice');
  // A newer payout from elsewhere offers a new round.
  await collectRR(db,payload(newestFirst(6,10)),{puuid,region:'eu',platform:'pc',regionFromRequest:true});
  assert.equal((await collectRR(db,payload(NA_WINDOW),{puuid,region:'na',platform:'pc'})).transfer_probe,id(10));
});

test('windows that hold the saved head, and visitor requests, offer no probe',async t=>{
  const {db}=database(t);
  await collectRR(db,payload(NA_WINDOW),{puuid,region:'na',platform:'pc'});
  assert.equal((await collectRR(db,payload(newestFirst(1,5)),{puuid,region:'na',platform:'pc'})).transfer_probe,undefined);
  assert.equal((await collectRR(db,payload(newestFirst(2,5)),{puuid,region:'na',platform:'pc'})).transfer_probe,undefined);
  await collectRR(db,payload(EU_WINDOW),{puuid,region:'eu',platform:'pc',regionFromRequest:true});
  assert.equal((await collectRR(db,payload(NA_WINDOW),{puuid,region:'na',platform:'pc',regionFromRequest:true})).transfer_probe,undefined);
});

test('a probe saves only a window that holds the probed payout, and then moves the region',async t=>{
  const {sql,db}=database(t);
  await transferred(db);
  const before=sql.prepare('SELECT checks FROM rr_collection').get().checks;
  const miss=await collectRR(db,payload(newestFirst(20,24)),{puuid,region:'ap',platform:'pc',probe:id(9)});
  assert.deepEqual(miss,{puuid,region:'ap',found:false});
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,10,'a miss writes nothing');
  assert.equal(sql.prepare('SELECT checks FROM rr_collection').get().checks,before);
  const hit=await collectRR(db,payload(EU_WINDOW),{puuid,region:'eu',platform:'pc',probe:id(9)});
  assert.equal(hit.found,true);assert.equal(region(sql),'eu');
});

test('the collector probes the other region groups and moves a transferred account',async t=>{
  const {sql,db}=database(t),calls=[],logs=[];
  await transferred(db);
  const result=await collectPlayers([{puuid,region:'na',platform:'pc'}],{origin:'https://test',log:line=>logs.push(line),
    fetchImpl:async url=>{
      const u=new URL(url);calls.push(u.pathname.split('/')[3]+(u.searchParams.get('probe')?'?probe':''));
      const [,,,r]=u.pathname.split('/'),probe=u.searchParams.get('probe');
      const windows={na:NA_WINDOW,eu:EU_WINDOW};
      if(!windows[r])return Response.json({},{status:404});
      return Response.json({data:await collectRR(db,payload(windows[r]),{puuid,region:r,platform:'pc',probe})});
    }});
  assert.deepEqual(calls,['na','eu?probe']);
  assert.equal(result.checked,1);assert.equal(result.failures.length,0);
  assert.equal(region(sql),'eu');
  assert.ok(logs.some(line=>line.includes('na -> eu')));
  // The next poll uses eu directly; its window is current, so nothing is probed.
  calls.length=0;
  await collectPlayers([{puuid,region:'eu',platform:'pc'}],{origin:'https://test',log:()=>{},fetchImpl:async url=>{
    calls.push(new URL(url).pathname.split('/')[3]);
    return Response.json({data:await collectRR(db,payload(EU_WINDOW),{puuid,region:'eu',platform:'pc'})});
  }});
  assert.deepEqual(calls,['eu']);
});

test('a probe round that finds the payout nowhere keeps the region and skips the own group',async t=>{
  const {sql,db}=database(t),calls=[];
  await collectRR(db,payload(NA_WINDOW),{puuid,region:'br',platform:'pc'});
  await collectRR(db,payload(EU_WINDOW),{puuid,region:'na',platform:'pc',regionFromRequest:true});
  await collectPlayers([{puuid,region:'br',platform:'pc'}],{origin:'https://test',log:()=>{},fetchImpl:async url=>{
    const u=new URL(url),r=u.pathname.split('/')[3],probe=u.searchParams.get('probe');calls.push(r);
    if(probe)return Response.json({data:{puuid,region:r,found:false}});
    return Response.json({data:await collectRR(db,payload(NA_WINDOW),{puuid,region:r,platform:'pc'})});
  }});
  // na shares br's RR history, so it is not asked.
  assert.deepEqual(calls,['br','eu','ap','kr']);
  assert.equal(region(sql),'br');
});

test('the collect route saves a probe only when the window holds it; a missing account is no failed check',async t=>{
  const {sql,db}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  await transferred(db);
  let answer=()=>Response.json(payload(NA_WINDOW));
  globalThis.caches={default:{async match(){return null;},async put(){}}};
  globalThis.fetch=async()=>answer();
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const env={APP_DB:db,HENRIK_KEY:'public',HENRIK_WORKFLOW_KEY:'collector'};
  const reset=async()=>{for(const table of ['rate_quota','workflow_rate_quota'])try{await db.prepare(`UPDATE ${table} SET next_start_at=0`).run();}catch{}};
  const call=async path=>{await reset();return onRequestGet({request:new Request(`https://test/api/${path}`,{headers:{'X-Workflow-Key':'collector'}}),env,waitUntil(){}});};
  const miss=await call(`rr-collect/ap/pc/${puuid}?probe=${id(9)}`);
  assert.equal(miss.status,200);assert.equal((await miss.json()).data.found,false);
  answer=()=>Response.json({errors:[{message:'Not found'}]},{status:404});
  const missing=await call(`rr-collect/kr/pc/${puuid}?probe=${id(9)}`);
  assert.deepEqual((await missing.json()).data,{puuid,region:'kr',found:false});
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_candidate_checks').get().n,0);
  answer=()=>Response.json(payload(EU_WINDOW));
  const hit=await call(`rr-collect/eu/pc/${puuid}?probe=${id(9)}`);
  assert.equal((await hit.json()).data.found,true);
  assert.equal(region(sql),'eu');
});
