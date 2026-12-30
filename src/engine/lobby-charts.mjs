// The numbers behind the two charts of exact lobby ranks on the Lobby Rank page
// (28 Dec 2026, on request, after the ones in Ascend). Both use only matches
// that have exact ranks from Vesper, on the scale of rankPoints: 100 RR per
// rank, open-ended from Immortal 1.
import {rankPoints} from './exact-ranks.mjs';

export const LOBBY_CHART_MIN=3;
export const ROLLING_GAMES=10;
const IMMORTAL_FLOOR=2400;

// Each point with the average of up to ROLLING_GAMES points ending there.
function withRolling(points){
  let sum=0;
  points.forEach((p,i)=>{
    sum+=p.value-(points[i-ROLLING_GAMES]?.value??0);
    p.rolling=sum/Math.min(i+1,ROLLING_GAMES);
  });
  return points;
}
const sidePoint=(match,side)=>({match,rank:match.exact[side],value:rankPoints(match.exact[side])});
// Matches with an exact average for `side` ('lobby', 'team' or 'enemy'), oldest
// first, each with the average of the last matches.
export function lobbyTimeline(matches,side='lobby'){
  return withRolling(matches.filter(m=>m.exact?.[side]&&Number.isFinite(m.startedAtMs))
    .sort((a,b)=>a.startedAtMs-b.startedAtMs).map(match=>sidePoint(match,side)));
}
// The matches with exact averages of both teams: your team's point as above, with
// the enemy team's as `enemy`. `order` 'rank' sorts them by the player's own rank
// and RR going into the match, lowest first; matches without it are left out.
export function lobbyTeamTimeline(matches,order='date'){
  const list=matches.filter(m=>m.exact?.team&&m.exact.enemy&&Number.isFinite(m.startedAtMs)&&(order==='date'||Number.isFinite(m.myPreRR)))
    .sort((a,b)=>(order==='rank'?a.myPreRR-b.myPreRR:0)||a.startedAtMs-b.startedAtMs);
  const enemies=withRolling(list.map(m=>sidePoint(m,'enemy')));
  return withRolling(list.map(m=>sidePoint(m,'team'))).map((point,i)=>({...point,enemy:enemies[i]}));
}

// Rank bands between min and max, each 100 RR wide up to Immortal 3 as in
// exactAverage. Radiant has no fixed border, so it is put where it separates the
// Radiant averages shown from the others best.
const IMMORTAL_3=2600,RADIANT=27;
export function lobbyRankBands(points,min,max){
  const floors=[24,25,26].map(tier=>({tier,value:tier*100}));
  const high=points.filter(p=>p.value>=IMMORTAL_3);
  if(high.some(p=>p.rank.tier===RADIANT)){
    const values=[...new Set(high.map(p=>p.value))].sort((a,b)=>a-b);
    let best=null;
    for(const at of [IMMORTAL_3,...values.slice(1).map((value,i)=>(values[i]+value)/2)]){
      const wrong=high.filter(p=>(p.rank.tier===RADIANT)!==(p.value>=at)).length;
      if(!best||wrong<best.wrong)best={wrong,at};
    }
    floors.push({tier:RADIANT,value:best.at});
  }
  const starts=[];
  for(let value=Math.floor(min/100)*100;value<Math.min(max,IMMORTAL_FLOOR);value+=100)starts.push({tier:value/100,value});
  starts.push(...floors);
  return starts.map(({tier,value},i)=>({tier,start:Math.max(min,value),end:Math.min(max,starts[i+1]?.value??max)}))
    .filter(band=>band.end>band.start);
}

// In the selector's order. ACS is first and selected (30 Dec 2026, on request).
export const LOBBY_METRICS=[
  {key:'acs',label:'ACS',of:s=>s.acs,text:v=>String(Math.round(v))},
  {key:'kd',label:'K/D',of:s=>s.deaths>0?s.kills/s.deaths:s.kills,text:v=>v.toFixed(2),
    // Over several matches all kills by all deaths, as in the tables.
    mean:list=>{const sum=key=>list.reduce((n,p)=>n+p.match.myStats[key],0);return sum('kills')/(sum('deaths')||1);}},
  {key:'ps',label:'PS',of:s=>s.performanceScore,text:v=>String(Math.round(v))},
  {key:'adr',label:'ADR',of:s=>s.adr,text:v=>String(Math.round(v))},
  {key:'kast',label:'KAST%',of:s=>s.kast,text:v=>Math.round(v)+'%'},
  {key:'hs',label:'HS%',of:s=>s.hsPct,text:v=>Math.round(v)+'%'},
  {key:'dd',label:'DDΔ',of:s=>s.ddDelta,text:v=>(v>0?'+':v<0?'−':'')+Math.abs(Math.round(v))},
];
export function metricMean(metric,points){
  if(!points.length)return null;
  return metric.mean?metric.mean(points):points.reduce((sum,p)=>sum+p.y,0)/points.length;
}
export function lobbyPerformance(matches,metric){
  return matches.filter(m=>m.exact?.lobby&&m.myStats&&Number.isFinite(metric.of(m.myStats)))
    .map(match=>({match,rank:match.exact.lobby,value:rankPoints(match.exact.lobby),y:metric.of(match.myStats)}))
    .sort((a,b)=>a.value-b.value||(a.match.startedAtMs||0)-(b.match.startedAtMs||0));
}

