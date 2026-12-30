import {useEffect,useRef,useState} from 'react';
import {History,User,X} from 'lucide-react';
import {setSearchText,submitSearch} from '@/engine/core.mjs';
import {clearSearches,HISTORY_KEY,playerCardArt,recentSearches,removeSearch} from '@/engine/search-history.mjs';
import {Button} from '@/components/ui/button';
import {PlayerName} from '@/app/shared.jsx';

export function useRecentSearches(text,{PLAYER,TAG}){
  const [rows,setRows]=useState(recentSearches);
  const list=useRef(null);
  useEffect(()=>{
    const refresh=()=>setRows(recentSearches());
    const sync=e=>{if(!e.key||e.key===HISTORY_KEY)refresh();};
    window.addEventListener('storage',sync);
    window.addEventListener('vlravg-history',refresh);
    return ()=>{
      window.removeEventListener('storage',sync);
      window.removeEventListener('vlravg-history',refresh);
    };
  },[]);
  const query=PLAYER&&TAG&&text===`${PLAYER}#${TAG}`?'':text.trim();
  const matches=query?rows.filter(r=>(r.name+'#'+r.tag).toLowerCase().includes(query.toLowerCase())):rows;
  const navigate=event=>{
    if(!['ArrowDown','ArrowUp'].includes(event.key)||event.nativeEvent.isComposing)return;
    const buttons=Array.from(list.current?.querySelectorAll('[data-recent-player]')||[]);
    if(!buttons.length)return;
    event.preventDefault();
    const i=buttons.indexOf(event.target),down=event.key==='ArrowDown';
    buttons[i<0?(down?0:buttons.length-1):(i+(down?1:-1)+buttons.length)%buttons.length].focus();
  };
  return {matches,list,navigate,query};
}

// The account's player card, or a plain person where there is none.
function CardPortrait({id}){
  const src=playerCardArt(id);
  return (
    <span aria-hidden="true" className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/[.07] text-sm text-zinc-300 ring-1 ring-white/10 ring-inset @max-[13rem]:hidden">
      <User className="size-4 text-zinc-400"/>
      {src&&<img key={src} alt="" src={src} referrerPolicy="no-referrer" loading="lazy"
        className="absolute inset-0 size-full object-cover" onError={e=>{e.currentTarget.hidden=true;}}/>}
    </span>
  );
}

export function RecentSearches({history,onPick}){
  const {matches,list,navigate,query}=history;
  if(!matches.length)return null;
  return (
    <div ref={list} onKeyDown={navigate} className="@container">
      <div className="flex min-h-9 flex-wrap items-center justify-between pl-3 text-xs text-muted-foreground @max-[13rem]:pl-1">
        <span className="flex items-center gap-2 font-medium"><History className="size-3.5 @max-[13rem]:hidden" aria-hidden="true"/>Recent searches</span>
        {!query&&<Button type="button" variant="ghost" size="sm" className="h-7 px-2.5 text-xs font-normal" onClick={clearSearches}>Clear all</Button>}
      </div>
      <ul aria-label="Recent searches" className="px-0.5 pb-0.5">
        {matches.map(({puuid,name,tag,cardId,region})=>(
          <li key={puuid} className="flex items-center rounded-lg transition-colors hover:bg-white/[.06] focus-within:bg-white/[.06]">
            <Button type="button" variant="ghost" data-recent-player="" aria-label={`Search ${name}#${tag}`}
              className="h-12 min-w-0 flex-1 justify-start gap-3 pr-1 pl-2.5 hover:bg-transparent dark:hover:bg-transparent @max-[13rem]:px-0"
              onClick={()=>{onPick();setSearchText(puuid);submitSearch();}}>
              <CardPortrait id={cardId}/>
              <PlayerName name={name} tag={tag}/>
              {typeof region==='string'&&/^[A-Z]{2,5}$/.test(region)&&<span className="ml-auto text-[11px] font-medium tracking-wide text-muted-foreground @max-[15rem]:hidden">{region}</span>}
            </Button>
            <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${name}#${tag} from recent searches`}
              className="mx-1 size-8 shrink-0 text-zinc-500 hover:text-foreground max-sm:mx-0 max-sm:size-[44px]" onClick={()=>removeSearch(puuid)}>
              <X className="size-3.5" aria-hidden="true"/>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
