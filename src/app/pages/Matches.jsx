import {Fragment,memo,useCallback,useEffect,useMemo,useState} from 'react';
import {ChevronDown,Shield} from 'lucide-react';
import {
  avgLabel,avgLabelShort,dayHeaderLabel,loadMatchMapMetadata,loadMoreMatches,matchAward,placeText,
  lobbyRankText,matchCardPlayerRank,playerRouteUrl,rClass,replayClutchView,rrMove,rrSigned,tierRR,
} from '@/engine/core.mjs';
import {exactMatch} from '@/engine/exact-ranks.mjs';
import {useEngine,useExactDay,useExactRanks,useIsMobile,useMetadata} from '@/app/hooks.js';
import {EmptyState,Hint,PageHeading,PlacementToggle,RankIcon} from '@/app/shared.jsx';
import {serverNameParts,useMatchColumns} from '@/app/match-columns.js';
import {RRSessionCard} from '@/app/pages/RR.jsx';
import {AgentIcon,agentTint,useAgentArt} from '@/app/agent-icon.jsx';
import {ReplaySection} from '@/app/replay-section.jsx';
import {cn} from '@/lib/utils';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Collapsible,CollapsibleContent,CollapsibleTrigger} from '@/components/ui/collapsible';

// Rank text colours per tier band (the legacy r-* classes).
const RANK_TEXT={'r-unr':'text-zinc-500','r-iron':'text-zinc-400','r-bronze':'text-amber-700','r-silver':'text-zinc-300','r-gold':'text-amber-400',
  'r-plat':'text-cyan-400','r-diamond':'text-fuchsia-300','r-asc':'text-emerald-400','r-imm':'text-rose-500','r-rad':'text-amber-100'};

// Map artwork is optional: match data renders immediately, even offline.
export function useMapArt(){
  return useMetadata(loadMatchMapMetadata);
}

// The performance bonus and refunded RR after the RR change, "+16+4" (23 Nov
// 2026, on request: only these two; the other RR notes were text lines under
// the opened card's stats, then icons at the RR change, and both were too
// much). A reported bonus is already part of the RR change, so it is shown
// beside it and never added to it; a refund is applied on top. Zeros are left out.
export function rrExtras(m){
  const bonus=m.myRRDetails?.bonus,refund=m.myRefundedRR;
  const extras=[];
  if(bonus)extras.push({key:'bonus',value:bonus,text:rrSigned(bonus,0)+' RR performance bonus',hint:'Performance bonus: reported for this update and already part of its RR change'});
  if(refund)extras.push({key:'refund',value:refund,text:rrSigned(refund,0)+' RR refunded',hint:'Refunded RR: applied on top of this match’s RR change'});
  return extras;
}

