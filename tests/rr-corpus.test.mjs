import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {collectRR,matchFeatures,saveFeatures,trackRRAccount} from '../lib/rr-corpus.mjs';
import {collectPlayers,corpusReport} from '../.github/scripts/collect-rr-corpus.mjs';
import {retryOnD1Overload,pacedQuery,recentDateBound,d1Query,D1_MS} from '../.github/scripts/d1-query.mjs';
import {onRequestGet} from '../functions/api/[[path]].js';
import {pollingPolicy,selectPollingPlayers,selectDiscoveryCandidates,discoverMatchPlayers,DISCOVERY_BAND_TARGET,POLL_HOURS} from '../lib/rr-activity.mjs';
import {loadActivity,loadCandidates,loadTracked,createTrackedLoader,changedPuuids,FULL_RELOAD_MS,D1_MAX_COMPOUND_TERMS} from '../.github/scripts/rr-activity-query.mjs';
import {loadFeatureQueue} from '../.github/scripts/rr-feature-plan.mjs';

// Pacing sleeps are skipped in tests; the pacing itself has its own tests.
const noPause={pauseMs:0,sleep:async()=>{}};
const puuid='11111111-1111-4111-8111-111111111111',mid='22222222-2222-4222-8222-222222222222',season='33333333-3333-4333-8333-333333333333';
const entry=(id=mid)=>({match_id:id,date:'2026-10-03T00:00:00Z',last_change:20,tier:{id:12},rr:50,season:{id:season,short:'test'}});
const payload=history=>({data:{account:{puuid,name:'Alpha',tag:'EU'},history}});
const match=()=>({metadata:{match_id:mid,season:{id:season},started_at:entry().date,party_rr_penaltys:[{party_id:'party',penalty:0}]},
  players:[{puuid,team_id:'Red',party_id:'party',tier:{id:12},stats:{score:3000,kills:20,deaths:10}},{puuid:'other',team_id:'Blue',tier:{id:13},stats:{score:2000}}],
  teams:[{team_id:'Red',won:true,rounds:{won:13,lost:7}}]});
function database(t){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
  const db={prepare(query){let values=[];const s={bind(...v){values=v;return s;},async first(){return execute(true)[0]||null;},async all(){return {results:execute(true)};},async run(){return execute(false);}};
    function execute(rows){const statement=sql.prepare(query);const args=Object.fromEntries(values.map((v,i)=>['?'+(i+1),v]));return rows?statement.all(args):statement.run(args);}return s;},
    async batch(statements){sql.exec('BEGIN');try{for(const s of statements)await s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
  return {sql,db};
}

test('the feature queue skips saved evidence, waits out retries except for archives, newest first',async t=>{
  const {sql,db}=database(t),now=Date.now();
  const recent=(id,i)=>({...entry(id),date:new Date(now-(i+1)*3600000).toISOString()});
  await collectRR(db,payload(['saved','ready','waiting','archived'].map(recent).concat({...entry('old'),date:new Date(now-5*86400000).toISOString()})),{puuid,region:'eu',platform:'pc'});
  sql.prepare('INSERT INTO rr_match_features VALUES (?,?,?,?,?,?)').run(puuid,'saved',season,null,'{}',new Date().toISOString());
  sql.prepare('INSERT INTO match_archive (puuid,season_id,match_id,started_at,payload) VALUES (?,?,?,?,?)').run(puuid,season,'archived',null,new Uint8Array([1]));
  for(const id of ['archived','waiting'])sql.prepare('INSERT INTO rr_feature_retry VALUES (?,?,1,?)').run(puuid,id,'2099-01-01');
  sql.prepare('INSERT INTO rr_history VALUES (?,?,?,?)').run('unknown','no-region','{}',new Date(now).toISOString());
  const query=async(_env,text,params=[]) => (await db.prepare(text).bind(...params).all()).results;
  const rows=await loadFeatureQueue({},10,query);
  // 'old' is outside the recent window; 'unknown' has no region.
  // 'archived' waits for an upstream retry, but its saved payload needs none.
  assert.deepEqual(rows.map(r=>r.match_id),['ready','archived']);
  assert.deepEqual(rows.map(r=>r.archived),[0,1]);
  assert.deepEqual((await loadFeatureQueue({},1,query)).map(r=>r.match_id),['ready']);
  assert.deepEqual(await loadFeatureQueue({},0,query),[]);
  await assert.rejects(loadFeatureQueue({},5001,query),/Invalid feature limit/);
});

test('the feature queue reads the date index, not every rr_history row',async t=>{
  const {sql}=database(t);let text;
  await loadFeatureQueue({},5,async(_env,query)=>{text=query;return [];});
  const plan=sql.prepare(`EXPLAIN QUERY PLAN ${text.replace('?1','5')}`).all().map(row=>row.detail).join('\n');
  assert.match(plan,/SEARCH h USING INDEX rr_history_date \(date>\?\)/,plan);
});

test('collector commits raw entries and witnessed predecessors, corrects existing IDs',async t=>{
  const {sql,db}=database(t),old={...entry('old'),date:'2026-10-02T00:00:00Z'};
  await collectRR(db,payload([entry(),old]),{puuid,region:'eu',platform:'pc'});
  assert.equal(sql.prepare('SELECT previous_match_id FROM rr_predecessors').get().previous_match_id,'old');
  await collectRR(db,payload([{...entry(),last_change:18},old]),{puuid,region:'eu',platform:'pc'});
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,2);
  assert.equal(JSON.parse(sql.prepare('SELECT data FROM rr_history WHERE match_id=?').get(mid).data).last_change,18);
  assert.equal(sql.prepare('SELECT checks FROM rr_collection').get().checks,2);
});

test('collector retains new competitive fields when a later response is missing them',async t=>{
  const {sql,db}=database(t),scope={puuid,region:'eu',platform:'pc'};
  await collectRR(db,payload([{...entry(),rr_performance_bonus:5,rr_penalty:.25,
    tier_before_update:{id:11},rr_before_update:95,is_placement_match:true}]),scope);
  await collectRR(db,payload([{...entry(),last_change:18,rr_performance_bonus:null}]),scope);
  let saved=JSON.parse(sql.prepare('SELECT data FROM rr_history WHERE match_id=?').get(mid).data);
  assert.equal(saved.rr_performance_bonus,5);
  assert.equal(saved.rr_penalty,.25);
  assert.equal(saved.rr_before_update,95);
  assert.equal(saved.last_change,18);
  await collectRR(db,payload([{...entry(),rr_performance_bonus:0,is_placement_match:false}]),scope);
  saved=JSON.parse(sql.prepare('SELECT data FROM rr_history WHERE match_id=?').get(mid).data);
  assert.equal(saved.rr_performance_bonus,0);
  assert.equal(saved.is_placement_match,false);
});
test('a window that does not reach the saved head records a gap; overlapping, first and stale windows do not',async t=>{
  const {db,sql}=database(t),scope={puuid,region:'eu',platform:'pc'};
  const at=i=>new Date(1790985600000+i*60000).toISOString();
  const game=i=>({...entry(`g-${i}`),date:at(i)});
  const window=(from,to)=>Array.from({length:to-from+1},(_,i)=>game(to-i));
  assert.equal((await collectRR(db,payload(window(0,19)),scope)).gap,null,'first window: nothing saved before it');
  assert.equal((await collectRR(db,payload(window(5,24)),scope)).gap,null,'still holds the saved head g-19');
  const missed=await collectRR(db,payload(window(30,49)),scope,at(60));
  assert.deepEqual(missed.gap,{after_match_id:'g-24',after_date:at(24),before_match_id:'g-30',before_date:at(30)});
  assert.equal(missed.possible_gap,true);
  assert.equal((await collectRR(db,payload(window(10,29)),scope)).gap,null,'a stale window older than the head proves nothing');
  const empty=await collectRR(db,payload([]),scope,at(70));
  assert.deepEqual(empty.gap,{after_match_id:'g-49',after_date:at(49),before_match_id:null,before_date:at(70)},'an empty window may hide pushed-out games');
  const rows=sql.prepare('SELECT puuid,after_match_id,before_match_id,source,status,region,platform FROM rr_gaps ORDER BY after_date').all().map(r=>({...r}));
  assert.deepEqual(rows,[{puuid,after_match_id:'g-24',before_match_id:'g-30',source:'window',status:'open',region:'eu',platform:'pc'},
    {puuid,after_match_id:'g-49',before_match_id:null,source:'window',status:'open',region:'eu',platform:'pc'}]);
  assert.equal(sql.prepare('SELECT possible_gaps FROM rr_collection').get().possible_gaps,2);
  assert.equal(sql.prepare('SELECT window_from FROM rr_collection').get().window_from,null,'the empty window has no oldest payout');
  await collectRR(db,payload(window(30,49)),scope,at(80));
  assert.equal(sql.prepare('SELECT window_from FROM rr_collection').get().window_from,at(30));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_gaps').get().n,2,'a repeated gap is recorded once');
});

test('wrong account or a failed batch never records a successful check',async t=>{
  const {db,sql}=database(t);
  await assert.rejects(collectRR(db,{data:{account:{puuid:'wrong'},history:[]}},{puuid,region:'eu',platform:'pc'}));
  await assert.rejects(collectRR({...db,batch:async()=>{throw new Error('storage full');}},payload([entry()]),{puuid,region:'eu',platform:'pc'}));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_collection').get().n,0);
});

test('new-act placement windows preserve old payouts and never link RR across acts',async t=>{
  const {db,sql}=database(t),scope={puuid,region:'eu',platform:'pc'};
  const previous={...entry('old-act'),date:'2026-10-12T00:00:00Z'};
  const placement={...entry('placement'),date:'2026-10-13T00:00:00Z',is_placement_match:true,last_change:0,
    season:{id:'44444444-4444-4444-8444-444444444444',short:'new'}};
  const next={...placement,match_id:'new-game',date:'2026-10-13T01:00:00Z',last_change:18,is_placement_match:false};
  await collectRR(db,payload([previous]),scope);
  // Simulate the cross-act edge left by the previous collector.
  sql.prepare('INSERT INTO rr_predecessors VALUES(?,?,?)').run(puuid,'placement','old-act');
  await collectRR(db,payload([next,placement,previous]),scope);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,3);
  assert.equal(sql.prepare('SELECT previous_match_id FROM rr_predecessors WHERE match_id=?').get('placement'),undefined);
  assert.equal(sql.prepare('SELECT previous_match_id FROM rr_predecessors WHERE match_id=?').get('new-game').previous_match_id,'placement');
  assert.equal(JSON.parse(sql.prepare('SELECT data FROM rr_history WHERE match_id=?').get('placement').data).is_placement_match,true);
  await collectRR(db,payload([]),scope);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,3);
});

