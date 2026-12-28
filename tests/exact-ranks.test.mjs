import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {exactAverage,exactDay,exactMatch,exactOver,exactRanks,putExactRanks,rankPoints,wantExactRanks} from '../src/engine/exact-ranks.mjs';
import {closeRenderer,load,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);

const PAGE='/src/app/pages/Matches.jsx';
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const r=(tier,rr)=>({tier,rr});
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('averages count like Vesper: 100 RR per rank up to Ascendant 3, then RR go on and name the average',()=>{
  // The same cases as `averages_leave_out_what_nobody_knows` in Vesper's src/sample.rs.
  assert.deepEqual(exactAverage([r(26,250),r(26,230),r(24,270)]),r(26,250));
  // The enemies of a real match on 28 December 2026, called Immortal 2 before.
  assert.deepEqual(exactAverage([r(24,15),r(23,80),r(24,43),r(26,232),r(25,149)]),r(24,84));
  assert.deepEqual(exactAverage([r(24,99),r(24,99)]),r(24,99));
  assert.deepEqual(exactAverage([r(24,99),r(25,101)]),r(25,100));
  assert.deepEqual(exactAverage([r(25,199),r(26,201)]),r(26,200));
  // Radiant only if the players are Radiant on average.
  assert.deepEqual(exactAverage([r(27,600),r(27,500),r(26,400)]),r(27,500));
  assert.deepEqual(exactAverage([r(27,600),r(26,400)].concat(r(26,350))),r(26,450));
  assert.deepEqual(exactAverage([r(23,50),r(27,550)]),r(26,250));
  assert.deepEqual(exactAverage([r(10,40),r(0,null),r(10,50)]),r(10,45));
  assert.equal(exactAverage([r(0,null)]),null);
  // One missing RR or rank, and there is no exact average.
  assert.equal(exactAverage([r(10,40),r(10,null)]),null);
  assert.equal(exactAverage([r(10,40),r(null,null)]),null);
  assert.equal(exactAverage([r(10,40),undefined]),null);
});

// The first real match (28 Dec 2026), with the averages Vesper gives for it.
const REAL=[[24,48],[23,18],[23,0],[24,46],[24,30],[24,0],[24,17],[24,44],[24,47],[24,52]];
const label=tier=>tier<3?'Unranked':tier===23?'Ascendant 3':'Immortal 1';
const players=REAL.map(([tier],i)=>({puuid:id(i),name:'P'+i,tag:'EU',team_id:i<5?'red':'blue',agent:'Jett',agentId:null,_tier:tier,_label:label(tier),_acs:200-i,_kd:1,_performanceScore:200}));
const match={matchId:id(99),mapName:'Abyss',won:true,myR:13,opR:5,myRR:19,startedAtMs:Date.UTC(2026,11,28,0,16),durationMs:1539000,serverName:'Frankfurt',myAgent:'Jett',myAgentId:null,
  myStats:{kills:12,deaths:12,assists:11,acs:223,performanceScore:309},avgRank:23.8,avgTeamRank:23.6,avgEnemyRank:24,players};
const s={PUUID:id(2),PLAYER:'P2',TAG:'EU',mhIncludeReset:false};
const ranks=REAL.map(([tier,rr],i)=>({id:id(i),tier,rr}));

test('each average is judged on its own, and a lobby needs seven ranked players',()=>{
  const of=list=>exactMatch(match,new Map(list.map(p=>[p.id,p])),'red');
  const full=of(ranks);
  assert.deepEqual([full.lobby,full.team,full.enemy],[r(24,10),r(23,88),r(24,32)]);
  assert.deepEqual([full.rrOf(players[0]),full.rrOf(players[2])],[48,0]);
  const gap=of(ranks.map((p,i)=>i===7?{...p,tier:null,rr:null}:p));
  assert.deepEqual([gap.lobby,gap.team,gap.enemy,gap.rrOf(players[7])],[null,r(23,88),null,null]);
  const few=of(ranks.map((p,i)=>i>5?{...p,tier:0,rr:null}:p));
  assert.deepEqual([few.lobby,few.team,few.enemy],[null,r(23,88),r(24,0)]);
  assert.equal(exactMatch(match,null,'red'),null);
});

