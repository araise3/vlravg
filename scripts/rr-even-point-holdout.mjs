// Held-out check of the RR payout even point (docs/rr-even-point.md).
// Usage: node scripts/rr-even-point-holdout.mjs <dir> [shuffle seed]
// <dir> holds games.csv.gz and features.csv.gz, a compact export of rr_games
// and rr_match_features: .local/rr-corpus/snapshots/2026-12-28-compact, made
// by the export.mjs in it (player numbers only, no PUUIDs or names).
// Splits each act of 80+ clean games into random halves, finds the even point
// in one half with the site's own function and measures the gap between win and
// loss payout in the other half. Only players of the test half are used: the
// settings were chosen on the others.
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {rrPayoutEvenPoint,rrMarginAdjusted} from '../src/engine/core.mjs';

const [dir,seedArg]=process.argv.slice(2);
if(!dir){console.error('usage: node scripts/rr-even-point-holdout.mjs <dir> [seed]');process.exit(1);}
// Calls each(cells) per line without building one string of the whole file.
function readCsv(name,each){
  const bytes=gunzipSync(readFileSync(`${dir}/${name}.csv.gz`));
  let from=0,columns=null;
  while(from<bytes.length){
    let to=bytes.indexOf(10,from);if(to<0)to=bytes.length;
    const cells=bytes.latin1Slice(from,to).split(',');from=to+1;
    if(!columns)columns=Object.fromEntries(cells.map((c,i)=>[c,i]));else if(cells.length>1)each(cells,columns);
  }
}
const scores=new Map();
readCsv('features',(c,k)=>scores.set(c[k.id],{myR:c[k.rw]===''?null:+c[k.rw],opR:c[k.rl]===''?null:+c[k.rl],party:+c[k.party]}));
const isTest=player=>(Math.imul(player,2654435761)>>>16&1)===1;
const acts=new Map();
readCsv('games',(c,k)=>{
  const player=+c[k.player],tier=+c[k.tier_before],change=+c[k.change],score=scores.get(c[k.id]);
  if(!isTest(player)||tier<3||+c[k.tier]<3||c[k.rr_before]===''||!change||c[k.placement]!=='0'||c[k.penalty]!=='0'||score?.party===5)return;
  const key=`${player}/${c[k.season]}`,rr=+c[k.rr_before];
  if(!acts.has(key))acts.set(key,[]);
  acts.get(key).push({net:change,penalty:0,m:{myPreRR:tier>=24?2100+rr:(tier-3)*100+rr,myPreTierId:tier,won:change>0,
    startedAtMs:+c[k.at],myR:score?.myR,opR:score?.opR,myRRDetails:{bonus:+c[k.bonus]||0}}});
});

let state=Number(seedArg||1);
const random=()=>{state=(state+0x6D2B79F5)|0;let t=Math.imul(state^(state>>>15),1|state);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const quantile=(a,q)=>[...a].sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(q*a.length))];
const variance=a=>{const m=mean(a);return a.reduce((s,v)=>s+(v-m)**2,0)/(a.length-1)/a.length;};
// Win minus loss payout of some games with its sampling variance, bonuses evened out over the half.
function gapOf(half,pick){
  const paid={true:[],false:[]};
  for(const won of[true,false]){
    const own=half.filter(row=>row.m.won===won),usual=own.length?mean(own.map(row=>row.m.myRRDetails.bonus)):0;
    own.filter(pick).forEach(row=>paid[won].push(rrMarginAdjusted(row)-(won?1:-1)*(row.m.myRRDetails.bonus-usual)));
  }
  return paid.true.length>=5&&paid.false.length>=5?{gap:mean(paid.true)-mean(paid.false),error:variance(paid.true)+variance(paid.false)}:null;
}
// Root mean square of the true gap: the measured one without its sampling error.
const trueGap=list=>list.length?Math.sqrt(Math.max(0,mean(list.map(g=>g.gap**2))-mean(list.map(g=>g.error)))).toFixed(2):'—';
const NAMES=['Iron–Gold','Platinum–Diamond','Ascendant','Immortal','Radiant'];
const groupOf=tier=>tier<=14?0:tier<=20?1:tier<=23?2:tier<=26?3:4;
const groups=NAMES.map(()=>({acts:0,shown:0,repeated:0,moves:[],inside:[],outside:[]}));
for(const rows of acts.values()){
  if(rows.length<80)continue;
  rows.sort((a,b)=>a.m.startedAtMs-b.m.startedAtMs);
  const group=groups[groupOf(quantile(rows.map(r=>r.m.myPreTierId),.5))],a=[],b=[];
  rows.forEach(row=>(random()<.5?a:b).push(row));
  const point=rrPayoutEvenPoint(a),other=rrPayoutEvenPoint(b);
  group.acts++;
  if(point){
    group.shown++;
    const gap=gapOf(b,row=>row.m.startedAtMs>=point.startMs&&row.m.startedAtMs<=point.endMs);
    if(gap)group.inside.push(gap);
    if(other){
      const move=Math.abs(other.position-point.position);
      group.moves.push(move);if(move<=50)group.repeated++;
    }
  }
  for(let i=0;i+24<=b.length;i+=24){
    const from=b[i].m.startedAtMs,to=b[i+23].m.startedAtMs;
    if(point&&point.startMs<=to&&point.endMs>=from)continue;
    const gap=gapOf(b,row=>row.m.startedAtMs>=from&&row.m.startedAtMs<=to);
    if(gap)group.outside.push(gap);
  }
}
console.log('rank | acts | with a line | line within 50 RR in the other half | moves (median, p90) | true gap in lines | outside');
groups.forEach((g,i)=>g.acts&&console.log([NAMES[i],g.acts,`${(100*g.shown/g.acts).toFixed(0)}%`,`${(100*g.repeated/g.shown).toFixed(0)}%`,
  `${quantile(g.moves,.5)}, ${quantile(g.moves,.9)}`,trueGap(g.inside),trueGap(g.outside)].join(' | ')));
