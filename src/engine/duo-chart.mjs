// Numbers and geometry behind the teammate wheel on the Duos page
// (docs/duo-chart.md).
export const DUO_CHART_MAX=6;          // teammates with a colour of their own
export const DUO_CHART_MIN_MATCHES=2;
export const DUO_CHART_MIN_SHARE=.05;

// `teammates`: the engine's allTeammates. `parties`: its partySizeData, where
// size 1 is solo. A match with two teammates counts for both, so the slices
// split `total` (matches times teammates), not `matches`. Each item's
// `results` run from its oldest match to its newest. null when no teammate has
// enough matches to be named.
export function duoChart(teammates,parties){
  const sorted=[...teammates].sort((a,b)=>b.games-a.games||b.wins-a.wins);
  const total=sorted.reduce((sum,t)=>sum+t.games,0);
  const least=Math.max(DUO_CHART_MIN_MATCHES,total*DUO_CHART_MIN_SHARE);
  const named=sorted.filter(t=>t.games>=least).slice(0,DUO_CHART_MAX);
  if(!named.length)return null;
  const oldestFirst=list=>[...list].sort((a,b)=>a.at-b.at).map(result=>result.won);
  const items=named.map((t,i)=>({key:t.key,name:t.name,tag:t.tag,slot:i+1,games:t.games,wins:t.wins,losses:t.decided-t.wins,
    rrTotal:t.rrTotal,rrCount:t.rrCount,results:oldestFirst(t.results||[])}));
  const rest=sorted.slice(named.length);
  if(rest.length)items.push({key:'other',other:rest.length,slot:0,games:rest.reduce((sum,t)=>sum+t.games,0),
    results:oldestFirst(rest.flatMap(t=>t.results||[]))});
  let at=0;
  for(const item of items){item.share=item.games/total;item.from=at;at+=item.share;item.to=at;}
  items.at(-1).to=1;
  const matches=parties.reduce((sum,p)=>sum+(p.tier>1?p.total:0),0);
  return {items,total,teammates:sorted.length,matches,all:parties.reduce((sum,p)=>sum+p.total,0)};
}

// A point on a circle around 0,0: share 0 is the top, going clockwise.
export function onCircle(share,r){
  const angle=(share-.25)*2*Math.PI;
  return [r*Math.cos(angle),r*Math.sin(angle)];
}
const at=(share,r)=>onCircle(share,r).map(v=>(v+0).toFixed(2)).join(' ');

export function donutSlice(from,to,inner,outer){
  const large=to-from>.5?1:0;
  return `M${at(from,outer)}A${outer} ${outer} 0 ${large} 1 ${at(to,outer)}L${at(to,inner)}A${inner} ${inner} 0 ${large} 0 ${at(from,inner)}Z`;
}

// One tick per match along the slice's edge, oldest first: outward from the
// base circle for a win, inward for a loss, a short one across it for a draw.
export function matchTicks({from,to,results},{base,length}){
  const step=(to-from)/results.length,lines={win:'',loss:'',draw:''};
  results.forEach((won,i)=>{
    const share=from+(i+.5)*step;
    const [kind,a,b]=won===true?['win',base,base+length]:won===false?['loss',base,base-length]:['draw',base-2,base+2];
    lines[kind]+=`M${at(share,a)}L${at(share,b)}`;
  });
  return lines;
}

// Names beside the wheel: each at its slice's height where there is room,
// pushed apart by at least `gap` and kept between -limit and limit.
export function placeLabels(items,{radius,gap,limit}){
  const labels=items.map((item,index)=>{
    const [x,y]=onCircle((item.from+item.to)/2,radius);
    return {index,side:x<0?-1:1,x,y,at:y};
  });
  for(const side of [-1,1]){
    const list=labels.filter(l=>l.side===side).sort((a,b)=>a.y-b.y);
    list.forEach((l,i)=>{l.at=Math.max(i?list[i-1].at+gap:-limit,l.y);});
    for(let i=list.length-1;i>=0;i--)list[i].at=Math.min(i===list.length-1?limit:list[i+1].at-gap,list[i].at);
  }
  return labels;
}
