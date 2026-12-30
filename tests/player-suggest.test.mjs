import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequestGet} from '../functions/api/[[path]].js';
import {createVisitorLimit,handleSuggest,parseSuggestQuery,SUGGEST_LIMIT} from '../lib/player-suggest.mjs';
import {createSuggester,withoutPuuidHits} from '../src/engine/player-suggest.mjs';
import {closeRenderer,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const id=n=>'abcdef00-0000-4000-8000-'+String(n).padStart(12,'0');

function database(t){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec(read('../schema.sql'));
  const queries=[];
  const db={prepare(query){
    let values=[];
    const args=()=>Object.fromEntries(values.map((v,i)=>['?'+(i+1),v]));
    const all=()=>{queries.push(query);return sql.prepare(query).all(args());};
    const statement={bind(...v){values=v;return statement;},async all(){return{results:all()};},async first(){return all()[0]||null;}};
    return statement;
  }};
  const add=(n,name,tag,{region='eu',at='2026-12-01T00:00:00.000Z'}={})=>
    sql.prepare('INSERT INTO rr_players(puuid,region,name,tag,updated_at) VALUES(?,?,?,?,?)').run(id(n),region,name,tag,at);
  return{sql,db,add,queries};
}
const memoryCache=()=>{const kept=new Map();return{kept,async match(req){return kept.get(req.url)?.clone();},async put(req,res){kept.set(req.url,res.clone());}};};
async function ask(db,q,{cache=memoryCache(),allow=()=>true}={}){
  const jobs=[];
  const res=await handleSuggest({request:new Request('https://example.test/api/player-suggest?q='+encodeURIComponent(q)),env:{APP_DB:db},waitUntil:p=>jobs.push(p)},{cache,allow});
  await Promise.all(jobs);
  return{status:res.status,headers:res.headers,body:await res.json()};
}
const names=answer=>answer.body.data.map(row=>`${row.name}#${row.tag}`);

test('a query needs three characters of a name, and a # makes the name exact',()=>{
  assert.deepEqual(parseSuggestQuery('  TenZ '),{name:'tenz',tag:null,key:'tenz'});
  assert.deepEqual(parseSuggestQuery('TenZ#Na'),{name:'tenz',tag:'na',key:'tenz#na'});
  assert.deepEqual(parseSuggestQuery('TenZ#'),{name:'tenz',tag:'',key:'tenz#'});
  for(const none of ['','te','te#na1',null,id(1),'https://tracker.gg/valorant/profile','tenz#toolong'])assert.equal(parseSuggestQuery(none),null,String(none));
  assert.equal(parseSuggestQuery('日本語').name,'日本語');
});

test('only the beginning of a name matches, in any case, an exact name first',async t=>{
  const{db,add}=database(t);
  add(1,'Prime Time','EU1');add(2,'PRIME','BAR',{region:'na'});add(3,'Optimus Prime','EU1');add(4,'Pri_me','EU1');
  const answer=await ask(db,'prime');
  assert.deepEqual(names(answer),['PRIME#BAR','Prime Time#EU1']);
  assert.deepEqual(answer.body.data[0],{puuid:id(2),name:'PRIME',tag:'BAR',region:'na'});
  assert.equal(answer.body.complete,true);
  // LIKE wildcards are ordinary characters.
  assert.deepEqual(names(await ask(db,'pri_')),['Pri_me#EU1']);
  assert.deepEqual(names(await ask(db,'pri%')),[]);
  assert.deepEqual(names(await ask(db,'prime#b')),['PRIME#BAR']);
  assert.deepEqual(names(await ask(db,'prime#')),['PRIME#BAR']);
});

test('at most five rows come back, and the answer says when there are more',async t=>{
  const{db,add}=database(t);
  for(let n=1;n<=SUGGEST_LIMIT;n++)add(n,'Player'+n,'EU1');
  assert.equal((await ask(db,'player')).body.complete,true);
  for(let n=6;n<=20;n++)add(n,'Player'+n,'EU1');
  const more=await ask(db,'player');
  assert.equal(more.body.data.length,SUGGEST_LIMIT);
  assert.equal(more.body.complete,false);
});

test('an excluded account is never suggested; a reused Riot ID shows its newest holder',async t=>{
  const{sql,db,add}=database(t);
  add(1,'Hidden','EU1');add(2,'Hidden','EU2');
  add(3,'Reused','EU1',{at:'2026-10-02T00:00:00.000Z'});add(4,'reused','eu1',{at:'2026-12-02T00:00:00.000Z'});
  sql.prepare('INSERT INTO suggest_exclusions VALUES(?,?)').run(id(1),'2026-12-30');
  assert.deepEqual(names(await ask(db,'hidden')),['Hidden#EU2']);
  assert.deepEqual((await ask(db,'reused')).body.data.map(row=>row.puuid),[id(4)]);
});

test('lookups read the index, and fail without it instead of scanning the table',async t=>{
  const{sql,db,add,queries}=database(t);
  add(1,'Prime','EU1');
  await ask(db,'prime');await ask(db,'prime#e');
  assert.equal(queries.length,2);
  for(const query of queries){
    const plan=sql.prepare('EXPLAIN QUERY PLAN '+query).all().map(row=>row.detail).join('\n');
    assert.match(plan,/SEARCH p USING INDEX rr_players_riot_id/);
    assert.doesNotMatch(plan,/SCAN|TEMP B-TREE/);
  }
  sql.exec('DROP INDEX rr_players_riot_id');
  const oldError=console.error;console.error=()=>{};t.after(()=>{console.error=oldError;});
  const answer=await ask(db,'prime');
  assert.equal(answer.status,503);
  assert.equal(answer.headers.get('Cache-Control'),'no-store');
});

test('the migration creates what the schema has',t=>{
  const objects=sql=>{
    const db=new DatabaseSync(':memory:');t.after(()=>db.close());
    db.exec(sql);
    return db.prepare("SELECT name,sql FROM sqlite_master WHERE name IN ('rr_players_riot_id','suggest_exclusions') ORDER BY name").all().map(row=>({...row}));
  };
  const migrated=objects('CREATE TABLE rr_players(puuid TEXT PRIMARY KEY,name TEXT,tag TEXT);'+read('../migrations/0028_player_suggestions.sql'));
  assert.equal(migrated.length,2);
  assert.deepEqual(migrated,objects(read('../schema.sql')));
});

test('answers are cached per spelling-independent query; refusals are not',async t=>{
  const{db,add,queries}=database(t);
  add(1,'Prime','EU1');
  const cache=memoryCache();
  await ask(db,'Prime',{cache});await ask(db,' PRIME ',{cache});
  assert.equal(queries.length,1);
  assert.equal((await ask(db,'pr',{cache})).status,400);
  const refused=await ask(db,'optimus',{cache,allow:()=>false});
  assert.equal(refused.status,429);
  assert.equal(refused.headers.get('Retry-After'),'60');
  assert.equal(cache.kept.size,1);
});

test('each visitor has their own limit, renewed every minute',()=>{
  let time=1_000_000;
  const allow=createVisitorLimit({perMinute:2,now:()=>time});
  assert.deepEqual([allow('a'),allow('a'),allow('a'),allow('b')],[true,true,false,true]);
  time+=60_000;
  assert.equal(allow('a'),true);
});

test('the route answers from D1 without HenrikDev, a key or writing anything',async t=>{
  const{sql,db,add}=database(t);
  add(1,'Prime','EU1');
  const oldCaches=globalThis.caches,oldFetch=globalThis.fetch;
  globalThis.caches={default:memoryCache()};
  globalThis.fetch=async()=>{throw new Error('no upstream call expected');};
  t.after(()=>{globalThis.caches=oldCaches;globalThis.fetch=oldFetch;});
  const changes=()=>sql.prepare('SELECT total_changes() AS n').get().n,before=changes();
  const res=await onRequestGet({request:new Request('https://example.test/api/player-suggest?q=pri'),env:{APP_DB:db},waitUntil(){}});
  assert.equal(res.status,200);
  assert.deepEqual((await res.json()).data.map(row=>row.puuid),[id(1)]);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'),null);
  assert.equal(changes(),before);
});

test('the browser asks again only when a shorter answer was cut off',async()=>{
  const calls=[];
  const rows=[{puuid:id(1),name:'Prime',tag:'EU1',region:'eu'},{puuid:id(2),name:'Primate',tag:'NA1',region:'na'}];
  const suggester=createSuggester({fetcher:async url=>{calls.push(url);return Response.json({data:rows,complete:!url.endsWith('=pri')});}});
  const q=text=>suggester.parse(text);
  assert.equal(suggester.known(q('pri')),null);
  await suggester.load(q('pri'));
  assert.equal(suggester.known(q('prim')),null);
  await suggester.load(q('prim'));
  assert.deepEqual(suggester.known(q('PRIME')).map(row=>row.name),['Prime']);
  assert.deepEqual(suggester.known(q('prime#e')).map(row=>row.name),['Prime']);
  assert.deepEqual(suggester.known(q('prime#na')),[]);
  assert.equal(calls.length,2);
});

test('failed or malformed answers mean no suggestions and are asked again',async()=>{
  for(const fetcher of [async()=>{throw new Error('offline');},async()=>new Response('',{status:503}),async()=>new Response('<html>'),async()=>Response.json({})]){
    const suggester=createSuggester({fetcher});
    assert.equal(await suggester.load(suggester.parse('prime')),null);
    assert.equal(suggester.known(suggester.parse('prime')),null);
  }
  const suggester=createSuggester({fetcher:async()=>Response.json({data:[{puuid:'x',name:'a',tag:'b'},{puuid:id(1),name:'Prime'}],complete:true})});
  assert.deepEqual(await suggester.load(suggester.parse('prime')),[]);
});

test('desktop pros match by handle or team, not by letters inside a PUUID',()=>{
  const rows=[{puuid:'ace00000-0',searchText:'boaster ace00000-0 fnatic fnc'},{puuid:'11111111-0',searchText:'acey 11111111-0'}];
  assert.deepEqual(withoutPuuidHits(rows,'ACE').map(row=>row.puuid),['11111111-0']);
  assert.deepEqual(withoutPuuidHits(rows,'fnatic').map(row=>row.puuid),['ace00000-0']);
});

test('suggestion rows are buttons the arrow keys can reach',async()=>{
  const html=await renderHtml('/src/app/SearchSuggestions.jsx','PlayerSuggestions',{rows:[{puuid:id(1),name:'Prime',tag:'EU1',region:'eu'}]});
  assert.match(html,/<button[^>]*data-search-option=""[^>]*aria-label="Search Prime#EU1"|<button[^>]*aria-label="Search Prime#EU1"[^>]*data-search-option=""/);
  assert.match(html,/<ul aria-label="Players"/);
  assert.equal(await renderHtml('/src/app/SearchSuggestions.jsx','PlayerSuggestions',{rows:[]}),'');
});
