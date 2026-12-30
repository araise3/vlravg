import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {LOBBY_METRICS,lobbyAxis,lobbyPerformance,lobbyRankBands,lobbyTeamTimeline,lobbyTimeline,lobbyTrend,metricMean,resample,smoothPath,zoomAround,zoomWindow} from '../src/engine/lobby-charts.mjs';
import {closeRenderer,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);
const PAGE='/src/app/pages/LobbyCharts.jsx';
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const r=(tier,rr)=>({tier,rr});
const match=(i,lobby,extra={})=>({matchId:'m'+i,startedAtMs:Date.UTC(2026,11,1+i),mapName:'Bind',myR:13,opR:7,won:i%2===0,avgRank:24,
  exact:lobby&&{lobby,team:r(24,i),enemy:null},myStats:{kills:10+i,deaths:10,acs:200+i,kast:70,adr:null},...extra});

test('the timeline has only matches with exact ranks, oldest first, with the average of the last ten',()=>{
  const matches=Array.from({length:12},(_,i)=>match(i,i===3?null:r(24,i*10))).reverse();
  const points=lobbyTimeline(matches);
  assert.equal(points.length,11);
  assert.deepEqual(points.slice(0,4).map(p=>p.value),[2400,2410,2420,2440]);
  // Fewer than ten so far: the average of those there are.
  assert.deepEqual(points.slice(0,4).map(p=>p.rolling),[2400,2405,2410,2417.5]);
  // 0 to 100 without 30, then 10 to 110 without 30.
  assert.equal(points[9].rolling,2452);
  assert.equal(points[10].rolling,2463);
  assert.equal(lobbyTimeline(matches,'team').length,11);
  assert.deepEqual(lobbyTimeline(matches,'enemy'),[]);
});

test('ranks are 100 RR wide up to Immortal 3, and Radiant parts where the lobbies do',()=>{
  const points=[r(23,50),r(24,20),r(24,80),r(25,100),r(25,190),r(26,260)].map((rank,i)=>lobbyTimeline([match(i,rank)])[0]);
  assert.deepEqual(lobbyRankBands(points,2250,2700),[
    {tier:22,start:2250,end:2300},{tier:23,start:2300,end:2400},{tier:24,start:2400,end:2500},{tier:25,start:2500,end:2600},{tier:26,start:2600,end:2700},
  ]);
  const high=[r(26,300),r(27,500)].map((rank,i)=>lobbyTimeline([match(i,rank)])[0]);
  assert.deepEqual(lobbyRankBands(high,2650,2950),[{tier:26,start:2650,end:2800},{tier:27,start:2800,end:2950}]);
  assert.deepEqual(lobbyRankBands(high.slice(1),2850,2950),[{tier:27,start:2850,end:2950}]);
  assert.deepEqual(lobbyRankBands([],1510,1590),[{tier:15,start:1510,end:1590}]);
});

test('performance leaves out matches without the statistic, and the trend follows the rest',()=>{
  const of=key=>LOBBY_METRICS.find(m=>m.key===key);
  const matches=Array.from({length:20},(_,i)=>match(i,r(24,i*10)));
  assert.equal(lobbyPerformance(matches,of('adr')).length,0);
  assert.equal(lobbyPerformance([...matches,match(30,null)],of('acs')).length,20);
  const curve=lobbyTrend(lobbyPerformance(matches,of('acs')));
  assert.ok(curve.length>30&&curve.every((p,i)=>!i||p.y>curve[i-1].y));
  assert.ok(curve[0].y>200&&curve.at(-1).y<219);
  const flat=lobbyTrend(lobbyPerformance(matches,of('kast')));
  assert.ok(flat.every(p=>Math.abs(p.y-70)<1e-9));
  assert.deepEqual(lobbyTrend(lobbyPerformance(matches.slice(0,2),of('acs'))),[]);
  assert.equal(of('dd').text(-12),'−12');
  // K/D over matches is all kills by all deaths, other statistics a plain mean.
  const two=[match(0,r(24,0),{myStats:{kills:30,deaths:10,acs:300}}),match(1,r(24,10),{myStats:{kills:10,deaths:30,acs:100}})];
  assert.equal(metricMean(of('kd'),lobbyPerformance(two,of('kd'))),1);
  assert.equal(metricMean(of('acs'),lobbyPerformance(two,of('acs'))),200);
  assert.equal(metricMean(of('acs'),[]),null);
  assert.deepEqual(lobbyAxis([0.18,2.6]),{min:0,max:3,ticks:[0,.5,1,1.5,2,2.5,3]});
  assert.equal(lobbyAxis([70,70]).ticks.length>1,true);
});

