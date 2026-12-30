import {useMemo,useState} from 'react';
import {rrSigned} from '@/engine/core.mjs';
import {donutSlice,duoChart,matchTicks,placeLabels} from '@/engine/duo-chart.mjs';
import {ChartCard} from '@/app/ChartCard.jsx';
import {useElementWidth} from '@/app/hooks.js';
import {cn} from '@/lib/utils';

/* The teammate wheel (30 Dec 2026, on request): a pie of who you queue with
   whose edge holds every match, a tick outward for a win and inward for a loss.
   One picture for how much and how it went. docs/duo-chart.md */

const INNER=70,OUTER=106,BASE=125,TICK=11,EDGE=BASE+TICK+4;
const HEIGHT=2*EDGE+12,LABEL_GAP=44;
// Below this width the names go under the wheel instead of around it: beside it
// the widest Riot name (16 W's) needs this much.
const NAMES_BELOW=800;
const plural=(n,word,ending='s')=>`${n} ${n===1?word:word+ending}`;
const matchesText=n=>plural(n,'match','es');
const nameOf=item=>item.other?plural(item.other,'other'):item.name;
const colorOf=item=>`var(--duo-${item.slot||'other'})`;
const record=item=>{const draws=item.games-item.wins-item.losses;return `${item.wins}–${item.losses}${draws?`–${draws}`:''}`;};
const describe=item=>item.other
  ?`${plural(item.other,'other teammate')}: ${matchesText(item.games)}`
  :`${item.name}#${item.tag}: ${matchesText(item.games)}, ${item.wins} won, ${item.losses} lost${item.rrCount?`, ${rrSigned(item.rrTotal,0)} RR`:''}`;

function Middle({chart,item}){
  const rr=item?.rrCount?item.rrTotal:null;
  return (
    <div className="pointer-events-none absolute top-1/2 left-1/2 flex w-[122px] -translate-1/2 flex-col items-center text-center tabular-nums" aria-hidden="true">
      {item&&<span className="max-w-full truncate text-xs font-medium text-foreground">{nameOf(item)}</span>}
      <span className="text-[28px] leading-9 font-semibold tracking-tight">{item?(item.other?item.games:record(item)):chart.matches}</span>
      <span className="text-xs text-muted-foreground">{!item?`of ${matchesText(chart.all)}`:item.other?(item.games===1?'match':'matches'):matchesText(item.games)}</span>
      {rr!=null&&<span className={cn('text-xs font-medium',rr>0?'text-positive':rr<0?'text-negative':'text-muted-foreground')}>{rrSigned(rr,0)} RR</span>}
    </div>
  );
}