test('a card shows the exact averages and every player’s RR, and without them it looks as before',async()=>{
  const store=await load('/src/engine/exact-ranks.mjs');
  const render=(name,extra={})=>renderHtml(PAGE,name,{m:match,s,maps:null,agents:null,open:true,onOpenChange(){},...extra});
  const before=await render('MatchCard');
  assert.doesNotMatch(before,/exact-rr/);
  assert.match(text(before),/Lobby Immortal 1 RR \+19/);
  store.putExactRanks(match.matchId,ranks);
  const html=await render('MatchCard');
  assert.match(text(html),/Lobby Immortal 1 \(10 RR\) RR \+19/);
  assert.match(text(html),/Your team KD PS Asc 3 88 RR/);
  assert.match(text(html),/Enemy team KD PS Immo 1 32 RR/);
  assert.match(html,/title="Ascendant 3, 0 RR"/);
  assert.equal((html.match(/data-slot="exact-rr"/g)||[]).length,13);
  assert.match(html,/Average lobby Immortal 1, 10 RR\./);
  // A column each for rank and RR, so every rank starts at the same place.
  // It is as wide as the longest rank shown, so no gap opens before the RR (28 Dec 2026, on request).
  assert.equal((html.match(/w-\(--rank-width\)/g)||[]).length,12);assert.match(html,/--rank-width:3\.05rem/);
  const phone=await render('MobileMatchCard');
  assert.match(text(phone),/Win 13 : 5 Immo 1 \(10 RR\) \+19/);
  assert.match(text(phone),/Your team KD PS Asc 3 88 RR/);
  // One player's RR is unknown: only the averages without them are exact.
  store.putExactRanks(match.matchId,ranks.map((p,i)=>i===7?{...p,rr:null}:p));
  const gap=await render('MatchCard');
  assert.match(text(gap),/Lobby Immortal 1 RR \+19/);
  assert.match(text(gap),/Your team KD PS Asc 3 88 RR/);
  assert.match(text(gap),/Enemy team KD PS Immo 1 J P5/);
  store.putExactRanks(match.matchId,null);
});

test('a day shows its exact average lobby only if every rated match of it is exact',async()=>{
  // The owner's two matches of 28 Dec 2026: Ascendant 3 1 RR and Immortal 1 10 RR.
  assert.deepEqual(exactAverage([r(23,1),r(24,10)]),r(23,56));
  const other={...match,matchId:id(98)};
  assert.equal(exactDay([]),null);
  putExactRanks(match.matchId,ranks);
  assert.deepEqual(exactDay([match]),r(24,10));
  assert.equal(exactDay([match,other]),null);
  putExactRanks(other.matchId,ranks.map(p=>({...p,tier:24,rr:30})));
  assert.deepEqual(exactDay([match,other]),r(24,20));
  putExactRanks(match.matchId,null);putExactRanks(other.matchId,null);
  const {dayRecapItems}=await load(PAGE);
  const stat={matches:2,wins:1,losses:1,draws:0,sum:47.4,count:2,rrTotal:1,rrCount:2,perf:{}};
  const lobby=exact=>dayRecapItems(stat,exact).performance[0];
  assert.deepEqual([lobby(null).value,lobby(null).rr],['Immortal 1',null]);
  assert.deepEqual([lobby(r(23,56)).value,lobby(r(23,56)).short,lobby(r(23,56)).rr],['Ascendant 3','Asc 3',56]);
  assert.equal(lobby(r(23,56)).hint,'Average lobby: Ascendant 3, 56 RR');
});

