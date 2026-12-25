// Server-observed evidence for durable archive coverage. Browsers select a
// scan ID, but cannot supply match rows, page evidence, or completeness flags.
const scopeArgs=s=>[s.puuid,s.season_id,s.region,s.platform];
const ids=text=>{
  const value=JSON.parse(text);
  if(!Array.isArray(value)||value.some(id=>typeof id!=='string'||!id))throw new Error('Invalid coverage');
  return [...new Set(value)];
};

async function allArchived(db,scope,matchIds){
  const row=await db.prepare(
    'SELECT COUNT(*) AS n FROM match_archive WHERE puuid=?1 AND season_id=?2 '
    + 'AND (length(payload)>0 OR bytes>0) AND match_id IN (SELECT value FROM json_each(?3))'
  ).bind(scope.puuid,scope.season_id,JSON.stringify(matchIds)).first();
  return row?.n===matchIds.length;
}

export async function beginCoverageScan(db,scope){
  const saved=await db.prepare('SELECT match_ids,live_ids FROM match_archive_coverage '
    + 'WHERE puuid=?1 AND season_id=?2 AND region=?3 AND platform=?4').bind(...scopeArgs(scope)).first();
  let matchIds=[],liveIds=[];
  if(saved){
    matchIds=ids(saved.match_ids);liveIds=ids(saved.live_ids);
    if(!await allArchived(db,scope,matchIds)){
      await db.prepare('DELETE FROM match_archive_coverage WHERE puuid=?1 AND season_id=?2 '
        + 'AND region=?3 AND platform=?4 AND match_ids=?5').bind(...scopeArgs(scope),saved.match_ids).run();
      matchIds=[];liveIds=[];
    }
  }
  const scanId=crypto.randomUUID();
  // Only abandoned verification ledgers are pruned; durable coverage itself
  // never ages out. A returning visitor gets a new independent ledger.
  const cutoff=new Date(Date.now()-86400000).toISOString();
  await db.batch([
    db.prepare('DELETE FROM match_archive_scan_pages WHERE scan_id IN '
      + '(SELECT scan_id FROM match_archive_scans WHERE created_at<?1)').bind(cutoff),
    db.prepare('DELETE FROM match_archive_scans WHERE created_at<?1').bind(cutoff),
    db.prepare('INSERT INTO match_archive_scans '
      + '(scan_id,puuid,season_id,region,platform,base_match_ids,base_live_ids,created_at) '
      + 'VALUES (?1,?2,?3,?4,?5,?6,?7,?8)').bind(scanId,...scopeArgs(scope),
      JSON.stringify(matchIds),JSON.stringify(liveIds),new Date().toISOString()),
  ]);
  return{scanId,coverage:saved&&matchIds.length?{matchIds,liveIds}:null};
}

export async function readCoverageScan(db,scanId){
  return db.prepare('SELECT * FROM match_archive_scans WHERE scan_id=?1').bind(scanId).first();
}

export async function recordCoveragePage(db,scan,kind,start,payload){
  if(!Array.isArray(payload?.data))return;
  const rows=payload.data.map(row=>kind==='live'?{
    id:row?.metadata?.match_id,
    season:(row?.metadata?.season?.id||row?.metadata?.season_id||'').toLowerCase(),
    at:Date.parse(row?.metadata?.started_at),
    owner:row?.players?.some(p=>p.puuid?.toLowerCase()===scan.puuid),
  }:{
    id:row?.meta?.id,season:(row?.meta?.season?.id||'').toLowerCase(),
    at:Date.parse(row?.meta?.started_at),owner:row?.stats?.puuid?.toLowerCase()===scan.puuid,
    region:String(row?.meta?.region||scan.region).toLowerCase(),
  });
  if(rows.some(row=>typeof row.id!=='string'||!row.id||row.id.length>128||!row.season||!Number.isFinite(row.at)||!row.owner))return;
  const data={rows:rows.map(({owner,...row})=>row),after:payload.results?.after??null};
  await db.prepare('INSERT INTO match_archive_scan_pages (scan_id,kind,page_start,data) VALUES (?1,?2,?3,?4) '
    + 'ON CONFLICT(scan_id,kind,page_start) DO UPDATE SET data=excluded.data')
    .bind(scan.scan_id,kind,start,JSON.stringify(data)).run();
}

