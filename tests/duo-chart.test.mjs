import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {donutSlice,duoChart,DUO_CHART_MAX,matchStrip,stripScale,STRIP_PITCH_MAX,STRIP_PITCH_MIN} from '../src/engine/duo-chart.mjs';
import {closeRenderer,load,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);

const mate=(name,games,wins=0,decided=games)=>({key:name,name,tag:'EU',games,wins,decided,rrTotal:12,rrCount:games,
  // Newest first, as the engine reads the matches.
  results:Array.from({length:games},(_,i)=>({at:1000-i,won:i<wins?true:i<decided?false:null}))});
const party=(tier,total)=>({tier,total});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} is not ${b}`);
const render=(teammates,parties)=>renderHtml('/src/app/pages/DuoChart.jsx','DuoChart',{teammates,parties});
const marksIn=path=>(path.match(/M/g)||[]).length;

test('slices go by matches together, the rest folds into one, and they fill the circle',()=>{
  const chart=duoChart([mate('rare',1),mate('b',30,15),mate('a',50,30),mate('few',2),mate('c',17,9)],[party(1,20),party(2,60),party(3,20)]);
  // "few" has 2 matches, but under 5% of the 100.
  assert.deepEqual(chart.items.map(i=>[i.key,i.games,i.slot]),[['a',50,1],['b',30,2],['c',17,3],['other',3,0]]);
  assert.equal(chart.items[3].other,2);
  assert.equal(chart.items[0].from,0);assert.equal(chart.items.at(-1).to,1);
  chart.items.slice(1).forEach((item,i)=>near(item.from,chart.items[i].to));
  // 80 matches with someone, 100 seats: a trio's match counts for both.
  assert.deepEqual([chart.matches,chart.total,chart.teammates,chart.all],[80,100,5,100]);
});

test('at most six teammates get a colour',()=>{
  const chart=duoChart(Array.from({length:9},(_,i)=>mate('m'+i,10)),[party(2,90)]);
  assert.equal(chart.items.length,DUO_CHART_MAX+1);
  assert.equal(chart.items.at(-1).other,3);
});

test('results run from the oldest match to the newest, also over several others',()=>{
  const one=(key,at,won)=>({...mate(key,1),results:[{at,won}]});
  const chart=duoChart([mate('a',40,1,39),one('x',30,true),one('y',10,false),one('z',20,null)],[party(2,43)]);
  assert.equal(chart.items[0].results[0],null);
  assert.equal(chart.items[0].results.at(-1),true);
  assert.deepEqual([chart.items[0].wins,chart.items[0].losses],[1,38]);
  assert.deepEqual(chart.items[1].results,[false,null,true]);
});

test('no chart without a teammate met twice',async()=>{
  assert.equal(duoChart([],[party(1,9)]),null);
  assert.equal(duoChart([mate('a',1),mate('b',1)],[party(3,1)]),null);
  assert.equal(await render([],[party(1,9)]),'');
});

const DONUT={inner:78,outer:106,gap:3,round:3};
const points=d=>[...d.matchAll(/(?:[ML]|A\S+ \S+ 0 [01] [01] )(-?[\d.]+) (-?[\d.]+)/g)].map(m=>[Number(m[1]),Number(m[2])]);

test('a slice runs clockwise from the top, inside its own share, and takes the long way round past half',()=>{
  const quarter=donutSlice(0,.25,DONUT),corners=points(quarter.d);
  assert.equal(corners.length,4);
  // With its outline it leaves half the gap free on both sides.
  const margin=DONUT.gap/2+quarter.stroke/2;
  for(const [x,y] of corners){assert.ok(x>=margin-.1,`x ${x}`);assert.ok(-y>=margin-.1,`y ${y}`);}
  const radii=corners.map(([x,y])=>Math.hypot(x,y)+0);
  near(Math.round(radii[0]+quarter.stroke/2),106);near(Math.round(radii[2]-quarter.stroke/2),78);
  assert.match(quarter.d,/A103 103 0 0 1 /);
  assert.match(donutSlice(0,.75,DONUT).d,/A103 103 0 1 1 /);
});

test('a sliver of a slice does not turn inside out',()=>{
  for(const share of [.0005,.002,.005,.01]){
    const {d,stroke}=donutSlice(0,share,DONUT),[start,end]=points(d);
    assert.ok(stroke>=1&&!d.includes('NaN'));
    assert.ok(end[0]>=start[0],`${share}: ${d}`);
  }
});

test('a win stands up, a loss hangs down, a draw sits on the line',()=>{
  const marks=matchStrip([true,false,null,true],{pitch:10,shown:4,height:24});
  assert.deepEqual(marks,{win:'M5.0 10.5V1M35.0 10.5V1',loss:'M15.0 13.5V23',draw:'M25.0 11V13'});
});

test('strips share one scale and keep the newest matches when they do not fit',()=>{
  const items=[{results:Array(50).fill(true)},{results:Array(20).fill(true)}];
  assert.deepEqual(stripScale(items,300),{shown:50,pitch:6,cut:false});
  assert.equal(stripScale([{results:[true,false]}],300).pitch,STRIP_PITCH_MAX);
  const scale=stripScale(items,100);
  assert.deepEqual(scale,{shown:25,pitch:STRIP_PITCH_MIN,cut:true});
  const marks=matchStrip([...Array(40).fill(false),...Array(24).fill(true),null],{...scale,height:24});
  assert.deepEqual([marksIn(marks.win),marksIn(marks.loss),marksIn(marks.draw)],[24,0,1]);
});

test('one teammate is a full ring',async()=>{
  const html=await render([mate('Alex',2,1)],[party(2,2)]);
  assert.match(html,/<circle class="slice ring"/);
  assert.doesNotMatch(html,/counts for each/);
});

test('the engine hands over one result per match with a teammate',async()=>{
  const {loadFixture}=await load('/src/dev/fixtures.mjs'),{getSnapshot}=await load('/src/engine/core.mjs');
  await loadFixture('duos');
  const {allTeammates}=getSnapshot();
  assert.ok(allTeammates.length>6);
  for(const t of allTeammates){
    assert.equal(t.results.length,t.games);
    assert.equal(t.results.filter(r=>r.won===true).length,t.wins);
    assert.equal(t.results.filter(r=>r.won!=null).length,t.decided);
  }
});
