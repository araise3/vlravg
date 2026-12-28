import {Fragment,memo,useRef,useState} from 'react';
import {
  avgLabel,avgLabelShort,rColor,buildRRScoreRows,computeRRStats,rrDuoInfo,rrMovementRows,rrMovementXAxis,
  RR_MARGIN_REFERENCE,rrPayoutEstimates,rrPayoutEvenPoint,rrPayoutSegments,rrPositionFromElo,rrRankRows,rrReportedStats,rrAdjustmentStats,rrDodgesInRange,rrSessionRows,RR_SESSION_BREAK_MS,rrScopedMatches,rrSigned,
  scoreMarginDistribution,setRRMovementZoomTier,setRRRange,winRateLabel,winRateTone,
} from '@/engine/core.mjs';
import {RANK_ICONS} from '@/engine/rank-icons.mjs';
import {useElementWidth,useEngine,useIsMobile} from '@/app/hooks.js';
import {ChartFrame,ChartTooltip,EmptyState,Hint,PageHeading,PlacementToggle,RankIcon,SortableTable,TableSection,toneClass} from '@/app/shared.jsx';
import {ChartCard,LineToggles,ResultDot,Segments,Tip,movedTo,resultOf,useJustChanged,useSvgId} from '@/app/ChartCard.jsx';
import {lobbyAxis,smoothPath} from '@/engine/lobby-charts.mjs';
import {useWheelZoom,ZOOM_FROM,ZoomStrip} from '@/app/ZoomStrip.jsx';
import {cn} from '@/lib/utils';
import {Card,CardAction,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Progress} from '@/components/ui/progress';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';

const plural=(n,one,many)=>`${n} ${n===1?one:many}`;
const toneOf=tone=>tone==='rank-positive'?'text-positive':tone==='rank-negative'?'text-negative':'';

/* ── RR trend ─────────────────────────────────────────────── */
// Rank bands from the recorded tiers. Below Immortal every division spans 100
// RR. Immortal+ RR is one continuous leaderboard number, so the Immortal 2/3 and
// Radiant floors sit between the highest game recorded below that tier and the
// lowest game recorded at or above it (a visual guide; tooltips use each
// match's own recorded tier). A tier never recorded gets no band.
export function rrTrendRankBands(points,min,max){
  const high=points.filter(p=>p.value>=2100&&p.match.myPostTierId>=24&&p.match.myPostTierId<=27);
  const baseTier=high.length?Math.min(...high.map(p=>p.match.myPostTierId)):24;
  const floors=[];
  for(let tier=baseTier+1;tier<=27;tier++){
    if(!high.some(p=>p.match.myPostTierId===tier))continue;
    const above=high.filter(p=>p.match.myPostTierId>=tier).map(p=>p.value);
    const lowest=Math.min(...above);
    const below=high.filter(p=>p.match.myPostTierId<tier&&p.value<lowest).map(p=>p.value);
    const floor=below.length?(Math.max(...below)+lowest)/2:lowest;
    if(floor>(floors.at(-1)?.value??2100))floors.push({tier,value:floor});
  }
  const tierAt=value=>{
    if(value<2100)return rrPositionFromElo(value).tier;
    return floors.reduce((tier,floor)=>value>=floor.value?floor.tier:tier,baseTier);
  };
  const edges=new Set([min,max]);
  for(let value=Math.ceil(min/100)*100;value<max&&value<=2100;value+=100)edges.add(value);
  floors.forEach(floor=>{if(floor.value>min&&floor.value<max)edges.add(floor.value);});
  const sorted=[...edges].sort((a,b)=>a-b),bands=[];
  for(let i=0;i<sorted.length-1;i++){
    const start=sorted[i],end=sorted[i+1],tier=tierAt((start+end)/2),previous=bands.at(-1);
    if(previous?.tier===tier)previous.end=end;
    else bands.push({start,end,tier});
  }
  return bands;
}

// Stretches of matches with no saved RR between two that have it (25 Dec 2026,
// on request): HenrikDev never stored those payouts, so the line would jump as
// if one game did it. `after` indexes the point before the stretch. The RR moved
// across it is known only when the next match reports its starting rank.
// Placements carry a payout of 0 and no rank, so they never count.
export function rrTrendGaps(matches,ordered){
  const missing=matches.filter(m=>!Number.isFinite(m.myRR)&&Number.isFinite(m.startedAtMs)&&!(m.myTierId<3&&m.myRankKnown!==false))
    .sort((a,b)=>a.startedAtMs-b.startedAtMs);
  const gaps=[];
  for(let i=0,k=0;i<ordered.length-1&&k<missing.length;i++){
    const from=ordered[i].startedAtMs,to=ordered[i+1].startedAtMs;
    if(!Number.isFinite(from)||!Number.isFinite(to))continue;
    while(k<missing.length&&missing[k].startedAtMs<=from)k++;
    const first=k;
    while(k<missing.length&&missing[k].startedAtMs<to)k++;
    if(k===first)continue;
    const next=ordered[i+1],reported=next.myRRDetails?.beforeTier>=3&&next.myRRDetails.beforeRR!=null&&Number.isFinite(next.myPreRR);
    gaps.push({after:i,count:k-first,first:missing[first],last:missing[k-1],
      start:reported?next.myPreRR:null,change:reported?next.myPreRR-ordered[i].myPostRR:null});
  }
  return gaps;
}

// Each point's place on the match axis. A gap takes one slot per missing match,
// at most a fifth of the points shown, so a long one can't squeeze the line.
export function rrTrendSlots(count,gaps){
  const most=Math.max(4,Math.ceil(count/5)),sizes=new Map(gaps.map(gap=>[gap.after,Math.min(gap.count,most)]));
  const slots=[];
  for(let i=0,at=0;i<count;i++){slots.push(at);at+=1+(sizes.get(i)||0);}
  return slots;
}

// Evenly spaced matches for the date axis, one label per day at most. With
// gaps, `slots` gives each point's place, and labels that would crowd are left out.
export function rrTrendDateTicks(points,plotWidth,minGap,dateLabel,slots=points.map((_,i)=>i)){
  if(points.length<2)return[{i:0,label:dateLabel(points[0].match),anchor:'middle'}];
  const count=Math.max(2,Math.min(points.length,Math.floor(plotWidth/minGap)+1));
  const end=points.length-1,total=slots[end],gapped=total>end;
  const near=(a,b)=>gapped&&(slots[b]-slots[a])*plotWidth/total<minGap*.75;
  const ticks=[];
  for(let k=0,i=0;k<count;k++){
    const target=k*total/(count-1);
    while(i<end&&Math.abs(slots[i+1]-target)<=Math.abs(slots[i]-target))i++;
    const label=dateLabel(points[i].match);
    if(ticks.at(-1)?.label===label)continue;
    if(ticks.length&&near(ticks.at(-1).i,i)){
      if(i!==end||ticks.length===1)continue;
      ticks.pop();
    }
    ticks.push({i,label});
  }
  return ticks.map((tick,k)=>({...tick,anchor:k===0?'start':tick.i===points.length-1?'end':'middle'}));
}

// One dot per match while they stay apart; dense ranges show the line alone.
function showDotsFor(spacing){return spacing>=8;}

// The end label (right-aligned to the last point) takes the nearest spot whose
// box the line and its dots stay clear of: above, left of, then below the end
// point, then further up or down in 4px steps. The old check tested the bare
// line only and fell back to "above" when that was blocked, so a label could
// sit on a nearby peak's dots (22 Nov 2026, on request). `ys` are the points'
// plotted y values; `x(i)` places point i, left to right. Text boxes run from 13px above the
// baseline to 4px below it; the line, the dots and the label's halo add `pad`.
export function placeEndLabel({ys,x,left,top,bottom,textWidth,dotRadius=0}){
  const last=ys.length-1,ex=x(last),ey=ys[last];
  const clampY=value=>Math.max(top+2,Math.min(bottom-4,value));
  if(last<1)return{x:ex,y:clampY(ey-12)};
  const xs=ys.map((_,i)=>x(i)),pad=Math.max(3,dotRadius+3);
  const lineYAt=px=>{
    if(px<=x(0))return ys[0];
    if(px>=ex)return ey;
    const i=xs.findIndex(value=>value>px)-1;
    return ys[i]+(ys[i+1]-ys[i])*(px-xs[i])/(xs[i+1]-xs[i]);
  };
  const hits=spot=>{
    const boxTop=spot.y-13-pad,boxBottom=spot.y+4+pad;
    let count=0;
    for(let px=Math.max(left,spot.x-textWidth-pad);px<=spot.x+pad;px+=2){const ly=lineYAt(px);if(ly>=boxTop&&ly<=boxBottom)count++;}
    return count;
  };
  // Further spots go by how far the box's middle (4.5px above the baseline)
  // moves from the end point, so the label stays as close as it can.
  const further=[];
  for(let d=4;ey-12-d>=top+2||ey+20+d<=bottom-4;d+=4){
    if(ey-12-d>=top+2)further.push({x:ex,y:ey-12-d});
    if(ey+20+d<=bottom-4)further.push({x:ex,y:ey+20+d});
  }
  further.sort((a,b)=>Math.abs(a.y-4.5-ey)-Math.abs(b.y-4.5-ey));
  const placed=[{x:ex,y:ey-12},{x:ex-10,y:ey+4},{x:ex,y:ey+20},...further].map(spot=>({...spot,y:clampY(spot.y)}));
  let best=null,bestHits=Infinity;
  for(const spot of placed){
    const count=hits(spot);
    if(count===0)return spot;
    if(count<bestHits){best=spot;bestHits=count;}
  }
  return best;
}

