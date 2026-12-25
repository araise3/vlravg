import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {closeRenderer,load,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);

const point=(value,tier,i=0,won=true)=>({value,match:{myPostRR:value,myPostTierId:tier,myRR:won?20:-15,won,startedAtMs:Date.UTC(2026,10,1+i),mapName:'Ascent'}});
const asMatches=points=>points.map(p=>p.match);

test('Immortal+ rank floors come from the recorded tiers, not a fixed Radiant line',async()=>{
  const {rrTrendRankBands}=await load('/src/app/pages/RR.jsx');
  const points=[point(2150,24),point(2250,25),point(2400,26),point(2480,26),point(2520,27),point(2700,27)];
  assert.deepEqual(rrTrendRankBands(points,2100,2750),[
    {start:2100,end:2200,tier:24},{start:2200,end:2325,tier:25},
    {start:2325,end:2500,tier:26},{start:2500,end:2750,tier:27},
  ]);
  // Immortal 3 well above 2400 without a recorded Radiant game stays Immortal 3.
  const noRadiant=rrTrendRankBands([point(2150,24),point(2500,26),point(2700,26)],2100,2750);
  assert.equal(noRadiant.at(-1).tier,26);
  assert.ok(noRadiant.every(band=>band.tier!==27));
});

test('ranks below Immortal keep 100 RR divisions',async()=>{
  const {rrTrendRankBands}=await load('/src/app/pages/RR.jsx');
  assert.deepEqual(rrTrendRankBands([point(1550,18),point(1650,19)],1500,1700),[
    {start:1500,end:1600,tier:18},{start:1600,end:1700,tier:19},
  ]);
});

test('date ticks keep one label per day and pin the ends',async()=>{
  const {rrTrendDateTicks}=await load('/src/app/pages/RR.jsx');
  const label=m=>new Date(m.startedAtMs).toISOString().slice(0,10);
  const sameDay=Array.from({length:12},()=>point(1500,18,0));
  assert.equal(rrTrendDateTicks(sameDay,800,100,label).length,1);
  const spread=Array.from({length:40},(_,i)=>point(1500,18,i));
  const ticks=rrTrendDateTicks(spread,800,100,label);
  assert.equal(ticks.length,9);
  assert.equal(ticks[0].i,0);assert.equal(ticks[0].anchor,'start');
  assert.equal(ticks.at(-1).i,39);assert.equal(ticks.at(-1).anchor,'end');
  assert.equal(new Set(ticks.map(t=>t.label)).size,ticks.length);
});

test('the trend shows an Immortal+ RR scale, a peak label and the end label',async()=>{
  const values=[2120,2180,2260,2350,2440,2560,2700,2810,2900,2860,2820,2790,2760,2740,2720,2700,2690,2680,2670,2660];
  const matches=asMatches(values.map((v,i)=>point(v,v<2200?24:v<2330?25:v<2500?26:27,i,i<8)));
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRTrendChart',{matches,range:'all'});
  assert.match(svg,/class="rr-tick unit"[^>]*>RR</);
  assert.match(svg,/class="rr-tick"[^>]*>0</);assert.match(svg,/class="rr-tick"[^>]*>200</);
  assert.match(svg,/class="peak-label">Peak Rad, 800 RR</);
  assert.match(svg,/class="ink-strong"[^>]*>Rad, 560 RR</);
  // Immortal+ charts: unlabelled dashed thresholds, no rank column, no
  // threshold labels and no rank-up icons (removed on request 22 Nov 2026).
  assert.doesNotMatch(svg,/class="rank-tick"/);
  assert.match(svg,/class="grid rank-line threshold"/);
  assert.doesNotMatch(svg,/threshold-label|rank-up|<image/);
  assert.match(svg,/aria-label="Match 20 of 20, [^"]*Radiant, 560 RR after −15 RR change"/);
});