test('the smooth line goes through every point and never past them',()=>{
  const points=[[0,10],[10,50],[20,50],[30,0]];
  const path=smoothPath(points);
  for(const [x,y] of points)assert.match(path,new RegExp(`${x.toFixed(1)},${y.toFixed(1)}(?: |$)`));
  const ys=[...path.matchAll(/,(-?[\d.]+)/g)].map(m=>+m[1]);
  assert.ok(Math.min(...ys)>=0&&Math.max(...ys)<=50);
  assert.equal(smoothPath([[1,2],[3,4]]),'M1.0,2.0 L3.0,4.0');
  assert.equal(smoothPath([]),'');
});

test('zooming keeps the window inside the matches and never below the least',()=>{
  assert.deepEqual(zoomWindow([0,100],'from',30,100,10),[30,100]);
  assert.deepEqual(zoomWindow([0,100],'from',-5,100,10),[0,100]);
  assert.deepEqual(zoomWindow([30,60],'from',50,100,10),[50,60]);
  assert.deepEqual(zoomWindow([30,60],'to',-50,100,10),[30,40]);
  assert.deepEqual(zoomWindow([30,60],'to',90,100,10),[30,100]);
  assert.deepEqual(zoomWindow([30,60],'both',90,100,10),[70,100]);
  assert.deepEqual(zoomWindow([30,60],'both',-90,100,10),[0,30]);
});

test('the wheel zooms around the place under the mouse and stops at the ends',()=>{
  assert.deepEqual(zoomAround([0,100],50,.5,100,10),[25,75]);
  assert.deepEqual(zoomAround([0,100],0,.5,100,10),[0,50]);
  assert.deepEqual(zoomAround([0,100],100,.5,100,10),[50,100]);
  assert.deepEqual(zoomAround([40,60],50,.1,100,10),[45,55]);
  assert.deepEqual(zoomAround([80,100],90,2,100,10),[60,100]);
  assert.deepEqual(zoomAround([40,60],50,99,100,10),[0,100]);
});

test('a resampled line has the asked number of points and the same course',()=>{
  const line=resample([[0,0],[10,10],[40,40]],5);
  assert.deepEqual(line,[[0,0],[10,10],[20,20],[30,30],[40,40]]);
  assert.deepEqual(resample([[1,2]],5),[[1,2]]);
});

