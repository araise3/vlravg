import {useMemo,useState} from 'react';
import {decidedWinRate,rrSigned,winRateLabel,winRateTone} from '@/engine/core.mjs';
import {donutSlice,duoChart} from '@/engine/duo-chart.mjs';
import {ChartCard} from '@/app/ChartCard.jsx';
import {useElementWidth} from '@/app/hooks.js';
import {cn} from '@/lib/utils';

/* Who you queue with (30 Dec 2026, on request): a donut for how much, and
   beside it a table with a bar per teammate, split into wins and losses.
   docs/duo-chart.md */

const SIZE=216,DONUT={inner:78,outer:106,gap:3,round:3};
// Below this width the table goes under the donut, each bar under its row.
const STACKED_BELOW=720;
const plural=(n,word,ending='s')=>`${n} ${n===1?word:word+ending}`;
const matchesText=n=>plural(n,'match','es');
const nameOf=item=>item.other?plural(item.other,'other'):item.name;
const colorOf=item=>`var(--duo-${item.slot||'other'})`;
const record=item=>{const draws=item.games-item.wins-item.losses;return `${item.wins}–${item.losses}${draws?`–${draws}`:''}`;};
const describe=item=>`${item.other?plural(item.other,'other teammate'):`${item.name}#${item.tag}`}: ${matchesText(item.games)}, ${item.wins} won, ${item.losses} lost${item.rrCount?`, ${rrSigned(item.rrTotal,0)} RR`:''}`;
const partClass=(active,i)=>cn('part',active!=null&&active!==i&&'dim');

function Middle({chart,item}){
  const rr=item?.rrCount?item.rrTotal:null;
  return (
    <div className="pointer-events-none absolute inset-0 m-auto flex h-fit w-[132px] flex-col items-center text-center tabular-nums" aria-hidden="true">
      {item&&<span className="max-w-full truncate text-xs font-medium">{nameOf(item)}</span>}
      <span className="text-[28px] leading-9 font-semibold tracking-tight">{item?record(item):chart.matches}</span>
      <span className="text-xs text-muted-foreground">{item?matchesText(item.games):`of ${matchesText(chart.all)}`}</span>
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

// As long as the matches together, against the teammate with the most.
function Bar({item,most}){
  const draws=item.games-item.wins-item.losses;
  return (
    <span className="duo-bar" style={{width:`${(item.games/most*100).toFixed(2)}%`}}>
      {[['win',item.wins],['loss',item.losses],['draw',draws]].map(([kind,n])=>n>0&&<span key={kind} className={kind} style={{flex:`${n} 1 0`}}/>)}
    </span>
  );
}

const TONE={'rank-positive':'text-positive','rank-negative':'text-negative'};
function Rows({chart,active,onActive,stacked}){
  const most=Math.max(...chart.items.map(item=>item.games));
  // One template for the heading and every row, so the columns line up.
  const columns=cn('grid items-center',stacked?'grid-cols-[minmax(0,1fr)_52px_56px_56px] gap-x-2':'grid-cols-[minmax(0,1fr)_56px_minmax(0,1.5fr)_60px_60px] gap-x-4');
  return (
    <div className={cn('min-w-0',stacked?'mt-5':'flex-1')} aria-hidden="true">
      <div className={cn(columns,'pb-2 text-xs text-muted-foreground')}>
        <span>Teammate</span><span className="text-right">Matches</span>{!stacked&&<span/>}<span className="text-right">W–L</span><span className="text-right">Win rate</span>
      </div>
      <ul>
        {chart.items.map((item,i)=>{
          const rate=decidedWinRate(item.wins,item.wins+item.losses),bar=<Bar item={item} most={most}/>;
          return (
            <li key={item.key} className={cn(partClass(active,i),columns,'border-t border-white/[0.06] text-sm tabular-nums',stacked?'gap-y-2 py-2.5':'h-9')}
              style={{'--part':colorOf(item)}} onPointerEnter={()=>onActive(i)} onPointerDown={()=>onActive(i)}>
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="size-2.5 shrink-0 rounded-[3px] bg-(--part)"/>
                <span className={cn('truncate',item.other?'text-muted-foreground':'font-medium')}>{nameOf(item)}</span>
              </span>
              <span className="text-right font-medium">{item.games}</span>
              {!stacked&&bar}
              <span className="text-right text-muted-foreground">{record(item)}</span>
              <span className={cn('text-right font-medium',TONE[winRateTone(rate)])}>{winRateLabel(rate)}</span>
              {stacked&&<span className="col-span-full">{bar}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// What the two parts of a bar mean, drawn like them.
function BarKey(){
  return (
    <span className="flex items-center gap-4 text-xs text-muted-foreground" style={{'--part':'#f4f4f5'}}>
      {[['win','Wins'],['loss','Losses']].map(([kind,text])=><span key={kind} className="flex items-center gap-1.5"><span className="duo-bar"><span className={cn(kind,'w-2.5')}/></span>{text}</span>)}
    </span>
  );
}

export function DuoChart({teammates,parties}){
  const chart=useMemo(()=>duoChart(teammates,parties),[teammates,parties]);
  const [ref,measured]=useElementWidth();
  const [picked,setActive]=useState(null);
  if(!chart)return null;
  const width=measured||828,stacked=width<STACKED_BELOW,count=chart.items.length,active=picked!=null&&picked<count?picked:null;
  const keys=event=>{
    const step={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[event.key];
    if(step){event.preventDefault();setActive(active==null?(step>0?0:count-1):(active+step+count)%count);}
    else if(event.key==='Escape')setActive(null);
  };
  return (
    <ChartCard id="duo-chart-title" title="Matches by teammate" controls={<BarKey/>}
      note={`${matchesText(chart.matches)} with ${plural(chart.teammates,'teammate')}${chart.total>chart.matches?'. A match with several counts for each of them.':''}`}>
      <div className="px-1 pt-3 pb-1">
        <div ref={ref} tabIndex={0} role="group" aria-label={`${matchesText(chart.matches)} by teammate. ${chart.items.map(describe).join('. ')}. Arrow keys go through the teammates.`}
          className={cn('duo-chart rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand',stacked?'flex flex-col items-stretch':'flex items-center gap-10')}
          onKeyDown={keys} onBlur={()=>setActive(null)} onPointerLeave={event=>event.pointerType!=='touch'&&setActive(null)}>
          <div className={stacked?'mx-auto':undefined}><Donut chart={chart} active={active} onActive={setActive}/></div>
          <Rows chart={chart} active={active} onActive={setActive} stacked={stacked}/>
          <span className="sr-only" aria-live="polite">{active==null?'':describe(chart.items[active])}</span>
        </div>
      </div>
    </ChartCard>
  );
}
