import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {donutSlice,duoChart,DUO_CHART_MAX,matchTicks,placeLabels} from '../src/engine/duo-chart.mjs';
import {closeRenderer,load,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);

const mate=(name,games,wins=0,decided=games)=>({key:name,name,tag:'EU',games,wins,decided,rrTotal:12,rrCount:games,
  // Newest first, as the engine reads the matches.
  results:Array.from({length:games},(_,i)=>({at:1000-i,won:i<wins?true:i<decided?false:null}))});
const party=(tier,total)=>({tier,total});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} is not ${b}`);
const render=(teammates,parties)=>renderHtml('/src/app/pages/DuoChart.jsx','DuoChart',{teammates,parties});
const ticksIn=path=>(path.match(/M/g)||[]).length;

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

test('a slice runs clockwise from the top and takes the long way round past half',()=>{
  assert.equal(donutSlice(0,.25,55,80),'M0.00 -80.00A80 80 0 0 1 80.00 0.00L55.00 0.00A55 55 0 0 0 0.00 -55.00Z');
  assert.match(donutSlice(0,.75,55,80),/A80 80 0 1 1 /);
});

test('a win points out, a loss in, a draw sits across the edge',()=>{
  const ticks=matchTicks({from:0,to:1,results:[true,false,null,true]},{base:100,length:10});
  assert.deepEqual(['win','loss','draw'].map(kind=>ticksIn(ticks[kind])),[2,1,1]);
  const reach=path=>[...path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m=>Math.round(Math.hypot(m[1],m[2])));
  assert.deepEqual(reach(ticks.win),[100,110,100,110]);
  assert.deepEqual(reach(ticks.loss),[100,90]);
  assert.deepEqual(reach(ticks.draw),[98,102]);
});

test('names keep their distance and stay inside the picture',()=>{
  // One big slice, then six small ones crowded on the left.
  const items=[{from:0,to:.7}];
  for(let i=0;i<6;i++)items.push({from:.7+i*.05,to:.75+i*.05});
  const labels=placeLabels(items,{radius:140,gap:44,limit:124});
  for(const side of [-1,1]){
    const at=labels.filter(l=>l.side===side).map(l=>l.at).sort((a,b)=>a-b);
    at.slice(1).forEach((y,i)=>assert.ok(y-at[i]>=44-1e-9));
    assert.ok(at.every(y=>Math.abs(y)<=124));
  }
});

test('the card draws a slice, its matches and a name per teammate',async()=>{
  const html=await render([mate('Alex',50,30),mate('Mika',30,10,29),mate('Noor',2,2),mate('Zoe',18,9),mate('x',1)],[party(1,20),party(2,99),party(3,1)]);
  assert.equal(html.match(/class="slice"/g).length,4);
  const ticks=kind=>[...html.matchAll(new RegExp(`class="tick ${kind}" d="([^"]*)"`,'g'))].reduce((sum,m)=>sum+ticksIn(m[1]),0);
  assert.deepEqual([ticks('win'),ticks('loss'),ticks('draw')],[51,49,1]);
  assert.match(html,/>2 others<\/text>/);
  assert.match(html,/>100<\/span><span[^>]*>of 120 matches</);
  // The picture is hidden from screen readers; the group's label has every number.
  assert.match(html,/role="group" aria-label="100 matches by teammate\. Alex#EU: 50 matches, 30 won, 20 lost, \+12 RR\. .*2 other teammates: 3 matches\. Arrow keys/);
  assert.match(html,/A match with several counts for each of them\./);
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