test('a full RR window uses a bounded number of D1 statements and commits atomically',async t=>{
  const {db,sql}=database(t);let prepares=0;
  const counted={...db,prepare(query){prepares++;return db.prepare(query);}};
  const history=Array.from({length:20},(_,i)=>({...entry(`game-${i}`),date:new Date(Date.parse(entry().date)+i*60000).toISOString()}));
  await collectRR(counted,payload(history),{puuid,region:'eu',platform:'pc'});
  // Three of them keep rr_games in step (lib/rr-games.mjs), whatever the window's size.
  assert.ok(prepares<=10,`${prepares} statements leave headroom for the proxy quota gate`);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,20);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_predecessors').get().n,19);
  await collectRR(db,payload(history.slice(1)),{puuid,region:'eu',platform:'pc'});
  assert.equal(sql.prepare('SELECT previous_match_id FROM rr_predecessors WHERE match_id=?').get('game-1').previous_match_id,'game-0',
    'sliding windows retain previously witnessed same-act predecessors');
});

test('a new season reassesses quiet players once, without turning searches into activity',async t=>{
  const now=Date.now(),iso=hours=>new Date(now-hours*3600000).toISOString();
  const player={puuid,platform:'pc',checked_at:iso(48),last_played_at:iso(240),games_7d:0,season_started_at:iso(24)};
  assert.equal(pollingPolicy(player,now).cohort,'season-assessment');
  assert.equal(selectPollingPlayers([player],now).length,1);
  assert.equal(pollingPolicy({...player,checked_at:iso(1)},now).cohort,'quiet');
  const {db}=database(t);
  await collectRR(db,payload([{...entry(),date:iso(240)}]),{puuid,region:'eu',platform:'pc'},iso(48));
  const other='55555555-5555-4555-8555-555555555555';
  await collectRR(db,{data:{account:{puuid:other},history:[{...entry('season-start'),date:iso(24),season:{id:'new-act',short:'new'}}]}},
    {puuid:other,region:'eu',platform:'pc'});
  const query=async(_env,text,params=[]) => (await db.prepare(text).bind(...params).all()).results;
  const rows=await loadActivity({},[{puuid,platform:'pc'}],query);
  assert.equal(rows[0].season_started_at,iso(24));
  assert.equal(rows[0].region,'eu');
  assert.equal(pollingPolicy(rows[0],now).cohort,'season-assessment');
});

test('collector activity query finds the latest act through indexes, not a JSON scan',async t=>{
  // D1 rejected the startup query (7429) while latest_season and season_start
  // parsed every rr_history row; the plan must stay on rr_history indexes.
  const {sql}=database(t);let text;
  await loadActivity({},[],async(_env,query)=>{text=query;return [];});
  const plan=sql.prepare(`EXPLAIN QUERY PLAN ${text}`).all().map(row=>row.detail);
  const shown=plan.join('\n');
  assert.ok(plan.some(line=>/rr_history.* USING INDEX rr_history_date\b/.test(line)),shown);
  assert.ok(plan.some(line=>/USING COVERING INDEX rr_history_season_date \(<expr>=\?( AND date>\?)?\)/.test(line)),shown);
  const scans=plan.filter(line=>/^SCAN (rr_history|h)\b/.test(line));
  assert.ok(scans.every(line=>/ USING (COVERING )?INDEX /.test(line)),shown);
  // The act's first game is read straight from the index, not sorted.
  assert.ok(!plan.some(line=>/TEMP B-TREE/.test(line)),shown);
});

test('new-act Unrated placement rosters still supply trusted competitive discovery',async t=>{
  const {db,sql}=database(t),other='55555555-5555-4555-8555-555555555555';
  const stamp=new Date().toISOString();
  const record={metadata:{match_id:mid,started_at:stamp,queue:{id:'competitive'}},players:[{puuid:other,tier:{id:0}}]};
  assert.equal(await discoverMatchPlayers(db,record,{puuid,region:'eu',platform:'pc'},stamp),1);
  assert.equal(sql.prepare('SELECT tier FROM rr_candidate_games').get().tier,0);
  record.metadata.match_id='unranked';record.metadata.queue.id='unrated';
  assert.equal(await discoverMatchPlayers(db,record,{puuid,region:'eu',platform:'pc'},stamp),0);
});

test('run deadlines preserve unattempted capture as deferred work',async()=>{
  const players=[1,2,3].map(n=>({puuid:String(n),region:'eu',platform:'pc',match_id:String(n)}));
  let now=0,calls=0;
  const refresh=await collectPlayers(players,{origin:'https://test',log:()=>{},concurrency:1,deadline:1,now:()=>now,
    fetchImpl:async url=>{calls++;now=1;return Response.json({data:{puuid:url.split('/').at(-1),checked_at:'now'}});}});
  assert.equal(calls,1);assert.equal(refresh.checked,1);assert.equal(refresh.deferred,2);assert.equal(refresh.failures.length,0);
});
test('compact evidence retains unknown party values, shields stay in raw payouts',async t=>{
  const {sql,db}=database(t),m=match();
  assert.equal(matchFeatures(m,puuid).party,1);assert.equal(matchFeatures(m,puuid).pen,0);
  delete m.players[0].party_id;
  delete m.metadata.party_rr_penaltys;
  assert.equal(matchFeatures(m,puuid).party,null);assert.equal(matchFeatures(m,puuid).pen,null);
  await saveFeatures(db,m,puuid);await saveFeatures(db,m,puuid);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_match_features').get().n,1);
});
test('sweep checks every account and reports confirmed unavailable accounts separately',async()=>{
  const players=[1,2,3,4,5].map(n=>({puuid:String(n),region:'eu',platform:'pc'}));
  const result=await collectPlayers(players,{origin:'https://test',log:()=>{},fetchImpl:async url=>url.endsWith('/2')
    ?Response.json({}, {status:404}):Response.json({data:{puuid:url.split('/').at(-1),checked_at:'now'}})});
  assert.equal(result.checked,4);assert.equal(result.failures.length,0);
  assert.equal(result.unavailable.length,1);assert.equal(result.deferred,0);
});

test('404 re-resolves the immutable account and collects a transferred Brazilian account',async t=>{
  const {sql,db}=database(t),calls=[];
  await collectRR(db,payload([entry('old-na-match')]),{puuid,region:'na',platform:'pc'});
  const result=await collectPlayers([{puuid,region:'na',platform:'pc'}],{origin:'https://test',log:()=>{},fetchImpl:async url=>{
    calls.push(url);
    if(url.includes('/rr-collect/na/'))return Response.json({}, {status:404});
    if(url.includes('/account-by-puuid/'))return Response.json({data:{puuid,region:'br'}});
    assert.ok(url.includes('/rr-collect/br/pc/'));
    return Response.json({data:await collectRR(db,payload([entry('new-br-match')]),{puuid,region:'br',platform:'pc'})});
  }});
  assert.equal(calls.length,3);assert.equal(result.checked,1);assert.equal(result.failures.length,0);
  assert.equal(sql.prepare('SELECT region FROM rr_players').get().region,'br');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,2);
});

