import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {collectRR,healRR} from '../lib/rr-corpus.mjs';
import {rrBackfillState,saveRRBackfillPage} from '../lib/rr-backfill.mjs';
import {VIEW_SQL,compareSQL,syncSQL} from '../lib/rr-games.mjs';
import {copyHistory,compareHistory,walkRowids,main,COPY_STATE} from '../.github/scripts/compact-rr-history.mjs';
import {D1_MS} from '../.github/scripts/d1-query.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8').replace(/\r\n/g,'\n');
const puuid='11111111-1111-4111-8111-111111111111';
const season={id:'d816f426-48ea-f052-117f-9697a155b319',short:'e11a6'},map={id:'2bee0dc9-4ffe-519b-1cbd-7fbe763a6047',name:'Haven'};
const id=i=>`aaaaaaaa-0000-4000-8000-${String(i).padStart(12,'0')}`;
const at=i=>new Date(Date.UTC(2026,10,1)+i*3600000+i%3*250).toISOString().replace(/\.(\d*?)0*Z$/,(_,d)=>d?`.${d}Z`:'Z');
const NAMES={3:'Iron 1',13:'Gold 2',22:'Ascendant 2',24:'Immortal 1'};
// Entries in HenrikDev's three forms: details reported, null, and absent.
const head=(i,extra={})=>({tier:{id:13,name:NAMES[13]},match_id:id(i),map,season,rr:40+i%50,last_change:17,elo:1040+i%50,
  refunded_rr:0,was_derank_protected:false,date:at(i),...extra});
const full=(i,extra={},details={})=>({...head(i,extra),queue_id:'competitive',match_length:2729105,tier_before_update:{id:13,name:NAMES[13]},
  rr_before_update:23,rr_performance_bonus:0,new_map_incentive_rr_forgiven:0,competitive_movement:'MOVEMENT_UNKNOWN',afk_penalty:0,
  rr_penalty:0,is_placement_match:false,was_derank_protection_replenished:false,...details});
const nulls=i=>full(i,{},{queue_id:null,match_length:null,tier_before_update:null,rr_before_update:null,new_map_incentive_rr_forgiven:null,
  competitive_movement:null,afk_penalty:null,rr_penalty:null,is_placement_match:null,was_derank_protection_replenished:null});
const payload=history=>({data:{account:{puuid,name:'Alpha',tag:'EU'},history}});
const ALL='h.rowid>?1 AND h.rowid<=?2';

