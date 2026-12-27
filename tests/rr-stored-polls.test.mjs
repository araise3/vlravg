import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {collectRR,collectStoredRR,HEAL_PAGE_SIZE} from '../lib/rr-corpus.mjs';
import {maxUnits} from '../lib/upstream-cost.mjs';
import {compareSQL} from '../lib/rr-games.mjs';
import {capturePlayer,runCollector,stepSummary,AUDIT_POLLS,AUDIT_MISSES} from '../.github/scripts/collect-rr-corpus.mjs';
import {onRequestGet} from '../functions/api/[[path]].js';

// docs/rr-collector-stored-polls.md
const puuid='11111111-1111-4111-8111-111111111111',season='33333333-3333-4333-8333-333333333333';
const scope={puuid,region:'eu',platform:'pc'};
const START=Date.UTC(2026,11,20);
const id=i=>`aaaaaaaa-0000-4000-8000-${String(i).padStart(12,'0')}`;
const live=i=>new Date(START+i*3600000+252).toISOString(),stored=i=>live(i).replace('.252Z','Z');
const rank=value=>({tier:{id:Math.floor(value/100)+3,name:'T'},rr:value%100});
const end=i=>1000+20*i;
// Keys in HenrikDev's order, which the compact copy relies on.
const game=(i,extra={})=>({tier:rank(end(i)).tier,match_id:id(i),map:{id:'m',name:'Ascent'},season:{id:season,short:'e11a6'},rr:rank(end(i)).rr,last_change:20,
  elo:end(i),refunded_rr:0,was_derank_protected:false,date:live(i),queue_id:'competitive',match_length:30,
  tier_before_update:rank(end(i-1)).tier,rr_before_update:rank(end(i-1)).rr,rr_performance_bonus:0,new_map_incentive_rr_forgiven:0,
  competitive_movement:'MOVEMENT_UNKNOWN',afk_penalty:0,rr_penalty:0,is_placement_match:false,was_derank_protection_replenished:false,...extra});
const newestFirst=(from,to,make=game)=>Array.from({length:to-from+1},(_,k)=>make(to-k));
// Stored history: the same entries, dates without the fraction of a second.
const page=(from,to)=>newestFirst(from,to,i=>game(i,{date:stored(i)}));
const payload=history=>({data:{account:{puuid,name:'Alpha',tag:'EU'},history}});

