import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {donutSlice,duoChart,DUO_CHART_MAX} from '../src/engine/duo-chart.mjs';
import {closeRenderer,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);

const mate=(name,games,wins=0,decided=games)=>({key:name,name,tag:'EU',games,wins,decided,rrTotal:12,rrCount:games});
const party=(tier,total)=>({tier,total});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} is not ${b}`);
const render=(teammates,parties)=>renderHtml('/src/app/pages/DuoChart.jsx','DuoChart',{teammates,parties});

test('slices go by matches together, the rest folds into one, and they fill the circle',()=>{
  const chart=duoChart([mate('rare',1),mate('b',30,15),mate('a',50,30),mate('few',2),mate('c',17,9)],[party(1,20),party(2,60),party(3,20)]);
  // "few" has 2 matches, but under 3% of the 100.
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

test('losses leave out draws, and the others are added up',()=>{
  const {items}=duoChart([mate('a',90,40,85),mate('x',1,1),mate('y',2,0,1),mate('z',1,0)],[party(2,94)]);
  assert.deepEqual(items.map(i=>[i.key,i.games,i.wins,i.losses]),[['a',90,40,45],['other',4,1,2]]);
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

test('the card draws a slice and a row with its record per teammate',async()=>{
  const html=await render([mate('Alex',50,30),mate('Mika',30,10,29),mate('Noor',2,2),mate('Zoe',18,9),mate('x',1)],[party(1,20),party(2,99),party(3,1)]);
  assert.equal(html.match(/class="slice"/g).length,4);
  const rows=[...html.matchAll(/<li [\s\S]*?<\/li>/g)].map(m=>m[0]);
  const texts=rows.map(row=>[...row.matchAll(/>([^<>]+)</g)].map(m=>m[1]));
  assert.deepEqual(texts,[['Alex','50','30–20','60.0%'],['Mika','30','10–19–1','34.5%'],['Zoe','18','9–9','50.0%'],['2 others','3','2–1','66.7%']]);
  // The bar is as long as the matches, and its parts as wins, losses and draws.
  assert.deepEqual(rows.map(row=>row.match(/class="duo-bar" style="width:([\d.]+)%/)[1]),['100.00','60.00','36.00','6.00']);
  assert.deepEqual([...rows[1].matchAll(/class="(win|loss|draw)" style="flex:(\d+) /g)].map(m=>[m[1],m[2]]),[['win','10'],['loss','19'],['draw','1']]);
  assert.match(rows[0],/text-positive/);assert.match(rows[1],/text-negative/);assert.doesNotMatch(rows[2],/text-positive|text-negative/);
  assert.match(html,/>100<\/span><span[^>]*>of 120 matches</);
  // The picture is hidden from screen readers; the group's label has every number.
  assert.match(html,/role="group" aria-label="100 matches by teammate\. Alex#EU: 50 matches, 30 won, 20 lost, \+12 RR\. .*2 other teammates: 3 matches, 2 won, 1 lost\. Arrow keys/);
  assert.match(html,/A match with several counts for each of them\./);
});

test('one teammate is a full ring',async()=>{
  const html=await render([mate('Alex',2,1)],[party(2,2)]);
  assert.match(html,/<circle class="slice ring"/);
  assert.doesNotMatch(html,/counts for each/);
});
