// Clutch situations rebuilt from an uploaded replay's compact document
// (version 2, lib/replay-compact.mjs), and a check that the replay's kills are
// HenrikDev's kills. Measured on 68 matches (docs/replay-clutch-validation.md):
// every round's kills lined up once deaths in one instant may come in either
// order and fall deaths may name a killer, and these rules gave the same
// clutch situations as the site's detection from HenrikDev alone.
//
// Pure functions, no DOM: core.mjs calls them for an opened match card whose
// replay is parsed. The document is user-uploaded data, validated before it
// gets here; nothing in it is trusted beyond what alignReplayKills checks.

// Per round, from the replay's own fields: start, end (the round result's
// write), winner, reason, who was present (their agent respawned for the
// round), deaths and revives in time order (timeline), and the deaths that
// stuck (deaths: revived ones removed). Rounds a surrender left unplayed have
// a result but never started: nobody was present.
export function replayRounds(compact){
  const ev=compact?.events;
  if(compact?.version!==2||!ev)return null;
  const starts=ev.rounds.map(([t])=>t);
  const results=[...ev.round_results].sort((a,b)=>a[1]-b[1]);
  const ends=results.filter(r=>r[2]).map(r=>r[0]);
  return results.map(([end,round,winner,reason],i)=>{
    const lo=starts[i]??end,hi=starts[i+1]??Infinity;
    const inRound=t=>t>=lo&&t<hi;
    const events=[
      ...ev.kills.filter(([t,,v])=>v>=0&&inRound(t)).map(([t,k,v])=>({t,kind:'death',player:v,killer:k})),
      ...ev.revives.filter(([t,,of])=>of>=0&&inRound(t)).map(([t,,of])=>({t,kind:'revive',player:of})),
    ].sort((a,b)=>a.t-b.t||(a.kind==='death'?-1:1));
    // A revive undoes that player's most recent death before it.
    const undone=new Set();
    events.forEach((e,j)=>{
      if(e.kind!=='revive')return;
      for(let k=j-1;k>=0;k--)if(events[k].kind==='death'&&events[k].player===e.player&&!undone.has(k)){undone.add(k);break;}
    });
    const deaths=events.filter((e,j)=>e.kind==='death'&&!undone.has(j));
    const prevEnd=ends.filter(e=>e<end).at(-1)??-Infinity;
    const present=new Set(i<starts.length?ev.respawns.filter(([t])=>t>prevEnd&&t<=end).map(([,p])=>p):[]);
    return{index:i,start:lo,end,winner,reason,present,deaths,timeline:events,kills:ev.kills.filter(([t])=>inRound(t))};
  });
}

// Clutch situations per player PUUID: [{round (1-based), type, outcome}].
// A player's clutch starts the first time they are their team's last one
// alive with an enemy alive. A revived player is dead from the death until
// the revive. Only deaths and revives up to the round's end count, and those
// in the same millisecond count together (a trade is one instant, whatever
// order the replay lists it in). The type is the most enemies alive at once
// while the clutcher is alive, so an enemy revived mid-clutch raises it
// (owner's decisions, 17 Dec 2026). Outcome: win if their team won, else
// loss if their final death is in the round (post-round included), else
// save.
export function replayClutches(compact){
  const rounds=replayRounds(compact);
  if(!rounds)return null;
  const team=compact.players.map(p=>p.team);
  const out={};
  compact.players.forEach(p=>{out[p.subject]=[];});
  for(const r of rounds){
    const alive=new Map(compact.players.map((p,i)=>[i,r.present.has(i)&&!!team[i]]));
    const latched=new Map();
    const timeline=r.timeline.filter(e=>e.t<=r.end);
    const enemiesOf=side=>[...alive].filter(([i,a])=>a&&team[i]&&team[i]!==side).length;
    for(const[j,e]of timeline.entries()){
      alive.set(e.player,e.kind==='revive'&&r.present.has(e.player)&&!!team[e.player]);
      if(timeline[j+1]?.t===e.t)continue;
      for(const[i,peak]of latched)if(alive.get(i))latched.set(i,Math.max(peak,enemiesOf(team[i])));
      if(e.kind==='revive')continue;
      for(const side of ['red','blue']){
        const mine=[...alive].filter(([i,a])=>a&&team[i]===side).map(([i])=>i);
        const enemies=enemiesOf(side);
        if(mine.length===1&&enemies&&!latched.has(mine[0]))latched.set(mine[0],enemies);
      }
    }
    const died=new Set(r.deaths.map(d=>d.player));
    for(const[i,type]of latched){
      const outcome=team[i]===r.winner?'win':died.has(i)?'loss':'save';
      out[compact.players[i].subject].push({round:r.index+1,type,outcome});
    }
  }
  return out;
}

// Does the replay describe the same kills as HenrikDev, round by round: the
// same killer and victim in the same order? killOrder is the processed
// match's per-round [[killer, victim, fall death, ms in round]] list
// (processMatch). Two allowances, both seen in real matches: kills the
// replay has in one millisecond may come in any order, if HenrikDev has
// them in one millisecond too; and a fall death the replay calls a
// self-kill may name a killer in HenrikDev, which credits the last player
// who damaged the victim. A replay that fails this is not used, however
// well it decodes.
export function alignReplayKills(compact,killOrder){
  const rounds=replayRounds(compact);
  if(!rounds||!Array.isArray(killOrder))return{aligned:false,reason:'no round data'};
  if(rounds.length!==killOrder.length)return{aligned:false,reason:`${rounds.length} replay rounds, ${killOrder.length} in the match`};
  const subject=i=>compact.players[i]?.subject??null;
  const same=([k,v],[hk,hv,fall])=>v===hv&&(k===hk||(fall===true&&k===v));
  for(const r of rounds){
    const theirs=killOrder[r.index]||[];
    const differ={aligned:false,reason:`round ${r.index+1} kills differ`};
    if(r.kills.length!==theirs.length)return differ;
    for(let j=0;j<r.kills.length;){
      let end=j+1;
      while(end<r.kills.length&&r.kills[end][0]===r.kills[j][0])end++;
      const mine=r.kills.slice(j,end).map(([,k,v])=>[subject(k),subject(v)]);
      const slice=theirs.slice(j,end);
      if(slice.some(h=>h[3]!==slice[0][3]))return differ;
      const left=[...slice];
      for(const kill of mine){
        const at=left.findIndex(h=>same(kill,h));
        if(at<0)return differ;
        left.splice(at,1);
      }
      j=end;
    }
  }
  return{aligned:true,reason:null};
}

// Two clutch lists name the same situations (round, type, outcome).
export function sameClutches(a,b){
  if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return false;
  const key=c=>`${c.round}:${c.type}:${c.outcome}`;
  const set=new Set(a.map(key));
  return b.every(c=>set.has(key(c)));
}