test('the end label moves clear of a nearby peak and its dots instead of sitting on them',async()=>{
  const {placeEndLabel}=await load('/src/app/pages/RR.jsx');
  // The reported shape: the line peaks ~45px left of the end, 20px higher, with a dip just before the end.
  const ys=[160,150,140,130,120,110,103,98,92,87,95,100,112,118,107];
  const x=i=>700+i*10,textWidth='Rad, 370 RR'.length*6.6,dotRadius=4;
  const spot=placeEndLabel({ys,x,left:12,top:22,bottom:264,textWidth,dotRadius});
  assert.equal(spot.x,x(ys.length-1));
  // No dot (centre ± radius) touches the label's box (13px above the baseline to 4px below, plus the halo).
  ys.forEach((py,i)=>{
    const inX=x(i)+dotRadius>=spot.x-textWidth&&x(i)-dotRadius<=spot.x;
    assert.ok(!(inX&&py+dotRadius>=spot.y-15&&py-dotRadius<=spot.y+6),`dot ${i} at y ${py} overlaps a label at y ${spot.y}`);
  });
  // The old pick (12px above the end) sat on the peak; the nearest clear spot is just under the dip.
  assert.notEqual(spot.y,95);
  assert.equal(spot.y,139);
  // An open end keeps the first spot, 12px above the end point.
  assert.deepEqual(placeEndLabel({ys:[200,190,180,170,160],x,left:12,top:22,bottom:264,textWidth,dotRadius}),{x:x(4),y:148});
});

test('charts below Immortal keep the rank column and add no thresholds',async()=>{
  const matches=asMatches([point(1550,18,0),point(1580,18,1),point(1620,19,2)]);
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRTrendChart',{matches,range:'all'});
  assert.match(svg,/class="rank-tick"/);
  assert.doesNotMatch(svg,/rank-line threshold/);
});

test('ranks below Immortal get no RR scale',async()=>{
  const matches=asMatches([point(1550,18,0),point(1580,18,1),point(1620,19,2)]);
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRTrendChart',{matches,range:'all'});
  assert.doesNotMatch(svg,/rr-tick/);
  assert.match(svg,/class="rank-tick">Dia 1</);
});

test('the RR trend tooltip trails the pointer and falls back to the side that fits',async()=>{
  const {chartTooltipPlacement}=await load('/src/app/shared.jsx');
  const at=(x,side)=>chartTooltipPlacement({x,width:800,tipWidth:120,side});
  // Moving right puts it on the left of the point; moving left, on the right.
  assert.deepEqual(at(400,'left'),{right:414});
  assert.deepEqual(at(400,'right'),{left:414});
  // Too close to an edge for the chosen side: the other side.
  assert.deepEqual(at(60,'left'),{left:74});
  assert.deepEqual(at(740,'right'),{right:74});
  // Fits on neither side (a wide one on a phone): centred, inside the chart.
  const phone=(x,side)=>chartTooltipPlacement({x,width:283,tipWidth:190,side});
  assert.deepEqual(phone(136,'left'),{left:41});assert.deepEqual(phone(190,'right'),{left:93});
  // Without a side (keyboard focus, other charts): right, flipping left near the right edge as before.
  assert.deepEqual(chartTooltipPlacement({x:400,width:800}),{left:414});
  assert.deepEqual(chartTooltipPlacement({x:600,width:800}),{right:214});
});

test('the RR trend tooltip is two short lines: change with map and score, then the rank after',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../src/app/pages/RR.jsx',import.meta.url),'utf8');
  const tooltip=source.slice(source.indexOf('<ChartTooltip x={tip.xx}'),source.indexOf('</ChartTooltip>',source.indexOf('<ChartTooltip x={tip.xx}')));
  assert.match(tooltip,/side=\{heading==='right'\?'left':heading==='left'\?'right':undefined\} className="tt-compact"/);
  assert.equal((tooltip.match(/className="tt-row"/g)||[]).length,2);
  assert.match(tooltip,/\{avgLabelShort\(tip\.rank\.tier\)\} \{tip\.rank\.rr\} RR<\/div>/);
  for(const gone of [/RR after/,/Match \{active\+1\}/,/tip\.duo/,/tt-key/])assert.doesNotMatch(tooltip,gone);
});

test('the RR by session tooltip matches the trend: two short lines that trail the pointer',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../src/app/pages/RR.jsx',import.meta.url),'utf8');
  const chart=source.slice(source.indexOf('export function RRSessionChart'),source.indexOf('// The session chart\'s card'));
  const tooltip=chart.slice(chart.indexOf('<ChartTooltip'),chart.indexOf('</ChartTooltip>'));
  assert.match(tooltip,/side=\{heading==='right'\?'left':heading==='left'\?'right':undefined\} className="tt-compact"/);
  assert.equal((tooltip.match(/className="tt-row"/g)||[]).length,2);
  assert.match(tooltip,/\{plural\(tip\.games,'game','games'\)\}, \{record\(tip\)\}/);
  assert.match(tooltip,/\{avgLabelShort\(tipRank\.tier\)\} \{tipRank\.rr\} RR<\/div>/);
  for(const gone of [/RR after/,/timeLabel/,/dateLabel/])assert.doesNotMatch(tooltip,gone);
  assert.match(chart,/if\(dx\)setHeading\(dx>0\?'right':'left'\)/);
});

