import {Badge} from '@/components/ui/badge';
import {Sep} from '@/app/shared.jsx';
import {cn} from '@/lib/utils';

// Pro player search results (the phone search sheet lists them as you type).
// Each row is one line: the handle with a Main/Alt badge, then the team and
// country. The PUUID shows only when the search matched it; it stays in the
// row's accessible name. The circles with the handle's first letter in the
// league colour were removed on 30 Dec 2026, on request.
//
// Until 16 Dec 2026 this module also drew the browsable pro library: a desktop
// popover and a phone list of every partnered team with team logos, a region
// filter and deferred rendering of ~400 rows. It was removed on request; pros
// are now found by name only (an exact handle in the search box opens them).

let regionNames=null;
function countryName(code){
  if(!code)return null;
  try{
    regionNames??=new Intl.DisplayNames(['en'],{type:'region'});
    return regionNames.of(code)||code;
  }catch{return code;}
}

// The row's content on one line: the handle with a Main/Alt badge, and at
// the end the team and country, or the PUUID when the search matched it.
export function ProAccount({row,query}){
  const q=query.trim().toLowerCase();
  const puuidHit=q.length>=4&&row.puuid.includes(q)&&!row.handle.toLowerCase().includes(q);
  const parts=puuidHit?[row.puuid]:[row.team,countryName(row.countryCode)].filter(Boolean);
  return (
    <>
      <span className="flex max-w-[60%] shrink-0 items-center gap-2">
        <span className="truncate text-base font-medium text-foreground">{row.handle}</span>
        {row.accountCount>1&&<Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">{row.accountIndex===0?'Main':`Alt ${row.accountIndex}`}</Badge>}
      </span>
      {parts.length>0&&(
        <span className={cn('ml-auto flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground',puuidHit&&'font-mono text-[11px]')} data-slot="pro-detail">
          {parts.map((part,i)=><span key={i} className={cn('flex min-w-0 items-center gap-1.5',i>0&&'shrink-0')}>{i>0&&<Sep/>}<span className="truncate">{part}</span></span>)}
        </span>
      )}
    </>
  );
}

export function proAccountLabel(row){
  return [row.handle,row.accountCount>1?(row.accountIndex===0?'main account':`alt account ${row.accountIndex}`):null,row.team,countryName(row.countryCode),row.puuid].filter(Boolean).join(', ');
}
