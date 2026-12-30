import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { closeRenderer,load,renderHtml } from './helpers/react-render.mjs';

after(closeRenderer);

const html=readFileSync(new URL('../src/engine/core.mjs',import.meta.url),'utf8');
const start=html.indexOf('function isRREligible(');
const end=html.indexOf('\n// Match range per RR page card',start);
assert.ok(start>0&&end>start);
const {rrPayoutEstimates:estimates,rrPayoutSegments:segments,rrMovementXAxis:axis,rrMovementRows,rrMarginAdjusted:adjusted,RR_MARGIN_REFERENCE}=runInNewContext(
  html.slice(start,end)+'\n({rrPayoutEstimates,rrPayoutSegments,rrMovementXAxis,rrMovementRows,rrMarginAdjusted,RR_MARGIN_REFERENCE})',{avgLabelShort:()=>''});
const row=(net,rr=100,won=net>0,axisRR=rr)=>({net,axisRR,m:{myPreRR:rr,won}});

test('separate win and loss estimates use nearby matches and the act mean',()=>{
  const rows=[row(10,100),row(20,100),row(30,100),row(40,200),row(-12,100),row(-18,110),row(-24,120)];
  const gains=estimates(rows,rows,true);
  const losses=estimates(rows,rows,false);
  assert.equal(gains[0].n,3);
  assert.equal(gains[0].actMean,25);
  // Blended with the act mean at weight 2 (8 until 2026-11-21).
  assert.equal(gains[0].payout,(10+20+30+2*25)/5);
  assert.equal(gains[1].payout,null);
  assert.equal(losses[0].n,3);
  assert.equal(losses[0].payout,18);
});

test('payouts are evened out to a 4-round margin by outcome and rank group before averaging',()=>{
  assert.equal(RR_MARGIN_REFERENCE,4);
  const scored=(net,myR,opR,tier,rr=100)=>({net,axisRR:rr,m:{myPreRR:rr,won:net>0,myR,opR,myPreTierId:tier}});
  const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,`${actual} vs ${expected}`);
  // Immortal win 13-3 (margin 10): 6 rounds over the reference at 0.36 RR each.
  near(adjusted(scored(24,13,3,25)),24-.36*6);
  // Ascendant loss 11-13 (margin 2): 2 rounds under, so the cost is raised by 2 x 0.36.
  near(adjusted(scored(-17,11,13,22)),17+.36*2);
  // Iron-Gold loss 3-13 costs 0.45 per round; Radiant win 13-9 is at the reference.
  near(adjusted(scored(-25,3,13,12)),25-.45*6);
  near(adjusted(scored(20,13,9,27)),20);
  // No known score: the raw payout.
  near(adjusted(row(18)),18);
  // The curve averages adjusted payouts: three blowout wins and two close wins at one spot.
  const rows=[scored(24,13,3,25),scored(24,13,3,25),scored(24,13,3,25),scored(16,13,11,25),scored(16,13,11,25)];
  const [point]=estimates(rows,rows,true);
  const values=rows.map(adjusted),mean=values.reduce((a,b)=>a+b,0)/values.length;
  near(point.payout,(values.reduce((a,b)=>a+b,0)+2*mean)/(values.length+2));
  near(point.actMean,mean);
});

test('local samples never span more than 30 RR and sparse points leave gaps',()=>{
  const rows=[row(10,100),row(20,110),row(30,120),row(40,131),row(50,200)];
  const gains=estimates(rows,rows,true);
  const at100=gains.find(point=>point.position===100);
  assert.equal(at100.n,3);
  assert.equal(at100.max-at100.min,20);
  assert.equal(gains.find(point=>point.position===200).payout,null);
  assert.deepEqual(Array.from(segments(gains),part=>Array.from(part,point=>point.position)),[[100,110,120,131]]);
  const distant=[{position:100,payout:10},{position:140,payout:12}];
  assert.deepEqual(Array.from(segments(distant),part=>Array.from(part,point=>point.position)),[[100],[140]]);
});

