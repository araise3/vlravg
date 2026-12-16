import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// The clutch steps (presence, real deaths, detection, outcome), sliced from
// core.mjs as the other engine tests do, so they run without the engine.
const source=readFileSync(new URL('../src/engine/core.mjs',import.meta.url),'utf8');
const ctx={};
runInNewContext(source.slice(source.indexOf('const POST_ROUND_PHASE_MS'),source.indexOf('// Which team attacked each round'))+
  '\nObject.assign(this,{computeRealDeaths,detectClutch,classifyClutchOutcome,presentCount,roundEndMs});',ctx);
const {computeRealDeaths,detectClutch,classifyClutchOutcome,presentCount,roundEndMs}=ctx;

const team={me:'Blue',mate:'Blue',clove:'Blue',x:'Blue',y:'Blue',e1:'Red',e2:'Red',e3:'Red',e4:'Red',e5:'Red'};
const players=Object.entries(team).map(([puuid,team_id])=>({puuid,team_id,agent:{name:puuid==='clove'?'Clove':'Jett'}}));
const kill=(t,killer,victim,alive=[])=>({time_in_round_in_ms:t,killer:{puuid:killer,team:team[killer]},victim:{puuid:victim,team:team[victim]},
  player_locations:alive.map(puuid=>({player:{puuid}}))});

test('a revivable player who dies twice in a round died for real the second time',()=>{
  // From replay-checked match da3e418d round 20: Clove dies at 59.3 s,
  // revives herself, and dies again at 66.4 s. No snapshot falls between
  // the two (the second death's snapshot does not list its victim).
  const kills=[
    kill(59267,'e1','clove',['me','e1','e2']),
    kill(60758,'me','e2',['me','e1']),
    kill(66404,'e1','clove',['me','e1']),
  ];
  const {realDeath,unresolved}=computeRealDeaths(kills,{result:'Elimination',winning_team:'Blue'},players);
  assert.equal(realDeath.clove,66404);
  assert.equal(unresolved.has('clove'),false);
  // A player nobody could revive keeps the first of two entries (a duplicate
  // credit, not a revive).
  const plain=computeRealDeaths([kill(1000,'e1','mate',['me']),kill(4000,'e2','mate',['me'])],{},players);
  assert.equal(plain.realDeath.mate,1000);
});

test('the round ends at the defuse, the detonation or the 100 s timer',()=>{
  assert.equal(roundEndMs({defuse:{round_time_in_ms:80000},plant:{round_time_in_ms:50000}}),80000);
  assert.equal(roundEndMs({plant:{round_time_in_ms:50000}}),95000);
  assert.equal(roundEndMs({}),100000);
  assert.equal(roundEndMs(undefined),100000);
});

test('a kill after the round ended cannot start a clutch',()=>{
  // From replay-checked match 26a5da5b round 18: time expired with two Blue
  // players alive; one died at 101.2 s, in the Post-Round Phase.
  const kills=[
    kill(20000,'e1','x'),kill(21000,'e1','y'),kill(22000,'e1','clove'),
    kill(101192,'e1','mate'),
  ];
  const realDeath=Object.fromEntries(kills.map(k=>[k.victim.puuid,k.time_in_round_in_ms]));
  const end=roundEndMs({});
  assert.equal(detectClutch(kills,realDeath,'blue','me',5,5,end),null);
  // Without the boundary (the old behaviour) it read as a 1v5.
  assert.equal(detectClutch(kills,realDeath,'blue','me',5,5)?.clutchType,5);
});

test('dying after the round ended still turns a lost clutch into a loss',()=>{
  const kills=[
    kill(20000,'e1','x'),kill(21000,'e1','y'),kill(22000,'e1','clove'),kill(23000,'e1','mate'),
    kill(30000,'me','e1'),kill(102000,'e2','me'),kill(103000,'me','e3'),
  ];
  const realDeath=Object.fromEntries(kills.map(k=>[k.victim.puuid,k.time_in_round_in_ms]));
  const d=detectClutch(kills,realDeath,'blue','me',5,5,roundEndMs({}));
  assert.equal(d.clutchType,5);
  assert.equal(d.deathMs,102000);
  assert.equal(d.killsAfterClutch,1,'the post-round kill is not a clutch kill');
  assert.equal(classifyClutchOutcome({won:false,deathMs:d.deathMs}),'loss');
});

test('a player absent from the round gets no clutch',()=>{
  // Plant snapshot lists everyone alive; "x" never spawned and never died.
  const roundData={plant:{round_time_in_ms:40000,player_locations:['me','mate','clove','y','e1','e2','e3','e4','e5'].map(puuid=>({player:{puuid}}))}};
  assert.equal(presentCount([players.find(p=>p.puuid==='x')],roundData,[]),0);
  assert.equal(presentCount([players.find(p=>p.puuid==='me')],roundData,[]),1);
  // processMatch skips such a player before detecting.
  assert.match(source,/if\(presentCount\(\[p\],roundData,roundKills\)===0\)continue;\n\s*const endMs=roundEndMs\(roundData\);/);
  assert.equal(source.match(/detectClutch\(roundKills,[a-zA-Z]+,pTeam,p\.puuid,startMyAlive,startEnemyAlive,endMs,revived\)/g)?.length,2);
});

