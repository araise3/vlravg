import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCompact,summarizeCompact,validateSummary} from '../lib/replay-compact.mjs';
import {replayRounds,replayClutches,alignReplayKills,sameClutches} from '../src/engine/replay-clutches.mjs';

const MATCH='a27d4487-c781-4b73-8a9e-f4a468139bba';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
// Players 0-2 red, 3-5 blue.
const players=[0,1,2,3,4,5].map(i=>({subject:id(i+1),character_id:null,team:i<3?'red':'blue'}));
function doc(events={}){
  return{
    format:'vlravg.replay-compact',version:2,match_id:MATCH,
    source:{bytes:64,sha256:'0'.repeat(64)},
    decoder:{name:'vrfkit',revision:'b'.repeat(40),patch:null,transform:{source:'solved',line:'0x1a9c_e28d 0x0d: swap, rotl 6'}},
    replay:{build:'++Ares-Core+release-13.11',map_path:'/Game/Maps/Duality/Duality',duration_ms:600000,recorded_ticks:'1'},
    quality:{content_blocks_lost:0,movement_rows:0,event_rows:0,malformed_packets:0,transform_failures:0},
    players,
    events:{rounds:[[0,0],[200000,1]],kills:[],plants:[],defuses:[],detonations:[],ultimates:[],switch_teams:[],
      round_results:[[150000,0,'red','elimination'],[300000,1,'red','time_expired']],revives:[],
      respawns:[0,1,2,3,4,5].flatMap(p=>[[100,p],[160000,p]]),...events},
    movement:{interval_ms:250,encoding:'delta-v1',tracks:[]},
  };
}

test('version 2 documents validate, and their new rows are checked',()=>{
  assert.doesNotThrow(()=>validateCompact(doc(),{matchId:MATCH}));
  const bad=(patch,message)=>assert.throws(()=>validateCompact({...doc(),...patch}),message);
  bad({players:players.map((p,i)=>i?p:{...p,team:'green'})},/team invalid/);
  bad({players:players.map(({team,...p})=>p)},/missing team/);
  const ev=doc().events;
  bad({events:{...ev,round_results:[[1,0,'red','exploded']]}},/round_results/);
  bad({events:{...ev,respawns:[[1,6]]}},/respawns/);
  bad({events:{...ev,revives:[[1,0]]}},/revives/);
  const {round_results,...v1Events}=ev;
  bad({events:v1Events},/missing round_results/);
  // The submit job's summary carries the new counts and passes the Function's check.
  const summary=summarizeCompact(doc(),{bytes:100,sha256:'1'.repeat(64)});
  assert.equal(summary.counts.respawns,12);
  assert.doesNotThrow(()=>validateSummary(summary,{matchId:MATCH}));
});

test('version 1 documents stay valid',()=>{
  const {round_results,revives,respawns,...events}=doc().events;
  const v1={...doc(),version:1,players:players.map(({team,...p})=>p),events};
  assert.doesNotThrow(()=>validateCompact(v1));
  assert.equal(replayClutches(v1),null,'version 1 has no round facts to rebuild clutches from');
});

test('a clutch from the replay: last alive, type, and win, loss or save',()=>{
  // Round 1: red 0 is left 1v3 and wins. Round 2: blue 3 is left 1v3, survives a lost round: save.
  const d=doc({kills:[
    [10000,3,1],[11000,4,2],[12000,0,3],[13000,0,4],[14000,0,5],
    [210000,0,4],[211000,1,5],
  ]});
  const c=replayClutches(d);
  assert.deepEqual(c[id(1)],[{round:1,type:3,outcome:'win'}]);
  assert.deepEqual(c[id(4)],[{round:2,type:3,outcome:'save'}]);
  assert.deepEqual(c[id(2)],[]);
});

