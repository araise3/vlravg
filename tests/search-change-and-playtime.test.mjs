import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const src=readFileSync(new URL('../src/engine/core.mjs',import.meta.url),'utf8');
const slice=(from,to)=>{const i=src.indexOf(from),j=src.indexOf(to,i);assert.ok(i>=0&&j>i,from);return src.slice(i,j);};

// loadReplayClutches with the searched player, analysis run and replay under test control.
function clutchEngine(fetchReplay){
  const code=slice('async function loadReplayClutches(id){','function scheduleReplayPoll(){');
  return new Function('fetch',`
    let PUUID='a',_analysisGen=1,allMatches=[{matchId:'m1',killOrder:[],myClutches:[]}];
    const COMPACT_MAX_JSON_BYTES=1e6,validateCompact=()=>({version:2}),alignReplayKills=()=>({aligned:true}),
      replayClutches=()=>({a:[{round:1}],b:[]}),sameClutches=()=>false,emit=()=>{};
    const replayImport={status:new Map([['m1',{status:'parsed'}]]),clutches:new Map()};
    ${code}
    return {load:()=>loadReplayClutches('m1'),view:()=>replayClutchView('m1'),
      search(puuid){PUUID=puuid;_analysisGen++;replayImport.clutches.clear();}};`)(fetchReplay);
}
const replay=()=>({ok:true,text:async()=>'{}'});

test('a new search drops the last player\'s replay clutches, even from a load still running',async()=>{
  assert.match(slice('function runAnalysis(','const submittedKey='),/replayImport\.clutches\.clear\(\)/);
  const waiting=[];const e=clutchEngine(()=>new Promise(resolve=>waiting.push(()=>resolve(replay()))));
  const first=e.load();
  e.search('b');
  const second=e.load();
  waiting[1]();await second;
  assert.deepEqual(e.view().clutches,[],'player b has none');
  waiting[0]();await first;
  assert.deepEqual(e.view().clutches,[],'player a\'s late answer is ignored');
});

test('a failed replay load is tried again on the next open; a good one is kept',async()=>{
  let calls=0;const e=clutchEngine(async()=>++calls===1?{ok:false,status:503}:replay());
  await e.load();assert.equal(e.view().state,'error');
  await e.load();assert.equal(e.view().state,'aligned');
  await e.load();assert.equal(calls,2);
});

const DAY=86400000,now=Date.parse('2026-12-25T12:00:00Z');
// acts: start offsets in days before now; the first is the searched act.
function playtime(durationMs,acts){
  const code=slice('function getActInfoByUuid(uuid){','// Twice a year Valorant')+slice('function computePlaytime(){','/* ── K/D BY RANK');
  return new Function('allMatches','HARDCODED_ACT_META','Date',`let _actMeta=null;const TARGET_SEASON='act0';${code};return computePlaytime();`)(
    [{startedAtMs:1,durationMs}],Object.fromEntries(acts.map((d,i)=>[`act${i}`,{start:now-d*DAY}])),{now:()=>now});
}

test('playtime never shows 60 minutes',()=>{
  assert.equal(playtime((5*3600+59*60+40)*1000,[]).value,'6h 0m');
  assert.equal(playtime((5*3600+59*60+20)*1000,[]).value,'5h 59m');
  assert.equal(playtime((23*3600+59*60+40)*1000,[]).value,'24h');
});

test('the daily average covers the act itself, not the time since it ended',()=>{
  assert.match(playtime(60*3600e3,[400,360]).title,/ — 1\.5h per day over the act$/,'40-day act');
  assert.match(playtime(60*3600e3,[20]).title,/ — 3\.0h per day since season start$/,'no later act known');
  assert.match(playtime(60*3600e3,[20,-20]).title,/ — 3\.0h per day since season start$/,'the next act is still ahead');
});