export function RRTrendChart({matches,range}){
  const [ref,measured]=useElementWidth();
  // The hovered or focused point's index, or {gap} for a stretch without RR.
  const [active,setActive]=useState(null);
  // Which way the pointer last moved over the chart; the tooltip sits behind it.
  const [heading,setHeading]=useState(null);
  const lastPointerX=useRef(null);
  // The part shown after dragging the strip below: [from,to] in slots,
  // null for all. It ends when the range menu or a new match changes the points.
  const [zoomed,setZoom]=useState(null);
  const [svgRef,wheelZoom]=useWheelZoom();
  const morph=useJustChanged(range);
  const fillId=useSvgId();
  const compact=useIsMobile();
  const showDuos=range!=='all';
  const scoped=rrScopedMatches(matches,range);
  const ordered=scoped.filter(m=>Number.isFinite(m.myRR)&&Number.isFinite(m.myPostRR)).sort((a,b)=>(a.startedAtMs||0)-(b.startedAtMs||0));
  if(!ordered.length)return <div ref={ref} className="py-10 text-center text-sm text-muted-foreground">No recorded rank and RR changes for matches in this act.</div>;
  const gaps=rrTrendGaps(scoped,ordered),gapAfter=new Map(gaps.map(gap=>[gap.after,gap]));
  const duoInfos=ordered.map(m=>showDuos?rrDuoInfo(m):null);
  const duoRuns=[],duoRunAt=[];
  for(let i=0;i<ordered.length;){
    const info=duoInfos[i];
    if(!info){i++;continue;}
    let end=i,net=ordered[i].myRR;
    while(end+1<ordered.length&&!gapAfter.has(end)&&duoInfos[end+1]?.key===info.key){end++;net+=ordered[end].myRR;}
    if(end>i){
      const run={start:i,end,count:end-i+1,net,name:info.name};
      duoRuns.push(run);
      for(let j=i;j<=end;j++)duoRunAt[j]=run;
    }
    i=end+1;
  }
  const duoCount=duoInfos.filter(Boolean).length;
  const duoNet=ordered.reduce((sum,m,i)=>sum+(duoInfos[i]?m.myRR:0),0);
  const running=ordered.reduce((sum,m)=>sum+m.myRR,0);
  const points=ordered.map(m=>({match:m,value:m.myPostRR}));
  const values=points.map(p=>p.value);
  const high=Math.max(...values);
  // The axis spans the ranks played, padded to the nearest 50 RR.
  const drawn=[...values,...gaps.filter(gap=>gap.start!=null).map(gap=>gap.start)];
  const min=Math.max(0,Math.floor((Math.min(...drawn)-15)/50)*50),max=Math.max(min+50,Math.ceil((Math.max(...drawn)+15)/50)*50);
  // Rank and RR on the left, dates below, like the average lobby rank (28 Dec
  // 2026, on request). Every grid line names its rank, so the rank column, the
  // RR scale on the right and the dashed rank thresholds are gone.
  const zoomable=points.length>=ZOOM_FROM;
  const height=(compact?225:250)+(zoomable?18:0),top=22,bottom=height-(zoomable?42:24);
  const y=value=>bottom-(value-min)/(max-min)*(bottom-top);
  const rrStep=[25,50,100,200,500,1000].find(step=>(max-min)/step<=(compact?6:7.5))??2000,rrTicks=[];
  // Counted from Immortal's 0 RR, so big steps read 0, 200, 400.
  for(let value=2100+Math.ceil((min-2100)/rrStep)*rrStep;value<=max;value+=rrStep)rrTicks.push(value);
  const left=compact?66:74,right=compact?8:16;
  const width=Math.max(left+right+2,measured||872),plotWidth=width-left-right;
  const slots=rrTrendSlots(points.length,gaps);
  const zoomKey=`${range} ${points.length}`,chosenZoom=zoomable&&zoomed?.key===zoomKey?zoomed.view:null;
  const zoom=chosenZoom??[0,slots.at(-1)];
  const changeZoom=view=>{setActive(null);setZoom(view&&{key:zoomKey,view});};
  wheelZoom.current=zoomable?{view:zoom,setView:changeZoom,total:slots.at(-1),least:10,left,width:plotWidth,svgWidth:width}:null;
  const spacing=points.length>1?plotWidth/(zoom[1]-zoom[0]):plotWidth;
  const x=i=>points.length===1?left+plotWidth/2:left+(slots[i]-zoom[0])*spacing;
  const inView=i=>points.length===1||(slots[i]>=zoom[0]-.01&&slots[i]<=zoom[1]+.01);
  const firstShown=Math.max(0,points.findIndex((_,i)=>inView(i))),shownCount=points.filter((_,i)=>inView(i)).length;
  // Whole marks at the edges while everything shows, cut off when zoomed.
  const clipPad=chosenZoom?0:8;
  const bands=rrTrendRankBands(points,min,max);
  const tickLabel=value=>{
    const rr=value>=2100?value-2100:value%100;
    return avgLabelShort((bands.find(band=>value<band.end)??bands.at(-1)).tier)+(rr||value>=2100?` ${rr}`:'');
  };
  // The solid line breaks at a gap; a dashed one crosses it to the next match's
  // reported start, or to that match itself when no start was reported.
  const runs=[[]],gapLines=[];
  points.forEach((p,i)=>{
    runs.at(-1).push({x:x(i),y:y(p.value)});
    const gap=gapAfter.get(i);
    if(!gap)return;
    const to=gap.start!=null?{x:x(i+1)-spacing,y:y(gap.start)}:{x:x(i+1),y:y(points[i+1].value)};
    gapLines.push({gap,from:runs.at(-1).at(-1),to});
    runs.push(gap.start!=null?[to]:[]);
  });
  const runPath=run=>run.map((p,i)=>`${i?'L':'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const line=runs.map(runPath).join(' ');
  const area=runs.filter(run=>run.length>1).map(run=>`${runPath(run)} L${run.at(-1).x.toFixed(1)},${bottom} L${run[0].x.toFixed(1)},${bottom} Z`).join(' ');
  const vertices=runs.flat();
  const dateLabel=m=>Number.isFinite(m.startedAtMs)?new Date(m.startedAtMs).toLocaleDateString(undefined,{month:'short',day:'numeric'}):'Date unavailable';
  const matchLabel=m=>[m.mapName??m.map,Number.isInteger(m.myR)&&Number.isInteger(m.opR)?`${m.myR}–${m.opR}`:null].filter(Boolean).join(', ');
  const shownSlots=slots.slice(firstShown,firstShown+shownCount).map(slot=>slot-slots[firstShown]);
  const dateTicks=shownCount?rrTrendDateTicks(points.slice(firstShown,firstShown+shownCount),chosenZoom?Math.max(1,shownSlots.at(-1)*spacing):plotWidth,compact?76:120,dateLabel,shownSlots).map(tick=>({...tick,i:tick.i+firstShown})):[];
  const last=points.length-1,end=points[last],endRank=rrPositionFromElo(end.value,end.match.myPostTierId);
  const endText=`${avgLabelShort(endRank.tier)}, ${endRank.rr} RR`;
  const endLabel=placeEndLabel({ys:vertices.map(p=>p.y),x:i=>vertices[i].x,left,top,bottom,textWidth:endText.length*6.6,dotRadius:showDotsFor(spacing)?Math.max(3,Math.min(4,spacing/3)):0});
  // The range's peak gets its own label when it is clearly above the end and
  // far enough left of the end label not to collide with it.
  const peakIndex=values.lastIndexOf(high);
  const peak=inView(peakIndex)&&peakIndex!==last&&high-end.value>=20&&x(last)-x(peakIndex)>(compact?130:160)
    ?{i:peakIndex,rank:rrPositionFromElo(high,points[peakIndex].match.myPostTierId)}:null;
  const showDots=showDotsFor(spacing);
  const gapDates=gap=>[...new Set([dateLabel(gap.first),dateLabel(gap.last)])].join(' to ');
  const gapTip=active?.gap!=null?gapLines[active.gap]:null;
  const tip=points[active]?(()=>{
    const {match,value}=points[active],rank=rrPositionFromElo(value,match.myPostTierId);
    const duo=duoInfos[active],run=duoRunAt[active];
    return{match,rank,duo,run,xx:x(active),yy:y(value)};
  })():null;
  // The tooltip trails the pointer: moving right it sits left of the point,
  // moving left it sits right, so it never covers the matches ahead
  // (24 Nov 2026, on request). Keyboard focus keeps the default (right).
  const pointerMove=event=>{
    const dx=lastPointerX.current==null?0:event.clientX-lastPointerX.current;
    lastPointerX.current=event.clientX;
    if(dx)setHeading(dx>0?'right':'left');
    const bounds=event.currentTarget.getBoundingClientRect();
    const plotX=(event.clientX-bounds.left)*width/bounds.width;
    if(zoomable&&(event.clientY-bounds.top)*height/bounds.height>height-24){setActive(null);return;}
    if(plotX<left-spacing/2||plotX>width-right+spacing/2){setActive(null);return;}
    const gap=gapLines.findIndex(({gap,from,to})=>plotX>from.x+spacing/2&&plotX<to.x+(gap.start!=null?spacing/2:-spacing/2));
    if(gap>=0){setActive(active?.gap===gap?active:{gap});return;}
    let nearest=firstShown;
    points.forEach((_,i)=>{if(inView(i)&&Math.abs(x(i)-plotX)<Math.abs(x(nearest)-plotX))nearest=i;});
    setActive(nearest);
  };
  return (
    <div ref={ref} className="relative" role="region" aria-label="RR trend across matches" tabIndex={0}>
      <svg ref={svgRef} className={cn('chart-svg lobby-chart rr-trend-svg',morph&&'morph')} width={width} height={height} viewBox={`0 0 ${width} ${height}`}
        aria-label={`Rank and RR trend across ${points.length} matches, net ${rrSigned(running,0)} RR${duoCount?`; ${duoCount} duo games net ${rrSigned(duoNet,0)} RR`:''}${gaps.length?`; ${plural(gaps.reduce((sum,gap)=>sum+gap.count,0),'game','games')} without saved RR`:''}`}
        onPointerMove={pointerMove} onPointerDown={pointerMove} onPointerLeave={()=>{setActive(null);lastPointerX.current=null;}} style={{touchAction:'pan-y'}}>
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2dd4bf" stopOpacity=".32"/>
            <stop offset="1" stopColor="#2dd4bf" stopOpacity=".03"/>
          </linearGradient>
          <clipPath id={`${fillId}-plot`}><rect x={left-clipPad} y={0} width={plotWidth+2*clipPad} height={bottom+8}/></clipPath>
        </defs>
        <g aria-hidden="true">
          {[...rrTicks,...(rrTicks[0]===min?[]:[min])].map(value=><line key={value} className="split" x1={left} y1={y(value)} x2={width-right} y2={y(value)}/>)}
          {rrTicks.map(value=><text key={value} x={left-8} y={y(value)+4} textAnchor="end" className="rr-tick">{tickLabel(value)}</text>)}
        </g>
        {dateTicks.map(({i,label,anchor})=><text key={i} x={x(i)} y={bottom+(zoomable?16:18)} textAnchor={anchor} aria-hidden="true">{label}</text>)}
        {duoRuns.map(run=>{
          const inset=Math.min(3,spacing/4);
          const start=Math.max(left,x(run.start)-spacing/2+inset),end=Math.min(width-right,x(run.end)+spacing/2-inset),bandWidth=end-start;
          if(run.count<3||bandWidth<35)return null;
          return <rect key={run.start} className="duo-band" x={start} y={top} width={bandWidth} height={bottom-top} aria-hidden="true"/>;
        })}
        <g clipPath={`url(#${fillId}-plot)`}>
        <g className="reveal">
        {points.length>1&&<path d={area} fill={`url(#${fillId})`} aria-hidden="true"/>}
        {gapLines.map(({gap,from,to})=>{
          // The label sits at the bottom like the duo ones, or at the top when
          // the dashed line runs through there; a narrow gap leaves it to the tooltip.
          const room=to.x-from.x,count=plural(gap.count,'game','games'),full=`${count} without RR`;
          const lines=room>=full.length*5.4+8?[full,gap.change!=null&&`${rrSigned(gap.change,0)} RR`].filter(Boolean)
            :room>=count.length*5.2?['No RR',count]:[];
          const low=Math.max(from.y,to.y)>bottom-40,base=low?top+10+(lines.length-1)*14:bottom-9;
          return (
            <g key={`gap-${gap.after}`} aria-hidden="true">
              <line className="gap-line" x1={from.x} y1={from.y} x2={to.x} y2={to.y}/>
              {lines.map((text,i)=><text key={text} className="duo-band-label gap-label" x={(from.x+to.x)/2} y={base-(lines.length-1-i)*14}>{text}</text>)}
            </g>
          );
        })}
        {points.length>1&&<path className="line" d={line}/>}
        {showDots&&points.map(({match,value},i)=>(
          <circle key={i} className={`result-point ${resultOf(match)}`} cx={x(i)} cy={y(value)} r={Math.max(3,Math.min(4,spacing/3))} aria-hidden="true"/>
        ))}
        </g>
        </g>
        {peak&&!tip&&(
          <g aria-hidden="true">
            <circle className="peak-point" cx={x(peak.i)} cy={y(high)} r={3.5}/>
            <text x={x(peak.i)} y={Math.max(top+2,y(high)-10)} textAnchor="middle" className="peak-label">Peak {avgLabelShort(peak.rank.tier)}, {peak.rank.rr} RR</text>
          </g>
        )}
        {!tip&&inView(last)&&(
          <g aria-hidden="true">
            <text x={points.length===1?x(last):endLabel.x} y={endLabel.y} textAnchor={points.length===1?'middle':'end'} className="ink-strong">{endText}</text>
          </g>
        )}
        {duoRuns.map(run=>{
          const inset=Math.min(3,spacing/4);
          const start=Math.max(left,x(run.start)-spacing/2+inset),end=Math.min(width-right,x(run.end)+spacing/2-inset),bandWidth=end-start;
          if(run.count<3||bandWidth<50)return null;
          const maxName=Math.max(3,Math.floor((bandWidth-10)/5));
          const name=run.name.length>maxName?run.name.slice(0,maxName-1)+'…':run.name;
          return (
            <g key={run.start} aria-hidden="true">
              <text className="duo-band-label" x={(start+end)/2} y={bottom-23}>{name}</text>
              <text className="duo-band-label" x={(start+end)/2} y={bottom-9}>{rrSigned(run.net,0)} RR</text>
            </g>
          );
        })}
        {tip&&(
          <g aria-hidden="true">
            <line className="pointer" x1={tip.xx} y1={top} x2={tip.xx} y2={bottom}/>
            <circle className={`cursor-point ${resultOf(tip.match)}`} cx={tip.xx} cy={tip.yy} r={5}/>
          </g>
        )}
        {zoomable&&<ZoomStrip view={zoom} setView={changeZoom} total={slots.at(-1)} least={10} left={left} width={plotWidth} y={height-18}
          lines={[points.map((p,i)=>[slots[i],(p.value-min)/(max-min)])]}/>}
        {gapLines.map(({gap,from,to},i)=>(
          <g key={`gap-${gap.after}`} tabIndex={0} onFocus={()=>{setHeading(null);setActive({gap:i});}} onBlur={()=>setActive(null)}
            aria-label={`${plural(gap.count,'game','games')} without saved RR, ${gapDates(gap)}${gap.change!=null?`: ${rrSigned(gap.change,0)} RR in total`:''}`}>
            <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="transparent" strokeWidth={8}/>
          </g>
        ))}
        {points.map(({match,value},i)=>{
          const rank=rrPositionFromElo(value,match.myPostTierId),duo=duoInfos[i],run=duoRunAt[i];
          const result=match.won===true?'Win':match.won===false?'Loss':'Draw';
          const label=`Match ${i+1} of ${points.length}, ${dateLabel(match)}, ${matchLabel(match)}, ${result}: ${avgLabel(rank.tier)}, ${rank.rr} RR after ${rrSigned(match.myRR,0)} RR change${duo?`; ${duo.label}${run?`, ${rrSigned(run.net,0)} RR across ${run.count} games`:''}`:''}`;
          return (
            <g key={i} tabIndex={0} aria-label={label} onFocus={()=>{setHeading(null);setActive(i);}} onBlur={()=>setActive(null)}>
              <circle cx={x(i)} cy={y(value)} r={Math.min(11,Math.max(3,spacing/2))} fill="transparent"/>
            </g>
          );
        })}
      </svg>
      {tip&&(
        // Two lines (24 Nov 2026, on request), each with something at both ends
        // like the lobby charts: the rank after and the change, then the match.
        // Duo and match number stay in the point's aria-label.
        <ChartTooltip x={tip.xx} y={Math.max(0,tip.yy-46)} width={width} side={heading==='right'?'left':heading==='left'?'right':undefined} className="tt-compact lobby-tip">
          <div className="lobby-tip-row main"><span><ResultDot match={tip.match}/><span style={{color:rColor(tip.rank.tier)}}>{avgLabel(tip.rank.tier)}, {tip.rank.rr} RR</span></span>
            <span className={toneClass(tip.match.myRR,0)}>{rrSigned(tip.match.myRR,0)} RR</span></div>
          <div className="lobby-tip-row"><span>{matchLabel(tip.match)}</span><span>{dateLabel(tip.match)}</span></div>
        </ChartTooltip>
      )}
      {gapTip&&(
        // On phones it can be centred over the gap, so it sits above the line.
        <ChartTooltip x={(gapTip.from.x+gapTip.to.x)/2} y={Math.max(0,compact?Math.min(gapTip.from.y,gapTip.to.y)-52:(gapTip.from.y+gapTip.to.y)/2-30)} width={width} side={heading==='right'?'left':'right'} className="tt-compact lobby-tip">
          <div className="lobby-tip-row main"><span>{plural(gapTip.gap.count,'game','games')} without saved RR</span>
            {gapTip.gap.change!=null&&<span className={toneClass(gapTip.gap.change,0)}>{rrSigned(gapTip.gap.change,0)} RR</span>}</div>
          <div className="lobby-tip-row"><span>{gapDates(gapTip.gap)}</span></div>
        </ChartTooltip>
      )}
    </div>
  );
}

/* ── RR by session ────────────────────────────────────── */
// Date labels every `step` sessions so neighbouring labels stay `minGap` px apart.
export function rrSessionLabelStep(count,slot,minGap){
  return [1,2,3,4,5,10,20,50].find(step=>slot*step>=minGap)||50;
}

// One bar per play session (rrSessionRows: a new session after a break of more
// than 3 hours), growing up in green for a net gain and down in red for a net
// loss from a zero line. Replaced "RR payout over time" on 21 Nov 2026: payout
// size barely moves within an act, so that chart showed flat lines; how many
// games are won in a sitting is what moves RR (docs/rr-sessions.md).
export function RRSessionChart({matches}){
  const [ref,measured]=useElementWidth();
  const [active,setActive]=useState(null);
  // Which way the pointer last moved over the bars; the tooltip sits behind it.
  const [heading,setHeading]=useState(null);
  const lastPointerX=useRef(null);
  const compact=useIsMobile();
  const rows=rrSessionRows(matches);
  if(!rows.length)return <div ref={ref} className="py-10 text-center text-sm text-muted-foreground">No recorded RR changes in this range.</div>;
  const height=compact?220:260,top=18,bottom=height-28;
  const left=compact?36:44,right=compact?8:14;
  const width=Math.max(left+right+2,measured||872),plotWidth=width-left-right;
  const slot=plotWidth/rows.length,barWidth=Math.min(28,Math.max(2,slot*.66));
  const showValues=slot>=(compact?24:28);
  const nets=rows.map(r=>r.net);
  const lo=Math.min(0,...nets),hi=Math.max(0,...nets);
  const step=[5,10,20,25,50,100,200,250,500].find(s=>(hi-lo)/s<=(compact?4:5))||500;
  // Headroom for the value labels at the bar ends.
  const pad=showValues?(hi-lo||step)*.14:0;
  const yMin=lo<0?Math.floor((lo-pad)/step)*step:0,yMax=Math.max(step,Math.ceil((hi+pad)/step)*step);
  const y=value=>bottom-(value-yMin)/(yMax-yMin)*(bottom-top);
  const yTicks=[];
  for(let value=yMin;value<=yMax;value+=step)yTicks.push(value);
  const cx=i=>left+(i+.5)*slot;
  const dateLabel=t=>new Date(t).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  const timeLabel=t=>new Date(t).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
  const labelStep=rrSessionLabelStep(rows.length,slot,compact?52:64);
  const kind=net=>net>0?'win':net<0?'loss':'draw';
  const record=r=>`${r.wins}–${r.losses}${r.draws?`–${r.draws}`:''}`;
  const rankAfter=r=>r.postRR==null?null:rrPositionFromElo(r.postRR,r.postTierId);
  const describe=r=>{
    const rank=rankAfter(r);
    return `Session ${r.i+1} of ${rows.length}, ${dateLabel(r.startMs)} ${timeLabel(r.startMs)}–${timeLabel(r.endMs)}: ${rrSigned(r.net,0)} RR over ${plural(r.games,'game','games')}, ${plural(r.wins,'win','wins')}, ${plural(r.losses,'loss','losses')}${r.draws?`, ${plural(r.draws,'draw','draws')}`:''}${rank?`; ${rank.label} after`:''}`;
  };
  const total=nets.reduce((a,b)=>a+b,0),average=total/rows.length;
  const best=rows.reduce((a,b)=>b.net>a.net?b:a),worst=rows.reduce((a,b)=>b.net<a.net?b:a);
  const winning=rows.filter(r=>r.net>0).length;
  // The tooltip trails the pointer like the RR trend's (24 Nov 2026): moving
  // right it sits left of the bar, moving left on the right.
  const pointerMove=event=>{
    const dx=lastPointerX.current==null?0:event.clientX-lastPointerX.current;
    lastPointerX.current=event.clientX;
    if(dx)setHeading(dx>0?'right':'left');
    const bounds=event.currentTarget.getBoundingClientRect();
    const plotX=(event.clientX-bounds.left)*width/bounds.width;
    if(plotX<left||plotX>width-right){setActive(null);return;}
    setActive(Math.max(0,Math.min(rows.length-1,Math.floor((plotX-left)/slot))));
  };
  const tip=active!=null&&rows[active]?rows[active]:null;
  const tipRank=tip&&rankAfter(tip);
  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground max-sm:text-xs" aria-label="Session summary">
        {[
          ['Sessions',String(rows.length),''],
          ['Avg per session',rrSigned(average,1),toneClass(average,0)],
          ['Net gain in',`${winning} of ${rows.length}`,''],
          ['Best',`${rrSigned(best.net,0)} (${dateLabel(best.startMs)})`,toneClass(best.net,0)],
          ['Worst',`${rrSigned(worst.net,0)} (${dateLabel(worst.startMs)})`,toneClass(worst.net,0)],
        ].map(([label,value,tone])=>(
          <div key={label} className="flex gap-1.5"><dt>{label}</dt><dd className={cn('font-medium text-foreground tabular-nums',tone)}>{value}</dd></div>
        ))}
      </dl>
      <ChartFrame>
        <div ref={ref} className="relative" role="region" aria-label="Net RR by session" tabIndex={0}>
          <svg className={cn('chart-svg rr-session-svg',tip&&'has-active')} width={width} height={height} viewBox={`0 0 ${width} ${height}`}
            aria-label={`Net RR for ${plural(rows.length,'play session','play sessions')}: ${winning} with a net gain, average ${rrSigned(average,1)} RR per session`}
            onPointerMove={pointerMove} onPointerDown={pointerMove} onPointerLeave={()=>{setActive(null);lastPointerX.current=null;}} style={{touchAction:'pan-y'}}>
            {yTicks.map(value=>(
              <g key={value} aria-hidden="true">
                <line className={value===0?'zero':'grid'} x1={left} y1={y(value)} x2={width-right} y2={y(value)}/>
                <text x={left-8} y={y(value)+4} textAnchor="end">{value>0?`+${value}`:value<0?`−${-value}`:'0'}</text>
              </g>
            ))}
            {rows.map((r,i)=>{
              const y0=y(0),y1=y(r.net),barTop=Math.min(y0,y1),barHeight=Math.max(2,Math.abs(y1-y0));
              const labelY=r.net>=0?barTop-6:barTop+barHeight+13;
              return (
                <g key={r.startMs} tabIndex={0} role="img" aria-label={describe(r)} onFocus={()=>{setHeading(null);setActive(i);}} onBlur={()=>setActive(null)}>
                  <rect x={cx(i)-slot/2} y={top} width={slot} height={bottom-top} fill="transparent"/>
                  <rect className={cn('bar',kind(r.net),i===active&&'active')} x={cx(i)-barWidth/2} y={r.net===0?y0-1:barTop} width={barWidth} height={barHeight}
                    rx={Math.min(3,barWidth/3)}/>
                  {showValues&&<text x={cx(i)} y={labelY} textAnchor="middle" className="value" aria-hidden="true">{rrSigned(r.net,0)}</text>}
                </g>
              );
            })}
            {rows.map((r,i)=>(i%labelStep===0)&&(
              <text key={r.startMs} x={cx(i)} y={bottom+18} aria-hidden="true"
                textAnchor={rows.length>1&&i===0&&slot<40?'start':'middle'}>{dateLabel(r.startMs)}</text>
            ))}
          </svg>
          {tip&&(
            // The RR trend's minimal tooltip (24 Nov 2026, on request): the net
            // with games and record, then the rank after. Date and times stay
            // in the bar's aria-label; the axis shows the date.
            <ChartTooltip x={cx(active)} y={Math.max(0,Math.min(y(0),y(tip.net))-30)} width={width} side={heading==='right'?'left':heading==='left'?'right':undefined} className="tt-compact">
              <div className="tt-row"><span className={cn('tt-value',toneClass(tip.net,0))}>{rrSigned(tip.net,0)}</span>
                <span className="tt-muted">{plural(tip.games,'game','games')}, {record(tip)}</span></div>
              {tipRank&&<div className="tt-row"><RankIcon tier={tipRank.tier} size={14}/>{avgLabelShort(tipRank.tier)} {tipRank.rr} RR</div>}
            </ChartTooltip>
          )}
        </div>
      </ChartFrame>
      <p className="text-xs text-muted-foreground">A new session starts after a break of more than {RR_SESSION_BREAK_MS/3600000} hours. Net RR counts every recorded change, placements and 5-stacks included.</p>
    </div>
  );
}