// Long Riot IDs (22 Nov 2026, on request): the name column takes all the room
// the stat columns leave. Ranks are the short name in the rank colour ("Dia 1",
// full name in the tooltip) on every width; icons were tried the same day and
// reverted on request. The stat columns are only as wide as their numbers.
// When a name still does not fit, its tag gives way before the name does (it
// shrinks first), and the full Riot ID is in the link's tooltip. `compact`
// (phones): tighter columns and no tag.
// Parties (22 Nov 2026, on request): every party of two or more, on either
// team, colours its members' names alike; yours takes the first colour (sky, as
// before), then the rest in roster order. The colours stay clear of the rank
// colours in the column on the right. The link's tooltip names the partners.
const PARTY_TEXT=['text-sky-300','text-lime-300','text-orange-300','text-indigo-300'];
function rosterParties(players,myPartyId){
  const members=new Map();
  for(const p of players){
    if(p.party_id==null||p.party_id==='')continue;
    if(!members.has(p.party_id))members.set(p.party_id,[]);
    members.get(p.party_id).push(p);
  }
  const ids=[...members.keys()].filter(id=>members.get(id).length>1);
  ids.sort((a,b)=>(b===myPartyId)-(a===myPartyId));
  return new Map(ids.map((id,i)=>[id,{index:i+1,className:PARTY_TEXT[i%PARTY_TEXT.length],members:members.get(id)}]));
}
// Exact RR from Vesper (28 Dec 2026, on request) stand after the rank in
// grey like the player's own rank in the top bar. Rank and RR have a column each,
// as wide as "Immo 1" and "261 RR": all ranks start and all RR end at one place
// (28 Dec 2026, on request; 261 RR used to push its rank further left than 17 RR). Rank and RR have the font and size of the
// other numbers, in the rows and in the header.
// `space` puts a rank whose RR nobody knows at the same place.
const RANK_FONT='text-sm font-normal normal-case tabular-nums';
function RankWithRR({rank,rr,space,className,slot,...props}){
  if(rr==null)return <span className={cn('truncate',space?'pl-1':'text-right',RANK_FONT,className)} {...props} data-slot={slot}>{rank}</span>;
  return (
    <span className={cn('flex items-baseline pl-1 whitespace-nowrap',RANK_FONT)} {...props} data-slot={slot}>
      <span className={cn('w-(--rank-width) shrink-0',className)}>{rank}</span>
      <span className="shrink-0 pl-1 text-muted-foreground" data-slot="exact-rr">{rr} RR</span>
    </span>
  );
}
// Columns: K/D, Performance Score, rank. ACS left on 28 Dec 2026 (on request).
export function PlayersGrid({m,me,compact,agents,exact=null}){
  const wide=!!exact&&m.players.some(p=>exact.rrOf(p)!=null);
  const cols=compact?(wide?'grid-cols-[minmax(0,1fr)_2.25rem_2.25rem_calc(var(--rank-width)+3.45rem)] gap-1.5':'grid-cols-[minmax(0,1fr)_2.25rem_2.25rem_3.75rem] gap-1.5')
    :wide?'grid-cols-[minmax(0,1fr)_2.75rem_2.75rem_calc(var(--rank-width)+3.45rem)] gap-2':'grid-cols-[minmax(0,1fr)_2.75rem_2.75rem_4rem] gap-2';
  const myTeamId=me?.team_id;
  // Best first by what decides the MVP: Performance Score, or ACS for older
  // matches without one (pickMvps). Nulls last, then by rank.
  const score=m.players.every(p=>Number.isFinite(p._performanceScore))?p=>p._performanceScore:p=>p._acs;
  const byScore=(a,b)=>(score(b)??-1)-(score(a)??-1)||(b._tier??0)-(a._tier??0);
  // Each team's header carries its average rank (rated players only) over the
  // Rank column. Rounds are not repeated here: the closed row has the score.
  const teams=[
    ['Your team',m.players.filter(p=>p.team_id===myTeamId).sort(byScore),m.avgTeamRank,exact?.team],
    ['Enemy team',m.players.filter(p=>p.team_id!==myTeamId).sort(byScore),m.avgEnemyRank,exact?.enemy],
  ];
  const parties=rosterParties(teams.flatMap(([,players])=>players),me?.party_id??m.myPartyId);
  // The RR starts right after the longest rank shown, one place for both teams:
  // "Asc 3" is narrower than "Immo 1" (28 Dec 2026, on request).
  const longest=Math.max(...m.players.map(p=>p._tier>=3?avgLabelShort(p._tier).length:0),...teams.map(([,,,real])=>real?avgLabelShort(real.tier).length:0));
  return (
    <div className="grid gap-4 lg:grid-cols-2" style={{'--rank-width':longest>5?'3.05rem':'2.3rem'}}>
      {teams.map(([label,players,avg,real])=>(
        <div key={label} className="text-sm">
          {/* mb-1: your highlighted row, when it tops the list, sat flush on
              this 1px rule and swallowed it (24 Nov 2026). */}
          <div className={cn('mb-1 grid items-baseline border-b',cols,'px-2 pb-2 text-xs text-muted-foreground uppercase')} data-slot="team-header">
            <span className="truncate">{label}</span>
            <span className="text-right">KD</span><span className="text-right"><Hint content="Performance Score">PS</Hint></span>
            {real
              ?<Hint asChild content={`${label} average rank: ${exactRankText(real)}`}><RankWithRR rank={avgLabelShort(real.tier)} rr={real.rr} className={RANK_TEXT[rClass(real.tier)]} slot="team-rank"/></Hint>
              :Number.isFinite(avg)
              ?<Hint asChild content={label+' average rank (rated players): '+lobbyRankText(avg)}><RankWithRR rank={avgLabelShort(tierRR(avg).tier)} space={wide} className={RANK_TEXT[rClass(tierRR(avg).tier)]} slot="team-rank"/></Hint>
              :<span className="text-right">Rank</span>}
          </div>
          {players.map((p,i)=>{
            const isMe=p===me,party=parties.get(p.party_id);
            const partners=party?.members.filter(o=>o!==p).map(o=>o.name||'Unknown player');
            const title=(p.name&&p.tag?`${p.name}#${p.tag}`:p.name||'')+(partners?`, in a party with ${partners.join(', ')}`:'');
            // The tag shrinks first (shrink-[20]); only then is the name cut.
            const content=<><span className={cn('min-w-0 truncate',isMe&&'font-semibold text-foreground',party?.className)} data-party={party?.index}>{p.name||'Unknown player'}</span>{p.tag&&!compact&&<span className="min-w-0 shrink-[20] truncate text-xs text-muted-foreground" data-slot="player-tag">#{p.tag}</span>}</>;
            // A block-level flex wrapper: an inline one sat the icon on a text
            // baseline in a 27px line box, 2.5px above the name's centre.
            const agent=p.agent&&<Hint asChild content={p.agent}><span className="flex shrink-0"><AgentIcon agents={agents} name={p.agent} id={p.agentId} size={compact?20:22}/></span></Hint>;
            return (
              <div key={p.puuid||i} className={cn('grid items-center rounded-md',cols,'px-2 py-1.5 tabular',isMe&&'bg-rank/10')}>
                <span className="flex min-w-0 items-center gap-2">
                  {agent}
                  {p.name&&p.tag
                    ?<a href={playerRouteUrl(p.name,p.tag)} title={title} className="flex min-w-0 items-baseline gap-0.5 hover:underline">{content}</a>
                    :<span className="flex min-w-0 items-baseline gap-0.5" title={title||undefined}>{content}</span>}
                </span>
                <span className={cn('text-right',p._kd==null&&'text-muted-foreground')}>{p._kd!=null?p._kd.toFixed(2):'—'}</span>
                <span className={cn('text-right',p._performanceScore==null&&'text-muted-foreground')}>{Number.isFinite(p._performanceScore)?Math.round(p._performanceScore):'—'}</span>
                <RankWithRR rank={Number.isInteger(p._tier)&&p._tier>=3?avgLabelShort(p._tier):p._label} rr={exact?.rrOf(p)} space={wide}
                  className={RANK_TEXT[rClass(p._tier)]} title={p._label+(exact?.rrOf(p)!=null?`, ${exact.rrOf(p)} RR`:'')} slot="player-rank"/>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// Inside the card's toggle button, so hints open on hover only (asChild on a
// plain span adds no focus stop); the button's aria-label carries the figures.
function Stat({label,children,title,className,valueClassName}){
  return (
    <Hint asChild content={title}>
      <span className={cn('mc-performance-stat',className)}>
        <span className="mc-performance-lbl">{label}</span>
        <span className={cn('mc-performance-val',valueClassName)}>{children}</span>
      </span>
    </Hint>
  );
}

// Shared by both cards (slimmed 22 Nov 2026, on request: the redesigned card
// was too tall). The closed card keeps what a list is scanned for: agent,
// map, result and score, K/D/A, ACS, RR change and the MVP mark. Start
// time, length, server, Performance Score and the average lobby move to
// this strip at the top of the opened card; the starting rank is already in
// the RR details under it. The average lobby came back to the closed card
// (22 Nov 2026, on request) as a short rank.
// Your seat in the match: by PUUID, or by name while that is unknown.
const findMe=(m,s)=>m.players.find(p=>s.PUUID?p.puuid===s.PUUID:p.name?.toLowerCase()===s.PLAYER.toLowerCase()&&p.tag?.toLowerCase()===s.TAG.toLowerCase());
function useExactMatch(m,s){
  const ranks=useExactRanks(m);
  return exactMatch(m,ranks,findMe(m,s)?.team_id);
}
const exactRankText=r=>`${avgLabel(r.tier)}, ${r.rr} RR`;
export function matchView(m,s,exact=null){
  const {mapName,startedAt,startedAtMs,won,myR,opR,avgRank,myStats,myRR,myDerankProtected}=m;
  const award=matchAward(m,s.PUUID);
  const rank=avgRank!=null?tierRR(avgRank):null;
  // Your rank going into the match (requested back on the closed card).
  const myRank=matchCardPlayerRank(m);
  const myAcs=myStats?.acs!=null?Math.round(myStats.acs):'—';
  const performanceScore=Number.isFinite(myStats?.performanceScore)?Math.round(myStats.performanceScore):'—';
  const rt=won===true?'Win':won===false?'Loss':'Draw';
  const awardLabel=award==='match'?'Match MVP':award==='team'?'Team MVP':'';
  // Your place in the match by the score that decides the MVP (Performance
  // Score since Patch 13.06, ACS for older matches; see pickMvps), shown where
  // the agent name was: "MVP" for first, else "3rd" (22 Nov 2026, on request).
  const me=findMe(m,s);
  const place=m.mvpBasis?m.scorePlaces?.get(me?.puuid)??null:null;
  const basis=m.mvpBasis==='acs'?'ACS':'Performance Score';
  const placeHint=place==null?null:place===1
    ?`Match MVP: highest ${basis} in the match`
    :`${placeText(place)} by ${basis} in the match`+(award==='team'?`; Team MVP: highest ${basis} on your team`:'');
  const kda=myStats?[myStats.kills,myStats.deaths,myStats.assists].join(' / '):'—';
  const score=myR!=null&&opR!=null?myR+'–'+opR:'—';
  const time=startedAtMs!=null?new Date(startedAtMs).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}):startedAt||null;
  // "22 Nov, 21:12" on the closed card (23 Nov 2026, on request; it was the
  // Length tile's note in the opened card). Narrow cards show the time alone.
  const date=startedAtMs!=null?new Date(startedAtMs).toLocaleDateString('en-GB',{day:'numeric',month:'short'}):null;
  return {
    rt,result:won===true?'win':won===false?'loss':'draw',award,awardLabel,place,placeHint,rank,myRank,performanceScore,acs:myAcs,
    shielded:!!myDerankProtected&&myRR<0,
    time,date,started:date&&time?`${date}, ${time}`:time,
    duration:matchLengthText(m.durationMs),
    me,
    label:rt+' on '+mapName+', '+score+'. '+(m.myAgent?'Played '+m.myAgent+'. ':'')+(awardLabel?awardLabel+'. ':'')+kda+' KDA, '+myAcs+' ACS, '+performanceScore+' Performance Score.'+(exact?.lobby?' Average lobby '+exactRankText(exact.lobby)+'.':rank?' Average lobby '+lobbyRankText(avgRank)+'.':'')
      +rrExtras(m).map(n=>' '+n.text+'.').join(''),
  };
}

// "27 min 43 s" from the match length in ms (v4's game_length_in_ms);
// whole minutes drop the seconds. Null when the length is unknown.
export function matchLengthText(ms){
  if(!(ms>0))return null;
  // Always minutes and seconds, "35:07" (22 Nov 2026, on request).
  const total=Math.round(ms/1000),minutes=Math.floor(total/60),seconds=total%60;
  return `${minutes}:${String(seconds).padStart(2,'0')}`;
}

// Your rank at the start of the match as a badge on the agent tile (icon
// only, on request); the rank name and RR are in its hint.
function TileRank({rank}){
  if(!rank)return null;
  return (
    <Hint asChild content={'Your rank at the start of this match: '+(rank.tier<3?'Unranked':avgLabelShort(rank.tier)+', '+rank.rr+' RR')}>
      <span className="mc-tile-rank"><RankIcon tier={rank.tier} size={20}/></span>
    </Hint>
  );
}

// The average lobby on the closed card: the full rank name in its colour, no
// icon (removed on request, 22 Nov 2026).
// Without exact ranks from Vesper there is no RR. The exact average has its RR
// beside it, like the players in the opened card.
// The RR stands in white brackets, here and in the day's line (28 Dec 2026, on request).
// Phones have no room for the full rank name beside it (`short`).
function LobbyRank({m,rank,exact,short=false,className}){
  if(exact?.lobby){
    const {tier,rr}=exact.lobby;
    return (
      <Hint asChild content={'Average lobby: '+exactRankText(exact.lobby)}>
        <span className={cn('whitespace-nowrap',className)} data-slot="lobby-rank">
          <span className={RANK_TEXT[rClass(tier)]}>{short?avgLabelShort(tier):avgLabel(tier)}</span>{' '}
          <span className="font-medium tabular-nums text-white" data-slot="exact-rr">({rr} RR)</span>
        </span>
      </Hint>
    );
  }
  if(!rank){
    return m.lowRated
      ?<Hint asChild content={'Only '+m.ratedCount+' players were rated, so this lobby has no average'}><span className={cn('text-muted-foreground',className)}>—</span></Hint>
      :<span className={cn('text-muted-foreground',className)}>—</span>;
  }
  return (
    <Hint asChild content={'Average lobby: '+lobbyRankText(m.avgRank)}>
      <span className={cn(RANK_TEXT[rClass(rank.tier)],className)} data-slot="lobby-rank">{avgLabel(rank.tier)}</span>
    </Hint>
  );
}

// Your place in the match by the deciding score: "MVP" in gold for first,
// otherwise "2nd" … "10th" in muted text; the hint says what it ranks by and
// names a Team MVP. The scores themselves stay plain (22 Nov 2026, on
// request: no gold or silver number, no place in brackets after PS).
function PlaceTag({v,className}){
  if(v.place==null)return null;
  return (
    <Hint asChild content={v.placeHint}>
      <span className={cn('mc-place',v.place===1&&'mvp-match',className)} data-slot="match-place">{placeText(v.place)}</span>
    </Hint>
  );
}

function KdaValue({stats}){
  if(!stats)return '—';
  return <>{stats.kills}<span className="mc-kda-separator">/</span><span className="mc-deaths">{stats.deaths}</span><span className="mc-kda-separator">/</span>{stats.assists}</>;
}

// What the RR change did to the rank, where that differs from the payout.
export function rrChangeText(m,shielded){
  const move=rrMove(m);
  if(!move)return 'No RR data for this match';
  if(shielded)return 'A Rank Shield kept your rank, so this loss took no RR from it';
  if(move.rankUp)return `Recorded RR change for this match. A new rank starts at 10 RR or more, so your rank moved ${rrSigned(move.change,0)}`;
  if(move.floor)return `Recorded RR change for this match. Your rank only moved ${rrSigned(move.change,0)}: ${m.myPostTierId<m.myPreTierId?'a drop starts at 70 RR or more':'a loss stops at 0 RR'}`;
  return 'Recorded RR change for this match';
}

// The RR change, then the performance bonus and refund as smaller figures
// right after it ("+16+4", `rrExtras`), each with its own hint.
function RRChange({m,v,className}){
  const {myRR}=m;
  const extras=rrExtras(m);
  const change=(
    <Hint asChild content={rrChangeText(m,v.shielded)}>
      <span className={cn('match-rr-change',myRR!=null&&(myRR>0?'gain':myRR<0?'loss':'zero'),v.shielded&&'shielded',!extras.length&&className)}>
        {/* No change is grey and unsigned, "0" not "+0" (17 Dec 2026, on request). */}
        {v.shielded&&<Shield aria-hidden="true"/>}{myRR!=null?(myRR>0?'+':'')+myRR:'—'}
      </span>
    </Hint>
  );
  if(!extras.length)return change;
  return (
    <span className={cn('mc-rr-value',className)} data-slot="rr-value">
      {change}
      {extras.map(n=>(
        <Hint key={n.key} asChild content={n.hint}>
          <span className={cn('mc-rr-extra',n.value>0?'gain':'loss')} data-extra={n.key}>{rrSigned(n.value,0).replace('−','-')}</span>
        </Hint>
      ))}
    </span>
  );
}

function describeClutches(clutches){
  const c=clutchSummaryText(clutches);
  return !c?'no round data':c.total?c.detail:'no clutch situations';
}

// Your clutches this match as a tile value and hint: won of situations.
export function clutchSummaryText(clutches){
  if(!Array.isArray(clutches))return null;
  const won=clutches.filter(c=>c.outcome==='win').length;
  const detail=clutches.map(c=>`1v${c.type} ${c.outcome==='win'?'won':c.outcome==='save'?'saved':'lost'}`).join(', ');
  return {won,total:clutches.length,detail};
}

// The opened card's head (redesigned 22 Nov 2026, on request: the first
// version looked empty). One strip of hairline tiles: K/D, ACS, damage
// delta per round, headshot %, KAST, clutch win rate and the game length.
// ADR left the whole match card on 24 Nov 2026 (on request); the day recap
// keeps it.
// K/D and ACS were asked for here although the closed row has K/D/A and ACS.
// The Rank tile (rank before and after) was removed the same day on request.
// The notes under the values went on 23 Nov 2026 (on request); their counts
// moved into the label hints, and the start time moved to the closed row.
// The server joins only where the closed row hides it (`.mc-info-server`).
// Phones (23 Nov 2026) add the start time, which their closed row no longer
// shows (`.mc-info-started`); the time alone, as the day header above gives
// the date.
// replay: replayClutchView(matchId), the clutches rebuilt from this match's
// uploaded replay (16 Dec 2026). Used only when its kills are this match's
// kills round by round; where it disagrees with the kill-feed detection the
// replay's situations are shown and the hint says so.
export function matchInfoTiles(m,v,replay=null){
  const st=m.myStats||{};
  const fromReplay=replay?.state==='aligned'&&!replay.agrees;
  const clutch=clutchSummaryText(fromReplay?replay.clutches:m.myClutches);
  const replayNote=replay?.state==='aligned'
    ?(replay.agrees?'Same situations in the uploaded replay':`From the uploaded replay; the kill feed alone gives ${describeClutches(m.myClutches)}`)
    :replay?.state==='mismatch'?'The uploaded replay was not used: its kills differ from this match':null;
  const count=n=>Math.round(n).toLocaleString('en-GB');
  const hint=(text,detail)=>detail?`${text} (${detail})`:text;
  return [
    {label:'K/D',value:Number.isFinite(st.kd)?st.kd.toFixed(2):null,hint:hint('Kills divided by deaths',st.kills!=null&&st.deaths!=null&&`${st.kills} kills, ${st.deaths} deaths`)},
    {label:'ACS',value:Number.isFinite(st.acs)?Math.round(st.acs):null,hint:'Average combat score per round'},
    {label:'DDΔ',value:Number.isFinite(st.ddDelta)?rrSigned(st.ddDelta,0):null,tone:Number.isFinite(st.ddDelta)&&st.ddDelta!==0?(st.ddDelta>0?'text-positive':'text-negative'):null,
      hint:hint('Damage delta: damage dealt minus damage taken, per round',Number.isFinite(st.dmgTaken)&&`${count(st.dmgTaken)} taken`)},
    {label:'HS%',value:st.hsPct!=null?st.hsPct+'%':null,hint:'Headshots as a share of your hits'},
    {label:'KAST',value:st.kast!=null?st.kast+'%':null,hint:hint('Rounds with a kill, assist, survival or trade',st.kastRounds!=null&&`${st.kastRounds} of ${st.kastTotalRounds} rounds`)},
    {label:'Clutches',value:clutch?.total?Math.round(clutch.won/clutch.total*100)+'%':null,
      hint:[!clutch?'No round data for this match':clutch.total?`${clutch.won} of ${clutch.total} won: ${clutch.detail}`:'No clutch situations',replayNote].filter(Boolean).join('. ')},
    {label:'Length',value:v.duration},
    {label:'Server',value:m.serverName,className:'mc-info-server'},
    {label:'Start',value:v.time,className:'mc-info-started'},
  ];
}

function MatchInfo({m,v}){
  useEngine();
  const tiles=matchInfoTiles(m,v,replayClutchView(m.matchId));
  return (
    <section className="space-y-3" aria-label="Match info" data-slot="match-info">
      <dl className="mc-stats" data-slot="match-stats">
        {tiles.map(t=>(
          <div key={t.label} className={cn('mc-stat-tile',t.className)}>
            <dt className="mc-stat-label">{t.hint?<Hint content={t.hint}>{t.label}</Hint>:t.label}</dt>
            <dd className={cn('mc-stat-value',t.value==null?'text-muted-foreground':t.tone)}>{t.value??'—'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// A closed card's row. The button lies under the cells instead of around them,
// because a link (the map) can't sit inside a button. A click anywhere else in
// the row does what the button does.
function MatchRow({className,label,open,onOpenChange,children}){
  return (
    <div className={className} onClick={event=>{if(!event.target.closest('a,button'))onOpenChange(!open);}}>
      <CollapsibleTrigger className="mc-toggle" aria-label={label+(open?' Hide match details and roster':' Show match details and roster')}/>
      {children}
    </div>
  );
}

// The map's name leads to the match on Tracker (28 Dec 2026, on request).
const MATCH_ID=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function MapLink({m,className}){
  if(!MATCH_ID.test(m.matchId??''))return <span className={className}>{m.mapName}</span>;
  return <a className={cn(className,'mc-map-link')} href={`https://tracker.gg/valorant/match/${m.matchId}`} target="_blank" rel="noopener noreferrer" title="Open this match on Tracker" aria-label={`${m.mapName}, open this match on Tracker`}>{m.mapName}</a>;
}

// Phones: two lines next to the agent tile. Result, score, the average lobby
// and RR change; then map, your place and K/D/A. Decluttered 23 Nov 2026
// (on request, our pick): the start time left the first line (the day header
// gives the date; the opened card has the time) and the PS/ACS figure left the
// second (your place already ranks you by it; both stay in the opened card's
// tiles and roster), which made room for ADR; ADR left again on 24 Nov 2026
// (on request). Everything else is in the opened card.
export function MobileMatchCard({m,s,maps,agents,open,onOpenChange}){
  const exact=useExactMatch(m,s),v=matchView(m,s,exact);
  const art=maps?.get(String(m.mapId||'').toLowerCase())||maps?.get(String(m.mapName).toLowerCase());
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <div className={cn('match-card mobile',v.result,m.postReset&&!s.mhIncludeReset&&'opacity-55')} data-match-id={m.matchId}>
        <MatchRow className="relative isolate flex w-full items-center gap-3 px-3 py-2.5 pl-3.5 text-left [-webkit-tap-highlight-color:transparent]"
          label={v.label} open={open} onOpenChange={onOpenChange}>
          <MapBackdrop art={art}/>
          <span className="relative flex shrink-0">
            <AgentIcon agents={agents} name={m.myAgent} id={m.myAgentId} size={40} className="rounded-lg"/>
            <TileRank rank={v.myRank}/>
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-center gap-2">
              <span className="m-result-tag">{v.rt}</span>
              <span className="text-base leading-none font-bold tracking-tight tabular-nums">
                {m.myR!=null&&m.opR!=null?<>{m.myR}<span className="mx-0.5 text-sm font-normal text-zinc-500">:</span><span className="text-zinc-400">{m.opR}</span></>:'—'}
              </span>
              {m.postReset&&<Hint asChild content="Placement-week game after a total rank reset"><Badge variant="outline" className="px-1 py-0 text-[9px] uppercase">Plac.</Badge></Hint>}
              <LobbyRank m={m} rank={v.rank} exact={exact} short className="ml-auto shrink-0 text-xs font-semibold"/>
              <RRChange m={m} v={v} className="shrink-0 text-[15px]"/>
            </span>
            <span className="flex min-w-0 items-center gap-x-2 text-xs tabular-nums text-muted-foreground">
              <MapLink m={m} className="min-w-0 truncate font-semibold text-foreground"/>
              <PlaceTag v={v} className="shrink-0"/>
              <span className="ml-auto shrink-0 font-semibold text-foreground"><KdaValue stats={m.myStats}/></span>
            </span>
          </span>
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-200',open&&'rotate-180')} aria-hidden="true"/>
        </MatchRow>
        {open&&(
          <CollapsibleContent className="match-card-details space-y-4">
            <MatchInfo m={m} v={v}/>
            <PlayersGrid m={m} me={v.me} agents={agents} exact={exact} compact/>
            <ReplaySection m={m}/>
          </CollapsibleContent>
        )}
      </div>
    </Collapsible>
  );
}

export function MatchCard({m,s,maps,agents,open,onOpenChange}){
  const mobile=useIsMobile();
  if(mobile)return <MobileMatchCard m={m} s={s} maps={maps} agents={agents} open={open} onOpenChange={onOpenChange}/>;
  return <DesktopMatchCard m={m} s={s} maps={maps} agents={agents} open={open} onOpenChange={onOpenChange}/>;
}

// A card in the match log. Opening or closing one used to re-render the whole
// log (every card, day recap and the session chart), so a toggle cost grew
// with the number of cards shown: about 23 ms with 15 and 79 ms with 120 in a
// production build (24 Nov 2026, docs/match-card-expand-speed.md). Memoized
// with a stable `onToggle(matchId,open)`, only the toggled card renders.
// `s` is not the engine snapshot but the few fields a card reads
// (matchCardState): with the whole snapshot, any engine change, such as
// "Load More", re-rendered every card shown, about 1 s per click with 500
// cards in a dev build (25 Nov 2026, docs/match-log-load-speed.md).
// `postReset` is passed on its own because the engine re-tags it on the same
// match object as acts load (tagPostResetPlacements); as a prop, a change
// still re-renders the card.
export const MatchLogCard=memo(function MatchLogCard({m,s,maps,agents,open,onToggle}){
  const id=m.matchId;
  const onOpenChange=useCallback(next=>onToggle(id,next),[onToggle,id]);
  return <MatchCard m={m} s={s} maps={maps} agents={agents} open={open} onOpenChange={onOpenChange}/>;
});

// The region around the place steps back where the names don't fit whole
// (match-columns.js); the cell's tooltip always has the full name.
function ServerName({name}){
  const [region,place,end]=serverNameParts(name);
  return <>{region&&<span className="mc-server-region">{region}</span>}{place}{end&&<span className="mc-server-region">{end}</span>}</>;
}

// The map's splash as a faded backdrop on the card's right side, so the map
// reads at a glance without its own panel. Decorative.
function MapBackdrop({art}){
  return (
    <span className="mc-backdrop" aria-hidden="true">
      {art&&<img src={art} alt="" loading="lazy" decoding="async" onError={event=>event.currentTarget.remove()}/>}
    </span>
  );
}

// Redesigned 22 Nov 2026 (on request, with agent icons) and slimmed the same
// day to one short row, grouped by what belongs together: agent and map,
// result, your performance (K/D/A, ACS, PS; ADR was added 23 Nov 2026 and
// removed 24 Nov 2026, both on request), server, RR change. The map splash is a faded backdrop on
// the right and the result colours the left edge.
function DesktopMatchCard({m,s,maps,agents,open,onOpenChange}){
  const exact=useExactMatch(m,s),v=matchView(m,s,exact);
  const art=maps?.get(String(m.mapId||'').toLowerCase())||maps?.get(String(m.mapName).toLowerCase());
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <div className={cn('match-card',v.result,m.postReset&&!s.mhIncludeReset&&'opacity-55')} data-match-id={m.matchId}>
        <MatchRow className="mc-row" label={v.label} open={open} onOpenChange={onOpenChange}>
          <MapBackdrop art={art}/>
          <span className="mc-lead">
          <span className="relative flex shrink-0">
            <AgentIcon agents={agents} name={m.myAgent} id={m.myAgentId} size={44} className="rounded-lg"/>
            <TileRank rank={v.myRank}/>
          </span>
          {/* The start in small muted text over the map, with your place right
              after the map name (23 Nov 2026, on request). */}
          <span className="mc-cell mc-identity">
            {v.started&&<span className="mc-started" title={v.started} data-slot="match-started">{v.date&&<span className="mc-started-date">{v.date}, </span>}{v.time}</span>}
            <span className="mc-title">
              <MapLink m={m} className="match-map"/>
              <PlaceTag v={v}/>
              {m.postReset&&<Hint asChild content="Placement-week game after a total rank reset"><Badge variant="outline" className="px-1 py-0 text-[9px] uppercase">Placements</Badge></Hint>}
            </span>
          </span>
          </span>
          <span className="mc-cell mc-outcome">
            <span className="mc-outcome-tag"><span className="m-result-tag">{v.rt}</span></span>
            <span className="match-score">{m.myR!=null&&m.opR!=null?<>{m.myR}<span className="mc-score-divider">:</span><span className="mc-score-opponent">{m.opR}</span></>:'—'}</span>
          </span>
          <span className="mc-perf">
            <Stat label="K / D / A" className="mc-cell mc-kda"><KdaValue stats={m.myStats}/></Stat>
            <Stat label="ACS" className="mc-cell mc-acs">{v.acs}</Stat>
            <Stat label="PS" className="mc-cell mc-ps" title={m.myStats?.performanceScore==null?'Performance Score is not provided in this match’s API data':'Performance Score'}>{v.performanceScore}</Stat>
          </span>
          <span className="mc-cell mc-server">
            <span className="mc-performance-lbl">Server</span>
            <span className="mc-performance-val mc-server-val" title={m.serverName||undefined}>{m.serverName?<ServerName name={m.serverName}/>:'—'}</span>
          </span>
          <span className="mc-cell mc-lobby">
            <span className="mc-performance-lbl">Lobby</span>
            <span className="mc-performance-val mc-lobby-val"><LobbyRank m={m} rank={v.rank} exact={exact}/></span>
          </span>
          <span className="mc-cell mc-rr">
            <span className="mc-performance-lbl">RR</span>
            <RRChange m={m} v={v}/>
          </span>
          <ChevronDown className="mc-chevron" aria-hidden="true"/>
        </MatchRow>
        {/* Only an opened card mounts its content. Radix measures the content
            in a layout effect that runs again each time the page is shown;
            for every closed card that forced a layout of the card, which
            undid content-visibility (index.css) and cost more than it saved. */}
        {open&&(
          <CollapsibleContent className="match-card-details space-y-4">
            <MatchInfo m={m} v={v}/>
            <PlayersGrid m={m} me={v.me} agents={agents} exact={exact}/>
            <ReplaySection m={m}/>
          </CollapsibleContent>
        )}
      </div>
    </Collapsible>
  );
}

// The day recap above each day's matches (redesigned 23 Nov 2026, on
// request, then made minimal the same day: a boxed tile strip looked too
// heavy). One quiet line under the day: the record and net RR, then the
// average lobby, K/D, ACS, ADR, KAST and PS as plain value-and-unit pairs
// like the phone card's "160 ADR", with no boxes or dividers. The
// performance figures are weighted like the act's (dayPerformance); each
// hint says when a figure covers only some of the day's matches. Narrow
// lists (phones) put the record and RR beside the day and the rest on a
// second line, with the lobby as its short name.
// Since 17 Dec 2026 (on request: the line looked "all over the place"), each
// figure is a small column like the match card's cells below it: a muted
// uppercase label over the value. The record and RR form one group, the rest
// another, split by a hairline; still no boxes.
// Judged on the shown two decimals, so "1.00" is never coloured.
export function kdTone(kd){
  if(kd==null)return null;
  const shown=Number(kd.toFixed(2));
  return shown>1?'text-positive':shown<1?'text-negative':null;
}
// What a day's net RR is made of, for its hint. Without the parts it is the
// matches alone.
export function dayRRText(move){
  const parts=[['shield','kept by a Rank Shield'],['floor','of losses stopped at 0 RR'],['rankUp','for starting a new rank at 10 RR'],['refund','refunded'],['other','in other changes']]
    .filter(([key])=>move?.[key]).map(([key,text])=>`${rrSigned(move[key],0)} ${text}`);
  if(move?.dodges)parts.push(`${rrSigned(move.dodged,0)} for ${move.dodges===1?'a dodge':move.dodges+' dodges'}`);
  return parts.length?`Net RR, how far your rank moved this day: ${rrSigned(move.paid,0)} paid by the matches, ${parts.join(', ')}`:'Net RR: how far your rank moved this day';
}
// `exact` is the day's average lobby from Vesper's ranks (useExactDay), if every
// match of the day has them; only then the lobby has its RR.
export function dayRecapItems(stat,exact=null){
  const matches=stat?.matches??0;
  const perf=stat?.perf||{};
  const covered=(count,text)=>count>0&&count<matches?`${text}; ${count} of ${matches} matches have data`:text;
  const decided=(stat?.wins??0)+(stat?.losses??0);
  const lobby=stat?.count>0?stat.sum/stat.count:null;
  const lobbyTier=lobby==null?null:exact?.tier??tierRR(lobby).tier;
  const net=stat?.rrCount>0?stat.rrTotal:null;
  const whole=v=>v==null?null:Math.round(v);
  return {
    result:[
      {key:'record',label:'Record',value:matches?true:null,
        hint:decided?`${Math.round(stat.wins/decided*100)}% win rate: wins divided by wins plus losses; draws excluded`:'No decided matches this day'},
      {key:'rr',label:'RR',unit:'RR',value:net==null?null:rrSigned(net,0),tone:net==null||net===0?null:net>0?'text-positive':'text-negative',
        hint:net==null?'No RR data is available for this day':covered(stat.rrCount,dayRRText(stat.rrMove))},
    ],
    performance:[
      {key:'lobby',label:'Lobby',unit:'lobby',value:lobby==null?null:avgLabel(lobbyTier),short:lobby==null?null:avgLabelShort(lobbyTier),tone:lobby==null?null:RANK_TEXT[rClass(lobbyTier)],rr:lobby==null?null:exact?.rr??null,
        hint:lobby==null?'No lobby this day had enough rated players for an average':covered(stat.count,'Average lobby: '+(exact?exactRankText(exact):lobbyRankText(lobby)))},
      // Red below 1.0, green above, plain at exactly 1.00 (17 Dec 2026, on request).
      {key:'kd',label:'K/D',unit:'K/D',value:perf.kd==null?null:perf.kd.toFixed(2),tone:kdTone(perf.kd),hint:covered(perf.kdCount,'Kills divided by deaths, summed over the day')},
      {key:'acs',label:'ACS',unit:'ACS',value:whole(perf.acs),hint:covered(perf.acsCount,'Combat score per round, over every round played this day')},
      {key:'adr',label:'ADR',unit:'ADR',value:whole(perf.adr),hint:covered(perf.adrCount,'Damage to enemies per round, over every round played this day')},
      {key:'kast',label:'KAST',unit:'KAST',value:perf.kast==null?null:Math.round(perf.kast)+'%',hint:covered(perf.kastCount,'Rounds with a kill, assist, survival or trade')},
      {key:'ps',label:'PS',unit:'PS',value:whole(perf.ps),hint:covered(perf.psCount,'Average Performance Score')},
    ],
  };
}

// The match card's cell label (.mc-performance-lbl), so the day reads as a
// summary of the cards under it.
const DAY_LABEL='text-[9.5px] leading-3 tracking-[.06em] text-muted-foreground uppercase';
function DayRecapItem({item,stat}){
  let value;
  if(item.value==null)value=<span className="text-muted-foreground">—</span>;
  else if(item.key==='record'){
    const parts=[['W',stat.wins,'text-positive'],['L',stat.losses,'text-negative'],['D',stat.draws,'text-draw']].filter(([,n],i)=>n||i<2);
    value=<span className="flex gap-1">{parts.map(([unit,n,tone])=><span key={unit} className={n?tone:'text-muted-foreground'}>{n}{unit}</span>)}</span>;
  }else if(item.short)value=<span className={item.tone}><span className="@max-xl:hidden">{item.value}</span><span className="@xl:hidden">{item.short}</span></span>;
  else value=<span className={item.tone}>{item.value}</span>;
  return (
    <Hint asChild content={item.hint}>
      <span className="flex flex-col gap-0.5 whitespace-nowrap" data-stat={item.key}>
        <span className={DAY_LABEL}>{item.label}</span>
        <span className="text-sm leading-5 font-semibold text-foreground">{value}{item.rr!=null&&<>{' '}<span className="font-medium text-white" data-slot="exact-rr">({item.rr} RR)</span></>}</span>
      </span>
    </Hint>
  );
}

const NO_MATCHES=[];
const DayHeader=memo(function DayHeader({ms,stat,first}){
  const matchCount=stat?.matches??0;
  const {result,performance}=dayRecapItems(stat,useExactDay(stat?.rated??NO_MATCHES));
  // px-2: the figures sit a little inside the cards' rounded edges, so the
  // last value no longer looks past the card border (17 Dec 2026).
  return (
    <section className={cn('@container border-b px-2 pb-2.5',first?'':'mt-5')} aria-label={`${dayHeaderLabel(ms)} recap`} data-slot="day-recap">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2.5 tabular-nums">
        <div className="mr-auto flex flex-col gap-0.5">
          <span className={DAY_LABEL}>{matchCount} {matchCount===1?'match':'matches'}</span>
          <h3 className="text-sm leading-5 font-semibold whitespace-nowrap">{dayHeaderLabel(ms)}</h3>
        </div>
        <div className="flex items-end gap-x-5" data-slot="day-recap-result">
          {result.map(item=><DayRecapItem key={item.key} item={item} stat={stat}/>)}
        </div>
        <span aria-hidden="true" className="h-8 w-px self-center bg-white/10 @max-xl:hidden"/>
        {/* Narrow lists: the full width, spread out; the narrowest phones (320px)
            wrap the last figures to a second line rather than overflow. */}
        <div className="flex items-end gap-x-5 @max-xl:w-full @max-xl:flex-wrap @max-xl:justify-between @max-xl:gap-x-2.5 @max-xl:gap-y-2" data-slot="day-recap-performance">
          {performance.map(item=><DayRecapItem key={item.key} item={item} stat={stat}/>)}
        </div>
      </div>
    </section>
  );
});

// The set of opened match ids after a card opens or closes. An unchanged
// state returns the same set, so React skips the re-render.
export function toggleExpanded(previous,matchId,next){
  if(previous.has(matchId)===next)return previous;
  const copy=new Set(previous);
  if(next)copy.add(matchId);else copy.delete(matchId);
  return copy;
}

// What a match card reads from the engine. Kept as one object that changes
// only when one of these does, so memoized cards skip unrelated updates.
export function useMatchCardState(s){
  const {PUUID,PLAYER,TAG,mhIncludeReset}=s;
  return useMemo(()=>({PUUID,PLAYER,TAG,mhIncludeReset}),[PUUID,PLAYER,TAG,mhIncludeReset]);
}

export function MatchesPage(){
  const s=useEngine();
  const cardState=useMatchCardState(s);
  const maps=useMapArt();
  const agents=useAgentArt();
  const [expanded,setExpanded]=useState(()=>new Set());
  const toggle=useCallback((matchId,next)=>setExpanded(previous=>toggleExpanded(previous,matchId,next)),[]);
  const ready=s.analysisState==='ready';
  const hasMatches=ready&&s.allMatches.length>0;
  const data=s.mhData;
  const slice=data.slice(0,s.mhVisible);
  const columns=useMatchColumns(data);
  const remaining=Math.max(0,data.length-s.mhVisible);
  let lastDay=null;
  return (
    <main aria-labelledby="matches-title" className="space-y-6">
      <PageHeading id="matches-title" title="Match History"/>
      {hasMatches&&(
        <>
          <PlacementToggle/>
          {/* RR by session moved here from the RR Breakdown (22 Nov 2026, on
              request), replacing the matches / win rate / MVP summary strip. */}
          <RRSessionCard matches={s.allMatches} range={s.rrRanges.sessions}/>
          <div className="mh-list-heading">
            <span>Match log</span>
            <span>Newest first. Select a match for your rank change and the roster.</span>
          </div>
          <div className="flex flex-col gap-2.5" {...columns}>
            {slice.map((m,index)=>{
              const dayKey=m.startedAtMs!=null?new Date(m.startedAtMs).toDateString():'unknown';
              const header=dayKey!==lastDay?<DayHeader ms={m.startedAtMs} stat={s.mhDayStats[dayKey]} first={index===0}/>:null;
              lastDay=dayKey;
              return (
                <Fragment key={m.matchId}>
                  {header}
                  <MatchLogCard m={m} postReset={m.postReset} s={cardState} maps={maps} agents={agents} open={expanded.has(m.matchId)} onToggle={toggle}/>
                </Fragment>
              );
            })}
          </div>
          {remaining>0&&<Button variant="outline" className="w-full" onClick={loadMoreMatches}>Load More ({remaining} remaining)</Button>}
        </>
      )}
      {!hasMatches&&s.analysisState!=='error'&&(
        <EmptyState loading={s.analysisState==='loading'}>{s.analysisState==='loading'?'Loading this player’s matches…':ready?'No matches found for this season. Try another act.':'Search for a player above to explore their match history.'}</EmptyState>
      )}
    </main>
  );
}
