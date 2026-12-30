import {useEffect,useState} from 'react';
import {Trophy,Users} from 'lucide-react';
import {analyzeProAccount,proSearchResults,setSearchText,submitSearch} from '@/engine/core.mjs';
import {createSuggester,SUGGEST_WAIT_MS,withoutPuuidHits} from '@/engine/player-suggest.mjs';
import {ProAccount,proAccountLabel} from '@/app/pro-library.jsx';
import {PlayerName} from '@/app/shared.jsx';
import {cn} from '@/lib/utils';
import {Button} from '@/components/ui/button';

// What the search box suggests under the recent searches while you type: pros
// (desktop; the phone sheet has its own longer list) and accounts vlravg
// already knows (docs/player-suggestions.md).
const PRO_LIMIT=4;
const PRO_MIN_CHARS=2;
const suggester=createSuggester();

// `skip`: PUUIDs already listed above. Asks only while the list is open and
// typing has paused; until the answer is there, earlier rows that still match
// stay, so the list does not flicker.
export function usePlayerSuggestions(text,{open,skip}){
  const query=suggester.parse(text);
  const key=query?.key||'';
  const [rows,setRows]=useState([]);
  useEffect(()=>{
    if(!open||!key)return;
    const wanted=suggester.parse(key);
    const known=suggester.known(wanted);
    if(known){setRows(known);return;}
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      const loaded=await suggester.load(wanted,controller.signal);
      if(!controller.signal.aborted)setRows(loaded||[]);
    },SUGGEST_WAIT_MS);
    return()=>{clearTimeout(timer);controller.abort();};
  },[open,key]);
  if(!open||!query)return [];
  return suggester.filter(suggester.known(query)||rows,query).filter(row=>!skip.has(row.puuid.toLowerCase()));
}

export function proSuggestions(text,state,skip){
  if(state!=='ready'||[...text].length<PRO_MIN_CHARS)return [];
  return withoutPuuidHits(proSearchResults(text),text).filter(row=>!skip.has(row.puuid)).slice(0,PRO_LIMIT);
}

function Section({title,icon:Icon,children}){
  return (
    <div className="@container">
      <div className="flex min-h-9 items-center gap-2 pl-3 text-xs font-medium text-muted-foreground @max-[13rem]:pl-1">
        <Icon className="size-3.5 @max-[13rem]:hidden" aria-hidden="true"/>{title}
      </div>
      <ul aria-label={title} className="px-0.5 pb-0.5">{children}</ul>
    </div>
  );
}
const ROW='h-12 w-full min-w-0 justify-start gap-3 rounded-lg px-2.5 text-left hover:bg-white/[.06] focus-visible:bg-white/[.06] dark:hover:bg-white/[.06] @max-[13rem]:px-0';

export function ProSuggestions({rows,query,onPick}){
  if(!rows.length)return null;
  return (
    <Section title="Pro players" icon={Trophy}>
      {rows.map(row=>(
        <li key={row.puuid}>
          <Button type="button" variant="ghost" data-search-option="" aria-label={proAccountLabel(row)} className={cn(ROW,'[&_[data-slot=avatar]]:size-8')}
            onClick={()=>{onPick();analyzeProAccount(row);}}>
            <ProAccount row={row} query={query}/>
          </Button>
        </li>
      ))}
    </Section>
  );
}

export function PlayerSuggestions({rows,onPick}){
  if(!rows.length)return null;
  return (
    <Section title="Players" icon={Users}>
      {rows.map(({puuid,name,tag,region})=>(
        <li key={puuid}>
          {/* By PUUID, so a name that changed since still opens the account. */}
          <Button type="button" variant="ghost" data-search-option="" aria-label={`Search ${name}#${tag}`} className={ROW}
            onClick={()=>{onPick();setSearchText(puuid);submitSearch();}}>
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/[.07] text-sm text-zinc-300 ring-1 ring-white/10 ring-inset @max-[13rem]:hidden">{Array.from(name)[0]}</span>
            <PlayerName name={name} tag={tag}/>
            {/^[a-z]{2,5}$/i.test(region||'')&&<span className="ml-auto text-[11px] font-medium tracking-wide text-muted-foreground uppercase @max-[15rem]:hidden">{region}</span>}
          </Button>
        </li>
      ))}
    </Section>
  );
}