test('an average over many matches is exact from a third of its lobbies on, and only from those',async()=>{
  const some=[r(23,80),r(24,60),r(25,130)];
  // 2380, 2460 and 2530 points.
  assert.deepEqual(exactOver(some,9),{...r(24,57),from:3,count:9});
  assert.equal(exactOver(some,10),null);
  assert.equal(exactOver([],0),null);
  assert.equal(exactOver(undefined,4),null);
  assert.deepEqual([rankPoints(r(23,99)),rankPoints(r(24,0)),rankPoints(r(26,250))],[2399,2400,2650]);
  const cell=exact=>renderHtml('/src/app/shared.jsx','LobbyValue',{sum:210,count:9,exact});
  const html=await cell(some);
  assert.equal(text(html),'Immortal 1 57 RR');
  assert.match(html,/title="Immortal 1, 57 RR, from the 3 of 9 lobbies with exact ranks"/);
  assert.equal(text(await cell(some.slice(1))),'Ascendant 3');
  const {lobbySortValue}=await load('/src/app/shared.jsx');
  assert.ok(lobbySortValue({sum:210,count:9,exact:some})<lobbySortValue({sum:210,count:9,exact:[r(24,58),r(24,58),r(24,58)]}));
  assert.equal(lobbySortValue({sum:0,count:0}),null);
});

test('the Overview card shows the exact average with its RR, in total and by party size',async()=>{
  const card=(statMatches,overallExact)=>renderHtml('/src/app/pages/Overview.jsx','LobbyRankCard',{s:{statMatches,overviewStats:{overall:24,overallRR:{tier:24,rr:50},overallExact}}});
  const m=(partySize,lobby)=>({partySize,avgRank:24,exact:lobby&&{lobby}});
  const list=[m(1,r(25,120)),m(1,null),m(2,null),m(2,null)];
  const html=text(await card(list,{...r(25,120),from:1,count:4}));
  assert.match(html,/Immortal 2 120 RR Across 1 of 4 rated lobbies/);
  assert.match(html,/Solo 2 lobbies Immortal 2 Immo 2 120 RR 2 .*Duo 2 lobbies Immortal 1 Immo 1 2/);
});

test('the engine works its averages out again when exact ranks arrive',async()=>{
  const {loadFixture}=await load('/src/dev/fixtures.mjs'),core=await load('/src/engine/core.mjs'),store=await load('/src/engine/exact-ranks.mjs');
  loadFixture('demo');
  await sleep(0);
  const before=core.getSnapshot(),matches=before.statMatches.filter(m=>m.avgRank!=null);
  assert.equal(before.overviewStats.overallExact,null);
  for(const m of matches)store.putExactRanks(m.matchId,m.players.map(p=>({id:p.puuid,tier:20,rr:40})));
  await sleep(20);
  const after=core.getSnapshot();
  assert.deepEqual(after.overviewStats.overallExact,{...r(20,40),from:matches.length,count:matches.length});
  assert.deepEqual(after.lobbyRankData.map(b=>b.tier),[20]);
  assert.equal(after.lobbyRankData[0].exactLobbies.length,matches.length);
  assert.equal(after.serverData.reduce((sum,row)=>sum+row.exactLobbies.length,0),matches.length);
  for(const m of matches)store.putExactRanks(m.matchId,null);
});

test('cards share requests, ask once, and ask again after a failure',async()=>{
  const real=globalThis.fetch,urls=[];
  let ok=false;
  globalThis.fetch=async url=>{urls.push(url);return ok?Response.json({data:{[id(1)]:ranks}}):new Response('',{status:503});};
  try{
    wantExactRanks(id(1));await sleep(60);
    assert.equal(exactRanks(id(1)),null);
    ok=true;
    for(let i=1;i<=61;i++)wantExactRanks(id(i));
    wantExactRanks('m1');wantExactRanks(null);
    await sleep(60);
    assert.deepEqual(urls.map(url=>url.split(',').length),[1,60,1]);
    assert.deepEqual(exactRanks(id(1)).get(id(0)),r(24,48));
    wantExactRanks(id(1));wantExactRanks(id(5));await sleep(60);
    assert.equal(urls.length,3);
  }finally{globalThis.fetch=real;}
  putExactRanks(id(1),null);
});