test('deaths in one millisecond count together, whatever order the feed lists them in',()=>{
  // From replay-checked match 92e9a405 round 21: the player's kill and the
  // last teammate's death share a millisecond. Death by death, the feed's
  // order made it 1v5 one way round and 1v4 the other.
  const lead=[kill(6945,'e1','x'),kill(9423,'e1','y'),kill(9469,'e1','clove')];
  const trade=[kill(32841,'me','e2'),kill(32841,'e3','mate')];
  const end=[kill(52052,'e4','me')];
  for(const order of [trade,[...trade].reverse()]){
    const kills=[...lead,...order,...end];
    const realDeath=Object.fromEntries(kills.map(k=>[k.victim.puuid,k.time_in_round_in_ms]));
    const c=detectClutch(kills,realDeath,'blue','me',5,5,100000);
    assert.equal(c.clutchType,4);
    assert.equal(c.clutchStartMs,32841);
    assert.equal(c.killsAfterClutch,0,'the kill in the starting instant came before the clutch');
    assert.equal(c.deathMs,52052);
  }
  // Dying in the same instant as the last teammate is no clutch.
  const both=[...lead,kill(32841,'e3','mate'),kill(32841,'e2','me')];
  for(const kills of [both,[...lead,both[4],both[3]]]){
    const realDeath=Object.fromEntries(kills.map(k=>[k.victim.puuid,k.time_in_round_in_ms]));
    assert.equal(detectClutch(kills,realDeath,'blue','me',5,5,100000),null);
  }
});

test('alone from the start, the first kill still counts toward the clutch',()=>{
  const kills=[kill(5000,'me','e1'),kill(9000,'me','e2')];
  const realDeath={e1:5000,e2:9000};
  const c=detectClutch(kills,realDeath,'blue','me',1,5,100000);
  assert.equal(c.clutchType,4);
  assert.equal(c.killsAfterClutch,2);
});

test('a revived player is dead until the revive, and the type is the most enemies at once',()=>{
  // From replay-checked match d3ed9724 round 14: me is left 1v3 when the
  // Sage-revivable mate dies, kills two, revives the mate, makes the last
  // kill: a 1v3 win. The enemy left alone (e3) saw one player, then two
  // once the mate was back: a 1v2 loss.
  const kills=[
    kill(8749,'me','e5'),kill(10334,'e1','x'),kill(31109,'e2','y'),kill(31844,'e1','clove'),
    kill(34735,'me','e1'),kill(35234,'e4','mate'),kill(37137,'me','e2'),kill(37347,'me','e4'),kill(40709,'me','e3'),
  ];
  const realDeath=Object.fromEntries(kills.filter(k=>k.victim.puuid!=='mate').map(k=>[k.victim.puuid,k.time_in_round_in_ms]));
  const revived=[{puuid:'mate',team:'blue',diedMs:35234,backMs:39100}];
  const mine=detectClutch(kills,realDeath,'blue','me',5,5,100000,revived);
  assert.equal(mine.clutchType,3);
  assert.equal(mine.startType,3);
  assert.equal(mine.clutchStartMs,35234);
  assert.equal(mine.killsAfterClutch,3);
  const theirs=detectClutch(kills,realDeath,'red','e3',5,5,100000,revived);
  assert.equal(theirs.startType,1);
  assert.equal(theirs.clutchType,2);
  assert.equal(theirs.deathMs,40709);
  // Without the revive time (the old rule) the mate never died, so neither
  // player was alone like that.
  assert.equal(detectClutch(kills,realDeath,'blue','me',5,5,100000),null);
});

test('a revived death gets a revive time in the middle of what the kill feed allows',()=>{
  const sage={puuid:'mate',team_id:'Blue',agent:{name:'Sage'}};
  const roster=players.map(p=>p.puuid==='mate'?sage:p.puuid==='clove'?{...p,agent:{name:'Sage'}}:p);
  // mate dies at 10 s; a snapshot at 12 s still misses them; at 20 s one lists them.
  const kills=[kill(10000,'e1','mate',['me','e1']),kill(12000,'me','e1',['me','e2']),kill(20000,'me','e2',['me','mate','e3'])];
  const {realDeath,revived}=computeRealDeaths(kills,{},roster);
  assert.equal(realDeath.mate,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(revived)),[{puuid:'mate',team:'blue',diedMs:10000,backMs:16000}]);
  // A later death of theirs closes the window too.
  const twice=computeRealDeaths([kill(10000,'e1','mate',['me']),kill(14000,'e2','mate',['me'])],{},roster);
  assert.equal(twice.realDeath.mate,14000);
  assert.equal(twice.revived[0].backMs,12000);
});