test('unchanged or still unavailable regions stop after one account check and one bounded retry',async()=>{
  for(const fresh of ['na','br']){
    const calls=[];
    const result=await collectPlayers([{puuid,region:'na',platform:'pc'}],{origin:'https://test',log:()=>{},fetchImpl:async url=>{
      calls.push(url);
      return url.includes('/account-by-puuid/')?Response.json({data:{puuid,region:fresh}}):Response.json({}, {status:404});
    }});
    assert.equal(calls.length,fresh==='na'?2:3);
    assert.equal(result.checked,0);assert.equal(result.failures.length,0);
    assert.equal(result.unavailable.length,1);assert.equal(result.deferred,0);
  }
});

test('region recovery rejects a mismatched PUUID and preserves transient failures',async()=>{
  for(const response of [()=>Response.json({data:{puuid:mid,region:'br'}}),()=>Response.json({}, {status:503})]){
    const result=await collectPlayers([{puuid,region:'na',platform:'pc'}],{origin:'https://test',log:()=>{},retryPass:false,sleepImpl:async()=>{},
      fetchImpl:async url=>url.includes('/account-by-puuid/')?response():Response.json({}, {status:404})});
    assert.equal(result.failures.length,1);assert.equal(result.unavailable.length,0);assert.equal(result.checked,0);
  }
});

test('D1 failed probe survives runs, applies a cooldown of at most a day and clears after successful collection',async t=>{
  const {db,sql}=database(t),now=Date.now(),iso=h=>new Date(now-h*3600000).toISOString();
  await collectRR(db,payload([{...entry(),date:iso(240)}]),{puuid,region:'na',platform:'pc'},iso(48));
  sql.prepare('INSERT INTO rr_candidate_checks VALUES (?,?,?)').run(puuid,'pc',iso(1));
  const query=async(_env,text,params=[]) => (await db.prepare(text).bind(...params).all()).results;
  const [player]=await loadActivity({},[{puuid,platform:'pc'}],query);
  assert.equal(pollingPolicy(player,now).cohort,'region-recheck');
  assert.equal(pollingPolicy(player,now).due,false);
  assert.equal(pollingPolicy(player,now+24*3600000).due,true);
  assert.equal(pollingPolicy({...player,candidate_observed_at:iso(.5),candidate_played_at:iso(.5)},now).due,true);
  assert.equal(pollingPolicy({...player,checked_at:iso(0)},now).cohort,'quiet');
  // An active account is retried after its own, shorter interval.
  assert.equal(pollingPolicy({...player,games_7d:40,last_played_at:iso(2)},now+12*3600000).due,true);
});

