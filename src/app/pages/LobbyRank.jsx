import {avgLabel,avgLabelShort,lobbyRankText,lobbyTeamsChartRows,lobbyTeamsGapLabel,PARTY_LABELS,setLobbyRankPartySize,tierRR} from '@/engine/core.mjs';
import {RANK_ICONS} from '@/engine/rank-icons.mjs';
import {useId,useRef,useState} from 'react';
import {useElementWidth,useEngine,useIsMobile} from '@/app/hooks.js';
import {ChartFrame,ChartTooltip,EmptyState,PageHeading,PartySizeFilter,PlacementToggle,RankIcon,TableSection} from '@/app/shared.jsx';
import {PerformanceTable} from '@/app/pages/Duos.jsx';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';

// Chronological rated-lobby matches for the Lobby Rank tab, respecting its party-size filter.
// Each point carries both that game's lobby average (`value`) and the cumulative running
// average across games 1..k (`cumAvg`), which smooths out as more games come in.
export function lobbyRankGameSeries(matches,partySize=0){
  let sum=0;
  return (matches||[])
    .filter(m=>(!partySize||(m.partySize||1)===partySize)&&m.avgRank!=null&&Number.isFinite(m.avgRank)&&Math.round(m.avgRank)>=3)
    .sort((a,b)=>(a.startedAtMs||0)-(b.startedAtMs||0))
    .map((match,i)=>{
      sum+=match.avgRank;
      return{game:i+1,match,value:match.avgRank,cumAvg:sum/(i+1)};
    });
}

// Monotone cubic Hermite spline (Fritsch-Carlson) so the running-average curve
// stays smooth without overshooting between points.
export function smoothSvgPath(pts){
  const n=pts.length;
  if(!n)return'';
  if(n===1)return`M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  if(n===2)return`M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)} L${pts[1][0].toFixed(1)},${pts[1][1].toFixed(1)}`;
  const dx=[],dy=[],m=[];
  for(let i=0;i<n-1;i++){
    dx.push(pts[i+1][0]-pts[i][0]);
    dy.push(pts[i+1][1]-pts[i][1]);
    m.push(dx[i]?dy[i]/dx[i]:0);
  }
  const t=new Array(n);
  t[0]=m[0];
  t[n-1]=m[n-2];
  for(let i=1;i<n-1;i++){
    if(m[i-1]*m[i]<=0)t[i]=0;
    else t[i]=2/(1/m[i-1]+1/m[i]);
  }
  let d=`M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for(let i=0;i<n-1;i++){
    const h=dx[i]/3;
    const c1x=pts[i][0]+h,c1y=pts[i][1]+t[i]*h;
    const c2x=pts[i+1][0]-h,c2y=pts[i+1][1]-t[i+1]*h;
    d+=` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${pts[i+1][0].toFixed(1)},${pts[i+1][1].toFixed(1)}`;
  }
  return d;
}

// Evenly spaced 1-based game numbers along the X-axis, always showing the first and last game.
export function lobbyRankGameTicks(count,plotWidth,minGap){
  if(count<=0)return[];
  if(count===1)return[{i:0,label:'1',anchor:'middle'}];
  const maxTicks=Math.max(2,Math.floor(plotWidth/minGap)+1);
  const rawStep=(count-1)/(maxTicks-1);
  const base=Math.pow(10,Math.floor(Math.log10(Math.max(1,rawStep))));
  const step=[1,2,5,10].map(m=>m*base).find(s=>s>=rawStep)||Math.ceil(rawStep);
  const indices=[0];
  for(let g=step;g<count;g+=step){
    if(g===1)continue;
    if((count-g)/Math.max(1,count-1)*plotWidth<minGap*0.7)break;
    indices.push(g-1);
  }
  indices.push(count-1);
  return indices.map((i,k)=>({i,label:String(i+1),anchor:k===0?'start':i===count-1?'end':'middle'}));
}

// Whole-tier bands covering [min, max], snapped to half-tier boundaries (tier - 0.5 .. tier + 0.5).
export function lobbyRankBands(low,high){
  const minTier=Math.max(3,Math.min(27,Math.round(low)));
  const maxTier=Math.max(minTier,Math.min(27,Math.round(high)));
  const min=minTier-0.5,max=maxTier+0.5;
  const bands=[];
  for(let tier=minTier;tier<=maxTier;tier++)bands.push({tier,start:tier-0.5,end:tier+0.5});
  return{min,max,bands};
}