// The session chart's card, with its own range: all time or the last 20/10/7
// sessions (24 Nov 2026, on request; it was the last 50/30/20 games, which
// could cut the oldest session part-way). Memoized: it sits above the match
// log, which re-renders whenever a match card opens or closes (24 Nov 2026).
export const RRSessionCard=memo(function RRSessionCard({matches,range='all'}){
  return (
    <section aria-labelledby="rr-session-title">
      <Card>
        <CardHeader>
          <CardTitle><h2 id="rr-session-title">RR by session</h2></CardTitle>
          <CardAction><RRRangeSelect card="sessions" value={range} total={matches.length} label="RR by session"/></CardAction>
        </CardHeader>
        <CardContent><RRSessionChart matches={rrScopedMatches(matches,range)}/></CardContent>
      </Card>
    </section>
  );
});

// A card's own match range: all time or the 50/30/20 most recent matches, as
// a small menu in the card header. Each card keeps its own (setRRRange), so
// changing one never rescopes another. 50 is offered only above 50 matches.
// RR by session offers the last 20/10/7 sessions instead (RR_SESSION_RANGES).
export function rrRangeOptions(total,card){
  if(card==='sessions')return [['all',`All time (${total})`],['20s','Last 20 sessions'],['10s','Last 10 sessions'],['7s','Last 7 sessions']];
  return [['all',`All time (${total})`],...(total>50?[['50','Last 50']]:[]),['30','Last 30'],['20','Last 20']];
}
export function RRRangeSelect({card,value,total,label}){
  const options=rrRangeOptions(total,card);
  const current=options.find(([key])=>key===value)??options[0];
  return (
    <Select value={current[0]} onValueChange={next=>setRRRange(card,next)}>
      <SelectTrigger size="sm" className="h-8 text-xs" aria-label={`${card==='sessions'?'Session':'Match'} range for ${label}`} data-rr-range={card}>
        <SelectValue>{current[1]}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        {options.map(([key,text])=><SelectItem key={key} value={key} className="text-xs">{text}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// The same choice as segment buttons, for a card in the lobby charts' look.
export function RRRangeSegments({card,value,total,label}){
  const keys=rrRangeOptions(total,card).map(([key])=>key).reverse();
  return <Segments value={keys.includes(value)?value:'all'} options={keys.map(key=>[key,key==='all'?'All':key])} onChange={next=>setRRRange(card,next)} label={`Match range for ${label}`}/>;
}

// The RR penalties tooltip: each kind with its RR and count. Party penalties
// are a share of the payout, not RR, so only their games are counted.
export function RRPenaltyBreakdown({adjust}){
  const rrText=x=>x?`${rrSigned(x,0)} RR`:'0 RR';
  const rows=[
    ['Dodges',`${rrText(adjust.dodgeRR)} (${adjust.dodges})`],
    ['AFK penalties',adjust.afkCovered?`${rrText(-adjust.afkRR)} (${adjust.afkMatches})`:'No data'],
    ['Party penalties',`${adjust.partyMatches} ${adjust.partyMatches===1?'game':'games'}`],
  ];
  return (
    <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 tabular-nums" data-slot="rr-penalty-breakdown">
      {rows.map(([label,value])=><Fragment key={label}><dt>{label}</dt><dd className="text-right">{value}</dd></Fragment>)}
    </dl>
  );
}

// The range's seven headline figures as tiles in the Act stats grid look:
// value first, then a quiet line or mini bar that says what it is built from.
// Net RR spans two columns: three rows of two below it on phones, two rows of
// four from tablets up (the card is capped near 860px, too narrow for seven).
export function RRSummary({matches,net,netCount,dodges=[]}){
  const summary=computeRRStats(matches);
  const adjust=rrAdjustmentStats(matches,dodges);
  const {wins,losses,draws}=summary;
  const games=wins+losses+draws;
  const penaltyCount=adjust.dodges+adjust.afkMatches;
  const penaltyBreakdown=<RRPenaltyBreakdown adjust={adjust}/>;
  const recordTitle=`${plural(wins,'win','wins')}, ${plural(losses,'loss','losses')}, ${plural(draws,'draw','draws')}`;
  const dash=<span className="text-muted-foreground/60">–</span>;
  const tiles=[
    {label:'Net RR',value:net==null?'—':rrSigned(net,0),tone:net==null?'text-muted-foreground':toneClass(net,0),wide:true,
      title:'Sum of every recorded RR change in this range, placements and 5-stacks included',
      foot:net==null?'No recorded changes':`across ${plural(netCount,'match','matches')}`},
    {label:'RR / Win',value:summary.avgGain==null?'—':rrSigned(summary.avgGain,1),tone:summary.avgGain==null?'text-muted-foreground':'text-positive',
      title:'Average RR from eligible wins; excludes placements, unrated ranks and full 5-stacks',foot:plural(wins,'win','wins')},
    {label:'RR / Loss',value:summary.avgLoss==null?'—':rrSigned(-summary.avgLoss,1),tone:summary.avgLoss==null?'text-muted-foreground':'text-negative',
      title:'Average RR from eligible losses; excludes placements, unrated ranks and full 5-stacks',foot:plural(losses,'loss','losses')},
    // Draws always show, in the site's draw yellow, even at zero.
    {label:'W–L–D',title:`Eligible matches: ${recordTitle}`,
      value:<span aria-label={recordTitle}>{wins}{dash}{losses}{dash}<span className="text-draw">{draws}</span></span>,
      foot:games?(
        <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={recordTitle}>
          {[[wins,'var(--chart-win)'],[losses,'var(--chart-loss)'],[draws,'var(--chart-draw)']].filter(([n])=>n>0).map(([n,color],i)=>(
            <div key={i} className="h-full first:rounded-l-full last:rounded-r-full" style={{flexGrow:n,flexBasis:0,background:color}}/>
          ))}
        </div>
      ):'No eligible matches'},
    {label:'Win rate',value:winRateLabel(summary.winRate),tone:toneOf(winRateTone(summary.winRate)),
      title:'Wins divided by wins plus losses; draws excluded',
      foot:summary.winRate==null?'No decided matches':<Progress value={summary.winRate} className="h-1.5 bg-muted" indicatorClassName="rounded-full bg-foreground/70" aria-label={`${winRateLabel(summary.winRate)} win rate`}/>},
    // Dodges plus reported AFK penalties; the value's tooltip breaks them down
    // and counts party penalties, a fraction rather than RR (rrAdjustmentStats).
    {label:'RR penalties',
      value:<Hint content={penaltyBreakdown}>{adjust.penaltyRR?rrSigned(adjust.penaltyRR,0):'0'}</Hint>,
      tone:adjust.penaltyRR?'text-negative':'text-muted-foreground',
      title:'RR lost to queue dodges and reported AFK penalties in this range. Dodges are not part of Net RR. AFK penalties are shown as reported and may already be inside the match payout. Remakes leave no separate record and are not shown. Hover or tap the number for the breakdown.',
      foot:penaltyCount?plural(penaltyCount,'penalty','penalties'):'None in this range'},
    {label:'Refunds',
      value:adjust.refundRR?rrSigned(adjust.refundRR,0):'0',
      tone:adjust.refundRR?toneClass(adjust.refundRR,0):'text-muted-foreground',
      title:'RR that Riot gave back in this range, for example when a player in that match was later banned. Refunds are added on top of the match payout, so they are not part of Net RR.',
      foot:adjust.refunds?plural(adjust.refunds,'refunded match','refunded matches'):'No refunds'},
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4" aria-label="RR summary for selected match range" data-slot="rr-summary">
      {tiles.map(({label,value,tone,title,foot,wide})=>(
        <div key={label} className={cn('flex min-w-0 flex-col gap-2 bg-card px-4 py-3.5 max-sm:px-3.5 max-sm:py-3',wide&&'col-span-2')}>
          <dt className="text-xs text-muted-foreground"><Hint content={title}>{label}</Hint></dt>
          <dd className={cn('text-2xl leading-none font-semibold tracking-tight whitespace-nowrap tabular-nums max-sm:text-xl',tone)}>{value}</dd>
          <dd className="mt-auto flex min-h-1.5 flex-col justify-end text-xs text-muted-foreground tabular-nums">{foot}</dd>
        </div>
      ))}
    </dl>
  );
}

function RRBonusNote({matches}){
  const reported=rrReportedStats(matches);
  return (
    <p className="text-xs text-muted-foreground" aria-live="polite">
      {reported.covered&&!reported.bonusMatches
        ?<>No performance bonus in this range. Bonus data for {reported.covered} of {reported.total} eligible games.</>
        :reported.covered
        ?<>Performance bonus <strong className="font-medium text-foreground">{rrSigned(reported.bonusTotal,0)} RR</strong> across <strong className="font-medium text-foreground">{reported.bonusMatches}</strong> games. Bonus data for {reported.covered} of {reported.total} eligible games.</>
        :'Performance bonus data unavailable for this range.'}
    </p>
  );
}

/* ── Estimated RR payout by starting rank ──────────────── */
const movementTier=row=>rrPositionFromElo(row.m.myPreRR,row.m.myPreTierId??row.m.myTierId).tier;
export function RRMovementChart({matches,zoomTier}){
  const [lines,setLines]=useState(['win','loss']);
  const allRows=rrMovementRows(matches);
  if(!allRows.length)return null;
  const tiers=[...new Set(allRows.map(movementTier))].sort((a,b)=>a-b),tier=tiers.includes(zoomTier)?zoomTier:null;
  const rows=tier==null?allRows:allRows.filter(row=>movementTier(row)===tier);
  const even=rrPayoutEvenPoint(allRows),penalties=rows.filter(row=>row.penalty>0).length;
  const mean=won=>{
    const own=rows.filter(row=>resultOf(row.m)===(won?'win':'loss'));
    return own.length?rrSigned(own.reduce((sum,row)=>sum+row.net,0)/own.length,1):null;
  };
  const [win,loss]=[mean(true),mean(false)];
  return (
    <ChartCard id="rr-movement-title" title="Estimated RR payout by starting rank"
      note={[plural(rows.length,'game','games'),penalties&&`${penalties} with a party penalty`].filter(Boolean).join(', ')} controls={<>
        <LineToggles options={[['win',win&&`Win ${win}`],['loss',loss&&`Loss ${loss}`]]} shown={lines}
          onToggle={key=>setLines(lines.includes(key)?lines.filter(k=>k!==key):[...lines,key])}/>
        {tiers.length>1&&<Segments value={tier==null?'all':String(tier)} options={[['all','All'],...tiers.map(t=>[String(t),avgLabelShort(t)])]}
          onChange={value=>setRRMovementZoomTier(value==='all'?null:Number(value))} label="Starting rank"/>}
      </>}>
      <RRMovementPlot allRows={allRows} rows={rows} zoomTier={tier} lines={lines} even={even}/>
      <p className="mt-2 px-1 text-xs text-muted-foreground">Estimates average your nearby wins and losses, evened out to a {RR_MARGIN_REFERENCE}-round margin. Faint dots are your actual payouts; gaps mean too few games.{even?' The even point marks a stretch of games where wins and losses paid the same, which usually means your rank met your hidden MMR.':''}</p>
    </ChartCard>
  );
}

function RRMovementPlot({allRows,rows,zoomTier,lines,even}){
  const [ref,measured]=useElementWidth();
  const compact=useIsMobile(),id=useSvgId(),morph=useJustChanged(zoomTier);
  // The hovered dot as {row}, or a place on a curve as {estimate,won}.
  const [active,setActive]=useState(null);
  // The part shown after dragging the strip below, as [from,to] in RR from the
  // axis' start; it belongs to the rank zoom it was made in.
  const [svgRef,wheelZoom]=useWheelZoom();
  const [chosenZoom,setZoom]=useState(null);
  const axis=rrMovementXAxis(rows,zoomTier),axisSpan=axis.max-axis.min;
  const zoomable=rows.length>=ZOOM_FROM&&axisSpan>=80;
  const zoom=(zoomable&&chosenZoom?.tier===zoomTier&&chosenZoom.range[1]<=axisSpan&&chosenZoom.range)||null;
  const xMin=axis.min+(zoom?.[0]??0),xMax=zoom?axis.min+zoom[1]:axis.max;
  const height=zoomable?266:240,top=28,bottom=height-(zoomable?62:36),left=compact?44:56,right=compact?14:20;
  const width=Math.max(left+right+2,measured||862),plotRight=width-right,plotWidth=plotRight-left,xInset=zoomTier!=null?12:0;
  const zoomLeast=Math.max(20,axisSpan/10),changeZoom=range=>{setActive(null);setZoom(range&&{tier:zoomTier,range});};
  wheelZoom.current=zoomable?{view:zoom??[0,axisSpan],setView:changeZoom,total:axisSpan,least:zoomLeast,left,width:plotWidth,svgWidth:width}:null;
  const sortedRows=rows.map((row,index)=>({...row,axisRR:axis.positions[index]})).sort((a,b)=>a.axisRR-b.axisRR||(a.m.startedAtMs||0)-(b.m.startedAtMs||0));
  const overlapTotals=new Map(),overlapIndexes=new Map();
  sortedRows.forEach(row=>overlapTotals.set(row.axisRR,(overlapTotals.get(row.axisRR)||0)+1));
  const dots=sortedRows.map(row=>{
    const total=overlapTotals.get(row.axisRR),index=overlapIndexes.get(row.axisRR)||0;
    overlapIndexes.set(row.axisRR,index+1);
    const spacing=total>1?Math.min(3,18/(total-1)):0;
    const offsetPx=(index-(total-1)/2)*spacing;
    return{...row,plotRR:row.axisRR+offsetPx*(xMax-xMin)/(plotWidth-2*xInset)};
  });
  const gainTrend=rrPayoutEstimates(dots,allRows,true),lossTrend=rrPayoutEstimates(dots,allRows,false);
  const curves=[['win',gainTrend],['loss',lossTrend]];
  const evenLabel=even?rrPositionFromElo(even.position,even.tier).label:null;
  const evenDate=m=>new Date(m).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  const evenText=even?`Wins and losses paid about the same over ${even.games} games in a row (${even.wins} wins at +${even.winPayout.toFixed(1)} RR, ${even.losses} losses at −${even.lossPayout.toFixed(1)} RR, evened out to a ${RR_MARGIN_REFERENCE}-round margin)${Number.isFinite(even.startMs)&&Number.isFinite(even.endMs)?`, ${evenDate(even.startMs)} to ${evenDate(even.endMs)}`:''}, starting between ${rrPositionFromElo(even.minRR,even.minTier).label} and ${rrPositionFromElo(even.maxRR,even.maxTier).label}. The line is at the stretch's middle starting rank, ${evenLabel}. Wins and losses paying the same for that long usually means your rank had met your hidden MMR.`:null;
  const payouts=dots.map(row=>Math.abs(row.net)).concat([...gainTrend,...lossTrend].map(e=>e.payout).filter(v=>v!=null));
  const yAxis=lobbyAxis(payouts,compact?5:7),yMin=Math.max(0,yAxis.min),yMax=yAxis.max;
  const x=value=>left+xInset+(value-xMin)/(xMax-xMin)*(plotWidth-2*xInset);
  const y=value=>bottom-(value-yMin)/(yMax-yMin)*(bottom-top);
  const evenAxis=even==null?null:zoomTier==null?even.position:even.position-(zoomTier>=24?2100:(zoomTier-3)*100);
  const evenX=evenAxis!=null&&evenAxis>=xMin&&evenAxis<=xMax?x(evenAxis):null;
  // Rank bands come from the rank attached to each match; at Immortal+ the
  // regional thresholds are not fixed 100-RR divisions.
  const tierGroups=[...new Set(allRows.map(movementTier))].sort((a,b)=>a-b).map(tier=>{
    const values=allRows.filter(row=>movementTier(row)===tier).map(row=>row.m.myPreRR);
    return{tier,min:Math.min(...values),max:Math.max(...values)};
  });
  const visibleGroups=zoomTier==null?tierGroups:tierGroups.filter(group=>group.tier===zoomTier);
  const rankBoundary=(previous,next)=>{
    const midpoint=(previous.max+next.min)/2,snapped=Math.round(midpoint/100)*100;
    return snapped>=previous.max&&snapped<=next.min?snapped:midpoint;
  };
  const rankBands=visibleGroups.map((group,index)=>{
    const previous=visibleGroups[index-1],next=visibleGroups[index+1];
    return{tier:group.tier,start:previous?rankBoundary(previous,group):axis.min,end:next?rankBoundary(group,next):axis.max};
  });
  if(zoomTier==null){
    // Display Immortal 3 as the 200–300 RR band (band and label only).
    const immo3=rankBands.findIndex(band=>band.tier===26);
    if(immo3!==-1){
      rankBands[immo3].start=2300;rankBands[immo3].end=2400;
      if(immo3>0)rankBands[immo3-1].end=2300;
      if(immo3<rankBands.length-1)rankBands[immo3+1].start=2400;
    }
  }
  // RR over the plot as in "Performance vs. lobby rank". Below Immortal every
  // division starts at 0 again, so whole divisions are named by the icons only.
  const range=xMax-xMin,step=[5,10,25,50,100,200].find(s=>range/s<=(compact?5:9))??500,columns=[];
  for(let value=Math.ceil(xMin/step)*step;value<=xMax;value+=step)
    columns.push({value,label:zoomTier!=null?value:value>=2100||step<100?rrPositionFromElo(value).rr:null});
  const inPlot=e=>e.payout!=null&&e.axisPosition>=xMin&&e.axisPosition<=xMax;
  const nearest=event=>{
    const box=event.currentTarget.getBoundingClientRect(),scale=width/box.width;
    const px=(event.clientX-box.left)*scale,py=(event.clientY-box.top)*scale;
    if(px<left-6||px>plotRight+6||py>bottom+6)return null;
    let best=null,distance=12**2;
    const near=(mx,my,found)=>{const d=(mx-px)**2+(my-py)**2;if(d<distance){best=found;distance=d;}};
    dots.forEach((row,i)=>{if(row.plotRR>=xMin&&row.plotRR<=xMax)near(x(row.plotRR),y(Math.abs(row.net)),{row:i});});
    if(best)return best;
    distance=18**2;
    curves.forEach(([kind,trend])=>lines.includes(kind)&&trend.filter(inPlot).forEach(estimate=>near(x(estimate.axisPosition),y(estimate.payout),{estimate,kind})));
    return best;
  };
  const move=event=>{
    const next=nearest(event);
    if(next?.row!==active?.row||next?.estimate?.position!==active?.estimate?.position||next?.kind!==active?.kind)setActive(next);
  };
  const row=active?.row!=null?dots[active.row]:null,estimate=active?.estimate;
  const startRank=row&&rrPositionFromElo(row.m.myPreRR,row.m.myPreTierId??row.m.myTierId);
  const spot=row?{x:x(row.plotRR),y:y(Math.abs(row.net))}:estimate?{x:x(estimate.axisPosition),y:y(estimate.payout)}:null;
  const onDoubleClick=event=>{
    const box=event.currentTarget.getBoundingClientRect(),scale=width/box.width;
    const px=(event.clientX-box.left)*scale,py=(event.clientY-box.top)*scale;
    if(px<left||px>plotRight||py<top||py>bottom)return;
    if(zoomTier!=null){setRRMovementZoomTier(null);return;}
    const value=xMin+(px-left)/plotWidth*(xMax-xMin),target=rankBands.find(band=>value>=band.start&&value<=band.end);
    if(target&&rankBands.length>1)setRRMovementZoomTier(target.tier);
  };
  const evenAtEnd=evenX!=null&&evenX>plotRight-110;
  return (
    <div ref={ref} className="relative" role="region" aria-label="RR movement chart">
      <svg ref={svgRef} className={cn('chart-svg lobby-chart rr-movement-svg',morph&&'morph',lines.length>0&&'with-trend',zoomTier!=null&&'zoomed')} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group"
        aria-label="Estimated RR payout by starting rank" style={{touchAction:'pan-y'}} onDoubleClick={onDoubleClick}
        onPointerMove={e=>e.pointerType!=='touch'&&move(e)} onPointerDown={move} onPointerLeave={e=>e.pointerType!=='touch'&&setActive(null)}>
        <desc>Green and red curves estimate RR payout for wins and losses. Faint dots show individual matches. Each curve point carries its estimate, match count and starting-rank span.</desc>
        <defs><clipPath id={id}><rect x={left-(zoom?0:6)} y={top-6} width={plotWidth+(zoom?0:12)} height={bottom-top+12}/></clipPath></defs>
        <g aria-hidden="true">
          {columns.map(({value,label},i)=>(
            <g key={value}>
              <line className="split" x1={x(value)} y1={top} x2={x(value)} y2={bottom}/>
              {label!=null&&<text x={x(value)} y={top-10} textAnchor={i===columns.length-1&&x(value)>plotRight-14?'end':'middle'} className="tick-label">{label}{compact?'':' RR'}</text>}
            </g>
          ))}
          {yAxis.ticks.filter(value=>value>=yMin).map(value=>(
            <g key={value}><line className="split" x1={left} y1={y(value)} x2={plotRight} y2={y(value)}/><text x={left-8} y={y(value)+4} textAnchor="end">{value}{compact?'':' RR'}</text></g>
          ))}
          {rankBands.map(({tier,start,end})=>{
            const from=Math.max(left,x(start)),to=Math.min(plotRight,x(end));
            return RANK_ICONS[tier]&&to-from>=18&&<image key={tier} href={RANK_ICONS[tier]} x={(from+to)/2-10} y={bottom+9} width={20} height={20}/>;
          })}
        </g>
        <g clipPath={`url(#${id})`} aria-hidden="true">
          {dots.map((dot,i)=><circle key={dot.m.matchId??i} className={cn('match-dot',resultOf(dot.m),i===active?.row&&'active')} cx={0} cy={0} r={i===active?.row?5.4:3.25} style={movedTo(x(dot.plotRR),y(Math.abs(dot.net)))}/>)}
          <g className="reveal">
            {curves.map(([kind,trend])=>rrPayoutSegments(trend).map((segment,i)=>{
              const line=segment.map(e=>[x(e.axisPosition),y(e.payout)]),[px,py]=line[0];
              return <path key={kind+i} className={cn('trend',kind,!lines.includes(kind)&&'off')} pathLength={1} d={smoothPath(line.length>1?line:[[px-3,py],[px+3,py]])}/>;
            }))}
          </g>
          {estimate&&<circle className={cn('ringed',active.kind)} cx={spot.x} cy={spot.y} r={4}/>}
        </g>
        {evenX!=null&&(
          <g className="even-point">
            <line x1={evenX} y1={top} x2={evenX} y2={bottom} className="even-line" aria-hidden="true"/>
            <text x={evenX+(evenAtEnd?-6:6)} y={top+12} textAnchor={evenAtEnd?'end':'start'} className="even-label" aria-hidden="true">Even at {zoomTier==null?rrPositionFromElo(even.position,even.tier).rr:Math.round(evenAxis)} RR</text>
            <rect x={evenX-5} y={top} width={10} height={bottom-top} className="even-hit-area" tabIndex={0} role="img" aria-label={evenText}/>
          </g>
        )}
        {curves.map(([kind,trend])=>lines.includes(kind)&&trend.filter(inPlot).map(e=>{
          const won=kind==='win',from=rrPositionFromElo(e.min,e.minTier).label,to=rrPositionFromElo(e.max,e.maxTier).label;
          const detail=`Estimated RR / ${kind} at a ${RR_MARGIN_REFERENCE}-round margin: ${won?'+':'−'}${e.payout.toFixed(1)} RR. ${e.n} nearby ${won?'wins':'losses'} from ${from} to ${to}. Act average: ${e.actMean.toFixed(1)} RR.`;
          return <circle key={kind+e.position} cx={x(e.axisPosition)} cy={y(e.payout)} r={6} className="estimate-hit-area" tabIndex={0} role="img" aria-label={detail}
            onFocus={()=>setActive({estimate:e,kind})} onBlur={()=>setActive(null)}/>;
        }))}
        {zoomable&&<ZoomStrip view={zoom??[0,axisSpan]} setView={changeZoom} total={axisSpan} least={zoomLeast} step={10} unit="RR"
          left={left} width={plotWidth} y={height-18}
          lines={[gainTrend,lossTrend].flatMap(rrPayoutSegments).filter(segment=>segment.length>1).map(segment=>segment.map(e=>[e.axisPosition-axis.min,(e.payout-yMin)/(yMax-yMin)]))}/>}
      </svg>
      {row&&(
        <Tip x={spot.x} y={Math.max(0,spot.y-46)} width={width} plotMiddle={width/2}>
          <div className="lobby-tip-row main"><span><ResultDot match={row.m}/><span>{rrSigned(row.net,0)} RR</span></span>
            {Number.isInteger(row.m.myR)&&Number.isInteger(row.m.opR)&&<span className="text-muted-foreground">{row.m.myR}–{row.m.opR}</span>}</div>
          <div className="lobby-tip-row"><span style={{color:rColor(startRank.tier)}}>{avgLabel(startRank.tier)}, {startRank.rr} RR</span>
            <span>{[row.m.mapName,Number.isFinite(row.m.startedAtMs)&&evenDate(row.m.startedAtMs)].filter(Boolean).join(', ')}</span></div>
          {row.penalty>0&&<div className="lobby-tip-row"><span>Party penalty</span><span>{Math.round(row.penalty*100)}%</span></div>}
        </Tip>
      )}
      {estimate&&(
        <Tip x={spot.x} y={Math.max(0,spot.y-46)} width={width} plotMiddle={width/2}>
          <div className="lobby-tip-row main"><span><ResultDot match={{won:active.kind==='win'}}/>{active.kind==='win'?'+':'−'}{estimate.payout.toFixed(1)} RR per {active.kind}</span></div>
          <div className="lobby-tip-row"><span>{estimate.n} nearby {active.kind==='win'?'wins':'losses'}</span>
            <span>{rrPositionFromElo(estimate.min,estimate.minTier).label} to {rrPositionFromElo(estimate.max,estimate.maxTier).label}</span></div>
        </Tip>
      )}
    </div>
  );
}

/* ── Tables ───────────────────────────────────────────────── */
const RR_SCOPE='Games, K/D, ACS and win rate include all matches in this act. Performance Score averages only matches with reported scores. RR averages use eligible recorded payouts, excluding placements, unrated ranks and full 5-stacks.';
export function RRRankTable({matches}){
  const rows=rrRankRows(matches);
  const tableRows=rows.map(({tier,stats:s})=>({key:String(tier),cells:[
    <span className="flex items-center gap-2"><RankIcon tier={tier} size={24}/>{avgLabel(tier)}</span>,
    s.n,s.kd==null?'—':s.kd.toFixed(2),s.acs==null?'—':Math.round(s.acs),s.performanceScore==null?'—':Math.round(s.performanceScore),
    winRateLabel(s.winRate),s.avgGain==null?'—':rrSigned(s.avgGain,1),s.avgLoss==null?'—':rrSigned(-s.avgLoss,1),
  ],cellProps:[null,null,{className:toneClass(s.kd)},null,null,{className:toneOf(winRateTone(s.winRate))},{className:'text-positive'},{className:'text-negative'}]}));
  const values=rows.map(({tier,stats:s})=>[tier,s.n,s.kd,s.acs,s.performanceScore,s.winRate,s.avgGain,s.avgLoss==null?null:-s.avgLoss]);
  return (
    <SortableTable id="rr-rank-table" standalone rows={tableRows} values={values} caption={`Matches grouped by your rank in each match. ${RR_SCOPE}`}
      columns={[{label:'Player rank'},{label:'Matches',title:'All matches in this act, including games without RR payouts'},{label:'K/D'},{label:'ACS',title:'Average combat score'},
        {label:'PS',title:'Avg PS across matches with available data'},{label:'Win rate',title:'Wins divided by wins plus losses across all games; draws excluded'},
        {label:'RR / Win',title:'Average recorded RR from eligible wins; excludes placements, unrated ranks and full 5-stacks'},
        {label:'RR / Loss',title:'Average recorded RR from eligible losses; excludes placements, unrated ranks and full 5-stacks'}]}
      maxima={[{column:2,label:'K/D'},{column:3,label:'ACS'},{column:4,label:'Avg PS'},{column:5,label:'win rate'},{column:6,label:'RR per win'}]}/>
  );
}

// RR by result: a dumbbell per exact scoreline (closest margin first, games that
// ended early last). Both averages sit on one zoomed RR axis, as amounts:
// RR lost per loss in red, RR gained per win in green, joined by a line whose
// length is how much more one side moves than the other. A dot's size is its
// game count; under RR_RESULT_FEW games it is faded. Exact values and counts
// sit in fixed columns on the right. Rows are HTML so they stay sharp at any
// width; tick positions share one inset with the dots.
const RR_RESULT_FEW=3;
const RR_RESULT_INSET=9;
const RR_RESULT_INSET_COMPACT=6;

// Nice axis over the averages: steps of 1, 2, 2.5, 5 or 10 RR, at most five intervals.
export function rrResultAxis(values){
  const finite=values.filter(Number.isFinite);
  if(!finite.length)return{lo:0,hi:1,ticks:[0,1]};
  const min=Math.min(...finite),max=Math.max(...finite);
  const step=[1,2,2.5,5,10].find(s=>Math.ceil(max/s)-Math.floor(min/s)<=5)||Math.ceil((max-min)/5/10)*10;
  let lo=Math.max(0,Math.floor(min/step)*step),hi=Math.ceil(max/step)*step;
  if(hi===lo){hi+=step;lo=Math.max(0,lo-step);}
  const ticks=[];
  for(let v=lo;v<=hi+1e-9;v+=step)ticks.push(Math.round(v*100)/100);
  return{lo,hi,ticks};
}

// Dot diameter in px: area grows with the game count; phones cap it lower.
export function rrResultDotSize(count,compact=false){
  const radius=compact?Math.min(5.5,2+Math.sqrt(Math.max(1,count))*.8):Math.min(8,2.5+Math.sqrt(Math.max(1,count))*1.2);
  return Math.round(2*radius);
}

export function RRResultChart({matches}){
  const compact=useIsMobile();
  const rows=buildRRScoreRows(matches);
  if(!rows.length)return <p className="text-sm text-muted-foreground">No wins or losses with both a recorded score and eligible RR yet.</p>;
  const {lo,hi,ticks}=rrResultAxis(rows.flatMap(({stats:s})=>[s.avgGain,s.avgLoss]));
  const games=(n,one,many)=>`${n} ${n===1?one:many}`;
  const inset=compact?RR_RESULT_INSET_COMPACT:RR_RESULT_INSET;
  const at=value=>`calc(${inset}px + (100% - ${2*inset}px) * ${((value-lo)/(hi-lo)).toFixed(4)})`;
  const cols='grid grid-cols-[var(--score-w)_minmax(0,1fr)_var(--val-w)_var(--val-w)]';
  const dot=(value,count,kind)=>{
    const size=rrResultDotSize(count,compact);
    return (
      <span key={kind} data-dot={kind} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{left:at(value),width:size,height:size,background:kind==='win'?'var(--chart-win)':'var(--chart-loss)',
          opacity:count<RR_RESULT_FEW?.4:1,boxShadow:'0 0 0 2px var(--card)'}}/>
    );
  };
  const valueCell=(value,count,kind)=>value==null
    ?<span className="text-right text-xs text-muted-foreground">—</span>
    :<span className={cn('text-right text-xs whitespace-nowrap tabular-nums',kind==='win'?'text-positive':'text-negative')}>
      <span className="font-semibold">{rrSigned(kind==='win'?value:-value,1)}</span><span className="hidden text-muted-foreground sm:inline"> ({count})</span>
    </span>;
  return (
    <div data-slot="rr-result-chart" className="flex flex-col [--score-w:3.5rem] [--val-w:2.75rem] sm:[--score-w:4.25rem] sm:[--val-w:5.25rem]">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden="true">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{background:'var(--chart-loss)'}}/>RR lost per loss</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{background:'var(--chart-win)'}}/>RR gained per win</span>
        <span>Dot size = games, faded under {RR_RESULT_FEW}</span>
      </div>
      <div className={cn(cols,'pb-1.5 text-xs text-muted-foreground')} aria-hidden="true">
        <span>Score</span>
        <span className="pl-2">RR per game</span>
        <span className="text-right">Loss</span>
        <span className="text-right">Win</span>
      </div>
      <div className="relative">
        <div className="pointer-events-none absolute inset-y-0" style={{left:'var(--score-w)',right:'calc(var(--val-w) * 2)'}} aria-hidden="true">
          {ticks.map(t=><span key={t} className="absolute inset-y-0 w-px bg-[var(--chart-grid)]" style={{left:at(t)}}/>)}
        </div>
        <ul className="relative flex flex-col" aria-label="Average recorded RR per win and per loss for each exact scoreline">
          {rows.map(({high,low,margin,early,stats:s},index)=>{
            const prev=rows[index-1];
            const firstEarly=early&&!prev?.early;
            const newGroup=index>0&&(firstEarly||(!early&&prev.margin!==margin));
            const label=`${high}–${low}${high>13?' (overtime)':early?' (ended early)':''}: `+
              [s.wins?`${games(s.wins,'win','wins')} averaging ${rrSigned(s.avgGain,1)} RR`:'no wins',
                s.losses?`${games(s.losses,'loss','losses')} averaging ${rrSigned(-s.avgLoss,1)} RR`:'no losses'].join(', ');
            const values=[s.avgLoss,s.avgGain].filter(v=>v!=null);
            const dots=[[s.avgLoss,s.losses,'loss'],[s.avgGain,s.wins,'win']].filter(([v])=>v!=null).sort((a,b)=>b[1]-a[1]);
            return (
              <li key={`${high}-${low}`} aria-label={label} className={cn(cols,'h-8 items-center',newGroup&&'mt-1.5 h-[2.375rem] border-t border-dashed pt-1.5')}>
                <span className="text-sm font-medium whitespace-nowrap tabular-nums" aria-hidden="true">{high}–{low}
                  {high>13&&<span className="ml-1 text-[10px] font-normal text-muted-foreground">OT</span>}
                  {early&&<span className="ml-1 text-[10px] font-normal text-muted-foreground">early</span>}
                </span>
                <span className="relative h-full" aria-hidden="true">
                  {values.length===2&&<span className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-[var(--chart-axis)]"
                    style={{left:at(Math.min(...values)),width:`calc((100% - ${2*inset}px) * ${(Math.abs(values[0]-values[1])/(hi-lo)).toFixed(4)})`}}/>}
                  {dots.map(([v,n,kind])=>dot(v,n,kind))}
                </span>
                <span aria-hidden="true" className="contents">{valueCell(s.avgLoss,s.losses,'loss')}{valueCell(s.avgGain,s.wins,'win')}</span>
              </li>
            );
          })}
        </ul>
      </div>
      <div className={cn(cols,'pt-1 text-[11px] text-muted-foreground tabular-nums')} aria-hidden="true">
        <span/>
        <span className="relative h-4">
          {ticks.map(t=><span key={t} className="absolute top-0 -translate-x-1/2" style={{left:at(t)}}>{t}</span>)}
        </span>
      </div>
    </div>
  );
}

export function ScoreMarginChart({matches}){
  const compact=useIsMobile();
  const {bins,total}=scoreMarginDistribution(matches);
  if(!total)return null;
  const width=compact?360:900,height=compact?260:300,left=compact?34:48,right=compact?8:22,top=compact?30:34,bottom=compact?50:58;
  const plotWidth=width-left-right,plotBottom=height-bottom,plotHeight=plotBottom-top;
  const maxCount=Math.max(...bins.map(b=>b.count)),step=Math.max(1,Math.ceil(maxCount/4));
  const ceiling=Math.ceil(maxCount/step)*step,slot=plotWidth/bins.length;
  const y=count=>plotBottom-count/ceiling*plotHeight;
  const ticks=[];
  for(let count=0;count<=ceiling;count+=step)ticks.push(count);
  // Bars stay thin (<=24px) with air between them. Every bar carries its
  // count on top (no hover tooltip); exact scorelines are in its aria-label.
  const barWidth=Math.min(24,slot*.72);
  // Phones: label every 1st, 2nd or 4th margin so axis labels stay ~30px apart.
  const labelStep=[1,2,4,8].find(step=>slot*step>=30)||8;
  const center=index=>left+(index+.5)*slot;
  const describe=bin=>{
    const margin=Math.abs(bin.margin);
    const outcome=bin.margin===0?'Draws':`${bin.margin>0?'Wins':'Losses'} by ${margin} ${margin===1?'round':'rounds'}`;
    const scores=bin.scorelines.map(score=>`${score.scoreline}: ${score.count} matches`).join('. ');
    return `${outcome}: ${bin.count} matches (${(100*bin.count/total).toFixed(1)}%). Scorelines (your rounds–enemy rounds): ${scores}.`;
  };
  return (
    <section aria-labelledby="score-margin-chart-title">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-baseline justify-between gap-2">
          <CardTitle><h2 id="score-margin-chart-title">Score-margin distribution</h2></CardTitle>
          <span className="text-sm text-muted-foreground">{total} scored matches</span>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex gap-4 text-sm text-muted-foreground">
            {[['Losses','var(--chart-loss)'],['Draws','var(--chart-draw)'],['Wins','var(--chart-win)']].map(([label,color])=><span key={label} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{background:color}}/>{label}</span>)}
          </div>
          <ChartFrame className="mt-2">
          <div className={compact?undefined:'overflow-x-auto'} role="region" aria-label="Match counts by round margin" tabIndex={0}>
            <svg className={cn('chart-svg',compact?'compact':'min-w-[600px]')} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Match counts by round margin">
              <text x={left} y={16}>Matches</text>
              {ticks.map(count=>(
                <g key={count}>
                  <line x1={left} y1={y(count)} x2={width-right} y2={y(count)} className={count===0?'baseline':'grid'}/>
                  <text x={left-10} y={y(count)+4} textAnchor="end">{count}</text>
                </g>
              ))}
              {bins.map((bin,index)=>{
                const cx=center(index),kind=bin.margin<0?'loss':bin.margin>0?'win':'draw';
                const label=bin.margin===0?'0':`${bin.margin>0?'+':'−'}${Math.abs(bin.margin)}`;
                const barTop=y(bin.count),barHeight=plotBottom-barTop;
                return (
                  <g key={bin.margin}>
                    {bin.count>0&&(
                      <>
                        <rect x={cx-barWidth/2} y={barTop} width={barWidth} height={barHeight} rx={Math.min(4,barHeight/2)}
                          className={`bar ${kind}`} tabIndex={0} role="img" aria-label={describe(bin)}/>
                        {barHeight>4&&<rect x={cx-barWidth/2} y={plotBottom-4} width={barWidth} height={4} className={`bar-foot ${kind}`} aria-hidden="true"/>}
                        <text x={cx} y={barTop-7} textAnchor="middle" className="value" aria-hidden="true">{bin.count}</text>
                      </>
                    )}
                    {(!compact||bin.margin%labelStep===0)&&<text x={cx} y={plotBottom+22} textAnchor="middle" aria-hidden="true">{label}</text>}
                  </g>
                );
              })}
              <text x={left+plotWidth/2} y={height-8} textAnchor="middle">{compact?'Round margin (yours − enemy)':'Round margin (your rounds minus enemy rounds)'}</text>
            </svg>
          </div>
          </ChartFrame>
          <p className="text-xs text-muted-foreground">Your rounds minus enemy rounds, for all scored matches this act, including placements. Regulation 13–11 and overtime share ±2; draws sit at 0.</p>
        </CardContent>
      </Card>
    </section>
  );
}