function database(t){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec(read('../schema.sql'));
  const db={prepare(query){let values=[];const s={bind(...v){values=v;return s;},async first(){return execute(true)[0]||null;},async all(){return {results:execute(true)};},async run(){return execute(false);}};
    function execute(rows){const statement=sql.prepare(query);const args=Object.fromEntries(values.map((v,i)=>['?'+(i+1),v]));return rows?statement.all(args):statement.run(args);}return s;},
    async batch(statements){sql.exec('BEGIN');try{for(const s of statements)await s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
  const run=async(_env,text,params=[])=>(await db.prepare(text).bind(...params).all()).results;
  const insert=(data,{player=puuid,date=data.date,text=JSON.stringify(data)}={})=>
    sql.prepare('INSERT INTO rr_history(puuid,match_id,data,date) VALUES(?,?,?,?)').run(player,data.match_id,text,date);
  const compare=()=>{const row=sql.prepare(compareSQL(ALL)).get(0,1e9);return {checked:row.checked,raw:row.raw,bad:row.bad};};
  const entry=i=>JSON.parse(sql.prepare('SELECT data FROM rr_games_history WHERE match_id=?').get(id(i)).data);
  return {sql,db,run,insert,compare,entry};
}
const quiet={log(){}};

test('schema.sql, migration 0022 and VIEW_SQL agree',t=>{
  const {sql}=database(t),other=new DatabaseSync(':memory:');t.after(()=>other.close());
  other.exec(read('../migrations/0022_rr_games.sql'));
  const objects=db=>db.prepare("SELECT name,sql FROM sqlite_master WHERE name LIKE 'rr_games%' OR name IN ('rr_ids','rr_names') ORDER BY name").all().map(o=>({...o}));
  assert.deepEqual(objects(sql),objects(other));
  assert.ok(read('../migrations/0022_rr_games.sql').includes(VIEW_SQL+';'));
});

test('every reported form reads back exactly from typed columns',async t=>{
  const {run,insert,compare,entry,sql}=database(t);
  const entries=[full(0),nulls(1),head(2),
    {...full(3),vlravg_source:'stored-mmr-history'},{...nulls(4),vlravg_source:'stored-mmr-history'},
    full(5,{tier:{id:24,name:NAMES[24]},rr:312,elo:2412,refunded_rr:9,was_derank_protected:true},
      {rr_penalty:0.25,rr_performance_bonus:5,afk_penalty:3,is_placement_match:true,was_derank_protection_replenished:true}),
    full(6,{map:{id:'',name:'Unknown'},season:{id:'0',short:''}},{match_length:0})];
  entries.forEach(h=>insert(h));
  await copyHistory({}, {run,...quiet});
  assert.deepEqual(compare(),{checked:7,raw:0,bad:0});
  entries.forEach((h,i)=>assert.deepEqual(entry(i),h));
  assert.equal(sql.prepare('SELECT typeof(match) AS t FROM rr_games LIMIT 1').get().t,'blob');
});

test('anything the columns cannot rebuild keeps its JSON and still reads back',async t=>{
  const {run,insert,compare,entry}=database(t);
  const odd=[full(0,{},{queue_id:''}),{...full(1),new_field:{a:1}},full(2,{elo:1}),full(3,{rr:'40'}),
    full(4,{tier:{id:13,name:'Renamed'}}),full(5,{date:'2026-11-01T05:00:00.500Z'}),full(6,{map:null}),// the columns can hold a null map
    full(7,{},{is_placement_match:0}),{...head(8),match_length:5}];
  insert(full(20));
  odd.forEach(h=>insert(h));
  await copyHistory({}, {run,...quiet});
  assert.deepEqual(compare(),{checked:10,raw:8,bad:0});
  odd.forEach((h,i)=>assert.deepEqual(entry(i),h));
});

test('spaced JSON and IDs that are not lowercase UUIDs survive',async t=>{
  const {sql,run,insert,compare}=database(t);
  insert(full(0),{text:JSON.stringify(full(0)).replaceAll(':',': ').replace(/T(\d\d): (\d\d): /,'T$1:$2:')});
  const names=['earlier',id(1).toUpperCase().replace(/^A/,'B'),id(1).replaceAll('-','')];
  names.forEach((match_id,i)=>insert({...full(i+1),match_id}));
  await copyHistory({}, {run,...quiet});
  assert.deepEqual(compare(),{checked:4,raw:0,bad:0});
  assert.deepEqual(sql.prepare('SELECT match_id FROM rr_games_history ORDER BY id').all().map(r=>r.match_id),[id(0),...names]);
});

test('live windows, heals and backfills keep the compact table in step',async t=>{
  const {db,sql,compare}=database(t),scope={puuid,region:'eu',platform:'pc'};
  const list=(from,to)=>Array.from({length:to-from+1},(_,k)=>full(to-k));
  const previous=i=>sql.prepare('SELECT previous_match_id AS p FROM rr_games_history WHERE match_id=?').get(id(i)).p;
  await collectRR(db,payload(list(30,49)),scope);
  assert.deepEqual(compare(),{checked:20,raw:0,bad:0});
  assert.equal(previous(40),id(39));assert.equal(previous(30),null);
  // A later window corrects one payout in place and overlaps the rest.
  const corrected=list(35,54).map(h=>h.match_id===id(40)?{...h,refunded_rr:12}:h);
  await collectRR(db,payload(corrected),scope);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_games WHERE refunded=12').get().n,1);
  await collectRR(db,payload(list(60,79)),scope);
  const gap={...sql.prepare('SELECT * FROM rr_gaps').get()};
  assert.equal((await healRR(db,gap,list(50,79))).recovered,5);
  await saveRRBackfillPage(db,puuid,await rrBackfillState(db,puuid),list(0,29));
  assert.deepEqual(compare(),{checked:80,raw:0,bad:0});
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_games WHERE stored=1').get().n,35);
  // An act correction removes a predecessor; the compact row follows.
  await collectRR(db,payload(list(60,79).map(h=>h.match_id===id(70)?{...h,season:{id:'0',short:''}}:h)),scope);
  assert.equal(previous(70),null);assert.equal(compare().bad,0);
});

test('an unchanged window rewrites no compact row',async t=>{
  const {db,sql}=database(t),scope={puuid,region:'eu',platform:'pc'},window=payload([full(2),full(1),full(0)]);
  await collectRR(db,window,scope);
  const sync=syncSQL('h.puuid=?1 AND h.match_id IN (SELECT value FROM json_each(?2))');
  const changes=sync.map(text=>Number(sql.prepare(text).run(puuid,JSON.stringify([id(0),id(1),id(2)])).changes));
  assert.deepEqual(changes,[0,0,0]);
});

test('a failed compact write rolls the whole save back',async t=>{
  const {db,sql}=database(t);
  sql.exec('DROP VIEW rr_games_history;DROP TABLE rr_games');
  await assert.rejects(collectRR(db,payload([full(0)]),{puuid,region:'eu',platform:'pc'}));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,0);
});

test('the copy resumes after a stop, can be repeated, and the comparison finds every difference',async t=>{
  const {sql,run,insert,compare}=database(t);
  for(let i=0;i<50;i++)insert(full(i),{player:i%2?puuid:'22222222-2222-4222-8222-222222222222'});
  let clock=0;
  const stopped=await copyHistory({}, {run,...quiet,first:10,max:10,deadline:3,now:()=>clock++});
  assert.deepEqual([stopped.done,stopped.last],[false,30]);
  assert.equal(compare().bad,20,'rows not copied yet count as different');
  const resumed=await copyHistory({}, {run,...quiet});
  assert.deepEqual([resumed.from,resumed.done],[30,true]);
  assert.equal((await copyHistory({}, {run,...quiet})).steps,0);
  sql.prepare('DELETE FROM rr_collector_state WHERE name=?').run(COPY_STATE);
  await copyHistory({}, {run,...quiet});
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_games').get().n,50);
  const clean=await compareHistory({}, {run,...quiet});
  assert.deepEqual([clean.checked,clean.bad,clean.orphanPredecessors,clean.done],[50,0,0,true]);
  sql.exec("UPDATE rr_games SET rr=rr+1 WHERE id=3;UPDATE rr_games SET previous=x'00' WHERE id=4;UPDATE rr_games SET at=at+1 WHERE id=5;DELETE FROM rr_games WHERE id=6");
  sql.prepare('INSERT INTO rr_predecessors VALUES(?,?,?)').run(puuid,'gone','older');
  const broken=await compareHistory({}, {run,...quiet,first:7,max:7});
  assert.deepEqual([broken.checked,broken.bad,broken.examples.length,broken.orphanPredecessors],[50,4,4,1]);
});

test('ranges cover every rowid once and follow D1 time',async()=>{
  const seen=[];
  assert.equal(await walkRowids(async(after,end)=>{seen.push([after,end]);return (end-after)*2;},{from:5,to:5000,targetMs:250,first:500}),5000);
  assert.equal(seen[0][0],5);assert.equal(seen.at(-1)[1],5000);
  seen.slice(1).forEach(([after],i)=>assert.equal(after,seen[i][1]));
  assert.equal(seen[1][1]-seen[1][0],125,'500 rows took 1000 ms, so the next range is a quarter');
  assert.ok(seen.length<60);
});

test('the runner refuses an unknown mode and a nearly full database',async()=>{
  await assert.rejects(main({MODE:'drop'},quiet),/MODE must be/);
  await assert.rejects(main({MODE:'copy',RUNTIME_MINUTES:'900'},quiet),/RUNTIME_MINUTES/);
  assert.equal(typeof D1_MS,'symbol');
});

test('the reads that will move to rr_games are index seeks',t=>{
  const {sql}=database(t);
  const plan=text=>sql.prepare('EXPLAIN QUERY PLAN '+text).all().map(r=>r.detail).join(' | ');
  for(const [text,index] of [
    ['SELECT * FROM rr_games_history WHERE puuid=?1',/SEARCH g USING INDEX \S+ \(player=\?\)/],
    ['SELECT at FROM rr_games WHERE player=?1 ORDER BY at DESC LIMIT 1',/rr_games_player_at/],
    ['SELECT COUNT(*) FROM rr_games WHERE player=?1 AND at>=?2',/COVERING INDEX rr_games_player_at \(player=\? AND at>\?\)/],
    ['SELECT MIN(at) FROM rr_games WHERE season=?1',/COVERING INDEX rr_games_season_at \(season=\?\)/],
    ['SELECT player FROM rr_games WHERE at>=?1 ORDER BY at DESC LIMIT 5',/rr_games_at/]]){
    assert.match(plan(text),index);assert.doesNotMatch(plan(text),/SCAN (g|rr_games)\b(?! USING)/);
  }
});
