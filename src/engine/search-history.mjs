// Deliberate searches only. The speculative archive cache also contains
// profiles opened by URL and must never populate this list.
export const HISTORY_KEY='vlravg:recent-searches';
const LIMIT=8;
const uuid=value=>typeof value==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const valid=row=>uuid(row?.puuid)
  &&[row.name,row.tag].every(s=>typeof s==='string'&&s.trim()&&s.length<=64&&!s.includes('#'));

export function recentSearches(){
  try{
    const rows=JSON.parse(globalThis.localStorage?.getItem(HISTORY_KEY));
    return Array.isArray(rows)?rows.filter(valid).slice(0,LIMIT):[];
  }catch{return [];}
}

function save(rows){
  try{
    if(rows.length)globalThis.localStorage?.setItem(HISTORY_KEY,JSON.stringify(rows));
    else globalThis.localStorage?.removeItem(HISTORY_KEY);
    globalThis.window?.dispatchEvent(new Event('vlravg-history'));
  }catch{ /* Storage can be disabled. Keep search available. */ }
}

export function playerCardArt(id){
  return uuid(id)?`https://media.valorant-api.com/playercards/${id.toLowerCase()}/smallart.png`:null;
}

export function recordSearch({puuid,name,tag,card,region}){
  if(!valid({puuid,name,tag}))return;
  const id=puuid.toLowerCase(),riotId=(name+'#'+tag).toLowerCase();
  const others=recentSearches().filter(r=>r.puuid.toLowerCase()!==id&&(r.name+'#'+r.tag).toLowerCase()!==riotId);
  const row={puuid:id,name,tag};
  if(typeof region==='string'&&/^[a-z]{2,5}$/i.test(region))row.region=region.toUpperCase();
  if(uuid(card?.id))row.cardId=card.id.toLowerCase();
  save([row,...others].slice(0,LIMIT));
}

export function removeSearch(puuid){
  save(recentSearches().filter(row=>row.puuid!==puuid));
}
export function clearSearches(){save([]);}
