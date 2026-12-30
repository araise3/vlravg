import {useMemo,useState} from 'react';
import {rrSigned} from '@/engine/core.mjs';
import {donutSlice,duoChart,matchStrip,stripScale} from '@/engine/duo-chart.mjs';
import {ChartCard} from '@/app/ChartCard.jsx';
import {useElementWidth} from '@/app/hooks.js';
import {cn} from '@/lib/utils';

/* Who you queue with (30 Dec 2026, on request): a donut for how much, and
   beside it a row per teammate with every match, a win up and a loss down.
   docs/duo-chart.md */

const SIZE=216,DONUT={inner:78,outer:106,gap:3,round:3};
const STRIP_HEIGHT=24;
// Below this width the rows go under the donut, each strip under its name.
const STACKED_BELOW=680;
// Column widths and gaps of a row beside the donut; the strip gets the rest.
const NAME=148,COUNT=52,GAP=24,DONUT_GAP=44;
const plural=(n,word,ending='s')=>`${n} ${n===1?word:word+ending}`;
const matchesText=n=>plural(n,'match','es');
const nameOf=item=>item.other?plural(item.other,'other'):item.name;
const colorOf=item=>`var(--duo-${item.slot||'other'})`;
const record=item=>{const draws=item.games-item.wins-item.losses;return `${item.wins}–${item.losses}${draws?`–${draws}`:''}`;};
const describe=item=>item.other
  ?`${plural(item.other,'other teammate')}: ${matchesText(item.games)}`
  :`${item.name}#${item.tag}: ${matchesText(item.games)}, ${item.wins} won, ${item.losses} lost${item.rrCount?`, ${rrSigned(item.rrTotal,0)} RR`:''}`;
const partClass=(active,i)=>cn('part',active!=null&&active!==i&&'dim');

function Middle({chart,item}){
  const rr=item?.rrCount?item.rrTotal:null;
  return (
    <div className="pointer-events-none absolute inset-0 m-auto flex h-fit w-[132px] flex-col items-center text-center tabular-nums" aria-hidden="true">
      {item&&<span className="max-w-full truncate text-xs font-medium">{nameOf(item)}</span>}
      <span className="text-[28px] leading-9 font-semibold tracking-tight">{item?(item.other?item.games:record(item)):chart.matches}</span>
      <span className="text-xs text-muted-foreground">{!item?`of ${matchesText(chart.all)}`:item.other?(item.games===1?'match':'matches'):matchesText(item.games)}</span>
      {rr!=null&&<span className={cn('text-xs font-medium',rr>0?'text-positive':rr<0?'text-negative':'text-muted-foreground')}>{rrSigned(rr,0)} RR</span>}
    </div>
  );
}

function Donut({chart,active,onActive}){
  const {inner,outer}=DONUT;
  return (
    <div className="relative shrink-0" style={{width:SIZE,height:SIZE}}>
      <svg className="duo-donut block" width={SIZE} height={SIZE} viewBox={`${-SIZE/2} ${-SIZE/2} ${SIZE} ${SIZE}`} aria-hidden="true">
        {chart.items.map((item,i)=>{
          const slice=donutSlice(item.from,item.to,DONUT);
          return (
            <g key={item.key} className={partClass(active,i)} style={{'--part':colorOf(item)}} onPointerEnter={()=>onActive(i)} onPointerDown={()=>onActive(i)}>
              {/* A single slice is a full ring; an arc cannot end where it starts. */}
              {chart.items.length===1
                ?<circle className="slice ring" r={(inner+outer)/2} strokeWidth={outer-inner}/>
                :<path className="slice" d={slice.d} strokeWidth={slice.stroke}/>}
            </g>
          );
        })}
      </svg>
      <Middle chart={chart} item={active==null?null:chart.items[active]}/>
    </div>
  );
}

function Strip({item,scale,width}){
  const marks=matchStrip(item.results,{...scale,height:STRIP_HEIGHT}),middle=STRIP_HEIGHT/2;
  const length=Math.min(item.results.length,scale.shown)*scale.pitch;
  return (
    <svg className="duo-strip block" width={width} height={STRIP_HEIGHT} strokeWidth={Math.min(5,scale.pitch*.6)}>
      <path className="axis" d={`M0 ${middle}H${length.toFixed(1)}`} strokeWidth="1"/>
      {['win','loss','draw'].map(kind=>marks[kind]&&<path key={kind} className={kind} d={marks[kind]}/>)}
    </svg>
  );
}