test('where 30 RR holds fewer than 3 games the window widens to 60 RR and lines reach that far',()=>{
  // A fast climber: wins start about 25 RR apart, so 30 RR never holds three.
  const rows=[row(30,100),row(29,125),row(28,150),row(27,175),row(26,200)];
  const gains=estimates(rows,rows,true);
  assert.ok(gains.every(point=>point.payout!=null));
  assert.ok(gains.every(point=>point.span===60&&point.max-point.min<=60));
  assert.deepEqual(Array.from(gains,point=>point.n),[3,3,3,3,3]);
  assert.deepEqual(Array.from(segments(gains),part=>part.length),[5]);
  // Dense spots keep the 30 RR window and its sample.
  const dense=[row(10,100),row(20,110),row(30,120),row(40,300),row(50,325),row(60,350)];
  const mixed=estimates(dense,dense,true);
  assert.deepEqual(Array.from(mixed,point=>point.span),[30,30,30,60,60,60]);
  // Still a gap beyond 60 RR, and lines do not bridge it.
  assert.deepEqual(Array.from(segments(mixed),part=>Array.from(part,point=>point.position)),[[100,110,120],[300,325,350]]);
  const lone=estimates([row(10,100),row(20,110),row(30,500)],[row(10,100),row(20,110),row(30,500)],true);
  assert.ok(lone.every(point=>point.payout==null));
});

test('zoomed estimates keep their full-rank neighbors but plot at displayed RR',()=>{
  const all=[row(12,2110,true,10),row(18,2120,true,20),row(24,2130,true,30),row(30,2140,true,40)];
  const [point]=estimates([all[1]],all,true);
  assert.equal(point.position,2120);
  assert.equal(point.axisPosition,20);
  assert.equal(point.n,4);
});

test('chart excludes five-stacks and does not add refunds to match payouts',()=>{
  const match=(myRR,partySize,myRefundedRR=0)=>({myRR,partySize,myRefundedRR,myPreRR:2200,myTierId:24,won:myRR>0});
  const rows=rrMovementRows([match(17,1,8),match(-19,5,0),match(-20,1,0)]);
  assert.deepEqual(Array.from(rows,row=>row.net),[17,-20]);
});

test('the axis keeps a little room around the starting ranks played',()=>{
  const wide=axis([2121,2170].map(myPreRR=>({m:{myPreRR}})));
  assert.deepEqual([...wide.positions,wide.min,wide.max],[2121,2170,2096,2195]);
  assert.equal(axis([{m:{myPreRR:10}}]).min,0);
});

test('rank icons sit on their own 100 RR, whatever was played there',async()=>{
  const {rrPayoutRankBands}=await load('/src/app/pages/RR.jsx');
  assert.deepEqual(rrPayoutRankBands([26,24,23,24,25,27]),[
    {tier:23,start:2000,end:2100},{tier:24,start:2100,end:2200},{tier:25,start:2200,end:2300},
    {tier:26,start:2300,end:2400},{tier:27,start:2400,end:Infinity}]);
});

test('full chart labels Immortal RR over the plot',async()=>{
  const matches=[120,180,220,280,350,420,460].map(rr=>({
    myPreRR:2100+rr,myPreTierId:rr<200?25:26,myTierId:26,
    myRR:18,partySize:1,won:true,
  }));
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRMovementChart',{matches});
  const labels=[...svg.matchAll(/<text[^>]*class="tick-label"[^>]*>([^<]*)<\/text>/g)].map(match=>match[1]);
  assert.deepEqual(labels,['100 RR','150 RR','200 RR','250 RR','300 RR','350 RR','400 RR','450 RR']);
});

test('a payout at the top tick gets headroom without changing the existing tick spacing',async()=>{
  const matches=[12,18,26].map((myRR,i)=>({
    myPreRR:2120+i*40,myPreTierId:24,myTierId:24,myRR,partySize:1,won:true,
  }));
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRMovementChart',{matches});
  assert.match(svg,/>26 RR<.*>28 RR</);
  const ys=[...svg.matchAll(/class="match-dot win"[^>]*translate\([^,]+, ([\d.]+)px\)/g)].map(m=>Number(m[1]));
  assert.equal(ys.length,3);
  assert.ok(Math.min(...ys)>=28+10);
});

