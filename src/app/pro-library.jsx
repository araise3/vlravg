import {Avatar,AvatarFallback} from '@/components/ui/avatar';
import {Badge} from '@/components/ui/badge';
import {Sep} from '@/app/shared.jsx';
import {cn} from '@/lib/utils';

// Pro player search results (the phone search sheet lists them as you type).
// Each row is an Avatar initial in the player's league colour, the handle with
// a Main/Alt badge, and the team and country. The PUUID shows only when the
// search matched it; it stays in the row's accessible name.
//
// Until 16 Dec 2026 this module also drew the browsable pro library: a desktop
// popover and a phone list of every partnered team with team logos, a region
// filter and deferred rendering of ~400 rows. It was removed on request; pros
// are now found by name only (an exact handle in the search box opens them).

export const PRO_REGIONS=['Americas','EMEA','Pacific','China'];

// The VCT league colours (22 Nov 2026, on request), each league logo's own fill.
export const PRO_REGION_STYLE={
  Americas:{color:'#ff570c'},
  EMEA:{color:'#d3ff1e'},
  Pacific:{color:'#01d2d7'},
  China:{color:'#fd2659'},
};
const regionVar=region=>PRO_REGION_STYLE[region]?{'--region':PRO_REGION_STYLE[region].color}:undefined;

let regionNames=null;
function countryName(code){
  if(!code)return null;
  try{
    regionNames??=new Intl.DisplayNames(['en'],{type:'region'});
    return regionNames.of(code)||code;
  }catch{return code;}
}

// The row's content: avatar initial, handle with a Main/Alt badge, and under
// it the team and country, or the PUUID when the search matched it.
export function ProAccount({row,query}){
  const q=query.trim().toLowerCase();
  const puuidHit=q.length>=4&&row.puuid.includes(q)&&!row.handle.toLowerCase().includes(q);
  const parts=puuidHit?[row.puuid]:[row.team,countryName(row.countryCode)].filter(Boolean);
  return (
    <>
      {/* Tinted in the player's league colour; pros without a region stay grey. */}
      <Avatar className="size-9" aria-hidden="true" style={regionVar(row.region)}>
        <AvatarFallback className={cn('text-sm font-semibold uppercase ring-1 ring-inset',PRO_REGION_STYLE[row.region]
          ?'bg-[color-mix(in_oklab,var(--region)_16%,var(--popover))] text-(--region) ring-[color-mix(in_oklab,var(--region)_45%,transparent)]'
          :'bg-zinc-700/70 text-zinc-100 ring-white/10')}>{row.handle.slice(0,1)}</AvatarFallback>
      </Avatar>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-base font-medium text-foreground">{row.handle}</span>
          {row.accountCount>1&&<Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">{row.accountIndex===0?'Main':`Alt ${row.accountIndex}`}</Badge>}
        </span>
        {parts.length>0&&(
          <span className={cn('flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground',puuidHit&&'font-mono text-[11px]')} data-slot="pro-detail">
            {parts.map((part,i)=><span key={i} className={cn('flex min-w-0 items-center gap-1.5',i===parts.length-1&&'shrink-0')}>{i>0&&<Sep/>}<span className="truncate">{part}</span></span>)}
          </span>
        )}
      </span>
    </>
  );
}

export function proAccountLabel(row){
  return [row.handle,row.accountCount>1?(row.accountIndex===0?'main account':`alt account ${row.accountIndex}`):null,row.team,countryName(row.countryCode),row.puuid].filter(Boolean).join(', ');
}