export function LobbyRankByGamesChart({matches,partySize=0}){
  const [ref,measured]=useElementWidth();
  const [active,setActive]=useState(null);
  const [heading,setHeading]=useState(null);
  const lastPointerX=useRef(null);
  const fillId=`lobby-rank-games-fill-${useId().replace(/[^\w-]/g,'')}`;
  const compact=useIsMobile();
  const points=lobbyRankGameSeries(matches,partySize);
  if(!points.length)return null;
  const values=points.map(p=>p.value);
  const low=Math.min(...values),high=Math.max(...values);
  const mean=points[points.length-1].cumAvg;
  const {min,max,bands}=lobbyRankBands(low,high);
  const height=compact?240:280,top=18,bottom=height-26;
  const left=compact?62:76,right=compact?10:16;
  const width=Math.max(left+right+2,measured||872),plotWidth=width-left-right;
  const y=value=>bottom-(value-min)/(max-min)*(bottom-top);
  const x=i=>points.length===1?left+plotWidth/2:left+i*plotWidth/(points.length-1);
  const spacing=points.length>1?plotWidth/(points.length-1):plotWidth;
  const dotRadius=spacing>=12?3:spacing>=6?2.5:2;
  const bandHeight=(bottom-top)/bands.length;
  const labelEvery=bandHeight>=16?1:Math.ceil(16/bandHeight);
  const rankLines=bands.slice(1).map(b=>b.start);
  const gameTicks=lobbyRankGameTicks(points.length,plotWidth,compact?44:60);
  const curveCoords=points.map((p,i)=>[x(i),y(p.cumAvg)]);
  const line=smoothSvgPath(curveCoords);
  const dateLabel=m=>Number.isFinite(m.startedAtMs)?new Date(m.startedAtMs).toLocaleDateString(undefined,{month:'short',day:'numeric'}):'Date unavailable';
  const matchLabel=m=>[m.mapName??m.map,Number.isInteger(m.myR)&&Number.isInteger(m.opR)?`${m.myR}–${m.opR}`:null].filter(Boolean).join(', ');
  const resultClass=m=>m.won===true?'win':m.won===false?'loss':'draw';
  const tip=active!=null?(()=>{
    const {game,match,value,cumAvg}=points[active];
    return{game,match,value,cumAvg,avgTier:tierRR(cumAvg).tier,gameTier:tierRR(value).tier,xx:x(active),yyAvg:y(cumAvg),yyGame:y(value)};
  })():null;
  const pointerMove=event=>{
    const dx=lastPointerX.current==null?0:event.clientX-lastPointerX.current;
    lastPointerX.current=event.clientX;
    if(dx)setHeading(dx>0?'right':'left');
    const bounds=event.currentTarget.getBoundingClientRect();
    const plotX=(event.clientX-bounds.left)*width/bounds.width;
    if(plotX<left-spacing/2||plotX>width-right+spacing/2){setActive(null);return;}
    setActive(points.length===1?0:Math.max(0,Math.min(points.length-1,Math.round((plotX-left)/spacing))));
  };
  return (
    <div ref={ref} className="relative" role="region" aria-label="Average lobby rank by games" tabIndex={0}>
      <svg className="chart-svg rr-trend-svg lobby-rank-games-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}
        aria-label={`Cumulative average lobby rank across ${points.length} ${points.length===1?'game':'games'}, converging to ${lobbyRankText(mean)}`}
        onPointerMove={pointerMove} onPointerDown={pointerMove} onPointerLeave={()=>{setActive(null);lastPointerX.current=null;}} style={{touchAction:'pan-y'}}>
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--series-1)" stopOpacity=".2"/>
            <stop offset="1" stopColor="var(--series-1)" stopOpacity="0"/>
          </linearGradient>
        </defs>
        {bands.map(({start,end},index)=>(bands.length-1-index)%2===1&&(
          <rect key={`wash-${start}`} className="rank-band" x={left} y={y(end)} width={plotWidth} height={y(start)-y(end)} aria-hidden="true"/>
        ))}
        {bands.map(({start,end,tier},index)=>{
          if((bands.length-1-index)%labelEvery!==0)return null;
          const mid=(y(end)+y(start))/2;
          return (
            <g key={tier} aria-hidden="true">
              {RANK_ICONS[tier]&&<image href={RANK_ICONS[tier]} x={4} y={mid-8} width={16} height={16}/>}
              <text x={24} y={mid+4} className="rank-tick">{avgLabelShort(tier)}</text>
            </g>
          );
        })}
        {rankLines.map(value=><line key={value} className="grid rank-line" x1={left} y1={y(value)} x2={width-right} y2={y(value)}/>)}
        <line className="baseline" x1={left} y1={bottom} x2={width-right} y2={bottom}/>
        {gameTicks.map(({i,label,anchor})=><text key={i} x={x(i)} y={bottom+17} textAnchor={anchor} aria-hidden="true">{label}</text>)}
        {points.length>1&&<path d={`${line} L${x(points.length-1).toFixed(1)},${bottom} L${x(0).toFixed(1)},${bottom} Z`} fill={`url(#${fillId})`} aria-hidden="true"/>}
        {points.map(({value},i)=>(
          <circle key={`g-${i}`} className="game-scatter" cx={x(i)} cy={y(value)} r={dotRadius} fill="var(--chart-muted)" fillOpacity={active===i?0:.42} aria-hidden="true"/>
        ))}
        {points.length>1&&<path className="line" d={line}/>}
        {points.length===1&&<circle className="cursor-point" cx={x(0)} cy={y(mean)} r={4.5} aria-hidden="true"/>}
        {tip&&(
          <g aria-hidden="true">
            <line className="hover-line" x1={tip.xx} y1={top} x2={tip.xx} y2={bottom}/>
            <circle className={`result-point ${resultClass(tip.match)}`} cx={tip.xx} cy={tip.yyGame} r={4}/>
            <circle className="cursor-point" cx={tip.xx} cy={tip.yyAvg} r={5}/>
          </g>
        )}
        {points.map(({game,match,value,cumAvg},i)=>{
          const result=match.won===true?'Win':match.won===false?'Loss':'Draw';
          const label=`After game ${game} of ${points.length}, ${dateLabel(match)}, ${matchLabel(match)}, ${result}: running average ${lobbyRankText(cumAvg)}, this game ${lobbyRankText(value)}`;
          return (
            <g key={i} tabIndex={0} aria-label={label} onFocus={()=>{setHeading(null);setActive(i);}} onBlur={()=>setActive(null)}>
              <circle cx={x(i)} cy={y(cumAvg)} r={Math.min(11,Math.max(3,spacing/2))} fill="transparent"/>
            </g>
          );
        })}
      </svg>
      {tip&&(
        <ChartTooltip x={tip.xx} y={Math.max(0,tip.yyAvg-34)} width={width} side={heading==='right'?'left':heading==='left'?'right':undefined} className="tt-compact">
          <div className="tt-row"><span className="tt-value">Game {tip.game}</span>
            {matchLabel(tip.match)&&<span className="tt-muted">{matchLabel(tip.match)}</span>}</div>
          <div className="tt-row"><RankIcon tier={tip.avgTier} size={14}/><span className="tt-value">{lobbyRankText(tip.cumAvg,true)}</span><span className="tt-muted">avg</span></div>
          <div className="tt-row"><RankIcon tier={tip.gameTier} size={14}/><span>{lobbyRankText(tip.value,true)}</span><span className="tt-muted">game</span></div>
        </ChartTooltip>
      )}
    </div>
  );
}