function Wheel({chart,active,onActive,width,around}){
  const cx=width/2,cy=HEIGHT/2,labels=around?placeLabels(chart.items,{radius:EDGE,gap:LABEL_GAP,limit:HEIGHT/2-22}):[];
  const tick=Math.max(.75,Math.min(3,2*Math.PI*BASE/chart.total*.5));
  return (
    <svg className="duo-wheel block" width={width} height={HEIGHT} viewBox={`${-cx} ${-cy} ${width} ${HEIGHT}`} aria-hidden="true">
      <circle className="base" r={BASE}/>
      {chart.items.map((item,i)=>{
        const ticks=matchTicks(item,{base:BASE,length:TICK}),label=labels[i],on=active===i;
        const textX=label&&label.side*(EDGE+46);
        return (
          <g key={item.key} className={cn('part',on&&'on',active!=null&&!on&&'dim')} style={{'--part':colorOf(item)}} onPointerEnter={()=>onActive(i)} onPointerDown={()=>onActive(i)}>
            {/* A single slice is a full ring; an arc cannot end where it starts. */}
            {chart.items.length===1
              ?<circle className="slice ring" r={(INNER+OUTER)/2} strokeWidth={OUTER-INNER}/>
              :<path className="slice" d={donutSlice(item.from,item.to,INNER,OUTER)}/>}
            <g strokeWidth={tick} strokeLinecap={tick>1.5?'round':'butt'}>
              {ticks.win&&<path className="tick win" d={ticks.win}/>}
              {ticks.loss&&<path className="tick loss" d={ticks.loss}/>}
              {ticks.draw&&<path className="tick draw" d={ticks.draw}/>}
            </g>
            {/* Unseen, so the pointer needs no aim between slice, ticks and name. */}
            {chart.items.length>1&&<path d={donutSlice(item.from,item.to,INNER,EDGE)} fill="transparent"/>}
            {label&&(
              <>
                <path className="leader" d={`M${label.x.toFixed(1)} ${label.y.toFixed(1)}L${label.side*(EDGE+20)} ${label.at.toFixed(1)}H${label.side*(EDGE+38)}`}/>
                <rect x={label.side>0?EDGE+20:-cx} y={label.at-LABEL_GAP/2} width={Math.max(0,cx-EDGE-20)} height={LABEL_GAP} fill="transparent"/>
                <text className="name" x={textX} y={label.at-2} textAnchor={label.side>0?'start':'end'}>{nameOf(item)}</text>
                <text className="count" x={textX} y={label.at+15} textAnchor={label.side>0?'start':'end'}>{matchesText(item.games)}</text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function NamesBelow({chart,active,onActive}){
  return (
    <ul className="duo-names mt-3 grid grid-cols-2 gap-x-4 px-1" aria-hidden="true">
      {chart.items.map((item,i)=>(
        <li key={item.key} className={cn('part flex h-9 min-w-0 items-center gap-2 text-sm',active!=null&&active!==i&&'dim')} onPointerEnter={()=>onActive(i)} onPointerDown={()=>onActive(i)}>
          <span className="size-2.5 shrink-0 rounded-full" style={{background:colorOf(item)}}/>
          <span className="min-w-0 flex-1 truncate">{nameOf(item)}</span>
          <span className="text-muted-foreground tabular-nums">{item.games}</span>
        </li>
      ))}
    </ul>
  );
}

// What the ticks mean, drawn like them.
function TickKey(){
  return (
    <span className="flex items-center gap-3.5 text-xs text-muted-foreground">
      {[['Win',2,10,1],['Loss',12,20,.45]].map(([text,y1,y2,opacity])=>(
        <span key={text} className="flex items-center gap-1.5">
          <svg width="16" height="22" viewBox="0 0 16 22" aria-hidden="true"><path d="M0 11H16" stroke="rgb(255 255 255 / .2)"/><path d={`M8 ${y1}V${y2}`} stroke="#f4f4f5" strokeWidth="2.5" strokeLinecap="round" opacity={opacity}/></svg>{text}
        </span>
      ))}
    </span>
  );
}

export function DuoChart({teammates,parties}){
  const chart=useMemo(()=>duoChart(teammates,parties),[teammates,parties]);
  const [ref,measured]=useElementWidth();
  const [picked,setActive]=useState(null);
  if(!chart)return null;
  const width=measured||840,around=width>=NAMES_BELOW,count=chart.items.length,active=picked!=null&&picked<count?picked:null;
  const keys=event=>{
    const step={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[event.key];
    if(step){event.preventDefault();setActive(active==null?(step>0?0:count-1):(active+step+count)%count);}
    else if(event.key==='Escape')setActive(null);
  };
  return (
    <ChartCard id="duo-chart-title" title="Matches by teammate" controls={<TickKey/>}
      note={`${matchesText(chart.matches)} with ${plural(chart.teammates,'teammate')}${chart.total>chart.matches?'. A match with several counts for each of them.':''}`}>
      <div ref={ref} tabIndex={0} role="group" aria-label={`${matchesText(chart.matches)} by teammate. ${chart.items.map(describe).join('. ')}. Arrow keys go through the teammates.`}
        className="rounded-md py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        onKeyDown={keys} onBlur={()=>setActive(null)} onPointerLeave={event=>event.pointerType!=='touch'&&setActive(null)}>
        <div className="relative">
          <Wheel chart={chart} active={active} onActive={setActive} width={width} around={around}/>
          <Middle chart={chart} item={active==null?null:chart.items[active]}/>
        </div>
        {!around&&<NamesBelow chart={chart} active={active} onActive={setActive}/>}
        <span className="sr-only" aria-live="polite">{active==null?'':describe(chart.items[active])}</span>
      </div>
    </ChartCard>
  );
}
