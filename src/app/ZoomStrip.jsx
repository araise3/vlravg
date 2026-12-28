import {useRef} from 'react';
import {zoomWindow} from '@/engine/lobby-charts.mjs';

// Charts with fewer matches than this have no strip.
export const ZOOM_FROM=35;
export const ZOOM_HEIGHT=14;

/* The strip below a long chart, after the one in the user's Ascend (28 Dec 2026,
   on request): drag an end to zoom in, the middle to move, a double click shows
   everything again. It is drawn inside the chart's SVG. `view` is [from,to] on a
   scale from 0 to `total`, never narrower than `least`; `lines` are the small
   curves in it, lists of [place on that scale, height from 0 to 1]. */
export function ZoomStrip({view,setView,total,least,left,width,y,lines,step=1,unit='match'}){
  const drag=useRef(null),[from,to]=view,x=at=>left+at/total*width;
  const set=next=>setView(next[0]<=0&&next[1]>=total?null:next);
  const grab=(event,part)=>{
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current={part,at:event.clientX,view};
  };
  const move=event=>{
    if(!drag.current)return;
    event.stopPropagation();
    const svg=event.currentTarget.ownerSVGElement,scale=svg.viewBox.baseVal.width/svg.getBoundingClientRect().width;
    set(zoomWindow(drag.current.view,drag.current.part,(event.clientX-drag.current.at)*scale/width*total,total,least));
  };
  const drop=()=>{drag.current=null;};
  const keys=(event,part)=>{
    const by={ArrowLeft:-step,ArrowRight:step}[event.key];
    if(!by)return;
    event.preventDefault();event.stopPropagation();
    set(zoomWindow(view,part,by,total,least));
  };
  const handlers=part=>({onPointerDown:e=>grab(e,part),onPointerMove:move,onPointerUp:drop,onPointerCancel:drop});
  return (
    <g className="zoom-strip" style={{touchAction:'none'}} onMouseDown={e=>e.preventDefault()} onClick={e=>e.stopPropagation()} onDoubleClick={e=>{e.stopPropagation();setView(null);}}>
      <rect className="track" x={left} y={y} width={width} height={ZOOM_HEIGHT}/>
      {lines.map((line,i)=><path key={i} className="mini" aria-hidden="true" d={line.map(([at,level],k)=>`${k?'L':'M'}${x(at).toFixed(1)},${(y+ZOOM_HEIGHT-2-level*(ZOOM_HEIGHT-4)).toFixed(1)}`).join(' ')}/>)}
      <rect className="window" x={x(from)} y={y} width={x(to)-x(from)} height={ZOOM_HEIGHT} {...handlers('both')}/>
      {[['from',from,'First'],['to',to,'Last']].map(([part,at,name])=>(
        <g key={part} className="handle" tabIndex={0} role="slider" aria-label={`${name} ${unit} shown`} aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(at)}
          onKeyDown={e=>keys(e,part)} {...handlers(part)}>
          <rect x={x(at)-10} y={y-4} width={20} height={ZOOM_HEIGHT+8} fill="transparent"/><rect className="grip" x={x(at)-1.5} y={y+2} width={3} height={ZOOM_HEIGHT-4} rx={1}/>
        </g>
      ))}
    </g>
  );
}