test('transient capture failures get one final retry before optional enrichment',async()=>{
  let calls=0;
  const result=await collectPlayers([{puuid,region:'eu',platform:'pc'}],{origin:'https://test',log:()=>{},
    sleepImpl:async()=>{},
    fetchImpl:async()=>{
      if(++calls<=3)return Response.json({}, {status:503});
      return Response.json({data:{puuid,checked_at:'now'}});
    }});
  assert.equal(result.checked,1);assert.equal(result.failures.length,0);
  assert.equal(calls,4);
});
test('the census returns act sample counts and counts payouts healed from stored history',async t=>{
  const {db}=database(t);
  await collectRR(db,payload([entry()]),{puuid,region:'eu',platform:'pc'});
  const report=await corpusReport({},async(_env,query,params=[])=>{const s=db.prepare(query);return (await s.bind(...params).all()).results;},noPause);
  assert.equal(report.ranks[0].payouts,1);
  assert.equal(report.competitiveUpdates.bonus_known,0);
  assert.equal(report.competitiveUpdates.stored,0);
  await collectRR(db,payload([{...entry(),tier_before_update:{id:12},rr_before_update:30,
    rr_performance_bonus:0,afk_penalty:0,rr_penalty:.25,is_placement_match:false}]),{puuid,region:'eu',platform:'pc'});
  const enriched=await corpusReport({},async(_env,query,params=[])=>{const s=db.prepare(query);return (await s.bind(...params).all()).results;},noPause);
  assert.equal(enriched.competitiveUpdates.reported_start,1);
  assert.equal(enriched.competitiveUpdates.bonus_known,1);
  assert.equal(enriched.competitiveUpdates.bonus_nonzero,0);
  assert.equal(enriched.competitiveUpdates.afk_penalty_known,1);
  assert.equal(enriched.competitiveUpdates.rr_penalty_known,1);
  assert.equal(enriched.competitiveUpdates.map_forgiveness_known,0);
  assert.equal(enriched.competitiveUpdates.placement_known,1);
});
test('feature route reuses trusted archive; unknown RR IDs never call upstream',async t=>{
  const {db,sql}=database(t);await collectRR(db,payload([entry()]),{puuid,region:'eu',platform:'pc'});
  const bytes=await new Response(new Blob([JSON.stringify(match())]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  sql.prepare('INSERT INTO match_archive(puuid,match_id,season_id,payload) VALUES(?,?,?,?)').run(puuid,mid,season,new Uint8Array(bytes));
  const oldFetch=globalThis.fetch;globalThis.fetch=()=>{throw new Error('No upstream needed');};t.after(()=>{globalThis.fetch=oldFetch;});
  const request=id=>onRequestGet({request:new Request(`https://test/api/rr-feature/eu/${puuid}/${id}`),env:{APP_DB:db},waitUntil(){}});
  assert.equal((await request(mid)).status,200);assert.equal((await request(season)).status,404);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_match_features').get().n,1);
});

test('one fetched match fills every tracked player in it, and any archived copy serves them',async t=>{
  const {db,sql}=database(t),mate='44444444-4444-4444-8444-444444444444',untracked='55555555-5555-4555-8555-555555555555';
  for(const id of [puuid,mate])await collectRR(db,{data:{account:{puuid:id,name:'A',tag:'EU'},history:[entry()]}},{puuid:id,region:'eu',platform:'pc'});
  const full=match();full.players.push({puuid:mate.toUpperCase(),team_id:'Red',tier:{id:14},stats:{score:1000}},{puuid:untracked,team_id:'Red',tier:{id:14},stats:{score:900}});
  const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let calls=0;
  globalThis.caches={default:{}};globalThis.fetch=async()=>{calls++;return Response.json({data:full});};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const request=async id=>{const jobs=[];const r=await onRequestGet({request:new Request(`https://test/api/rr-feature/eu/${id}/${mid}`),
    env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});await Promise.all(jobs);return (await r.json()).data;};
  assert.deepEqual(await request(puuid),{puuid,match_id:mid,saved:true,also:[mate]});
  assert.equal((await request(mate)).saved,true);assert.equal(calls,1,'the second player costs nothing');
  const rows=sql.prepare('SELECT puuid,data FROM rr_match_features ORDER BY puuid').all();
  assert.deepEqual(rows.map(r=>[r.puuid,JSON.parse(r.data).my_tier]),[[puuid,12],[mate,14]],'each from their own side, nobody untracked');
  // The same through an archive row that belongs to neither of them.
  sql.exec('DELETE FROM rr_match_features');
  const bytes=await new Response(new Blob([JSON.stringify(full)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  sql.prepare('INSERT INTO match_archive(puuid,match_id,season_id,payload) VALUES(?,?,?,?)').run(untracked,mid,season,new Uint8Array(bytes));
  assert.deepEqual((await request(mate)).also,[puuid]);assert.equal(calls,1);
});

test('collector bypasses edge cache, commits before receipt, and hides upstream quota',async t=>{
  const {db,sql}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  globalThis.caches={default:{async match(){throw new Error('must not serve stale collection receipts');},async put(){throw new Error('must not cache receipt');}}};
  globalThis.fetch=async()=>Response.json(payload([entry()]),{headers:{'x-ratelimit-remaining':'55'}});
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const jobs=[];
  const response=await onRequestGet({request:new Request(`https://test/api/rr-collect/eu/pc/${puuid}`),env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
  assert.equal(response.status,200);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,1);
  assert.equal(response.headers.get('x-ratelimit-remaining'),null);await Promise.all(jobs);
});

test('collector storage failure returns 503 instead of an apparent saved payout',async t=>{
  const {db}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  globalThis.caches={default:{}};globalThis.fetch=async()=>Response.json(payload([entry()]));
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const jobs=[];
  const response=await onRequestGet({request:new Request(`https://test/api/rr-collect/eu/pc/${puuid}`),
    env:{APP_DB:{...db,batch:async()=>{throw new Error('D1 full');}},HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
  await Promise.all(jobs);assert.equal(response.status,503);
  // The upstream call is already spent: the workflow must not retry it.
  assert.equal((await response.json()).storage,'unavailable');
});

test('profile account lookups enrol visitors on cache misses and hits without ranked games',async t=>{
  const {db,sql}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  const account={puuid,name:'Alpha',tag:'EU',region:'eu'};
  let upstreamCalls=0,cached=false;
  globalThis.caches={default:{async match(){return cached?Response.json({data:account}):null;},async put(){}}};
  globalThis.fetch=async()=>{upstreamCalls++;return Response.json({data:account});};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  for(const path of ['account/Alpha/EU',`account-by-puuid/${puuid}`]){
    const jobs=[];
    const response=await onRequestGet({request:new Request(`https://test/api/${path}`),env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
    assert.equal(response.status,200);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_players').get().n,1);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,0);
    await Promise.all(jobs);
    sql.exec('DELETE FROM rr_players');cached=true;
  }
  assert.equal(upstreamCalls,1);
});

test('current PUUID identities retire old cache keys and share a five-minute forced refresh',async t=>{
  const {db}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  let saved=null,calls=0;
  globalThis.caches={default:{
    async match(key){
      const url=new URL(key.url);
      assert.equal(url.pathname,`/api/account-by-puuid/${puuid}`);
      assert.equal(url.search,'?_identity=current-v1');
      return saved?.clone()||null;
    },
    async put(_key,response){
      const teammate=new URL(_key.url).searchParams.get('_identity')==='teammate-v1';
      assert.equal(response.headers.get('Cache-Control'),`public, max-age=${teammate?86400:300}`);
      if(!teammate)saved=response.clone();
    },
  }};
  globalThis.fetch=async url=>{
    calls++;
    assert.equal(String(url),`https://api.henrikdev.xyz/valorant/v1/by-puuid/account/${puuid}?force=true`);
    return Response.json({data:{puuid,name:'Renamed',tag:'NEW',region:'eu'}},{headers:{'x-ratelimit-remaining':'55'}});
  };
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  for(const suffix of [puuid,`${puuid.toUpperCase()}?force=false&random=123`]){
    const jobs=[];
    const response=await onRequestGet({request:new Request(`https://test/api/account-by-puuid/${suffix}`),
      env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
    assert.equal(response.status,200);
    assert.equal((await response.json()).data.name,'Renamed');
    assert.equal(response.headers.get('x-ratelimit-remaining'),null);
    await Promise.all(jobs);
  }
  assert.equal(calls,1);
});

test('cached account enrolment cannot overwrite a newer identity or invent ranked activity',async t=>{
  const {db,sql}=database(t);
  await trackRRAccount(db,{puuid:puuid.toUpperCase(),name:'Current',tag:'NEW',region:'eu'});
  const original=sql.prepare('SELECT * FROM rr_players').get();
  await trackRRAccount(db,{puuid,name:'Old',tag:'OLD',region:'na'});
  assert.deepEqual(sql.prepare('SELECT * FROM rr_players').get(),original);
  const query=async(_env,query,params=[])=>{const s=db.prepare(query);return (await s.bind(...params).all()).results;};
  const [player]=await loadActivity({},[{puuid,region:'eu',platform:null}],query);
  assert.equal(player.games_7d,0);assert.equal(player.last_played_at,null);
  assert.equal(pollingPolicy(player).due,true);
});

test('public RR lookups atomically collect fresh windows and return all previously saved payouts',async t=>{
  const {db,sql}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  const earlier={...entry('earlier'),date:'2026-10-01T00:00:00Z'};
  await collectRR(db,payload([earlier]),{puuid,region:'eu',platform:'pc'});
  // An unfinished RR backfill keeps the response uncached (tests/rr-backfill.test.mjs).
  sql.prepare("INSERT INTO rr_backfill(puuid,region,platform,complete,updated_at) VALUES(?,'eu','pc',1,'')").run(puuid);
  let fresh=[{...entry(),rr_performance_bonus:5,rr_penalty:.25,tier_before_update:{id:12},rr_before_update:30},
    {...entry('previous'),date:'2026-10-02T00:00:00Z'}];
  let cachedResponse=null,cachePuts=0,upstreamCalls=0;
  globalThis.caches={default:{async match(){return null;},async put(_key,response){cachePuts++;cachedResponse=response.clone();}}};
  globalThis.fetch=async url=>{assert.equal(new URL(url).origin,'https://api.henrikdev.xyz');upstreamCalls++;return Response.json(payload(fresh),{headers:{'x-ratelimit-remaining':'55'}});};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  for(const path of ['mmr-history/eu/pc/Alpha/EU',`mmr-history-by-puuid/eu/pc/${puuid}`]){
    const jobs=[];
    const response=await onRequestGet({request:new Request(`https://test/api/${path}`),env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
    assert.equal(response.status,200);assert.equal(response.headers.get('x-ratelimit-remaining'),null);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,3);
    assert.equal(sql.prepare('SELECT previous_match_id FROM rr_predecessors WHERE match_id=?').get(mid).previous_match_id,'previous');
    // The older database neighbour was not witnessed in this upstream window.
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_predecessors WHERE match_id=?').get('previous').n,0);
    const body=(await response.json()).data,returned=body.history;
    // Only the fresh window is marked live; the saved payout is not.
    assert.deepEqual(body.vlravg_window,[mid,'previous']);
    assert.deepEqual(returned.map(h=>h.match_id),[mid,'previous','earlier']);
    assert.equal(returned[0].rr_performance_bonus,5);
    assert.equal(returned[0].rr_penalty,.25);
    assert.equal(returned[0].rr_before_update,30);
    fresh=fresh.map(h=>({...h,rr_performance_bonus:null,rr_penalty:null,rr_before_update:null}));
    await Promise.all(jobs);
  }
  assert.equal(sql.prepare('SELECT checks FROM rr_collection').get().checks,3);
  // An accumulated cached response is display data, not a new rolling window.
  globalThis.caches.default.match=async()=>cachedResponse.clone();
  const response=await onRequestGet({request:new Request('https://test/api/mmr-history/eu/pc/Alpha/EU'),env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil(){}});
  assert.equal(response.status,200);assert.equal(upstreamCalls,2);assert.equal(cachePuts,2);
  assert.equal(sql.prepare('SELECT checks FROM rr_collection').get().checks,3);
});

test('empty public RR windows enrol accounts and checkpoint successful checks',async t=>{
  const {db,sql}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  globalThis.caches={default:{async match(){return null;},async put(){}}};globalThis.fetch=async()=>Response.json(payload([]));
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const jobs=[];
  const response=await onRequestGet({request:new Request('https://test/api/mmr-history/eu/console/Alpha/EU'),env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
  assert.equal(response.status,200);assert.equal(sql.prepare('SELECT platform FROM rr_players').get().platform,'console');
  assert.equal(sql.prepare('SELECT checks FROM rr_collection').get().checks,1);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,0);await Promise.all(jobs);
});

test('profile persistence failures serve the fresh upstream body uncached without committing partial RR',async t=>{
  const {db,sql}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let cachePuts=0,upstreamCalls=0;
  globalThis.caches={default:{async match(){return null;},async put(){cachePuts++;}}};
  globalThis.fetch=async url=>{upstreamCalls++;return url.includes('/account/')?Response.json({data:{puuid,name:'Alpha',tag:'EU',region:'eu'}}):Response.json(payload([entry()]));};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const broken={...db,prepare(query){if(query.startsWith('INSERT OR IGNORE INTO rr_players'))throw new Error('storage full');return db.prepare(query);},
    async batch(){throw new Error('storage full');}};
  // A full database must not turn a paid upstream call into a 503 the
  // browser retries against upstream again (each retry is another call).
  for(const path of ['account/Alpha/EU','mmr-history/eu/pc/Alpha/EU']){
    const jobs=[];
    const response=await onRequestGet({request:new Request(`https://test/api/${path}`),env:{APP_DB:broken,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
    assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
    const body=await response.json();
    if(path.startsWith('account'))assert.equal(body.data.puuid,puuid);
    else assert.deepEqual(body.data.history.map(h=>h.match_id),[mid]);
    await Promise.all(jobs);
  }
  assert.equal(upstreamCalls,2);
  assert.equal(cachePuts,0);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_players').get().n,0);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,0);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_collection').get().n,0);
});

test('a cached account response still answers when enrolment cannot be saved',async t=>{
  const {db}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  const account={puuid,name:'Alpha',tag:'EU',region:'eu'};
  globalThis.caches={default:{async match(){return Response.json({data:account});},async put(){}}};
  globalThis.fetch=async()=>{throw new Error('cache hits must not reach upstream');};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const broken={...db,prepare(query){if(query.startsWith('INSERT OR IGNORE INTO rr_players'))throw new Error('storage full');return db.prepare(query);}};
  const response=await onRequestGet({request:new Request('https://test/api/account/Alpha/EU'),env:{APP_DB:broken,HENRIK_KEY:'test'},waitUntil(){}});
  assert.equal(response.status,200);assert.equal((await response.json()).data.puuid,puuid);
});

test('public PUUID lookup rejects mismatched upstream identity before saving evidence',async t=>{
  const {db,sql}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  globalThis.caches={default:{async match(){return null;},async put(){throw new Error('must not cache');}}};
  globalThis.fetch=async()=>Response.json(payload([entry()]));
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const jobs=[];
  const response=await onRequestGet({request:new Request(`https://test/api/mmr-history-by-puuid/eu/pc/${season}`),env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
  assert.equal(response.status,503);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,0);await Promise.all(jobs);
});

test('upstream missing match returns a durable deferred receipt; repeat calls respect cooldown and retain RR',async t=>{
  const {db,sql}=database(t);
  await collectRR(db,payload([entry()]),{puuid,region:'eu',platform:'pc'});
  const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;let calls=0;
  globalThis.caches={default:{}};
  globalThis.fetch=async()=>{calls++;return Response.json({errors:[{code:26,message:'Match not found'}]},{status:404});};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  async function request(){const jobs=[];const response=await onRequestGet({request:new Request(`https://test/api/rr-feature/eu/${puuid}/${mid}`),
    env:{APP_DB:db,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});await Promise.all(jobs);return response;}
  const first=await request();assert.equal(first.status,200);assert.equal((await first.json()).data.deferred,true);
  const second=await request();assert.equal((await second.json()).data.saved,false);assert.equal(calls,1);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_history').get().n,1);
  assert.equal(sql.prepare('SELECT attempts FROM rr_feature_retry').get().attempts,1);
  // Once due again, repeated upstream absence backs off to three days.
  sql.prepare("UPDATE rr_feature_retry SET next_attempt_at=datetime('now','-1 minute')").run();
  await request();assert.equal(calls,2);
  assert.equal(sql.prepare('SELECT attempts FROM rr_feature_retry').get().attempts,2);
  assert.ok(sql.prepare("SELECT julianday(next_attempt_at)-julianday('now') AS days FROM rr_feature_retry").get().days>2.99);
});

test('a failure to persist the missing-match retry remains an actual storage error',async t=>{
  const {db}=database(t);await collectRR(db,payload([entry()]),{puuid,region:'eu',platform:'pc'});
  const oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  globalThis.caches={default:{}};globalThis.fetch=async()=>Response.json({}, {status:404});
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const broken={...db,prepare(query){if(query.startsWith('INSERT INTO rr_feature_retry'))throw new Error('storage full');return db.prepare(query);}};
  const jobs=[];
  const response=await onRequestGet({request:new Request(`https://test/api/rr-feature/eu/${puuid}/${mid}`),
    env:{APP_DB:broken,HENRIK_KEY:'test'},waitUntil:p=>jobs.push(p)});
  await Promise.all(jobs);assert.equal(response.status,503);
  // The upstream call is already spent: the workflow must not retry it.
  assert.equal((await response.json()).storage,'unavailable');
});

test('activity policy: intervals by weekly games, shortened when the live window turns over fast',()=>{
  const now=Date.parse('2026-10-03T12:00:00Z'),ago=h=>new Date(now-h*3600000).toISOString();
  const player={puuid,last_played_at:ago(1),checked_at:ago(13),games_7d:40};
  const shape=p=>{const x=pollingPolicy(p,now);return [x.cohort,x.intervalHours];};
  assert.deepEqual(shape(player),['heavy',12]);
  assert.equal(pollingPolicy(player,now).due,true);
  assert.equal(pollingPolicy({...player,checked_at:ago(11)},now).due,false);
  assert.deepEqual(shape({...player,games_7d:15}),['regular',24]);
  assert.deepEqual(shape({...player,games_7d:14}),['casual',36]);
  assert.deepEqual(shape({...player,games_7d:5}),['casual',36]);
  assert.deepEqual(shape({...player,games_7d:1}),['light',48]);
  assert.deepEqual(shape({...player,games_7d:0,last_played_at:ago(200)}),['quiet',96]);
  assert.deepEqual(shape({...player,games_7d:0,last_played_at:ago(40*24)}),['inactive',96]);
  assert.deepEqual(shape({...player,games_7d:0,last_played_at:null}),['inactive',96]);
  assert.deepEqual(POLL_HOURS,{heavy:12,regular:24,casual:36,light:48,quiet:96,inactive:96});
  // The last window's ranked games span 6 hours: its 20 matches (any mode)
  // took at most that long, so the next poll comes within 6 hours.
  const mixed={...player,games_7d:5,window_from:ago(19)};
  assert.deepEqual(shape(mixed),['casual',6]);
  assert.equal(pollingPolicy(mixed,now).due,true);
  // Never below 4 hours; a slow window does not lengthen the interval.
  assert.equal(pollingPolicy({...player,window_from:ago(13.5)},now).intervalHours,4);
  assert.equal(pollingPolicy({...player,window_from:ago(500)},now).intervalHours,12);
  // Unassessed accounts come first among due ones.
  assert.deepEqual([pollingPolicy({puuid},now).cohort,pollingPolicy({puuid},now).due],['unassessed',true]);
  const quiet={...player,games_7d:0,last_played_at:ago(200),checked_at:ago(30)};
  assert.equal(selectPollingPlayers([quiet,player],now).map(p=>p.puuid).length,1);
});

test('polling selection has no count cap; the run deadline bounds capture',()=>{
  const now=Date.parse('2026-10-03T12:00:00Z');
  const players=Array.from({length:2500},(_,i)=>({puuid:`p${i}`,games_7d:40,last_played_at:'2026-10-03T10:00:00Z',checked_at:'2026-10-02T21:00:00Z'}));
  assert.equal(selectPollingPlayers(players,now).length,2500);
  assert.equal(selectPollingPlayers(players,now,10).length,10);
});

test('a paused account wakes once for a newly observed recent roster match',()=>{
  const now=Date.parse('2026-10-03T12:00:00Z');
  const player={puuid,last_played_at:'2026-09-01',checked_at:'2026-10-03T05:00:00Z',
    candidate_played_at:'2026-10-03T04:00:00Z',candidate_observed_at:'2026-10-03T10:00:00Z'};
  assert.equal(pollingPolicy(player,now).due,true);
  assert.equal(pollingPolicy({...player,checked_at:'2026-10-03T11:00:00Z'},now).due,false);
});

test('bounded polling favors relative overdue time so active cohorts cannot starve each other',()=>{
  const now=Date.parse('2026-10-03T12:00:00Z');
  const players=[{puuid:'frequent',games_7d:40,last_played_at:'2026-10-03T01:00:00Z',checked_at:'2026-10-02T23:00:00Z'},
    {puuid:'occasional',games_7d:1,last_played_at:'2026-10-01T01:00:00Z',checked_at:'2026-09-30T01:00:00Z'}];
  assert.equal(selectPollingPlayers(players,now,1)[0].puuid,'occasional');
});

test('discovery prioritizes activity within thin rank bands and bounds probes',()=>{
  const now=Date.parse('2026-10-03T12:00:00Z');
  const base={platform:'pc',last_played_at:'2026-10-03T00:00:00Z',games_7d:5};
  const candidates=[{...base,puuid:'weak',tier:3,games_7d:1},{...base,puuid:'strong',tier:3,games_7d:4},
    {...base,puuid:'high',tier:24,games_7d:20},{...base,puuid:'known',tier:24}];
  const players=[{...base,puuid:'known',tier:24,games_7d:12}];
  const chosen=selectDiscoveryCandidates(candidates,players,2,now);
  assert.deepEqual(chosen.map(p=>p.puuid),['strong','weak']);
  assert.equal(selectDiscoveryCandidates(candidates,players,25,now).some(p=>p.puuid==='known'),false);
});

test('discovery balances rank bands by frequent players and stops at the band target',()=>{
  const now=Date.parse('2026-10-03T12:00:00Z');
  const recent={platform:'pc',last_played_at:'2026-10-03T00:00:00Z'};
  // Many casual Iron players do not count as coverage; one frequent Radiant player does.
  const players=[...Array.from({length:30},(_,i)=>({...recent,puuid:`casual${i}`,tier:4,games_7d:2})),
    {...recent,puuid:'grinder',tier:27,games_7d:30}];
  const candidates=[{...recent,puuid:'iron',tier:4,games_7d:6},{...recent,puuid:'radiant',tier:27,games_7d:9}];
  assert.deepEqual(selectDiscoveryCandidates(candidates,players,1,now).map(p=>p.puuid),['iron']);
  // A band at the target draws no probes, even when nothing else is left.
  const full=Array.from({length:DISCOVERY_BAND_TARGET},(_,i)=>({...recent,puuid:`imm${i}`,tier:25,games_7d:15}));
  assert.deepEqual(selectDiscoveryCandidates([{...recent,puuid:'imm-new',tier:25,games_7d:20}],full,40,now),[]);
  // A band reaching the target mid-selection stops there.
  const almost=full.slice(1);
  const many=Array.from({length:5},(_,i)=>({...recent,puuid:`imm-new${i}`,tier:25,games_7d:10+i}));
  assert.equal(selectDiscoveryCandidates(many,almost,40,now).length,1);
  assert.equal(selectDiscoveryCandidates(many.map(p=>({...p,tier:6})),almost,40,now).length,5);
});

test('trusted roster evidence deduplicates fetches and ignores stale matches',async t=>{
  const {db,sql}=database(t),m=match();
  const opponent='44444444-4444-4444-8444-444444444444';m.players[1].puuid=opponent;
  await discoverMatchPlayers(db,m,{puuid,region:'eu',platform:'pc'},'2026-10-03T12:00:00Z');
  await discoverMatchPlayers(db,m,{puuid,region:'eu',platform:'pc'},'2026-10-03T13:00:00Z');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rr_candidate_games').get().n,1);
  assert.equal(sql.prepare('SELECT observed_at FROM rr_candidate_games').get().observed_at,'2026-10-03T12:00:00Z');
  assert.equal(await discoverMatchPlayers(db,m,{puuid,region:'eu',platform:'pc'},'2026-10-10T00:00:00Z'),0);
});

test('activity queries see durable latest RR, count unique candidate games, and honor failed probe cooldown',async t=>{
  const {db,sql}=database(t);
  const fresh={...entry(),date:new Date().toISOString()};
  await collectRR(db,payload([fresh]),{puuid,region:'eu',platform:'pc'});
  const query=async(_env,query,params=[])=>{const s=db.prepare(query);return (await s.bind(...params).all()).results;};
  const rows=await loadActivity({},[{puuid,region:'eu',platform:'pc'}],query);
  assert.equal(rows[0].games_7d,1);assert.equal(rows[0].tier,12);
  const m=match();m.metadata.started_at=fresh.date;m.players[1].puuid='44444444-4444-4444-8444-444444444444';
  await discoverMatchPlayers(db,m,{puuid,region:'eu',platform:'pc'});
  assert.equal((await loadCandidates({},query))[0].games_7d,1);
  sql.prepare('INSERT INTO rr_candidate_checks VALUES(?,?,?)').run(m.players[1].puuid,'pc',new Date().toISOString());
  assert.deepEqual(await loadCandidates({},query),[]);
});

test('sliced act census matches one whole-table statement',async t=>{
  const {db,sql}=database(t);
  const ids=['0aaaaaaa-1111-4111-8111-111111111111','7bbbbbbb-1111-4111-8111-111111111111',
    'f0cccccc-1111-4111-8111-111111111111','ffdddddd-1111-4111-8111-111111111111'];
  for(const [i,id] of ids.entries()){
    const history=[{...entry(`44444444-4444-4444-8444-00000000000${i}`),date:`2026-10-0${i+1}T00:00:00Z`,tier:{id:12+(i%2)}},
      {...entry(`55555555-5555-4555-8555-00000000000${i}`),date:`2026-10-0${i+1}T01:00:00Z`,last_change:-15,
        is_placement_match:i===0,season:{id:'66666666-6666-4666-8666-666666666666',short:'next'}}];
    await collectRR(db,{data:{account:{puuid:id,name:`P${i}`,tag:'EU'},history}},{puuid:id,region:'eu',platform:'pc'});
  }
  // Rows outside lowercase hex still land in the open-ended first or last slice.
  for(const odd of ['-legacy','ZZ-legacy'])sql.prepare('INSERT INTO rr_history(puuid,match_id,data,date) VALUES(?,?,?,?)')
    .run(odd,mid,JSON.stringify(entry()),entry().date);
  const statements=[];
  const query=async(_env,text,params=[])=>{statements.push(params);return (await db.prepare(text).bind(...params).all()).results;};
  const whole=await corpusReport({},query,{slices:1,...noPause});
  statements.length=0;
  const pauses=[];
  const sliced=await corpusReport({},query,{slices:16,pauseMs:5,sleep:async ms=>{pauses.push(ms);}});
  assert.deepEqual(sliced.ranks,whole.ranks);
  assert.deepEqual(sliced.currentAct,whole.currentAct);
  assert.deepEqual(sliced.competitiveUpdates,whole.competitiveUpdates);
  assert.equal(statements.length,16);// 16 census slices
  // Every statement after the first waits.
  assert.equal(pauses.length,15);
  assert.equal(sliced.ranks.reduce((n,row)=>n+row.players,0),10);
  assert.equal(sliced.ranks.find(row=>row.act==='test'&&row.ending_tier===12).players,4);
  // The ranges resize to their D1 time: slow ones split, fast ones merge,
  // and the census stays the same either way.
  const timed=ms=>async(...args)=>{const rows=await query(...args);Object.defineProperty(rows,D1_MS,{value:ms});return rows;};
  const slow=await corpusReport({},timed(1000),{slices:16,...noPause});
  const fast=await corpusReport({},timed(10),{slices:16,...noPause});
  assert.ok(slow.ranges>16,`slow: ${slow.ranges} ranges`);
  assert.ok(fast.ranges<16,`fast: ${fast.ranges} ranges`);
  for(const report of [slow,fast]){
    assert.deepEqual(report.ranks,whole.ranks);
    assert.deepEqual(report.competitiveUpdates,whole.competitiveUpdates);
  }
});

test('D1 overload retries wait out the window; other errors fail at once',async()=>{
  const overload=new Error('D1 query failed (429): [{"code":7429,"message":"D1 DB is overloaded. Too many resources consumed within a 10 second window"}]');
  const waits=[];let calls=0;
  const flaky=retryOnD1Overload(async()=>{if(++calls<3)throw overload;return ['ok'];},{delays:[1,2,3],sleep:async ms=>{waits.push(ms);},log:()=>{}});
  assert.deepEqual(await flaky(),['ok']);assert.deepEqual(waits,[1,2]);
  calls=0;
  const broken=retryOnD1Overload(async()=>{calls++;throw new Error('D1 query failed (400): no such table');},{sleep:async()=>{},log:()=>{}});
  await assert.rejects(broken(),/no such table/);assert.equal(calls,1);
  calls=0;
  const saturated=retryOnD1Overload(async()=>{calls++;throw overload;},{delays:[1,1],sleep:async()=>{},log:()=>{}});
  await assert.rejects(saturated(),/7429/);assert.equal(calls,3);
});

test('teammate-name lookups spend the workflow key and pool, never the public quota',async t=>{
  const {db,sql}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  const keys=[];
  globalThis.caches={default:{async match(){return null;},async put(){}}};
  globalThis.fetch=async(_url,init)=>{keys.push(init.headers.Authorization);
    return Response.json({data:{puuid,name:'Alpha',tag:'EU',region:'eu'}},{headers:{'x-ratelimit-remaining':'20'}});};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const lookup=async(path,headers,env)=>{
    for(const table of ['rate_quota','workflow_rate_quota'])
      try{sql.prepare(`UPDATE ${table} SET next_start_at=0`).run();}catch{}
    const response=await onRequestGet({request:new Request(`https://test/api/${path}`,{headers}),env:{APP_DB:db,...env},waitUntil(){}});
    assert.equal(response.status,200);
  };
  const both={HENRIK_KEY:'public',HENRIK_WORKFLOW_KEY:'collector'},teammate={'X-Name-Lookup':'teammate'};
  await lookup(`account-by-puuid/${puuid}`,teammate,both);
  assert.equal(sql.prepare('SELECT last_request_at>0 AS used FROM workflow_rate_quota').get().used,1);
  assert.equal(sql.prepare("SELECT upstream_calls FROM workflow_quota_audit WHERE run_id='site-teammate-names'").get().upstream_calls,1);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM rate_quota WHERE last_request_at>0').get().n,0,'public pool untouched');
  await lookup(`account-by-puuid/${puuid}`,{},both);                 // a profile lookup stays public
  await lookup('account/Alpha/EU',teammate,both);                      // the header only applies to PUUID lookups
  await lookup(`account-by-puuid/${puuid}`,teammate,{HENRIK_KEY:'public'}); // no collector key: local development
  assert.deepEqual(keys,['collector','public','public','public']);
});

test('a teammate name is cached for a day and renewed by a search of that player',async t=>{
  const {db,sql}=database(t),oldFetch=globalThis.fetch,oldCaches=globalThis.caches;
  const cache=new Map();let calls=0,name='First';
  globalThis.caches={default:{async match(key){return cache.get(key.url)?.clone();},async put(key,response){cache.set(key.url,response.clone());}}};
  globalThis.fetch=async()=>{calls++;return Response.json({data:{puuid,name,tag:'EU',region:'eu'}},{headers:{'x-ratelimit-remaining':'20'}});};
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches;});
  const lookup=async headers=>{
    for(const table of ['rate_quota','workflow_rate_quota'])try{sql.prepare(`UPDATE ${table} SET next_start_at=0`).run();}catch{}
    const jobs=[];
    const response=await onRequestGet({request:new Request(`https://test/api/account-by-puuid/${puuid}`,{headers}),
      env:{APP_DB:db,HENRIK_KEY:'public',HENRIK_WORKFLOW_KEY:'collector'},waitUntil:p=>jobs.push(p)});
    await Promise.all(jobs);
    return (await response.json()).data.name;
  };
  const teammate={'X-Name-Lookup':'teammate'},maxAge=identity=>
    cache.get(`https://test/api/account-by-puuid/${puuid}?_identity=${identity}`)?.headers.get('Cache-Control');
  assert.equal(await lookup(teammate),'First');
  assert.equal(await lookup(teammate),'First');
  assert.equal(calls,1);
  assert.equal(maxAge('teammate-v1'),'public, max-age=86400');
  assert.equal(maxAge('current-v1'),undefined,'a day-old duo name never answers a profile search');
  name='Second';
  assert.equal(await lookup({}),'Second');
  assert.equal(calls,2);
  assert.equal(await lookup(teammate),'Second');
  assert.equal(calls,2);
});

test('paced reads wait a multiple of the previous read, within bounds, never before the first',async()=>{
  let clock=0;const waits=[];
  const durations=[100,1000,20000,0];
  const query=async()=>{clock+=durations.shift();return [];};
  const paced=pacedQuery(query,{factor:4,minPauseMs:500,maxPauseMs:20000,now:()=>clock,sleep:async ms=>{waits.push(ms);}});
  for(let i=0;i<4;i++)await paced();
  // 4×100 ms is under the floor; 4×1 s; 4×20 s hits the cap.
  assert.deepEqual(waits,[500,4000,20000]);
  // A failed read still sets the next pause.
  const failing=pacedQuery(async()=>{clock+=2000;throw new Error('D1 query failed (500)');},{now:()=>clock,sleep:async ms=>{waits.push(ms);}});
  await assert.rejects(failing(),/500/);await assert.rejects(failing(),/500/);
  assert.equal(waits.at(-1),8000);
});

test('last-week filters read the date window from an index, not every rr_history row',async t=>{
  // A bare julianday(date) filter cannot use an index: on 23 Nov 2026 the
  // health report read 5.1 million rows and the activity query 2.2 million.
  // Each player's last week is now a range on the (puuid,date) index, which
  // holds both columns, so no table row is read.
  const {sql}=database(t);
  const plan=text=>sql.prepare(`EXPLAIN QUERY PLAN ${text}`).all().map(row=>row.detail);
  let activity;
  await loadActivity({},[],async(_env,query)=>{activity=query;return [];});
  const recent=plan(activity);
  assert.ok(recent.some(line=>/^SEARCH h USING COVERING INDEX idx_rr_history_puuid_date \(puuid=\? AND date>\?\)/.test(line)),recent.join('\n'));
  assert.ok(!recent.some(line=>/^SCAN rr_history USING COVERING INDEX idx_rr_history_puuid_date$/.test(line)),recent.join('\n'));
  // The health report that read 5.1 million rows is gone: the collector
  // computes overdue counts from these activity rows.
});

test('the date-index bound keeps every format of a date inside the window',t=>{
  const {sql}=database(t);
  const keep=sql.prepare(`SELECT ?1>=${recentDateBound(7)} AND julianday(?1)>=julianday('now','-7 days') AS exact,
    julianday(?1)>=julianday('now','-7 days') AS old`);
  const at=ms=>new Date(Date.now()-7*86400000+ms).toISOString();
  for(const ms of [50,999,1500,60000,3*86400000]){
    const iso=at(ms);
    for(const date of [iso,iso.replace(/\.\d+Z$/,'Z'),iso.replace(/(\.\d\d)\dZ$/,'$1Z'),iso.replace(/(\.\d)\d\dZ$/,'$1Z')]){
      const row=keep.get(date);
      assert.equal(row.exact,row.old,date);
    }
  }
  assert.equal(keep.get(at(-60000)).exact,0);
});

test('the activity query counts last-week games and finds the act start as before',async t=>{
  const {db,sql}=database(t);
  const now=Date.now(),iso=days=>new Date(now-days*86400000).toISOString();
  const other='66666666-6666-4666-8666-666666666666';
  const history=[0.5,2,6.9,7.1,30].map((days,i)=>({...entry(`77777777-7777-4777-8777-00000000000${i}`),date:iso(days),
    season:{id:i<4?'new-act':'old-act',short:'x'}}));
  await collectRR(db,{data:{account:{puuid,name:'A',tag:'EU'},history}},{puuid,region:'eu',platform:'pc'});
  // Same act, earlier, from another player; a row without a date is ignored.
  await collectRR(db,{data:{account:{puuid:other,name:'B',tag:'EU'},history:[{...entry('88888888-8888-4888-8888-000000000000'),date:iso(9),season:{id:'NEW-ACT',short:'x'}}]}},
    {puuid:other,region:'eu',platform:'pc'});
  sql.prepare('INSERT INTO rr_history(puuid,match_id,data,date) VALUES(?,?,?,NULL)').run(other,'undated',JSON.stringify({season:{id:'new-act'}}));
  const query=async(_env,text,params=[])=>(await db.prepare(text).bind(...params).all()).results;
  const rows=await loadActivity({},[{puuid,platform:'pc'},{puuid:other,platform:'pc'}],query);
  assert.equal(rows[0].games_7d,3);
  assert.equal(rows[1].games_7d,0);
  assert.equal(rows[0].last_played_at,iso(0.5));
  assert.equal(rows[0].season_started_at,iso(9),'the earliest dated game of the latest act, any player');
});

test('the player read in PUUID ranges returns what one statement returns, each range on the key',async t=>{
  // 24 Nov 2026: one statement took 2.2 s of D1 time for 23,476 accounts.
  const {db,sql}=database(t);
  const now=Date.now(),iso=days=>new Date(now-days*86400000).toISOString();
  for(let i=0;i<40;i++){
    const id=crypto.randomUUID();
    const history=[0.5,3,8].slice(0,1+i%3).map((days,j)=>({...entry(crypto.randomUUID()),date:iso(days+i/100),tier:{id:3+i%20},
      season:{id:j?'old-act':'new-act',short:'x'}}));
    await collectRR(db,{data:{account:{puuid:id,name:`P${i}`,tag:'EU'},history}},{puuid:id,region:i%2?'eu':'na',platform:'pc'});
    if(i%4===0)sql.prepare('INSERT INTO rr_candidate_games VALUES(?,?,?,?,?,?,?)').run(id,'pc',`c${i}`,'eu',12,iso(0.2),iso(0.1));
  }
  const statements=[];
  const query=async(_env,text,params=[])=>{statements.push([text,params]);return (await db.prepare(text).bind(...params).all()).results;};
  const key=r=>`${r.puuid}:${r.platform}`;
  const whole=(await loadTracked({},query,{parts:1})).sort((a,b)=>key(a)<key(b)?-1:1);
  assert.equal(statements.length,1);
  const sliced=(await loadTracked({},query,{parts:16})).sort((a,b)=>key(a)<key(b)?-1:1);
  assert.equal(statements.length,17);
  assert.equal(whole.length,40);
  assert.deepEqual(sliced,whole);
  assert.ok(whole.some(r=>r.candidate_played_at)&&whole.some(r=>r.games_7d>0));
  const plan=sql.prepare(`EXPLAIN QUERY PLAN ${statements[1][0]}`).all().map(row=>row.detail);
  const shown=plan.join('\n');
  assert.ok(!plan.some(line=>/^SCAN (p|rr_players)\b/.test(line)),shown);
  assert.ok(plan.some(line=>/^SEARCH p USING INDEX \S+ \(puuid>\? AND puuid<\?\)/.test(line)),shown);
});

// Thirty accounts saved a day ago, one of them with a game that left the
// 7-day count five minutes ago.
async function trackedFixture(t){
  const {db,sql}=database(t);
  const now=Date.now(),DAY=86400000,ago=ms=>new Date(now-ms).toISOString();
  const ids=[];
  for(let i=0;i<30;i++){
    const id=crypto.randomUUID();ids.push(id);
    const history=[0.5,3,8].slice(0,1+i%3).map(days=>({...entry(crypto.randomUUID()),date:ago(days*DAY+i*60000),
      tier:{id:3+i%20},season:{id:'new-act',short:'x'}}));
    await collectRR(db,{data:{account:{puuid:id,name:`P${i}`,tag:'EU'},history}},{puuid:id,region:'eu',platform:'pc'});
  }
  sql.prepare('INSERT INTO rr_history(puuid,match_id,data,date) VALUES(?,?,?,?)')
    .run(ids[6],'aged',JSON.stringify({...entry('aged'),date:ago(7*DAY+5*60000),season:{id:'new-act'}}),ago(7*DAY+5*60000));
  sql.prepare('UPDATE rr_collection SET checked_at=?').run(ago(DAY));
  sql.prepare('UPDATE rr_players SET updated_at=?').run(ago(DAY));
  const statements=[];
  // Like D1, refuse a compound SELECT of more than five terms.
  const query=async(_env,text,params=[])=>{
    if((text.match(/UNION/g)||[]).length>=D1_MAX_COMPOUND_TERMS)throw new Error('too many terms in compound SELECT');
    statements.push(text);return (await db.prepare(text).bind(...params).all()).results;};
  return {db,sql,ids,ago,DAY,query,statements};
}

test('a change-only player reload ends where a full read does, reading only the changed accounts',async t=>{
  const {db,sql,ids,ago,DAY,query,statements}=await trackedFixture(t);
  const [a,b,,d,e,f,g]=ids;
  const loader=createTrackedLoader({},{query});
  const merged=new Map();
  const apply=rows=>{for(const row of rows)merged.set(row.puuid,{...row});return rows;};
  assert.equal(apply(await loader.load()).reload,'full');
  // The aged game left the count after this read: as if read ten minutes ago,
  // when it still counted.
  merged.get(g).games_7d++;
  loader.last={...loader.last,at:ago(10*60000)};
  // a: a poll saved a new game (collectRR). b: a heal added an older payout
  // and nothing else. A new enrolment. d: an account lookup moved its region.
  // e: a roster game. f: a failed probe.
  await collectRR(db,{data:{account:{puuid:a,name:'P0',tag:'EU'},history:[{...entry(crypto.randomUUID()),date:ago(60000),
    tier:{id:20},season:{id:'new-act',short:'x'}}]}},{puuid:a,region:'eu',platform:'pc'});
  sql.prepare('INSERT INTO rr_history(puuid,match_id,data,date) VALUES(?,?,?,?)')
    .run(b,'healed',JSON.stringify({...entry('healed'),date:ago(DAY),tier:{id:22},season:{id:'new-act'}}),ago(DAY));
  const fresh=crypto.randomUUID();
  sql.prepare('INSERT INTO rr_players(puuid,region,platform,name,tag,updated_at) VALUES(?,?,?,?,?,?)').run(fresh,'na','pc','N','EU',ago(0));
  sql.prepare("UPDATE rr_players SET region='ap',updated_at=? WHERE puuid=?").run(ago(0),d);
  sql.prepare('INSERT INTO rr_candidate_games VALUES(?,?,?,?,?,?,?)').run(e,'pc','roster-e','eu',12,ago(3600000),ago(0));
  sql.prepare('INSERT INTO rr_candidate_checks VALUES(?,?,?)').run(f,'pc',ago(0));
  statements.length=0;
  const changed=apply(await loader.load());
  assert.equal(changed.reload,'changed');
  assert.deepEqual(new Set(changed.map(row=>row.puuid)),new Set([a,b,fresh,d,e,f,g]));
  const full=await loadTracked({},query);
  assert.equal(merged.size,full.length);
  for(const row of full)assert.deepEqual(merged.get(row.puuid),{...row},row.puuid);
  assert.equal(merged.get(g).games_7d,full.find(row=>row.puuid===g).games_7d);
  assert.equal(merged.get(d).region,'ap');
  // The change list reads rr_history and rr_candidate_games on their keys and
  // date indexes, never a whole table.
  const plan=[statements[1],statements[2]].flatMap(text=>sql.prepare(`EXPLAIN QUERY PLAN ${text}`).all().map(row=>row.detail));
  assert.ok(!plan.some(line=>/^SCAN (rr_history|rr_candidate_games)\b/.test(line)),plan.join('\n'));
  assert.equal(loader.stats.full,1);assert.equal(loader.stats.changed,1);
});

test('the player reload reads everything at first, after FULL_RELOAD_MS, for a new act and for a long change list',async t=>{
  const {sql,ids,ago,query}=await trackedFixture(t);
  let clock=Date.now();
  const loader=createTrackedLoader({},{query,now:()=>clock});
  assert.equal((await loader.load()).reload,'full');
  assert.equal((await loader.load()).reload,'changed');
  clock+=FULL_RELOAD_MS;
  assert.equal((await loader.load()).reload,'full');
  // A game of a new act moves every row's act start.
  sql.prepare('INSERT INTO rr_history(puuid,match_id,data,date) VALUES(?,?,?,?)')
    .run(ids[0],'next',JSON.stringify({...entry('next'),date:ago(0),season:{id:'next-act'}}),ago(0));
  assert.equal((await loader.load()).reload,'full');
  const small=createTrackedLoader({},{query,maxChanged:2});
  await small.load();
  for(const id of ids.slice(0,3))sql.prepare('INSERT INTO rr_candidate_checks VALUES(?,?,?)').run(id,'pc',ago(0));
  assert.equal((await small.load()).reload,'full');
  // Nothing written after the last read's marks and clock: an empty list.
  assert.equal((await changedPuuids({},ago(-2*60000),{...small.last,at:ago(-2*60000)},query)).length,0);
});

test('pacing uses the time D1 reports for a statement, not the network round trip',async()=>{
  const env={CF_API_TOKEN:'t',CF_ACCOUNT_ID:'a',CF_D1_DATABASE_ID:'d'};
  const fetchImpl=async()=>Response.json({success:true,result:[{success:true,results:[{n:1}],meta:{duration:250}}]});
  const rows=await d1Query(env,'SELECT 1',[],fetchImpl);
  assert.equal(rows[D1_MS],250);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)),[{n:1}],'the timing is not part of the rows');
  let clock=0;const waits=[];
  const paced=pacedQuery(async()=>{clock+=3000;return rows;},{now:()=>clock,sleep:async ms=>{waits.push(ms);}});
  await paced();await paced();
  assert.deepEqual(waits,[1000],'4 × 250 ms of D1 time, although the call took 3 s');
});

test('a visitor RR request keeps the saved region; the collector still updates it',async t=>{
  const {db,sql}=database(t);
  const region=()=>sql.prepare('SELECT region FROM rr_players WHERE puuid=?').get(puuid).region;
  sql.prepare('INSERT INTO rr_players(puuid,region,platform,name,tag,updated_at) VALUES(?,?,?,?,?,?)').run(puuid,'ap','pc','Alpha','EU','2026-11-01T00:00:00Z');
  await collectRR(db,payload([entry()]),{puuid,region:'eu',platform:'pc',regionFromRequest:true});
  assert.equal(region(),'ap','the URL region does not replace a saved one');
  await collectRR(db,payload([entry()]),{puuid,region:'br',platform:'pc'});
  assert.equal(region(),'br','a collector request (a region transfer) does');
  sql.prepare('DELETE FROM rr_players').run();
  await collectRR(db,payload([entry()]),{puuid,region:'eu',platform:'pc',regionFromRequest:true});
  assert.equal(region(),'eu','with nothing saved, the request region is all there is');
});

test('a gap found by a visitor request takes the saved region, not the URL one',async t=>{
  const {db,sql}=database(t),scope={puuid,region:'eu',platform:'pc',regionFromRequest:true};
  const at=i=>new Date(1790985600000+i*60000).toISOString();
  const window=(from,to)=>Array.from({length:to-from+1},(_,i)=>({...entry(`g-${to-i}`),date:at(to-i)}));
  sql.prepare('INSERT INTO rr_players(puuid,region,platform,name,tag,updated_at) VALUES(?,?,?,?,?,?)').run(puuid,'na','pc','Alpha','EU','2026-11-01T00:00:00Z');
  await collectRR(db,payload(window(0,19)),scope);
  assert.ok((await collectRR(db,payload(window(30,49)),scope,at(60))).gap);
  assert.equal(sql.prepare('SELECT region FROM rr_gaps').get().region,'na');
});