function database(t){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
  const db={prepare(query){let values=[];const s={bind(...v){values=v;return s;},async first(){return execute(true)[0]||null;},async all(){return {results:execute(true)};},async run(){return execute(false);}};
    function execute(rows){const statement=sql.prepare(query);const args=Object.fromEntries(values.map((v,i)=>['?'+(i+1),v]));return rows?statement.all(args):statement.run(args);}return s;},
    async batch(statements){sql.exec('BEGIN');try{for(const s of statements)await s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
  const saved=i=>{const row=sql.prepare('SELECT data,date FROM rr_history WHERE match_id=?').get(id(i));return row&&{...JSON.parse(row.data),column:row.date};};
  const count=()=>sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n;
  const checkpoint=()=>({...sql.prepare('SELECT * FROM rr_collection').get()});
  return {sql,db,saved,count,checkpoint};
}

test('a stored poll saves what is newer than the head, marked, and moves the checkpoint',async t=>{
  const {sql,db,saved,count,checkpoint}=database(t);
  await collectRR(db,payload(newestFirst(0,7)),scope,live(7.5)); // eight ranked games in the live window
  const receipt=await collectStoredRR(db,page(-5,40),scope,live(41));
  // 33 new games: more than any live window could show.
  assert.deepEqual({...receipt,matches:undefined},{puuid,platform:'pc',stored:true,checked_at:live(41),matches:undefined,new_games:33,
    newest_date:stored(40),window_from:stored(33),possible_gap:false,gap:null});
  assert.equal(saved(40).vlravg_source,'stored-mmr-history');assert.equal(saved(40).column,stored(40));
  assert.equal(saved(7).date,live(7),'saved payouts keep their exact live date');
  assert.equal(count(),41,'older stored games are left to gap healing and the backfill');
  const c=checkpoint();
  assert.deepEqual([c.checked_at,c.head_match_id,c.window_from,c.checks,c.possible_gaps],[live(41),id(40),stored(33),2,0]);
  assert.equal(JSON.parse(c.window_ids).length,8,'the last live window held eight ranked games');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_predecessors WHERE match_id=?').get(id(40)).n,0,'adjacency stays live-only');
  assert.deepEqual({...sql.prepare(compareSQL('1')).get()},{checked:41,raw:0,bad:0,bad_rowids:'[]'},'the compact copy matches');
});

test('a stored poll without new games only moves the checkpoint',async t=>{
  const {db,count,checkpoint}=database(t);
  await collectRR(db,payload(newestFirst(0,19)),scope,live(19.5));
  const receipt=await collectStoredRR(db,page(0,19),scope,live(30));
  assert.deepEqual([receipt.new_games,receipt.live,count()],[0,undefined,20]);
  assert.deepEqual([checkpoint().checked_at,checkpoint().window_from],[live(30),stored(0)]);
});

test('a page that does not prove the history complete writes nothing and asks for the live window',async t=>{
  const {sql,db,count,checkpoint}=database(t);
  const reason=async list=>(await collectStoredRR(db,list,scope,live(60))).live;
  assert.equal(await reason(page(0,5)),'first_poll');
  await collectRR(db,payload(newestFirst(0,19)),scope,live(19.5));
  const before=checkpoint();
  assert.equal(await reason(null),'invalid_page');
  assert.equal(await reason([{match_id:id(20)}]),'invalid_page');
  assert.equal(await reason(page(25,40)),'head_missing');
  assert.equal(await reason([]),'head_missing');
  assert.equal(await reason(page(0,25).filter(h=>h.match_id!==id(22))),'rank_break','a game missing from the middle');
  assert.equal(await reason(page(0,25).filter(h=>h.match_id!==id(20))),'rank_break','a game missing right after the head');
  sql.prepare("UPDATE rr_players SET region_probe_head='x'").run();
  assert.equal(await reason(page(0,25)),'region_changed');
  sql.prepare('UPDATE rr_players SET region_probe_head=NULL').run();
  sql.prepare("UPDATE rr_collection SET window_ids='[]'").run();
  assert.equal(await reason(page(0,25)),'empty_window');
  assert.equal(count(),20);assert.equal(checkpoint().checked_at,before.checked_at);
});

test('a live poll that sees a stored payout makes it a live one, date included',async t=>{
  const {sql,db,saved}=database(t);
  await collectRR(db,payload(newestFirst(0,19)),scope,live(19.5));
  await collectStoredRR(db,page(0,25),scope,live(26));
  const receipt=await collectRR(db,payload(newestFirst(6,25)),scope,live(27));
  assert.equal(receipt.new_games,0);assert.equal(receipt.gap,null);
  assert.equal(saved(25).vlravg_source,undefined);assert.equal(saved(25).column,live(25));
  assert.equal(sql.prepare(compareSQL('1')).get().bad,0);
});

test('the collect route reads stored history for ?stored=1, PC only, and turns errors into a live request',async t=>{
  const {sql,db}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches,urls=[];
  await collectRR(db,payload(newestFirst(0,19)),scope,live(19.5));
  let answer=()=>Response.json({status:200,data:page(0,25)});
  globalThis.caches={default:{async match(){return null;},async put(){}}};
  globalThis.fetch=async url=>{urls.push(String(url).replace('https://api.henrikdev.xyz/valorant/v2/by-puuid/',''));return answer();};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const env={APP_DB:db,HENRIK_KEY:'public',HENRIK_WORKFLOW_KEY:'collector'};
  const call=async(path,headers={'X-Workflow-Key':'collector'})=>{
    for(const table of ['rate_quota','workflow_rate_quota'])try{await db.prepare(`UPDATE ${table} SET next_start_at=0`).run();}catch{}
    return onRequestGet({request:new Request(`https://test/api/${path}`,{headers}),env,waitUntil(){}});};
  const good=await call(`rr-collect/eu/pc/${puuid}?stored=1`);
  assert.equal(good.headers.get('Cache-Control'),'no-store');
  assert.deepEqual((({stored,new_games})=>({stored,new_games}))((await good.json()).data),{stored:true,new_games:6});
  assert.equal(urls.at(-1),`stored-mmr-history/eu/pc/${puuid}?page=1&size=${HEAL_PAGE_SIZE}`);
  answer=()=>Response.json({errors:[{message:'Not found'}]},{status:404});
  assert.deepEqual((await (await call(`rr-collect/eu/pc/${puuid}?stored=1`)).json()).data,{puuid,platform:'pc',stored:true,live:'http_404'});
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_candidate_checks').get().n,0,'no failed account check');
  answer=()=>new Response('nonsense');
  assert.equal((await (await call(`rr-collect/eu/pc/${puuid}?stored=1`)).json()).data.live,'invalid_page');
  answer=()=>Response.json(payload(newestFirst(6,25)));
  const plain=await (await call(`rr-collect/eu/pc/${puuid}`)).json();
  assert.equal(plain.data.stored,undefined);
  await call(`rr-collect/eu/console/${puuid}?stored=1`);
  await call(`rr-collect/eu/pc/${puuid}?stored=1&probe=${id(25)}`);
  assert.deepEqual(urls.slice(-3),[`mmr-history/eu/pc/${puuid}`,`mmr-history/eu/console/${puuid}`,`mmr-history/eu/pc/${puuid}`]);
});

test('a stored poll is held at one unit, a live one at two',()=>{
  assert.equal(maxUnits({rrCollect:true},{stored:true},new URL('https://test/'),'/rr-collect/x'),1);
  assert.equal(maxUnits({rrCollect:true},{stored:false},new URL('https://test/'),'/rr-collect/x'),2);
});

// ── The collector ──
const T0=Date.UTC(2026,11,27,12),HOUR=3600000,ago=h=>new Date(T0-h*HOUR).toISOString();
const uuid=n=>`${String(n).padStart(8,'0')}-1111-4111-8111-111111111111`;
const heavy=(n,extra={})=>({puuid:uuid(n),region:'eu',platform:'pc',games_7d:40,last_played_at:ago(1),checked_at:ago(13),...extra});
function proxy({storedReceipt=()=>({}),liveReceipt=()=>({}),t={now:T0}}={}){
  const calls=[];
  const fetchImpl=async url=>{
    t.now+=2000;
    const u=new URL(url),player=u.pathname.split('/').at(-1),isStored=u.searchParams.get('stored')==='1';
    calls.push(`${isStored?'stored':'live'}:${Number(player.slice(0,8))}`);
    const base={puuid:player,checked_at:new Date(t.now).toISOString(),new_games:isStored?2:0,newest_date:ago(1),window_from:ago(60),possible_gap:false,gap:null};
    const custom=(isStored?storedReceipt:liveReceipt)(player);
    return custom instanceof Response?custom:Response.json({data:{...base,...(isStored?{stored:true}:{}),...custom}});
  };
  const options={origin:'https://test',fetchImpl,log:()=>{},now:()=>t.now,sleepImpl:async ms=>{t.now+=ms;}};
  const run=(players,extra={})=>runCollector({...options,deadline:T0+HOUR,sleep:options.sleepImpl,concurrency:1,discoveryLimit:0,
    loadPlayers:async()=>players.map(p=>({...p})),loadGaps:async()=>[],...extra});
  return {calls,options,run};
}

test('polls read stored history, go live when it proves nothing, and one in ten is checked live',async()=>{
  const players=Array.from({length:AUDIT_POLLS*2+1},(_,i)=>heavy(i+1));
  const p=proxy({storedReceipt:player=>player===uuid(3)?{checked_at:undefined,live:'head_missing'}:{}});
  const report=await p.run(players);
  assert.deepEqual(p.calls.slice(0,5),['stored:1','stored:2','stored:3','live:3','stored:4']);
  assert.equal(p.calls.filter(c=>c.startsWith('live')).length,1+2,'one fallback and two checks');
  assert.deepEqual(report.stored,{done:20,fallbacks:{head_missing:1},audits:2,auditsFailed:0,auditsMissed:0,missedGames:0,stopped:false});
  assert.deepEqual([report.polls.done,report.polls.newGames,report.polls.failed],[21,40,0]);
  assert.match(stepSummary(report),/Stored polls: 20 answered from stored history; 1 went on to the live window \(\{"head_missing":1\}\)\. Live checks: 2 \(0 failed\), 0 found/);
});

test('never polled accounts, failed accounts and console accounts are polled live',async()=>{
  const p=proxy();
  await p.run([heavy(1,{checked_at:null}),heavy(2,{failed_probe_at:ago(12.9),checked_at:ago(40)}),heavy(3,{platform:'console'})]);
  assert.deepEqual(p.calls.sort(),['live:1','live:2','live:3']);
});

test('checks that keep finding games stored history lacks stop stored polls for the run',async()=>{
  const p=proxy({liveReceipt:()=>({new_games:1})});
  const report=await p.run(Array.from({length:AUDIT_POLLS*AUDIT_MISSES+5},(_,i)=>heavy(i+1)));
  assert.equal(report.stored.stopped,true);
  assert.deepEqual([report.stored.audits,report.stored.auditsMissed,report.stored.missedGames],[3,3,3]);
  assert.deepEqual(p.calls.slice(-5).map(c=>c.split(':')[0]),['live','live','live','live','live']);
  assert.match(stepSummary(report),/Stored polls were stopped/);
});

test('a roster game newer than the stored page is checked live; a failed check keeps the stored answer',async()=>{
  const player=heavy(1,{candidate_played_at:ago(0.5)});
  const newer=proxy({liveReceipt:()=>({new_games:1,newest_date:ago(0.5)})});
  const checked=await capturePlayer(player,{stored:true,...newer.options});
  assert.deepEqual(newer.calls,['stored:1','live:1']);
  assert.deepEqual([checked.source,checked.missed,checked.receipt.new_games,checked.receipt.newest_date],['stored',1,3,ago(0.5)]);
  const same=proxy();
  await capturePlayer({...player,candidate_played_at:ago(1)},{stored:true,...same.options});
  assert.deepEqual(same.calls,['stored:1'],'the roster game is on the page');
  const broken=proxy({liveReceipt:()=>Response.json({},{status:400})});
  const kept=await capturePlayer(player,{stored:true,...broken.options});
  assert.deepEqual([kept.status,kept.missed,kept.receipt.new_games],['ok',null,2]);
});

test('a proxy from before stored polls answers live and is taken as such',async()=>{
  const p=proxy({storedReceipt:()=>({stored:undefined})});
  const result=await capturePlayer(heavy(1),{stored:true,audit:true,...p.options});
  assert.deepEqual([result.status,result.source,p.calls.length],['ok',undefined,1]);
});
