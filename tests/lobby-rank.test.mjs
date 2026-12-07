import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { closeRenderer, load, renderHtml } from './helpers/react-render.mjs';

after(closeRenderer);

const html=readFileSync(new URL('../src/engine/core.mjs',import.meta.url),'utf8');
const extract=(start,end)=>{
  const from=html.indexOf(start),to=html.indexOf(end,from);
  assert.ok(from>=0&&to>from);
  return html.slice(from,to);
};
const {ratedTeamRank,buildKdRankBuckets,decidedWinRate}=runInNewContext(
  extract('function decidedWinRate(', '\n// Win rates show one decimal')+
  extract('function ratedTeamRank(', '\nfunction processMatch(')+
  extract('function buildKdRankBuckets(', '\n/* ── RR GAINS')+
  '\n({ratedTeamRank,buildKdRankBuckets,decidedWinRate})');

test('team rank uses rated players on the correct side',()=>{
  const players=[
    {team_id:'blue',_tier:3},{team_id:'blue',_tier:6},{team_id:'blue',_tier:0},
    {team_id:'red',_tier:9},{team_id:'red',_tier:12},{team_id:null,_tier:27},
  ];
  assert.equal(ratedTeamRank(players,'blue',true),4.5);
  assert.equal(ratedTeamRank(players,'blue',false),10.5);
  assert.equal(ratedTeamRank(players,null,true),null);
});

test('lobby rank groups average each match team rank equally',()=>{
  const matches=[
    {myStats:{kills:1,deaths:1},avgTeamRank:5,avgEnemyRank:8,won:true},
    {myStats:{kills:1,deaths:1},avgTeamRank:15,avgEnemyRank:20,won:false},
  ];
  const rows=buildKdRankBuckets(()=>({tier:12,label:'Gold 1'}),{matches});
  assert.equal(rows.length,1);
  assert.equal(rows[0].teamRankSum/rows[0].teamRankCount,10);
  assert.equal(rows[0].enemyRankSum/rows[0].enemyRankCount,14);
});

test('lobby rank groups weight ADR by rounds and skip matches without damage',()=>{
  const matches=[
    {myStats:{kills:1,deaths:1,adr:100,dmg:2000,rounds_played:20}},
    {myStats:{kills:1,deaths:1,adr:200,dmg:2000,rounds_played:10}},
    {myStats:{kills:1,deaths:1,adr:null,dmg:null,rounds_played:15}},
  ];
  const [row]=buildKdRankBuckets(()=>({tier:12,label:'Gold 1'}),{matches});
  // 4000 damage over 30 rounds, not the mean of 100 and 200.
  assert.equal(row.dmgSum/row.adrRounds,4000/30);
  assert.equal(row.adrCount,2);
});

test('draws count as games but are excluded from win rate',()=>{
  const matches=[true,false,undefined].map(won=>({myStats:{kills:1,deaths:1},won}));
  const [row]=buildKdRankBuckets(()=>({tier:12,label:'Gold 1'}),{matches});
  assert.equal(row.total,3);
  assert.equal(row.decided,2);
  assert.equal(decidedWinRate(row.wins,row.decided),50);
  const [draws]=buildKdRankBuckets(()=>({tier:12,label:'Gold 1'}),{matches:matches.slice(2)});
  assert.equal(draws.total,1);
  assert.equal(decidedWinRate(draws.wins,draws.decided),null);
});

test('lobby rank by games series computes cumulative running average, filters party size, and skips unrated lobbies',async()=>{
  const {lobbyRankGameSeries,lobbyRankGameTicks,lobbyRankBands,smoothSvgPath}=await load('/src/app/pages/LobbyRank.jsx');
  const matches=[
    {startedAtMs:3000,avgRank:22.4,partySize:2,won:true},
    {startedAtMs:1000,avgRank:21.2,partySize:1,won:false},
    {startedAtMs:2000,avgRank:null,partySize:1,won:true},
    {startedAtMs:2500,avgRank:2.1,partySize:1,won:true},
    {startedAtMs:4000,avgRank:23.0,partySize:2,won:undefined},
  ];
  const all=lobbyRankGameSeries(matches,0);
  assert.deepEqual(all.map(p=>[p.game,p.value,Number(p.cumAvg.toFixed(2))]),[[1,21.2,21.2],[2,22.4,21.8],[3,23.0,22.2]]);
  const duos=lobbyRankGameSeries(matches,2);
  assert.deepEqual(duos.map(p=>[p.game,p.value,Number(p.cumAvg.toFixed(2))]),[[1,22.4,22.4],[2,23.0,22.7]]);
  assert.match(smoothSvgPath([[0,10],[50,20],[100,15]]),/^M0\.0,10\.0 C.*100\.0,15\.0$/);
  assert.deepEqual(lobbyRankGameTicks(1,600,60).map(t=>t.label),['1']);
  const ticks=lobbyRankGameTicks(50,600,60);
  assert.equal(ticks[0].label,'1');
  assert.equal(ticks.at(-1).label,'50');
  const bands=lobbyRankBands(21.2,23.0);
  assert.deepEqual(bands.bands.map(b=>b.tier),[21,22,23]);
  assert.equal(bands.min,20.5);
  assert.equal(bands.max,23.5);
});

test('LobbyRankByGamesChart renders smooth cumulative curve, scatter dots, and hides Immortal+ RR',async()=>{
  const matches=[
    {startedAtMs:Date.UTC(2026,10,1),avgRank:22.2,partySize:1,won:true,mapName:'Ascent',myR:13,opR:9},
    {startedAtMs:Date.UTC(2026,10,2),avgRank:23.4,partySize:1,won:false,mapName:'Bind',myR:9,opR:13},
    {startedAtMs:Date.UTC(2026,10,3),avgRank:24.2,partySize:1,won:undefined,mapName:'Haven',myR:14,opR:14},
  ];
  const svg=await renderHtml('/src/app/pages/LobbyRank.jsx','LobbyRankByGamesChart',{matches,partySize:0});
  assert.match(svg,/lobby-rank-games-svg/);
  assert.match(svg,/aria-label="Cumulative average lobby rank across 3 games, converging to Ascendant 3 \(77 RR\)"/);
  assert.equal((svg.match(/class="game-scatter"/g)||[]).length,3);
  assert.match(svg,/<path class="line" d="M[^"]+ C/);
  assert.match(svg,/After game 1 of 3[^"]*Ascent, 13–9, Win: running average Ascendant 2 \(70 RR\), this game Ascendant 2 \(70 RR\)/);
  assert.match(svg,/After game 3 of 3[^"]*Haven, 14–14, Draw: running average Ascendant 3 \(77 RR\), this game Immortal 1/);
  assert.doesNotMatch(svg,/Immortal 1 \(\d+ RR\)/);
  assert.equal(await renderHtml('/src/app/pages/LobbyRank.jsx','LobbyRankByGamesChart',{matches:[],partySize:0}),'');
});