test('a revived death does not count, and an absent player is never last alive',()=>{
  // Round 1: red 1 dies and is revived, so red 0 is never alone. Blue 5 never respawned (absent).
  const d=doc({
    kills:[[10000,3,1],[11000,4,2],[12000,0,3]],
    revives:[[10500,1,1]],
    respawns:[[100,0],[100,1],[100,2],[100,3],[100,4]],
  });
  const r=replayRounds(d)[0];
  assert.equal(r.present.has(5),false);
  assert.deepEqual(r.deaths.map(x=>x.player),[2,3]);
  const c=replayClutches(d);
  assert.deepEqual(c[id(1)],[]);
  // Blue 4 is the last one present on blue once 3 dies: a 1v2, alive in a lost round.
  assert.deepEqual(c[id(5)],[{round:1,type:2,outcome:'save'}]);
  assert.deepEqual(c[id(6)],[]);
});

test('a kill after the round ended does not start a clutch but still makes it a loss',()=>{
  // Round 2 ends on time at 300 s; blue 4 dies at 301 s.
  const d=doc({kills:[[210000,0,3],[211000,0,5],[301000,0,4]]});
  const c=replayClutches(d);
  assert.deepEqual(c[id(5)],[{round:2,type:3,outcome:'loss'}]);
  assert.deepEqual(c[id(1)],[]);
});

test('the replay is used only when its kills are HenrikDev kills, round by round',()=>{
  const d=doc({kills:[[10000,3,1],[11000,4,2],[210000,0,4]]});
  const order=[[[id(4),id(2)],[id(5),id(3)]],[[id(1),id(5)]]];
  assert.deepEqual(alignReplayKills(d,order),{aligned:true,reason:null});
  assert.equal(alignReplayKills(d,[order[0]]).aligned,false,'round count differs');
  assert.match(alignReplayKills(d,[[order[0][1],order[0][0]],order[1]]).reason,/round 1/);
  assert.match(alignReplayKills(d,[order[0],[[id(2),id(5)]]]).reason,/round 2/,'another killer');
  assert.equal(alignReplayKills({...d,version:1},order).aligned,false);
});

test('deaths in one millisecond count together in the replay too',()=>{
  // Red 0 kills blue 4 as blue 5 kills red 2: red 0 is left 1v2, not 1v3,
  // whichever the replay lists first.
  const trade=[[12000,0,4],[12000,5,2]];
  for(const pair of [trade,[...trade].reverse()]){
    const c=replayClutches(doc({kills:[[10000,3,1],...pair]}));
    assert.deepEqual(c[id(1)],[{round:1,type:2,outcome:'win'}]);
  }
});

test('kills in one instant may come in either order, and a fall death may name a killer',()=>{
  const d=doc({kills:[[10000,3,1],[12000,0,4],[12000,5,2],[13000,3,3]]});
  const k=(killer,victim,ms,fall=false)=>[id(killer+1),id(victim+1),fall,ms];
  const order=[[k(3,1,10000),k(5,2,12000),k(0,4,12000),k(0,3,13000,true)],[]];
  assert.deepEqual(alignReplayKills(d,order),{aligned:true,reason:null});
  // Swapped kills a millisecond apart in HenrikDev are a different order.
  assert.match(alignReplayKills(d,[[order[0][0],k(5,2,12000),k(0,4,12001),order[0][3]],[]]).reason,/round 1/);
  // A self-kill in the replay against a killed player: only a fall death.
  assert.match(alignReplayKills(d,[[...order[0].slice(0,3),k(0,3,13000,false)],[]]).reason,/round 1/);
  // A different victim never lines up.
  assert.match(alignReplayKills(d,[[order[0][0],k(5,1,12000),k(0,4,12000),order[0][3]],[]]).reason,/round 1/);
});

test('rounds a surrender left unplayed have nobody present',()=>{
  const d=doc({round_results:[[150000,0,'red','elimination'],[300000,1,'red','surrendered'],[300000,2,'red','surrendered']]});
  const rounds=replayRounds(d);
  assert.equal(rounds.length,3);
  assert.equal(rounds[1].present.size,6,'the round the vote ended had started');
  assert.equal(rounds[2].present.size,0);
});

