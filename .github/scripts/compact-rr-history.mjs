// Copies rr_history and rr_predecessors into the compact rr_games table and
// compares the two (docs/rr-compact-storage.md). It only adds to rr_games,
// rr_ids and rr_names; it never changes or deletes the old rows.
//
//   MODE=copy     copy every rr_history row, resuming where the last run stopped
//   MODE=compare  read back every row and compare it with the old one
//
// D1 does the encoding and the comparison itself, so no payload is sent here.
// Rows are taken in rowid ranges that resize to about targetMs of D1 time,
// and the governor in d1-query.mjs leaves D1 free four times as long as each
// statement took. Rows saved meanwhile are copied by the save itself. Every
// statement can be repeated, so an overload is waited out.
import {pathToFileURL} from 'node:url';
import {d1Query,retryOnD1Overload,assertD1Headroom,D1_MS,SLICE_TARGET_MS} from './d1-query.mjs';
import {readState,writeState} from './rr-gap-queries.mjs';
import {syncSQL,compareSQL} from '../../lib/rr-games.mjs';

const RANGE='h.rowid>?1 AND h.rowid<=?2';
const COPY=syncSQL(RANGE),COMPARE=compareSQL(RANGE);
export const COPY_STATE='rr_games_copy';
export const FIRST_RANGE=500,MAX_RANGE=20000;
const query=retryOnD1Overload(d1Query);

// Calls step(after,to) over (from,to] until it is covered or time runs out;
// returns the last rowid covered.
export async function walkRowids(step,{from,to,targetMs=SLICE_TARGET_MS,first=FIRST_RANGE,max=MAX_RANGE,deadline=Infinity,now=Date.now}){
  let position=from,width=first;
  while(position<to&&now()<deadline){
    const end=Math.min(to,position+Math.max(1,Math.floor(width)));
    const ms=await step(position,end);
    position=end;
    if(Number.isFinite(ms))width=Math.min(max,Math.max(1,width*Math.min(2,Math.max(0.25,targetMs/Math.max(ms,1)))));
  }
  return position;
}

const maxRowid=async(env,run,table='rr_history')=>Number((await run(env,`SELECT COALESCE(MAX(rowid),0) AS n FROM ${table}`))[0].n);
// A predecessor whose payout is not in rr_history has no row to live in.
const ORPHANS=`SELECT COUNT(*) AS n FROM rr_predecessors w WHERE w.rowid>?1 AND w.rowid<=?2
  AND NOT EXISTS (SELECT 1 FROM rr_history h WHERE h.puuid=w.puuid AND h.match_id=w.match_id)`;

export async function copyHistory(env,{run=query,log=console.log,saveEvery=20,...walk}={}){
  const to=await maxRowid(env,run),from=Number((await readState(env,COPY_STATE,run))?.value)||0;
  log(`Copying rr_history rowids ${from+1}-${to}.`);
  let steps=0;
  const last=await walkRowids(async(after,end)=>{
    // The range is sized by its slowest statement.
    let ms=null;
    for(const sql of COPY){const spent=(await run(env,sql,[after,end]))[D1_MS];if(Number.isFinite(spent))ms=Math.max(ms??0,spent);}
    if(++steps%saveEvery===0){await writeState(env,COPY_STATE,String(end),run);log(`Copied up to rowid ${end} of ${to}.`);}
    return ms;
  },{from,to,...walk});
  await writeState(env,COPY_STATE,String(last),run);
  return {from,to,last,done:last>=to,steps};
}

export async function compareHistory(env,{run=query,log=console.log,keep=20,...walk}={}){
  const to=await maxRowid(env,run);
  const total={checked:0,raw:0,bad:0},examples=[];
  let steps=0;
  const last=await walkRowids(async(after,end)=>{
    const rows=await run(env,COMPARE,[after,end]),row=rows[0];
    for(const key of Object.keys(total))total[key]+=Number(row[key])||0;
    for(const rowid of JSON.parse(row.bad_rowids))if(examples.length<keep)examples.push(rowid);
    if(++steps%50===0)log(`Compared up to rowid ${end} of ${to}: ${total.bad} different.`);
    return rows[D1_MS];
  },{from:0,to,...walk});
  let orphanPredecessors=0;
  const edges=await maxRowid(env,run,'rr_predecessors');
  const lastEdge=await walkRowids(async(after,end)=>{
    const rows=await run(env,ORPHANS,[after,end]);
    orphanPredecessors+=Number(rows[0].n);
    return rows[D1_MS];
  },{from:0,to:edges,...walk});
  return {...total,examples,orphanPredecessors,to,last,done:last>=to&&lastEdge>=edges};
}

export async function main(env=process.env,{log=console.log}={}){
  const mode=env.MODE||'compare',minutes=Number(env.RUNTIME_MINUTES||300);
  if(!['copy','compare'].includes(mode))throw new Error('MODE must be copy or compare');
  if(!(minutes>0&&minutes<=330))throw new Error('RUNTIME_MINUTES must be 1-330');
  const deadline=Date.now()+minutes*60000;
  if(mode==='copy'){
    await assertD1Headroom(env,{headroom:1e9});// the copy itself needs about 0.4 GB
    const result=await copyHistory(env,{deadline,log});
    log(result.done?`Copied every row up to rowid ${result.to}. Run MODE=compare next.`
      :`Stopped at rowid ${result.last} of ${result.to}. Run again to continue.`);
    return result;
  }
  const result=await compareHistory(env,{deadline,log});
  log(JSON.stringify(result));
  if(!result.done)log('Not every row was compared.');
  if(result.bad||result.orphanPredecessors||!result.done)process.exitCode=1;
  return result;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