export function RRPage(){
  const s=useEngine();
  const ready=s.analysisState==='ready';
  const matches=s.allMatches;
  const hasRR=ready&&matches.length>0;
  const hasScores=ready&&scoreMarginDistribution(matches).total>0;
  const ranges=s.rrRanges;
  const scoped=rrScopedMatches(matches,ranges.summary);
  const running=scoped.filter(m=>Number.isFinite(m.myRR)&&Number.isFinite(m.myPostRR)).reduce((sum,m)=>sum+m.myRR,0);
  const trendCount=scoped.filter(m=>Number.isFinite(m.myRR)&&Number.isFinite(m.myPostRR)).length;
  const anyTrend=trendCount>0;
  const trendGames=rrScopedMatches(matches,ranges.trend).filter(m=>Number.isFinite(m.myRR)&&Number.isFinite(m.myPostRR)).length;
  return (
    <main aria-labelledby="rr-title" className="space-y-6">
      <PageHeading id="rr-title" title="RR Breakdown"/>
      {hasRR&&(
        <>
          <PlacementToggle/>
          {/* The range's headline figures in their own card at the top. Its range
              menu scopes this card only; the trend card has its own. */}
          <section aria-labelledby="rr-summary-title">
            <Card className="gap-5">
              <CardHeader>
                <CardTitle><h2 id="rr-summary-title">RR summary</h2></CardTitle>
                <CardAction><RRRangeSelect card="summary" value={ranges.summary} total={matches.length} label="RR summary"/></CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <RRSummary matches={scoped} net={anyTrend?running:null} netCount={trendCount} dodges={rrDodgesInRange(s.rrDodges,scoped,ranges.summary)}/>
                <RRBonusNote matches={scoped}/>
              </CardContent>
            </Card>
          </section>
          <ChartCard id="rr-trend-title" title="RR trend" note={plural(trendGames,'game','games')}
            controls={<RRRangeSegments card="trend" value={ranges.trend} total={matches.length} label="RR trend"/>}>
            <RRTrendChart matches={matches} range={ranges.trend}/>
          </ChartCard>
          <RRMovementChart matches={matches} zoomTier={s.rrMovementZoomTier}/>
          <TableSection label="RR by your rank"><RRRankTable matches={matches}/></TableSection>
          <section aria-labelledby="rr-score-title">
            <Card>
              <CardHeader>
                <CardTitle><h2 id="rr-score-title">RR by result</h2></CardTitle>
              </CardHeader>
              <CardContent><ChartFrame><RRResultChart matches={matches}/></ChartFrame></CardContent>
            </Card>
          </section>
        </>
      )}
      {hasScores&&<ScoreMarginChart matches={matches}/>}
      {!hasRR&&!hasScores&&s.analysisState!=='error'&&(
        <EmptyState loading={s.analysisState==='loading'}>{s.analysisState==='loading'?'Loading this player’s matches…':ready?'No matches found for this season. Try another act.':'Search for a player above to explore their RR breakdown.'}</EmptyState>
      )}
    </main>
  );
}
