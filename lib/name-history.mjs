import { compactMatchEvidence, mergeNameTimeline, parseCompactMatchEvidence } from './name-backfill.mjs';

// Only observe a fresh, server-fetched account response. Client-submitted
// names and names embedded in old matches must never become observations.
async function recordName(db, account, observedAt) {
  const { puuid, name, tag } = account;
  if (![puuid, name, tag].every(v => typeof v === 'string' && v.length > 0) ||
      !Number.isFinite(Date.parse(observedAt))) throw new Error('Invalid account observation');
  const stamp = new Date(observedAt).toISOString();
  // D1 batches are atomic. Close the previous period, insert a new one only
  // if needed, then advance last_seen. A delayed older response cannot
  // roll a newer identity back; A -> B -> A remains three separate periods.
  await db.batch([
    db.prepare(`UPDATE player_name_history SET ended_at=?4
      WHERE puuid=?1 AND ended_at IS NULL AND (name<>?2 OR tag<>?3) AND last_seen<?4`)
      .bind(puuid, name, tag, stamp),
    db.prepare(`INSERT INTO player_name_history (puuid,name,tag,first_seen,last_seen)
      SELECT ?1,?2,?3,?4,?4 WHERE NOT EXISTS
        (SELECT 1 FROM player_name_history WHERE puuid=?1 AND (ended_at IS NULL OR last_seen>=?4))`)
      .bind(puuid, name, tag, stamp),
    db.prepare(`UPDATE player_name_history SET last_seen=MAX(last_seen,?4)
      WHERE puuid=?1 AND name=?2 AND tag=?3 AND ended_at IS NULL`)
      .bind(puuid, name, tag, stamp),
    // Enrol even players with no ranked games. A later RR fetch fills platform.
    db.prepare(`INSERT INTO rr_players (puuid,region,platform,name,tag,updated_at)
      VALUES (?1,?2,?6,?3,?4,?5) ON CONFLICT(puuid) DO UPDATE SET
      region=COALESCE(excluded.region,rr_players.region),
      platform=COALESCE(rr_players.platform,excluded.platform),name=excluded.name,
      tag=excluded.tag,updated_at=excluded.updated_at
      WHERE rr_players.updated_at IS NULL OR rr_players.updated_at<excluded.updated_at`)
      .bind(puuid, account.region || null, name, tag, stamp, account.platform || null),
  ]);
}

export async function observeName(db, account, observedAt) {
  await recordName(db, account, observedAt);
  return readNameHistory(db, account.puuid);
}

// For lookups made for another reason: writes only when the saved name is
// missing, different or older than maxAgeMs, so repeated searches cost one read.
export async function noteCurrentName(db, account, observedAt, maxAgeMs) {
  const saved = await db.prepare('SELECT name,tag,last_seen FROM player_name_history WHERE puuid=?1 AND ended_at IS NULL')
    .bind(account.puuid).first();
  if (saved && saved.name === account.name && saved.tag === account.tag
    && Date.parse(saved.last_seen) >= Date.parse(observedAt) - maxAgeMs) return;
  await recordName(db, account, observedAt);
}

export async function readNameHistory(db, puuid) {
  const { results } = await db.prepare(`SELECT name,tag,first_seen,last_seen,ended_at
    FROM player_name_history WHERE puuid=?1 ORDER BY first_seen DESC,id DESC`).bind(puuid).all();
  const { results: matches } = await db.prepare(`SELECT name,tag,played_at FROM player_name_matches WHERE puuid=?1
    AND played_at<(SELECT MIN(first_seen) FROM player_name_history WHERE puuid=?1) ORDER BY played_at`).bind(puuid).all();
  const {results: compactRows}=await db.prepare(`SELECT evidence FROM player_name_backfill WHERE puuid=?1`).bind(puuid).all();
  const compact=(compactRows||[]).flatMap(row=>parseCompactMatchEvidence(row.evidence));
  return mergeNameTimeline(results || [],compactMatchEvidence([...(matches||[]),...compact]));
}
