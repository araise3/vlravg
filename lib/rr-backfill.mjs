import {STORED_SOURCE,validEntry} from './rr-corpus.mjs';
import {syncGames} from './rr-games.mjs';
// One-time backfill of a searched player's RR history (docs/rr-backfill.md).
// Gap healing (healRR) only fills stretches between two saved payouts; this
// adds what HenrikDev stored from before the player's first saved one. Each
// call saves one page and its cursor, so an interrupted backfill resumes.
export const BACKFILL_PAGE_SIZE=100;
export const BACKFILL_MAX_PAGES=50;
const REGIONS=['eu','na','ap','kr','latam','br'],PLATFORMS=['pc','console'];

// Region and platform come from the saved player, never from the caller.
export async function rrBackfillState(db,puuid){
  const row=await db.prepare(`SELECT p.region,p.platform,b.next_page,b.complete,b.saved FROM rr_players p
    LEFT JOIN rr_backfill b ON b.puuid=p.puuid AND b.region=p.region AND b.platform=p.platform
    WHERE p.puuid=?1`).bind(puuid).first();
  return {available:REGIONS.includes(row?.region)&&PLATFORMS.includes(row?.platform),
    region:row?.region??null,platform:row?.platform??null,
    next_page:Number(row?.next_page)||1,complete:!!row?.complete,saved:Number(row?.saved)||0};
}

export async function saveRRBackfillPage(db,puuid,state,list,{size=BACKFILL_PAGE_SIZE,stamp=new Date().toISOString()}={}){
  if(!Array.isArray(list))throw new Error('Invalid stored RR history');
  // One unusable old entry must not block every page behind it.
  const valid=list.filter(validEntry);
  if(list.length&&!valid.length)throw new Error('Invalid stored RR history');
  // Only payouts older than the newest saved one. A newer one would become
  // the head that collectRR checks the next live window against, and hide
  // games missing before it.
  const head=await db.prepare('SELECT date FROM rr_history WHERE puuid=?1 AND date IS NOT NULL ORDER BY date DESC LIMIT 1').bind(puuid).first();
  const older=head?valid.filter(h=>Date.parse(h.date)<Date.parse(head.date)):valid;
  const ids=older.map(h=>h.match_id);
  const saved=ids.length?(await db.prepare(`SELECT j.value AS match_id FROM json_each(?2) j
    JOIN rr_history h ON h.puuid=?1 AND h.match_id=j.value`).bind(puuid,JSON.stringify(ids)).all()).results:[];
  const known=new Set((saved||[]).map(row=>row.match_id));
  // Live and healed payouts stay as they are; added ones are marked.
  const fresh=[...new Map(older.filter(h=>!known.has(h.match_id))
    .map(h=>[h.match_id,{...h,vlravg_source:STORED_SOURCE}])).values()];
  const statements=[];
  if(fresh.length)statements.push(db.prepare(
    `INSERT INTO rr_history(puuid,match_id,data,date)
     SELECT ?1,json_extract(value,'$.match_id'),value,json_extract(value,'$.date') FROM json_each(?2) WHERE 1
     ON CONFLICT(puuid,match_id) DO NOTHING`).bind(puuid,JSON.stringify(fresh)),...syncGames(db,puuid,fresh.map(h=>h.match_id)));
  // Newest first: a short page is the last one. Games played between two
  // calls only push entries to later pages, so none is skipped.
  const page=state.next_page,complete=list.length<size||page>=BACKFILL_MAX_PAGES;
  // Two tabs may save the same page; only the first moves the cursor.
  statements.push(db.prepare(`INSERT INTO rr_backfill(puuid,region,platform,next_page,complete,saved,updated_at)
    VALUES(?1,?2,?3,?4+1,?5,?6,?7) ON CONFLICT(puuid,region,platform) DO UPDATE SET
      next_page=excluded.next_page,complete=excluded.complete,saved=rr_backfill.saved+excluded.saved,updated_at=excluded.updated_at
    WHERE rr_backfill.next_page=?4 AND rr_backfill.complete=0`)
    .bind(puuid,state.region,state.platform,page,complete?1:0,fresh.length,stamp));
  await db.batch(statements);
  return {...state,next_page:page+1,complete,saved:state.saved+fresh.length,added:fresh.length};
}