// ── Matches HenrikDev lists but no longer has ─────────────────────────────
// The stored index can name a match whose full detail is a 404. Without a
// record of that, the act could never be certified and every search repeated
// the whole scan. A 404 counts only for a match and region the scan's own
// stored page listed, and only until next_attempt_at, in case it comes back.
const MISSING_RETRY_DAYS=[1,3,7];

export async function noteMissingMatch(db,scanId,matchId,region,now=Date.now()){
  const id=matchId.toLowerCase(),at=region.toLowerCase();
  const listed=await db.prepare("SELECT 1 AS n FROM match_archive_scan_pages p,json_each(p.data,'$.rows') r "
    + "WHERE p.scan_id=?1 AND p.kind='stored' AND json_extract(r.value,'$.id')=?2 AND json_extract(r.value,'$.region')=?3 LIMIT 1")
    .bind(scanId,id,at).first();
  if(!listed)return false;
  const saved=await db.prepare('SELECT attempts FROM match_unavailable WHERE match_id=?1 AND region=?2').bind(id,at).first();
  const attempts=(saved?.attempts||0)+1;
  const days=MISSING_RETRY_DAYS[Math.min(attempts,MISSING_RETRY_DAYS.length)-1];
  await db.prepare('INSERT INTO match_unavailable (match_id,region,attempts,next_attempt_at) VALUES (?1,?2,?3,?4) '
    + 'ON CONFLICT(match_id,region) DO UPDATE SET attempts=excluded.attempts,next_attempt_at=excluded.next_attempt_at')
    .bind(id,at,attempts,new Date(now+days*86400000).toISOString()).run();
  return true;
}

// Which of these {id,region} pairs are recorded as missing right now. Empty
// before migration 0023 or when D1 fails: the caller then asks upstream.
export async function unavailableMatches(db,pairs,now=Date.now()){
  const wanted=pairs.filter(pair=>pair.id&&pair.region)
    .map(pair=>({id:pair.id.toLowerCase(),region:pair.region.toLowerCase()}));
  if(!wanted.length)return new Set();
  try{
    const {results}=await db.prepare("SELECT u.match_id FROM json_each(?1) w JOIN match_unavailable u "
      + "ON u.match_id=json_extract(w.value,'$.id') AND u.region=json_extract(w.value,'$.region') WHERE u.next_attempt_at>?2")
      .bind(JSON.stringify(wanted),new Date(now).toISOString()).all();
    return new Set((results||[]).map(row=>row.match_id));
  }catch{return new Set();}
}

// The matches this scan needs archived, without those only the stored index
// lists and HenrikDev answers with a 404. Null when any other is missing.
async function certifiable(db,scan,required,storedPages,readable){
  if(await allArchived(db,scan,required))return required;
  const {results}=await db.prepare('SELECT match_id FROM match_archive WHERE puuid=?1 AND season_id=?2 '
    + 'AND (length(payload)>0 OR bytes>0) AND match_id IN (SELECT value FROM json_each(?3))')
    .bind(scan.puuid,scan.season_id,JSON.stringify(required)).all();
  const archived=new Set((results||[]).map(row=>row.match_id));
  const absent=required.filter(id=>!archived.has(id));
  if(absent.some(id=>readable.has(id)))return null;
  const regions=new Map(storedPages.flatMap(page=>JSON.parse(page.data).rows).map(row=>[row.id,row.region]));
  const gone=await unavailableMatches(db,absent.map(id=>({id,region:regions.get(id)})));
  return absent.every(id=>gone.has(id))?required.filter(id=>archived.has(id)):null;
}