test('both charts are there only for accounts with exact ranks',async()=>{
  const page=matches=>renderHtml(PAGE,'LobbyCharts',{s:{lobbyRankMatches:matches,PUUID:'x'}});
  assert.equal(await page([]),'');
  assert.equal(await page(Array.from({length:30},(_,i)=>match(i,null))),'');
  assert.equal(await page([match(0,r(24,1)),match(1,r(24,2))]),'');
  const html=await page([...Array.from({length:12},(_,i)=>match(i,r(24,i*10))),match(20,null)]);
  assert.match(text(html),/^Performance vs\. lobby rank 12 games Avg 206 Win 205 Loss 206 ACS K\/D PS .*Average lobby rank Immortal 1, 55 RR 12 \/ 13 games Bars Area Lobby Team Enemy/);
  assert.equal((html.match(/class="match-bar"/g)||[]).length,12);
  assert.equal((html.match(/class="match-dot /g)||[]).length,12);
  assert.match(html,/class="trend all"/);
});

test('your team and the enemy have their own chart with two bars per match',async()=>{
  const teams=(i,team,enemy)=>match(i,r(24,50),{exact:{lobby:r(24,50),team,enemy}});
  const matches=[teams(1,r(24,30),r(24,10)),teams(0,r(23,90),r(24,20)),teams(2,r(24,40),null)];
  const points=lobbyTeamTimeline(matches);
  assert.deepEqual(points.map(p=>[p.match.matchId,p.value,p.enemy.value,p.rolling,p.enemy.rolling]),[['m0',2390,2420,2390,2420],['m1',2430,2410,2410,2415]]);
  assert.equal(points[0].enemy.match,points[0].match);
  const html=await renderHtml(PAGE,'LobbyTimelineChart',{points,view:'teams',side:'teams'});
  assert.equal((html.match(/class="match-bar team"/g)||[]).length,2);
  assert.equal((html.match(/class="match-bar enemy"/g)||[]).length,2);
  assert.match(html,/class="average-line team".*class="average-line enemy"/s);
  assert.match(html,/aria-label="Average rank of your team and the enemy team by match, 2 matches\./);
  // The tooltip names both teams with their colours, who was higher, and by rank your own rank.
  const tip=text(await renderHtml(PAGE,'TeamsTip',{point:points[1],gap:20,own:r(23,90)}));
  assert.match(tip,/^Bind, 13–7 (Dec 2|2 Dec) Your team Immo 1 30 RR Enemy team Immo 1 10 RR Your team higher 20 RR You before the match Asc 3 90 RR$/);
  assert.match(text(await renderHtml(PAGE,'TeamsTip',{point:points[0],gap:-30,own:null})),/Enemy higher 30 RR$/);
  assert.match(text(await renderHtml(PAGE,'TeamsTip',{point:points[0],gap:0,own:null})),/Difference None$/);
  // 150 pairs don't fit legibly, so the newest are shown first; 100 do.
  const window=async n=>[...(await renderHtml(PAGE,'LobbyTimelineChart',{view:'teams',points:lobbyTeamTimeline(Array.from({length:n},(_,i)=>teams(i,r(24,30),r(24,10))))}))
    .matchAll(/aria-valuenow="(\d+)"/g)].map(found=>+found[1]);
  assert.deepEqual(await window(100),[0,100]);
  const [from,to]=await window(150);
  assert.ok(from>30&&from<50&&to===150);
  const card=list=>renderHtml(PAGE,'LobbyCharts',{s:{lobbyRankMatches:list,PUUID:'x'}});
  assert.match(text(await card(matches)),/Bars Area Lobby Team Enemy .*Team vs\. enemy rank 2 \/ 3 games By rank By date/);
  assert.doesNotMatch(text(await card([0,1,2].map(i=>teams(i,r(24,0),null)))),/Team vs\. enemy/);
});

test('by rank, the pairs go up from your lowest rank and RR before a match to your highest',async()=>{
  const at=(i,myPreRR,myPreTierId)=>match(i,r(24,50),{myPreRR,myPreTierId,exact:{lobby:r(24,50),team:r(24,i),enemy:r(24,20)}});
  // Immortal 1 at 5 RR, Ascendant 3 at 90, Ascendant 3 at 12, one unknown, Immortal 2 at 110.
  const matches=[at(0,2105,24),at(1,2090,23),at(2,2012,23),at(3,null,null),at(4,2210,25)];
  const points=lobbyTeamTimeline(matches,'rank');
  assert.deepEqual(points.map(p=>p.match.matchId),['m2','m1','m0','m4']);
  assert.deepEqual(points.map(p=>p.rolling),[2402,2401.5,2401,2401.75]);
  assert.equal(lobbyTeamTimeline(matches).length,5);
  const html=await renderHtml(PAGE,'LobbyTimelineChart',{points,view:'teams',side:'teams',order:'rank'});
  assert.match(html,/sorted by your own rank before each match/);
  assert.match(text(html),/Asc 3 12 .*Immo 2 110/);
  assert.doesNotMatch(text(html),/Dec/);
});

test('long timelines have a zoom strip, short ones do not',async()=>{
  const points=n=>lobbyTimeline(Array.from({length:n},(_,i)=>match(i,r(24,i))));
  const draw=n=>renderHtml(PAGE,'LobbyTimelineChart',{points:points(n)});
  assert.doesNotMatch(await draw(34),/zoom-strip/);
  const html=await draw(35);
  assert.equal((html.match(/role="slider"/g)||[]).length,2);
  assert.match(html,/aria-label="Last match shown" aria-valuemin="0" aria-valuemax="35" aria-valuenow="35"/);
});

test('the RR trend has the same strip from 35 matches on',async()=>{
  const matches=n=>Array.from({length:n},(_,i)=>({...match(i,null),myRR:i%2?18:-17,myPostRR:2150+i%2*18,myPostTierId:24}));
  const draw=n=>renderHtml('/src/app/pages/RR.jsx','RRTrendChart',{matches:matches(n),range:'all'});
  assert.doesNotMatch(await draw(34),/zoom-strip/);
  assert.match(await draw(35),/zoom-strip.*aria-valuemax="34" aria-valuenow="34"/s);
});