function Rows({chart,active,onActive,scale,width,stacked}){
  const columns=stacked?undefined:{gridTemplateColumns:`${NAME}px ${COUNT}px ${width}px`,columnGap:GAP};
  return (
    <div className={cn('min-w-0',stacked?'mt-5':'flex-1')} aria-hidden="true">
      {!stacked&&(
        <div className="grid pb-1.5 text-xs text-muted-foreground" style={columns}>
          <span>Teammate</span><span className="text-right">Matches</span><span>{scale.cut?`Last ${scale.shown} matches, oldest to newest`:'Oldest to newest'}</span>
        </div>
      )}
      <ul className={stacked?'space-y-3':undefined}>
        {chart.items.map((item,i)=>(
          <li key={item.key} className={cn(partClass(active,i),'grid items-center text-sm',stacked?'grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1':'h-9')}
            style={{...columns,'--part':colorOf(item)}} onPointerEnter={()=>onActive(i)} onPointerDown={()=>onActive(i)}>
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="size-2.5 shrink-0 rounded-[3px] bg-(--part)"/>
              <span className={cn('truncate',item.other?'text-muted-foreground':'font-medium')}>{nameOf(item)}</span>
            </span>
            <span className="text-right tabular-nums">{item.games}</span>
            <span className={stacked?'col-span-2':undefined}><Strip item={item} scale={scale} width={width}/></span>
          </li>
        ))}
      </ul>
      {stacked&&<p className="mt-3 text-xs text-muted-foreground">{scale.cut?`Last ${scale.shown} matches with each, oldest to newest`:'Oldest to newest'}</p>}
    </div>
  );
}

// What the marks mean, drawn like them.
function MarkKey(){
  return (
    <span className="flex items-center gap-4 text-xs text-muted-foreground">
      {[['Win',[true,true,true],'#f4f4f5'],['Loss',[false,false,false]]].map(([text,results,color])=>(
        <span key={text} className="flex items-center gap-2" style={{'--part':color}}>
          <Strip item={{results}} scale={{pitch:5,shown:3}} width={15}/>{text}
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
  const width=measured||828,stacked=width<STACKED_BELOW,count=chart.items.length,active=picked!=null&&picked<count?picked:null;
  const stripWidth=stacked?width:width-SIZE-DONUT_GAP-NAME-COUNT-2*GAP,scale=stripScale(chart.items,stripWidth);
  const keys=event=>{
    const step={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[event.key];
    if(step){event.preventDefault();setActive(active==null?(step>0?0:count-1):(active+step+count)%count);}
    else if(event.key==='Escape')setActive(null);
  };
  return (
    <ChartCard id="duo-chart-title" title="Matches by teammate" controls={<MarkKey/>}
      note={`${matchesText(chart.matches)} with ${plural(chart.teammates,'teammate')}${chart.total>chart.matches?'. A match with several counts for each of them.':''}`}>
      <div className="px-1 pt-3 pb-1">
        <div ref={ref} tabIndex={0} role="group" aria-label={`${matchesText(chart.matches)} by teammate. ${chart.items.map(describe).join('. ')}. Arrow keys go through the teammates.`}
          className={cn('duo-chart rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand',stacked?'flex flex-col items-stretch':'flex items-center')}
          style={stacked?undefined:{gap:DONUT_GAP}}
          onKeyDown={keys} onBlur={()=>setActive(null)} onPointerLeave={event=>event.pointerType!=='touch'&&setActive(null)}>
          <div className={stacked?'mx-auto':undefined}><Donut chart={chart} active={active} onActive={setActive}/></div>
          <Rows chart={chart} active={active} onActive={setActive} scale={scale} width={stripWidth} stacked={stacked}/>
          <span className="sr-only" aria-live="polite">{active==null?'':describe(chart.items[active])}</span>
        </div>
      </div>
    </ChartCard>
  );
}