function verifyPages(pages,kind,season,baseLiveIds){
  if(!pages.length)return null;
  const selected=new Set(),seen=new Set(),base=new Set(baseLiveIds);
  let expected=kind==='stored'?1:pages[0].page_start;
  let previousAt=Infinity,seenTarget=false,knownStreak=0;
  // A calendar-ordered old-act scan can begin at a newer-act overlap page.
  // Starting halfway through the selected act cannot prove full coverage.
  let startsBefore=kind==='stored'||expected===0;
  // The chain follows each page's real length from the first offset. A page
  // recorded at another offset (a browser's look-ahead request past a short
  // page or past the end) is evidence the chain never reached, so it is
  // ignored; a missing link still fails verification.
  const byStart=new Map(pages.map(page=>[page.page_start,page]));
  for(let page=byStart.get(expected);;page=byStart.get(expected)){
    if(!page)return null;
    const data=JSON.parse(page.data),rows=data.rows;
    if(!Array.isArray(rows)||rows.length>(kind==='live'?10:100))return null;
    if(!seenTarget&&rows[0]?.season!==season&&rows.length)startsBefore=true;
    for(const row of rows){
      if(!row.id||!row.season||!Number.isFinite(row.at)||row.at>previousAt||seen.has(row.id))return null;
      previousAt=row.at;seen.add(row.id);
      if(row.season===season){seenTarget=true;selected.add(row.id);}
    }
    const olderBoundary=seenTarget&&rows.length&&rows.every(row=>row.season!==season);
    knownStreak=kind==='live'&&rows.length&&rows.every(row=>base.has(row.id))?knownStreak+1:0;
    if(kind==='live'&&knownStreak>=2)return{selected,incremental:true};
    if(!rows.length||(kind==='stored'&&data.after===0)||olderBoundary){
      return startsBefore&&(kind==='stored'||pages[0].page_start===0||seenTarget)?{selected,incremental:false}:null;
    }
    expected+=kind==='stored'?1:rows.length;
  }
}

export async function finishCoverageScan(db,scope,scanId){
  const scan=await readCoverageScan(db,scanId);
  if(!scan||scopeArgs(scope).some((value,i)=>value!==scopeArgs(scan)[i]))return{verified:false};
  const {results}=await db.prepare('SELECT kind,page_start,data FROM match_archive_scan_pages '
    + 'WHERE scan_id=?1 ORDER BY kind,page_start').bind(scanId).all();
  const baseMatches=ids(scan.base_match_ids),baseLive=ids(scan.base_live_ids);
  const live=verifyPages((results||[]).filter(p=>p.kind==='live'),'live',scan.season_id,baseLive);
  const storedPages=(results||[]).filter(p=>p.kind==='stored');
  const stored=verifyPages(storedPages,'stored',scan.season_id,[]);
  if(!live||!stored)return{verified:false};
  if(live.incremental&&(!baseMatches.length||!await allArchived(db,scan,baseMatches)))return{verified:false};
  const required=await certifiable(db,scan,[...new Set([...baseMatches,...live.selected,...stored.selected])],
    storedPages,new Set([...baseMatches,...live.selected]));
  if(!required)return{verified:false};
  const liveIds=[...new Set([...baseLive,...live.selected])];
  // Monotonic union protects simultaneous valid scans: a slower visitor must
  // not erase IDs that another visitor already verified and saved.
  await db.batch([
    db.prepare('INSERT INTO match_archive_coverage '
      + '(puuid,season_id,region,platform,match_ids,live_ids,verified_at) VALUES (?1,?2,?3,?4,?5,?6,?7) '
      + 'ON CONFLICT(puuid,season_id,region,platform) DO UPDATE SET '
      + 'match_ids=(SELECT json_group_array(value) FROM (SELECT value FROM json_each(match_archive_coverage.match_ids) '
      + 'UNION SELECT value FROM json_each(excluded.match_ids))), '
      + 'live_ids=(SELECT json_group_array(value) FROM (SELECT value FROM json_each(match_archive_coverage.live_ids) '
      + 'UNION SELECT value FROM json_each(excluded.live_ids))),verified_at=excluded.verified_at')
      .bind(...scopeArgs(scan),JSON.stringify(required),JSON.stringify(liveIds),new Date().toISOString()),
    db.prepare('DELETE FROM match_archive_scan_pages WHERE scan_id=?1').bind(scanId),
    db.prepare('DELETE FROM match_archive_scans WHERE scan_id=?1').bind(scanId),
  ]);
  return{verified:true};
}