test('a revived player is dead until the revive, and the type is the most enemies at once',()=>{
  // Red 0 is left 1v3 when red 2 dies, kills two, revives red 2, and makes
  // the last kill: a 1v3 win. Blue 5, left alone against red 0, then faced
  // two: a 1v2 loss.
  const d=doc({kills:[[10000,3,1],[12000,4,2],[13000,0,3],[14000,0,4],[17000,0,5]],revives:[[15000,0,2]]});
  const c=replayClutches(d);
  assert.deepEqual(c[id(1)],[{round:1,type:3,outcome:'win'}]);
  assert.deepEqual(c[id(6)],[{round:1,type:2,outcome:'loss'}]);
  assert.deepEqual(c[id(3)],[],'red 2 came back, so not their loss');
});

test('sameClutches compares situations, not order',()=>{
  const a=[{round:1,type:2,outcome:'win'},{round:4,type:1,outcome:'loss'}];
  assert.equal(sameClutches(a,[...a].reverse()),true);
  assert.equal(sameClutches(a,[a[0]]),false);
  assert.equal(sameClutches(a,[a[0],{...a[1],outcome:'save'}]),false);
  assert.equal(sameClutches(null,[]),false);
});

test('an opened card loads its parsed replay and uses it only when the kills line up',async()=>{
  const {load,settle,closeRenderer}=await import('./helpers/react-render.mjs');
  try{
    const fixtures=await load('/src/dev/fixtures.mjs');
    const engine=await load('/src/engine/core.mjs');
    fixtures.loadFixture('demo');
    await settle();
    const m=engine.getSnapshot().allMatches[0];
    const me=m.players.find(p=>p.agentId===m.myAgentId);
    // A version 2 document from the fixture's own kills: every kill in order,
    // everyone present, teams from the match.
    const subjects=m.players.map(p=>p.puuid);
    const at=p=>subjects.indexOf(p);
    const kills=[],results=[],respawns=[],rounds=[];
    m.killOrder.forEach((list,i)=>{
      const t0=i*120000;
      rounds.push([t0,i]);
      subjects.forEach((_,p)=>respawns.push([t0+10,p]));
      list.forEach(([k,v],j)=>kills.push([t0+1000+j*100,k?at(k):-1,at(v)]));
      results.push([t0+100000,i,'red','elimination']);
    });
    const v2={...doc({rounds,kills,round_results:results,revives:[],respawns}),
      players:m.players.map(p=>({subject:p.puuid,character_id:null,team:p.team_id})),
      replay:{...doc().replay,duration_ms:m.killOrder.length*120000+60000}};
    const tampered=structuredClone(v2);
    [tampered.events.kills[0][2],tampered.events.kills[1][2]]=[tampered.events.kills[1][2],tampered.events.kills[0][2]];
    const served=new Map();
    globalThis.fetch=async url=>{
      url=String(url);
      if(url.includes('/api/replays/config'))return Response.json({data:{enabled:true}});
      if(url.includes('/api/replays/status'))return Response.json({data:{[m.matchId]:{status:'parsed',can_upload:false}}});
      if(url.includes('/api/replays/compact/'))return new Response(JSON.stringify(served.get('doc')));
      return new Response('',{status:404});
    };
    let n=0;
    for(const [name,body,state] of [['aligned',v2,'aligned'],['tampered',tampered,'mismatch'],['version 1',{...v2,version:1,players:v2.players.map(({team,...p})=>p),events:Object.fromEntries(Object.entries(v2.events).filter(([k])=>!['round_results','revives','respawns'].includes(k)))},'old']]){
      // A card loads its replay once, so each case is another match ID (the
      // fixture's IDs are not UUIDs, and the document must name the match).
      const id=`a27d4487-c781-4b73-8a9e-f4a46813900${++n}`;
      m.matchId=id;
      served.set('doc',{...body,match_id:id});
      await engine.watchReplay(id);
      let view;
      for(let i=0;i<100&&(!(view=engine.replayClutchView(id))||view.state==='loading');i++)await new Promise(r=>setTimeout(r,10));
      assert.equal(view?.state,state,name);
      if(state==='aligned'){
        assert.deepEqual(view.clutches,replayClutches(v2)[me.puuid]||[]);
        assert.equal(view.agrees,sameClutches(view.clutches,m.myClutches));
      }
    }
  }finally{await closeRenderer();}
});