test('the header counts all games and averages wins, without rank buttons',async()=>{
  const matches=[[24,30],[24,60],[24,80],[25,150]].map(([tier,rr])=>({
    myPreRR:2100+rr,myPreTierId:tier,myTierId:tier,myRR:18,partySize:1,won:true,
  }));
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRMovementChart',{matches});
  assert.match(svg,/>4 games</);
  assert.match(svg,/role="checkbox"[^>]*>.*?Win \+18\.0/);
  // The wheel and the strip zoom; the rank buttons went on 28 Dec 2026 (on request).
  assert.doesNotMatch(svg,/aria-pressed|Starting rank"/);
});

const {rrPayoutEvenPoint}=runInNewContext(html.slice(start,end)+'\n({rrPayoutEvenPoint})',{avgLabelShort:()=>''});
const evenPoint=rows=>JSON.parse(JSON.stringify(rrPayoutEvenPoint(rows)));
const fixture=JSON.parse(readFileSync(new URL('./fixtures/rr-even-point-player.json',import.meta.url),'utf8'));
const fixtureRows=fixture.games.map(([pre,net,tier])=>({net,penalty:0,m:{myPreRR:pre,myPreTierId:tier,won:net>0?true:net<0?false:null}}));
const apart=JSON.parse(readFileSync(new URL('./fixtures/rr-even-point-apart.json',import.meta.url),'utf8'));
const apartRows=apart.games.map(([pre,net,tier,myR,opR,penalty,minutes])=>({net,penalty,m:{myPreRR:pre,myPreTierId:tier,myR,opR,won:net>0,startedAtMs:minutes*60000}}));
// Games in play order, alternating win/loss: [games, RR between win and loss payout, first starting RR] per part.
// Payouts wobble by `noise` RR in a fixed pattern.
const play=(parts,{penalty=0,noise=1}={})=>{
  const rows=[];
  for(const [games,gap,from] of parts)for(let k=0;k<games;k++){
    const i=rows.length,won=!(i%2),wobble=noise*[.9,-.4,-1.1,.6,.2,-.8,1,-.4][(i*5+(i>>3))%8];
    rows.push({net:won?18+gap/2+wobble:-(18-gap/2+wobble),penalty,m:{myPreRR:from+k*2,won,startedAtMs:i*3600000}});
  }
  return rows;
};

test('even point: a real act where wins and losses paid the same for a stretch of games',()=>{
  const even=evenPoint(fixtureRows);
  // The stretch: 34 games from 588 to 774 RR, wins +18.9 and losses −18.7 on average; the line sits at its middle.
  assert.equal(even.games,34);
  assert.equal(even.position-2100,670);
  assert.deepEqual([even.minRR-2100,even.maxRR-2100],[588,774]);
  assert.ok(Math.abs(even.winPayout-even.lossPayout)<=1.5);
});

test('even point: none where wins and losses close in but stay apart, as the old line fit claimed',()=>{
  // The line fit of before 22 Nov 2026 drew "Even at 380 RR" for this player.
  assert.equal(evenPoint(apartRows),null);
});

test('even point: need a sustained stretch, not a crossing or a few even games',()=>{
  assert.ok(evenPoint(play([[40,0,2300]])));
  assert.equal(evenPoint(play([[40,5,2300]])),null,'5 RR apart throughout');
  assert.equal(evenPoint(play([[19,0,2300]])),null,'19 games is too short a stretch');
  assert.equal(evenPoint(play([[24,8,2300],[24,-8,2350]])),null,'the payouts cross but never stay even');
  assert.equal(evenPoint(play([[24,8,2300],[10,0,2350],[24,8,2370]])),null,'10 even games between uneven ones');
  // Order is play order, not rank order.
  assert.equal(evenPoint([...play([[40,0,2300]])].reverse()).games,40);
});

test('even point: of several even stretches, the one with the most games',()=>{
  const first=evenPoint(play([[44,0,2300],[30,9,2400],[30,0,2500]]));
  const last=evenPoint(play([[30,0,2300],[30,9,2400],[44,0,2500]]));
  assert.ok(first.games>=36&&first.position<2400,JSON.stringify(first));
  assert.ok(last.games>=36&&last.position>2500,JSON.stringify(last));
});

test('even point: no line at a rank that was also played while payouts were apart',()=>{
  // The second even stretch goes back over the ranks where wins paid 9 RR more.
  // It is the longer one, but gets no line, so the first is drawn.
  const even=evenPoint(play([[34,0,2210],[60,9,2330],[40,0,2355]]));
  assert.ok(even.position<2300,JSON.stringify(even));
});

test('even point: one odd payout does not break a stretch, and wild payouts give no line',()=>{
  const odd=play([[40,0,2300]]);
  odd[20]={...odd[20],net:45};
  assert.ok(evenPoint(odd));
  assert.equal(evenPoint(play([[24,0,2300]],{noise:14})),null);
});

test('even point leave party-penalized games out and even out performance bonuses',()=>{
  const clean=play([[40,0,2300]]);
  assert.equal(evenPoint(play([[40,0,2300]],{penalty:.25})),null);
  const mixed=evenPoint([...clean,{net:2,penalty:.5,m:{myPreRR:2310,won:true,startedAtMs:5}}]);
  assert.equal(mixed.position,evenPoint(clean).position);
  // Wins paying 17, or 23 with a 6 RR bonus, average 18.5 against losses of 18.5.
  const bonus=play([[48,0,300]],{noise:0}).map((r,i)=>r.m.won?{net:i%8===0?23:17,penalty:0,m:{...r.m,myPreTierId:6,myRRDetails:{bonus:i%8===0?6:0}}}:{...r,net:-18.5,m:{...r.m,myPreTierId:6}});
  const even=evenPoint(bonus);
  assert.equal(even.games,48);
  assert.equal(even.winPayout.toFixed(1),'18.5');
  assert.equal(even.bonus,true);
});

test('chart draws the even line with its explanation, and none without an even stretch',async()=>{
  const matches=fixture.games.map(([pre,net,tier])=>({myPreRR:pre,myPreTierId:tier,myTierId:tier,myRR:net,partySize:1,won:net>0?true:net<0?false:null}));
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRMovementChart',{matches});
  assert.match(svg,/class="even-line"/);
  // Tooltips and the footnote say the line is at a typical 4-round margin; the dots stay actual payouts.
  assert.match(svg,/aria-label="Estimated RR \/ (win|loss) at a 4-round margin: /);
  assert.match(svg,/Faint dots are your actual payouts\. At the even point, a win gains as much as a loss costs\./);
  assert.match(svg,/>Even at 670 RR</);
  // The explanation is the even line's accessible label; no paragraph above the chart (removed on request).
  assert.match(svg,/aria-label="Wins and losses paid about the same over 34 games in a row \(20 wins at \+18\.9 RR, 14 losses at −18\.7 RR, evened out to a 4-round margin\), starting between [^"]*588 RR and [^"]*774 RR\. The line is at the middle of the stretch, [^"]*670 RR\./);
  assert.doesNotMatch(svg,/data-even-point/);
  const apartMatches=apartRows.map(row=>({...row.m,myTierId:row.m.myPreTierId,myRR:row.net,partySize:1}));
  assert.doesNotMatch(await renderHtml('/src/app/pages/RR.jsx','RRMovementChart',{matches:apartMatches}),/even-line|Estimated even point/);
});

test('chart draws one even line, for the stretch with the most games',async()=>{
  const matches=play([[34,0,2300],[30,9,2400],[44,0,2500]]).map(row=>({...row.m,myPreTierId:25,myTierId:25,myRR:row.net,partySize:1}));
  const svg=await renderHtml('/src/app/pages/RR.jsx','RRMovementChart',{matches});
  assert.equal([...svg.matchAll(/class="even-line"/g)].length,1);
  assert.match(svg,/same over (3[6-9]|4\d) games in a row/);
});