// A smooth average of y along the lobby's rank: every match counts by how close
// its lobby is (a normal curve). Left out at sparse ends.
const TREND_STEPS=60,TREND_WEIGHT=3.5;
export function lobbyTrend(points){
  if(points.length<LOBBY_CHART_MIN)return [];
  const from=points[0].value,to=points.at(-1).value,width=Math.max(28,Math.min(40,(to-from)*.095));
  const needed=points.length>=10?TREND_WEIGHT:0;
  const curve=[];
  for(let i=0;i<=TREND_STEPS;i++){
    const value=from+(to-from)*i/TREND_STEPS;
    let weight=0,sum=0;
    for(const p of points){const w=Math.exp(-.5*((p.value-value)/width)**2);weight+=w;sum+=w*p.y;}
    if(weight>=needed)curve.push({value,y:sum/weight});
    if(to===from)break;
  }
  return curve;
}

// A smooth line through [x,y] points that never overshoots them (monotone cubic).
export function smoothPath(points){
  if(!points.length)return '';
  const n=points.length,at=p=>`${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  if(n<3)return points.map((p,i)=>(i?'L':'M')+at(p)).join(' ');
  const slope=points.slice(1).map((p,i)=>(p[1]-points[i][1])/((p[0]-points[i][0])||1));
  const tangent=points.map((_,i)=>{
    if(!i)return slope[0];
    if(i===n-1)return slope[n-2];
    const a=slope[i-1],b=slope[i];
    return a*b<=0?0:2*a*b/(a+b);
  });
  let path='M'+at(points[0]);
  for(let i=1;i<n;i++){
    const [px,py]=points[i-1],[x,y]=points[i],third=(x-px)/3;
    path+=` C${at([px+third,py+tangent[i-1]*third])} ${at([x-third,y-tangent[i]*third])} ${at([x,y])}`;
  }
  return path;
}

// The part of `count` matches a timeline shows, [from,to], after dragging its
// start, its end or all of it by `by` matches; never fewer than `least`.
export function zoomWindow([from,to],part,by,count,least){
  if(part==='from')return [Math.max(0,Math.min(to-least,from+by)),to];
  if(part==='to')return [from,Math.min(count,Math.max(from+least,to+by))];
  const move=Math.max(-from,Math.min(count-to,by));
  return [from+move,to+move];
}

// The view after zooming by `factor` (below 1 is closer) around the place `at`,
// which stays where it is as long as the ends allow it.
export function zoomAround([from,to],at,factor,total,least){
  const span=Math.max(Math.min(least,total),Math.min(total,(to-from)*factor));
  const start=Math.max(0,Math.min(total-span,at-(at-from)/(to-from)*span));
  return [start,start+span];
}

// A line of [x,y] points redrawn with exactly `count` points, so that two of
// them can blend into each other.
export function resample(points,count){
  if(points.length<2)return points;
  const from=points[0][0],to=points.at(-1)[0],line=[];
  for(let i=0,k=0;i<count;i++){
    const x=from+(to-from)*i/(count-1);
    while(k<points.length-2&&points[k+1][0]<x)k++;
    const [ax,ay]=points[k],[bx,by]=points[k+1];
    line.push([x,bx===ax?ay:ay+(by-ay)*Math.max(0,Math.min(1,(x-ax)/(bx-ax)))]);
  }
  return line;
}

// Round axis steps that cover the values.
export function lobbyAxis(values,count=5){
  const low=Math.min(...values),high=Math.max(...values),raw=(high-low||Math.abs(high)||1)/count;
  const power=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].find(k=>k*power>=raw)*power;
  const min=Math.floor(low/step)*step,max=Math.max(min+step,Math.ceil(high/step)*step),ticks=[];
  for(let i=0;min+i*step<=max+step/1e3;i++)ticks.push(+(min+i*step).toFixed(6));
  return{min,max,ticks};
}