// Dot plot: one row per lobby-rank group on a shared rank axis, your team's and
// the enemy team's average rated rank joined by a line, gap labelled in RR.
// Wide: label column, track, gap label in one line per group. Compact (phones):
// label and gap on one line with a full-width track beneath, so no scrolling.
function LobbyTeamsSvg({data,compact}){
  const [active,setActive]=useState(null);
  const boxRef=useRef(null);
  const values=data.flatMap(r=>[r.team,r.enemy]).filter(v=>v!=null);
  const lo=Math.floor(Math.min(...values))-.5,hi=Math.ceil(Math.max(...values))+.5;
  const width=compact?360:900,left=compact?14:196,right=compact?14:112,top=10;
  const rowHeight=compact?58:44,axis=30,plotRight=width-right,plotBottom=top+data.length*rowHeight;
  const x=v=>left+(v-lo)/(hi-lo)*(plotRight-left);
  // Whole tiers centre each division. Label every tier that fits, else every division I.
  const every=[1,3,6,9].find(step=>(plotRight-left)/(hi-lo)*step>=(compact?46:56))||12;
  const ticks=[];
  for(let tier=Math.ceil(lo);tier<=hi;tier++)if(!(tier%every))ticks.push(tier);
  const rankText=v=>lobbyRankText(v);
  // The gap in words: RR below Immortal, direction only from Immortal 1 up.
  const gapText=r=>r.gap===0?'Both teams even':`${r.gap>0?'Enemy':'Your team'} ${r.gapInRR?Math.abs(r.gap)+' RR ':''}higher`;
  const scale=()=>{const box=boxRef.current?.querySelector('svg')?.getBoundingClientRect();return box?box.width/width:1;};
  const tip=active!=null?data[active]:null;
  const tipMid=tip?(compact?top+active*rowHeight+40:top+active*rowHeight+rowHeight/2):0;
  const tipX=tip?x(Math.max(tip.team??-Infinity,tip.enemy??-Infinity))*scale():null;
  return (
    <div ref={boxRef} className="relative" onPointerLeave={()=>setActive(null)}>
    <svg className={`chart-svg lobby-teams-svg ${compact?'compact':'wide'}`} viewBox={`0 0 ${width} ${plotBottom+axis}`} role="group"
      aria-label="Average rank of rated players on your team and the enemy team, by lobby rank">
      {ticks.map(tier=>(
        <g key={tier}>
          <line x1={x(tier)} y1={top} x2={x(tier)} y2={plotBottom} className="grid"/>
          <text x={x(tier)} y={plotBottom+18} textAnchor="middle" className="tick">{avgLabelShort(tier)}</text>
        </g>
      ))}
      {data.map((r,i)=>{
        const rowTop=top+i*rowHeight,mid=compact?rowTop+40:rowTop+rowHeight/2,labelY=compact?rowTop+17:mid-2;
        const matches=`${r.total} ${r.total===1?'match':'matches'}`;
        const detail=`${avgLabel(r.tier)} lobbies, ${matches}. `+
          `Your team: ${r.team==null?'no rated data':rankText(r.team)}. Enemy team: ${r.enemy==null?'no rated data':rankText(r.enemy)}. `+
          (r.gap==null?'':gapText(r)+'.');
        const icon=RANK_ICONS[r.tier<=2?0:r.tier],size=compact?18:24,iconX=compact?2:4,textX=iconX+size+8;
        return (
          <g key={r.tier} className="row" tabIndex={0} role="img" aria-label={detail}
            onPointerEnter={()=>setActive(i)} onFocus={()=>setActive(i)} onBlur={()=>setActive(null)}>
            <rect x={0} y={rowTop+2} width={width} height={rowHeight-4} rx={6} className="row-hit"/>
            {icon&&<image href={icon} x={iconX} y={labelY-(compact?13:10)} width={size} height={size}/>}
            <text x={textX} y={labelY} className="label">{avgLabel(r.tier)}{compact&&<tspan className="count" dx={6}>{matches}</tspan>}</text>
            {!compact&&<text x={textX} y={mid+13} className="count">{matches}</text>}
            {r.team!=null&&r.enemy!=null&&<line x1={x(r.team)} y1={mid} x2={x(r.enemy)} y2={mid} className="gap"/>}
            {r.team!=null&&<circle cx={x(r.team)} cy={mid} r={6} className="dot team"/>}
            {r.enemy!=null&&<circle cx={x(r.enemy)} cy={mid} r={6} className="dot enemy"/>}
            <text x={width-4} y={compact?labelY:mid+4} textAnchor="end" className="diff">{lobbyTeamsGapLabel(r.gap,r.gapInRR)}</text>
          </g>
        );
      })}
    </svg>
    {tip&&(
      <ChartTooltip x={tipX} y={Math.max(0,tipMid*scale()-28)} width={boxRef.current?.clientWidth}>
        <div className="tt-muted">{avgLabel(tip.tier)} lobbies ({tip.total} {tip.total===1?'match':'matches'})</div>
        <div className="tt-row"><span className="tt-key" style={{background:'var(--series-1)'}}/><span className="tt-value">{tip.team==null?'—':rankText(tip.team)}</span> your team</div>
        <div className="tt-row"><span className="tt-key" style={{background:'var(--chart-loss)'}}/><span className="tt-value">{tip.enemy==null?'—':rankText(tip.enemy)}</span> enemy</div>
        {tip.gap!=null&&<div className="tt-muted">{gapText(tip)}</div>}
      </ChartTooltip>
    )}
    </div>
  );
}

