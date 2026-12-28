import {useRef,useState} from 'react';
import {avgLabel,avgLabelShort,loadAgentMetadata,loadMatchMapMetadata,rColor} from '@/engine/core.mjs';
import {LOBBY_CHART_MIN,LOBBY_METRICS,lobbyAxis,lobbyPerformance,lobbyRankBands,lobbyTimeline,lobbyTrend,metricMean,resample,smoothPath} from '@/engine/lobby-charts.mjs';
import {exactAverage,rankPoints} from '@/engine/exact-ranks.mjs';
import {RANK_ICONS} from '@/engine/rank-icons.mjs';
import {useElementWidth,useIsMobile,useMetadata} from '@/app/hooks.js';
import {MatchCard} from '@/app/pages/Matches.jsx';
import {rrTrendDateTicks} from '@/app/pages/RR.jsx';
import {ChartCard,LineToggles,movedTo,ResultDot,Segments,Tip,resultOf,useJustChanged,useSvgId} from '@/app/ChartCard.jsx';
import {useWheelZoom,ZOOM_FROM,ZoomStrip} from '@/app/ZoomStrip.jsx';
import {cn} from '@/lib/utils';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';

/* Performance against the lobby's rank and the average lobby rank over time,
   looking like the Charts tab of the user's Ascend (28 Dec 2026, on request;
   measured in the running app after two looks of our own were turned down).
   They exist only for accounts whose matches have exact ranks from Vesper.
   The numbers: engine/lobby-charts.mjs. */

const IMMORTAL_POINTS=2400;
const RESULT_TEXT={win:'Win',loss:'Loss',draw:'Draw'};
const dateLabel=m=>new Date(m.startedAtMs).toLocaleDateString(undefined,{month:'short',day:'numeric'});
const matchLabel=m=>[m.mapName,Number.isInteger(m.myR)&&Number.isInteger(m.opR)?`${m.myR}–${m.opR}`:null].filter(Boolean).join(', ');
const rankLabel=rank=>`${avgLabel(rank.tier)}, ${rank.rr} RR`;
const shortRank=rank=>`${avgLabelShort(rank.tier)} ${rank.rr}`;
const FOCUS='relative rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

const SPANS=['20','50','100'];
const lastOf=(points,span)=>span==='all'?points:points.slice(-Number(span));

// One tab stop per chart: the arrow keys go from match to match, Enter opens
// one. With a finger the first tap shows the match and the second opens it.
function useMatchPicker(count,onOpen){
  const [active,setActive]=useState(null);
  const shown=useRef(null);
  const at=active!=null&&active<count?active:null;
  const press=index=>{shown.current=at===index;setActive(index);};
  const click=(event,index)=>{
    if(index==null||(event.nativeEvent.pointerType==='touch'&&!shown.current))return;
    onOpen(index);
  };
  const keys=event=>{
    const step={ArrowLeft:-1,ArrowRight:1}[event.key];
    if(step){event.preventDefault();setActive(at==null?(step>0?0:count-1):Math.max(0,Math.min(count-1,at+step)));}
    else if(event.key==='Enter'&&at!=null)onOpen(at);
    else if(event.key==='Escape')setActive(null);
  };
  return {active:at,setActive,press,click,keys};
}
const SIDES=[['lobby','Lobby'],['team','Team'],['enemy','Enemy']];
const ZOOM_MIN=10;

