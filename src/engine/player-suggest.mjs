// Client side of the search suggestions (docs/player-suggestions.md): which
// answers can be reused, and when a request is needed at all.
import {matchesSuggestQuery,parseSuggestQuery} from '../../lib/player-suggest.mjs';

export const SUGGEST_WAIT_MS=200;
const REMEMBERED=60;
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function createSuggester({fetcher=(...args)=>fetch(...args),base='/api'}={}){
  const answers=new Map(); // query key → {rows, complete}
  const filter=(rows,query)=>rows.filter(row=>matchesSuggestQuery(row,query));

  // The answer for this query without a request, or null: its own, or a
  // shorter one that already held every match.
  function known(query){
    const own=answers.get(query.key);
    if(own)return own.rows;
    const chars=[...query.name];
    for(let n=query.tag==null?chars.length-1:chars.length;n>=3;n--){
      const shorter=answers.get(chars.slice(0,n).join(''));
      if(shorter?.complete)return filter(shorter.rows,query);
    }
    return null;
  }
  // Any failure means no suggestions; the search itself never depends on this.
  async function load(query,signal){
    try{
      const res=await fetcher(`${base}/player-suggest?q=${encodeURIComponent(query.key)}`,{signal});
      if(!res.ok)return null;
      const body=await res.json();
      if(!Array.isArray(body?.data))return null;
      const rows=body.data.filter(row=>uuid.test(row?.puuid)&&[row.name,row.tag].every(s=>typeof s==='string'&&s));
      if(answers.size>=REMEMBERED)answers.delete(answers.keys().next().value);
      answers.set(query.key,{rows,complete:body.complete===true});
      return rows;
    }catch{return null;}
  }
  return {known,load,filter,parse:parseSuggestQuery};
}

// The desktop dropdown lists pros by handle or team. proSearchResults also
// matches inside PUUIDs, which short hex-like names ("ace") hit by accident.
export function withoutPuuidHits(rows,query){
  const terms=query.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('en').split(/\s+/).filter(Boolean);
  return rows.filter(row=>{
    const text=row.searchText.replace(row.puuid,'');
    return terms.every(term=>text.includes(term));
  });
}
