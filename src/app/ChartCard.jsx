import {useEffect,useId,useState} from 'react';
import {ChartTooltip} from '@/app/shared.jsx';
import {Card} from '@/components/ui/card';

/* The look the lobby rank charts brought from the user's Ascend, shared with
   RR trend and Estimated RR payout since 28 Dec 2026 (on request): a card with
   a thin header, small segment buttons, line switches and a two-line tooltip.
   The styles: .lobby-chart, .lobby-seg and .lobby-tip in index.css. */

export const resultOf=m=>m.won===true?'win':m.won===false?'loss':'draw';

export function Segments({value,options,onChange,label}){
  return (
    <div role="group" aria-label={label} className="lobby-seg">
      {options.map(([key,text])=><button key={key} type="button" aria-pressed={value===key} onClick={()=>onChange(key)}>{text}</button>)}
    </div>
  );
}

// Switches for a chart's lines. An option without a text is left out.
export function LineToggles({options,shown,onToggle}){
  return (
    <div className="lobby-seg checks" role="group" aria-label="Trend lines">
      {options.map(([key,text])=>text&&(
        <button key={key} type="button" role="checkbox" aria-checked={shown.includes(key)} onClick={()=>onToggle(key)} style={{'--line':`var(--lobby-line-${key})`}}>
          <span className="box"><svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true"><path d="M2.5 6.3 5 8.7 9.6 3.5"/></svg></span>{text}
        </button>
      ))}
    </div>
  );
}

export const useSvgId=()=>`chart-${useId().replace(/[^\w-]/g,'')}`;
export function TrendGradient({id}){
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#2dd4bf" stopOpacity=".32"/>
      <stop offset="1" stopColor="#2dd4bf" stopOpacity=".03"/>
    </linearGradient>
  );
}
export const ResultDot=({match})=><span className="size-1.5 shrink-0 rounded-full" style={{background:`var(--lobby-${resultOf(match)})`}}/>;
// Two lines, each with something at both ends.
export function Tip({x,y,width,plotMiddle,children}){
  return <ChartTooltip x={x} y={y} width={width} side={x>plotMiddle?'left':'right'} className="tt-compact lobby-tip">{children}</ChartTooltip>;
}

// True for a moment after `key` changed, from the very render that changed it:
// marks move to their new places then, but not while zooming or resizing.
const MORPH_MS=450;
export function useJustChanged(key){
  const [settled,setSettled]=useState(key);
  useEffect(()=>{
    if(settled===key)return;
    const timer=setTimeout(()=>setSettled(key),MORPH_MS);
    return()=>clearTimeout(timer);
  },[key,settled]);
  return settled!==key;
}
export const movedTo=(x,y)=>({transform:`translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`});

export function ChartCard({id,title,figure,note,controls,children}){
  return (
    <section aria-labelledby={id}>
      <Card className="gap-0 py-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4 max-sm:px-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1"><h2 id={id} className="text-sm font-medium tracking-tight">{title}</h2>{figure}</div>
            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{note}</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">{controls}</div>
        </div>
        <div className="px-4 pt-2 pb-4 max-sm:px-2.5">{children}</div>
      </Card>
    </section>
  );
}