// Two saved games, `count` without a payout, then two more.
const withGap=(count,reported=true)=>{
  const at=i=>Date.UTC(2026,11,1)+i*3600000;
  const game=(i,value,change,extra={})=>({...point(value,21,0,change>0).match,myRR:change,startedAtMs:at(i),...extra});
  const bare=i=>({startedAtMs:at(i),myRR:null,myPostRR:null,myTierId:21,won:true,mapName:'Bind'});
  return [game(0,1850,20),game(1,1873,23),...Array.from({length:count},(_,i)=>bare(2+i)),
    game(2+count,1942,-17,reported?{myPreRR:1959,myRRDetails:{beforeTier:22,beforeRR:59}}:{myPreRR:1873}),game(3+count,1925,-17)];
};

test('matches without a saved payout between two that have one form a gap',async()=>{
  const {rrTrendGaps}=await load('/src/app/pages/RR.jsx');
  const gapsOf=matches=>rrTrendGaps(matches,matches.filter(m=>Number.isFinite(m.myPostRR)));
  const [gap,...rest]=gapsOf(withGap(16));
  assert.equal(rest.length,0);
  assert.deepEqual([gap.after,gap.count,gap.start,gap.change],[1,16,1959,86]);
  // No reported start: the change across the gap is unknown, not zero.
  const [unknown]=gapsOf(withGap(3,false));
  assert.deepEqual([unknown.count,unknown.start,unknown.change],[3,null,null]);
  assert.deepEqual(gapsOf(withGap(0)),[]);
  // Before the first or after the last saved payout nothing is bridged, and
  // placements (payout 0, or unranked) are not missing games.
  const edge=i=>({startedAtMs:Date.UTC(2026,10,1+i*60),myRR:null,myPostRR:null,myTierId:21});
  assert.deepEqual(gapsOf([edge(0),...withGap(0),edge(1)]),[]);
  const base=withGap(1);
  for(const extra of [{myRR:0},{myTierId:0,myRankKnown:true}])
    assert.deepEqual(gapsOf(base.map(m=>m.myPostRR==null?{...m,...extra}:m)),[]);
});

test('a gap takes a slot per missing match, capped so it cannot squeeze the line',async()=>{
  const {rrTrendSlots,rrTrendDateTicks}=await load('/src/app/pages/RR.jsx');
  assert.deepEqual(rrTrendSlots(4,[]),[0,1,2,3]);
  assert.deepEqual(rrTrendSlots(4,[{after:1,count:3}]),[0,1,5,6]);
  assert.deepEqual(rrTrendSlots(4,[{after:1,count:300}]),[0,1,6,7]);
  assert.equal(rrTrendSlots(100,[{after:0,count:300}])[1],21);
  // Date labels keep their distance around a gap, and the ends stay pinned.
  const points=Array.from({length:40},(_,i)=>point(1800,21,i)),slots=rrTrendSlots(40,[{after:36,count:50}]);
  const ticks=rrTrendDateTicks(points,800,100,m=>String(m.startedAtMs),slots);
  assert.equal(ticks[0].i,0);assert.equal(ticks.at(-1).i,39);
  for(let k=1;k<ticks.length;k++)assert.ok((slots[ticks[k].i]-slots[ticks[k-1].i])*800/slots.at(-1)>=75);
});

test('the trend crosses a gap with a dashed, labelled line and breaks the solid one',async()=>{
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRTrendChart',{matches:withGap(16),range:'all'});
  assert.equal((svg.match(/class="gap-line"/g)||[]).length,1);
  assert.match(svg,/>16 games without RR</);assert.match(svg,/>\+86 RR</);
  assert.match(svg,/aria-label="16 games without saved RR, [^"]*: \+86 RR in total"/);
  assert.match(svg,/aria-label="Rank and RR trend across 4 matches[^"]*; 16 games without saved RR"/);
  assert.equal(svg.match(/class="line" d="([^"]*)"/)[1].match(/M/g).length,2);
  const unknown=await renderHtml('/src/app/pages/RR.jsx','RRTrendChart',{matches:withGap(16,false),range:'all'});
  assert.match(unknown,/class="gap-line"/);assert.doesNotMatch(unknown,/RR in total/);
  const none=await renderHtml('/src/app/pages/RR.jsx','RRTrendChart',{matches:withGap(0),range:'all'});
  assert.doesNotMatch(none,/gap-line|without/);
  assert.equal(none.match(/class="line" d="([^"]*)"/)[1].match(/M/g).length,1);
});
