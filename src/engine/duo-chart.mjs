// Numbers and geometry behind the teammate chart on the Duos page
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

// A point on a circle around 0,0: angle 0 is the top, going clockwise.
const onCircle=(angle,r)=>`${(r*Math.sin(angle)+0).toFixed(2)} ${(-r*Math.cos(angle)+0).toFixed(2)}`;

// A slice with an even gap to its neighbours. Its corners are rounded by a
// round-joined outline of `stroke` in the slice's own colour, so the path
// itself is drawn that much smaller. A sliver gives up the rounding and then
// the gap rather than turning inside out.
export function donutSlice(from,to,{inner,outer,gap,round}){
  const turn=2*Math.PI,room=(to-from)*turn*inner;
  const r=Math.max(.5,Math.min(round,(room-gap)/2-.5)),a=inner+r,b=outer-r;
  const cut=radius=>Math.min((gap/2+r)/radius,(to-from)*turn*.49);
  const angles=radius=>[from*turn+cut(radius),to*turn-cut(radius)];
  const [a0,a1]=angles(a),[b0,b1]=angles(b),large=(from,to)=>to-from>Math.PI?1:0;
  return {stroke:2*r,d:`M${onCircle(b0,b)}A${b} ${b} 0 ${large(b0,b1)} 1 ${onCircle(b1,b)}L${onCircle(a1,a)}A${a} ${a} 0 ${large(a0,a1)} 0 ${onCircle(a0,a)}Z`};
}

// How many matches a row of `width` can show and how far apart they stand: the
// same for every row, so a longer strip means more matches.
export const STRIP_PITCH_MIN=4,STRIP_PITCH_MAX=11;
export function stripScale(items,width){
  const most=Math.max(...items.map(item=>item.results.length));
  const shown=Math.min(most,Math.max(1,Math.floor(width/STRIP_PITCH_MIN)));
  return {shown,pitch:Math.min(STRIP_PITCH_MAX,width/shown),cut:shown<most};
}

// One mark per match from the oldest to the newest: a win stands on the middle
// line, a loss hangs from it, a draw is a dot on it. Only the newest `shown`.
export function matchStrip(results,{pitch,shown,height}){
  const middle=height/2,lines={win:'',loss:'',draw:''};
  results.slice(-shown).forEach((won,i)=>{
    const x=((i+.5)*pitch).toFixed(1);
    const [kind,a,b]=won===true?['win',middle-1.5,1]:won===false?['loss',middle+1.5,height-1]:['draw',middle-1,middle+1];
    lines[kind]+=`M${x} ${a}V${b}`;
  });
  return lines;
}