export function LobbyTimelineChart({points,view='bars',side='lobby',onOpen=()=>{}}){
  const [ref,measured]=useElementWidth();
  const compact=useIsMobile(),id=useSvgId(),n=points.length;
  const [zoomed,setZoom]=useState(null),zoom=zoomed?.n===n?zoomed.view:[0,n];
  const [svgRef,wheelZoom]=useWheelZoom(),morph=useJustChanged(`${side} ${n}`);
  const {active:picked,setActive,press,click,keys}=useMatchPicker(n,i=>onOpen(points[i].match));
  const values=points.map(p=>p.value),low=Math.min(...values),high=Math.max(...values),pad=Math.max(20,(high-low)*.15);
  const min=Math.max(0,Math.floor((low-pad)/20)*20),max=Math.ceil((high+pad)/20)*20;
  const zoomable=n>=ZOOM_FROM,height=zoomable?240:215,top=16,bottom=height-(zoomable?42:24),left=compact?66:74,right=compact?6:16;
  const width=Math.max(left+right+2,measured||862),plot=width-left-right,[from,to]=zoom,slot=plot/(to-from);
  const y=value=>bottom-(value-min)/(max-min)*(bottom-top),x=i=>left+(i+.5-from)*slot;
  const changeZoom=next=>{setActive(null);setZoom(next&&{n,view:next});};
  wheelZoom.current=zoomable?{view:zoom,setView:changeZoom,total:n,least:ZOOM_MIN,left,width:plot,svgWidth:width}:null;
  const barWidth=Math.max(1.5,Math.min(18,slot*.7));
  const bands=lobbyRankBands(points,min,max),tierAt=value=>(bands.find(band=>value<band.end)??bands.at(-1)).tier;
  const step=[20,50,100,200,500,1000].find(s=>(max-min)/s<=7.5)??2000,ticks=[];
  for(let value=Math.ceil(min/step)*step;value<=max;value+=step)ticks.push(value);
  const tickLabel=value=>{
    const rr=value>=IMMORTAL_POINTS?value-IMMORTAL_POINTS:value%100;
    return avgLabelShort(tierAt(value))+(rr||value>=IMMORTAL_POINTS?` ${rr}`:'');
  };
  const first=Math.max(0,Math.floor(from)),shown=points.slice(first,Math.ceil(to));
  const dates=rrTrendDateTicks(shown,plot,compact?76:120,p=>dateLabel(p)).map(tick=>({...tick,at:x(first+tick.i)})).filter(tick=>tick.at>=left&&tick.at<=width-right);
  const active=picked!=null&&picked+1>from&&picked<to?picked:null,tip=active!=null?points[active]:null;
  const tipX=active!=null?Math.max(left,Math.min(width-right,x(active))):0;
  const indexAt=event=>{
    const box=event.currentTarget.getBoundingClientRect(),py=(event.clientY-box.top)*height/box.height;
    if(zoomable&&py>height-22)return null;
    return Math.max(0,Math.min(n-1,Math.floor(((event.clientX-box.left)*width/box.width-left)/slot+from)));
  };
  const describe=p=>`${dateLabel(p.match)}, ${matchLabel(p.match)}, ${RESULT_TEXT[resultOf(p.match)]}: ${rankLabel(p.rank)}`;
  const line=points.map((p,i)=>`${i?'L':'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const team=tip?.match.exact.team,enemy=tip?.match.exact.enemy,gap=team&&enemy?Math.round(rankPoints(team)-rankPoints(enemy)):null;
  return (
    <div ref={ref} className={FOCUS} tabIndex={0} role="group"
      aria-label={`Average rank by match, ${n} matches, from ${rankLabel(points[0].rank)} to ${rankLabel(points.at(-1).rank)}. Arrow keys go through the matches, Enter opens one.`}
      onKeyDown={keys} onBlur={()=>setActive(null)}>
      <svg ref={svgRef} className={cn('chart-svg lobby-chart lobby-timeline-svg',morph&&'morph')} width={width} height={height} viewBox={`0 0 ${width} ${height}`}
        style={{touchAction:'pan-y'}} onPointerMove={e=>e.pointerType!=='touch'&&setActive(indexAt(e))} onPointerDown={e=>press(indexAt(e))}
        onPointerLeave={e=>e.pointerType!=='touch'&&setActive(null)} onClick={e=>active!=null&&click(e,active)}>
        <defs>
          <clipPath id={id+'plot'}><rect x={left} y={0} width={plot} height={bottom}/></clipPath>
          {[...new Set(points.map(p=>p.rank.tier))].map(tier=>(
            <linearGradient key={tier} id={id+tier} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={rColor(tier)} stopOpacity=".78"/><stop offset="1" stopColor={rColor(tier)} stopOpacity=".18"/></linearGradient>
          ))}
          <linearGradient id={id+'area'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2dd4bf" stopOpacity=".32"/><stop offset="1" stopColor="#2dd4bf" stopOpacity=".03"/></linearGradient>
        </defs>
        <g aria-hidden="true">
        {[...ticks,...(ticks[0]===min?[]:[min])].map(value=><line key={value} className="split" x1={left} y1={y(value)} x2={width-right} y2={y(value)}/>)}
        {ticks.map(value=><text key={value} x={left-8} y={y(value)+4} textAnchor="end">{tickLabel(value)}</text>)}
        <g clipPath={`url(#${id}plot)`}>
          {tip&&<line className="pointer" x1={x(active)} y1={top} x2={x(active)} y2={bottom}/>}
          <g className={cn('layer',view!=='bars'&&'off')}>
              {points.map((p,i)=>{
                const h=Math.max(2,bottom-y(p.value)),r=Math.min(4,barWidth/2);
                return <path key={p.match.matchId??i} className={cn('match-bar',i===active&&'active')} fill={i===active?rColor(p.rank.tier):`url(#${id+p.rank.tier})`}
                  d={`M${(x(i)-barWidth/2).toFixed(1)},${bottom} v${(-h+r).toFixed(1)} a${r},${r} 0 0 1 ${r},${-r} h${(barWidth-2*r).toFixed(1)} a${r},${r} 0 0 1 ${r},${r} v${(h-r).toFixed(1)} Z`}/>;
              })}
              <path className="average-line" d={smoothPath(points.map((p,i)=>[x(i),y(p.rolling)]))}/>
          </g>
          <g className={cn('layer',view==='bars'&&'off')}>
              <path className="area" d={`${line} L${x(n-1).toFixed(1)},${bottom} L${x(0).toFixed(1)},${bottom} Z`} fill={`url(#${id}area)`}/>
              <path className="area-line" d={line}/>
              {tip&&<circle className="ringed" cx={x(active)} cy={y(tip.value)} r={4} fill="#2dd4bf"/>}
          </g>
        </g>
        {dates.map(({i,label,anchor,at})=><text key={i} x={at} y={bottom+(zoomable?16:18)} textAnchor={anchor}>{label}</text>)}
        </g>
        {zoomable&&<ZoomStrip view={zoom} setView={changeZoom} total={n} least={ZOOM_MIN} left={left} width={plot} y={height-18}
          lines={[points.map((p,i)=>[i+.5,(p.value-min)/(max-min)])]}/>}
      </svg>
      <span className="sr-only" aria-live="polite">{tip?describe(tip):''}</span>
      {tip&&(
        <Tip x={tipX} y={Math.max(0,y(tip.value)-46)} width={width} plotMiddle={left+plot/2}>
          <div className="lobby-tip-row main"><span><ResultDot match={tip.match}/><span style={{color:rColor(tip.rank.tier)}}>{rankLabel(tip.rank)}</span></span>
            {gap!=null&&<span className={gap>0?'text-positive':gap<0?'text-negative':undefined}>{gap>0?'+':gap<0?'−':''}{Math.abs(gap)} RR</span>}</div>
          {team&&enemy&&<div className="lobby-tip-row"><span>Team {shortRank(team)}</span><span>Enemy {shortRank(enemy)}</span></div>}
          <div className="lobby-tip-row"><span>{matchLabel(tip.match)}</span><span>{dateLabel(tip.match)}</span></div>
        </Tip>
      )}
    </div>
  );
}

const TREND_POINTS=40;
const TRENDS=[['all','Avg'],['win','Win'],['loss','Loss']];
export function LobbyPerformanceChart({points,metric,trends=['all','win','loss'],onOpen=()=>{}}){
  const [ref,measured]=useElementWidth();
  const compact=useIsMobile(),id=useSvgId(),morph=useJustChanged(`${metric.key} ${points.length}`);
  const {active,setActive,press,click,keys}=useMatchPicker(points.length,i=>onOpen(points[i].match));
  const min=Math.max(0,Math.floor((points[0].value-20)/100)*100),max=Math.ceil((points.at(-1).value+20)/100)*100;
  const axis=lobbyAxis(points.map(p=>p.y),8),height=240,top=28,bottom=height-36,left=compact?36:48,right=compact?14:20;
  const width=Math.max(left+right+2,measured||862);
  const x=value=>left+(value-min)/(max-min)*(width-left-right),y=value=>bottom-(value-axis.min)/(axis.max-axis.min)*(bottom-top);
  const step=max-min>900?200:100,columns=[];
  for(let value=min;value<=max;value+=step)columns.push(value);
  const bands=lobbyRankBands(points,min,max);
  // Lines switched off stay in the picture unseen, so they can come and go softly.
  const curves=['win','loss','all']
    .map(key=>({key,curve:lobbyTrend(key==='all'?points:points.filter(p=>resultOf(p.match)===key))})).filter(c=>c.curve.length>1);
  const tip=active!=null?points[active]:null;
  const nearest=event=>{
    const box=event.currentTarget.getBoundingClientRect(),scale=width/box.width;
    const px=(event.clientX-box.left)*scale,py=(event.clientY-box.top)*scale;
    let best=null,distance=20**2;
    points.forEach((p,i)=>{const d=(x(p.value)-px)**2+(y(p.y)-py)**2;if(d<distance){best=i;distance=d;}});
    return best;
  };
  const describe=p=>`${rankLabel(p.rank)}, ${metric.label} ${metric.text(p.y)}, ${RESULT_TEXT[resultOf(p.match)]}, ${matchLabel(p.match)}, ${dateLabel(p.match)}`;
  const tick=value=>metric.key==='kd'?value.toFixed(axis.ticks[1]-axis.ticks[0]<.1?2:1):metric.text(value);
  const stats=tip?.match.myStats;
  return (
    <div ref={ref} className={FOCUS} tabIndex={0} role="group"
      aria-label={`${metric.label} by average lobby rank, ${points.length} matches from ${rankLabel(points[0].rank)} to ${rankLabel(points.at(-1).rank)}. Arrow keys go through the matches, Enter opens one.`}
      onKeyDown={keys} onBlur={()=>setActive(null)}>
      <svg className={cn('chart-svg lobby-chart lobby-scatter-svg',morph&&'morph',curves.some(c=>trends.includes(c.key))&&'with-trend',tip&&'cursor-pointer')} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true"
        style={{touchAction:'pan-y'}} onPointerMove={e=>e.pointerType!=='touch'&&setActive(nearest(e))} onPointerDown={e=>press(nearest(e))}
        onPointerLeave={e=>e.pointerType!=='touch'&&setActive(null)} onClick={e=>click(e,active)}>
        <defs><linearGradient id={id+'all'} gradientUnits="userSpaceOnUse" x1={left} y1="0" x2={width-right} y2="0"><stop offset="0" stopColor="#818cf8"/><stop offset="1" stopColor="#c084fc"/></linearGradient></defs>
        {columns.map((value,i)=>(
          <g key={value}>
            <line className="split" x1={x(value)} y1={top} x2={x(value)} y2={bottom}/>
            {value>=IMMORTAL_POINTS&&<text x={i===columns.length-1&&compact?width:x(value)} y={top-10} textAnchor={i===columns.length-1&&compact?'end':'middle'}>{value-IMMORTAL_POINTS}{compact?'':' RR'}</text>}
          </g>
        ))}
        {axis.ticks.map(value=><g key={value}><line className="split" x1={left} y1={y(value)} x2={width-right} y2={y(value)}/><text x={left-8} y={y(value)+4} textAnchor="end">{tick(value)}</text></g>)}
        {bands.map(({tier,start,end})=>RANK_ICONS[tier]&&x(end)-x(start)>=18&&<image key={tier} href={RANK_ICONS[tier]} x={(x(start)+x(end))/2-10} y={bottom+9} width={20} height={20}/>)}
        {points.map((p,i)=><circle key={p.match.matchId??i} className={cn('match-dot',resultOf(p.match),i===active&&'active')} cx={0} cy={0} r={i===active?5.8:3.75} style={movedTo(x(p.value),y(p.y))}/>)}
        {curves.map(({key,curve})=><path key={key} className={cn('trend',key,!trends.includes(key)&&'off')} pathLength={1} d={smoothPath(resample(curve.map(p=>[x(p.value),y(p.y)]),TREND_POINTS))} style={key==='all'?{stroke:`url(#${id}all)`}:undefined}/>)}
      </svg>
      <span className="sr-only" aria-live="polite">{tip?describe(tip):''}</span>
      {tip&&(
        <Tip x={x(tip.value)} y={Math.max(0,y(tip.y)-36)} width={width} plotMiddle={width/2}>
          <div className="lobby-tip-row main"><span><ResultDot match={tip.match}/>{metric.text(tip.y)} {metric.label.replace(/^(KAST|HS)%$/,'$1')}</span>
            {Number.isFinite(stats.assists)&&<span className="text-muted-foreground">{stats.kills}/{stats.deaths}/{stats.assists}</span>}</div>
          <div className="lobby-tip-row"><span style={{color:rColor(tip.rank.tier)}}>{rankLabel(tip.rank)}</span><span>{tip.match.mapName}, {dateLabel(tip.match)}</span></div>
        </Tip>
      )}
    </div>
  );
}

function OpenedMatch({match,s,onClose}){
  const maps=useMetadata(loadMatchMapMetadata),agents=useMetadata(loadAgentMetadata);
  return (
    <Dialog open={match!=null} onOpenChange={open=>!open&&onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 pt-12 sm:max-w-[960px]">
        <DialogTitle className="sr-only">{match?`${matchLabel(match)}, ${dateLabel(match)}`:'Match'}</DialogTitle>
        <DialogDescription className="sr-only">The match with both teams.</DialogDescription>
        {match&&<MatchCard m={match} s={s} maps={maps} agents={agents} open onOpenChange={open=>!open&&onClose()}/>}
      </DialogContent>
    </Dialog>
  );
}

const Empty=({children})=><p className="py-10 text-center text-xs text-muted-foreground">{children}</p>;

export function LobbyCharts({s}){
  const [span,setSpan]=useState('all'),[side,setSide]=useState('lobby'),[view,setView]=useState('bars');
  const [metricKey,setMetric]=useState('kast'),[trends,setTrends]=useState(['all','win','loss']);
  const [opened,setOpened]=useState(null);
  const matches=s.lobbyRankMatches||[];
  const all=lobbyTimeline(matches);
  if(all.length<LOBBY_CHART_MIN)return null;
  const metric=LOBBY_METRICS.find(m=>m.key===metricKey);
  const spans=[...SPANS.filter(n=>Number(n)<all.length),'all'],chosen=spans.includes(span)?span:'all';
  const recent=new Set(lastOf(all,chosen).map(p=>p.match));
  const dots=lobbyPerformance(matches,metric).filter(p=>recent.has(p.match));
  const shown=lobbyTimeline(matches,side).filter(p=>recent.has(p.match));
  const rated=chosen==='all'?matches.filter(m=>m.avgRank!=null).length:recent.size;
  const average=shown.length?exactAverage(shown.map(p=>p.rank)):null;
  const toggle=key=>setTrends(trends.includes(key)?trends.filter(k=>k!==key):[...trends,key]);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-lg font-semibold tracking-tight">Charts</h2><p className="mt-0.5 text-xs text-muted-foreground">Click any match to open it.</p></div>
        {spans.length>1&&<Segments value={chosen} options={spans.map(n=>[n,n==='all'?'All':n])} onChange={setSpan} label="How many matches"/>}
      </div>
      <ChartCard id="lobby-performance-title" title="Performance vs. lobby rank" note={`${dots.length} games`} controls={<>
        <LineToggles shown={trends} onToggle={toggle} options={TRENDS.map(([key,text])=>{
          const mean=metricMean(metric,key==='all'?dots:dots.filter(p=>resultOf(p.match)===key));
          return [key,mean!=null&&`${text} ${metric.text(mean)}`];
        })}/>
        <Segments value={metricKey} options={LOBBY_METRICS.map(m=>[m.key,m.label])} onChange={setMetric} label="Statistic"/>
      </>}>
        {dots.length>=LOBBY_CHART_MIN
          ?<LobbyPerformanceChart points={dots} metric={metric} trends={trends} onOpen={setOpened}/>
          :<Empty>Not enough matches with {metric.label} and exact ranks.</Empty>}
      </ChartCard>
      <ChartCard id="lobby-timeline-title" title="Average lobby rank" note={`${shown.length} / ${rated} games`}
        figure={average&&<span className="text-xs font-medium tabular-nums" style={{color:rColor(average.tier)}}>{rankLabel(average)}</span>} controls={<>
          <Segments value={view} options={[['bars','Bars'],['area','Area']]} onChange={setView} label="Chart style"/>
          <Segments value={side} options={SIDES} onChange={setSide} label="Whose average rank"/>
        </>}>
        {shown.length>=2
          ?<LobbyTimelineChart points={shown} view={view} side={side} onOpen={setOpened}/>
          :<Empty>Not enough matches with exact ranks.</Empty>}
      </ChartCard>
      <OpenedMatch match={opened} s={s} onClose={()=>setOpened(null)}/>
    </>
  );
}