export function LobbyRankPage(){
  const s=useEngine();
  const ready=s.analysisState==='ready';
  const hasRanks=ready&&s.allMatches.length>0&&s.lobbyRankData.length>0;
  const showFilters=ready&&s.statMatches.some(m=>m.myStats&&m.avgRank!=null&&Math.round(m.avgRank)>=3);
  const chartRows=lobbyTeamsChartRows(s.lobbyRankData).filter(r=>r.team!=null||r.enemy!=null);
  const gameSeries=hasRanks?lobbyRankGameSeries(s.statMatches,s.lobbyRankPartySize):[];
  const gameMean=gameSeries.length?gameSeries.reduce((sum,p)=>sum+p.value,0)/gameSeries.length:null;
  const empty=s.analysisState==='loading'?'Loading this player’s matches…':ready
    ?(s.lobbyRankPartySize&&s.lobbyRankFilteredMatchCount===0
      ?`No ${PARTY_LABELS[s.lobbyRankPartySize]||s.lobbyRankPartySize+'-Stack'} matches found for these filters.`
      :s.allMatches.length?'No rank breakdown available for these filters. Try another act or include placements.':'No matches found for this season. Try another act.')
    :'Search for a player above to explore their rank breakdown.';
  return (
    <main aria-labelledby="lobby-rank-title" className="space-y-6">
      <PageHeading id="lobby-rank-title" title="Lobby Rank"/>
      {showFilters&&(
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PartySizeFilter value={s.lobbyRankPartySize} available={s.partySizeAvailability['lobby-rank-party-size']} onChange={setLobbyRankPartySize}/>
          <PlacementToggle/>
        </div>
      )}
      {hasRanks&&<TableSection label="Performance by lobby rank"><PerformanceTable id="sg-rank-overview" rows={s.lobbyRankData}/></TableSection>}
      {hasRanks&&gameSeries.length>0&&(
        <section aria-labelledby="lobby-rank-games-title">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <CardTitle><h2 id="lobby-rank-games-title">Average lobby rank by games</h2></CardTitle>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
                <span className="inline-flex items-center gap-1.5" aria-hidden="true"><span className="h-0.5 w-3.5 rounded-full" style={{background:'var(--series-1)'}}/>Running avg</span>
                <span className="inline-flex items-center gap-1.5" aria-hidden="true"><span className="size-2 rounded-full opacity-50" style={{background:'var(--chart-muted)'}}/>Each game</span>
                <span>Avg {lobbyRankText(gameMean,true)}, {gameSeries.length} {gameSeries.length===1?'game':'games'}</span>
              </div>
            </CardHeader>
            <CardContent>
              <ChartFrame>
                <LobbyRankByGamesChart matches={s.statMatches} partySize={s.lobbyRankPartySize}/>
              </ChartFrame>
            </CardContent>
          </Card>
        </section>
      )}
      {hasRanks&&chartRows.length>0&&(
        <section aria-labelledby="lobby-teams-title">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <CardTitle><h2 id="lobby-teams-title">Team and enemy ranks</h2></CardTitle>
              <div className="flex gap-4 text-sm text-muted-foreground" aria-hidden="true">
                <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{background:'var(--series-1)'}}/>Your team</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{background:'var(--chart-loss)'}}/>Enemy team</span>
              </div>
            </CardHeader>
            <CardContent role="region" aria-label="Average team and enemy rank by lobby" tabIndex={0}>
              <ChartFrame>
                <div className="hidden sm:block"><LobbyTeamsSvg data={chartRows}/></div>
                <div className="sm:hidden"><LobbyTeamsSvg data={chartRows} compact/></div>
              </ChartFrame>
            </CardContent>
          </Card>
        </section>
      )}
      {!hasRanks&&s.analysisState!=='error'&&<EmptyState loading={s.analysisState==='loading'}>{empty}</EmptyState>}
    </main>
  );
}
