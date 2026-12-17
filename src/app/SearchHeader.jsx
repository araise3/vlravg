import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowRight,Check,ChevronDown,ExternalLink,Search} from 'lucide-react';
import {
  requestSeasonDropdown,rColor,rName,
  seasonOptionCountText,selectSeasonOption,setSearchText,submitSearch,
} from '@/engine/core.mjs';
import {useEngine,useIsMobile,useSearchText,useSignal} from '@/app/hooks.js';
import {RankIcon} from '@/app/shared.jsx';
import {MobileTopBar} from '@/app/MobileShell.jsx';
import {cn} from '@/lib/utils';
import {Button} from '@/components/ui/button';
import {Card,CardContent} from '@/components/ui/card';
import {Command,CommandGroup,CommandItem,CommandList} from '@/components/ui/command';
import {InputGroup,InputGroupAddon,InputGroupButton,InputGroupInput} from '@/components/ui/input-group';
import {Kbd,KbdGroup} from '@/components/ui/kbd';
import {Popover,PopoverContent,PopoverTrigger} from '@/components/ui/popover';
import {Progress} from '@/components/ui/progress';
import {Spinner} from '@/components/ui/spinner';

// Search built from shadcn parts: an InputGroup (icon, input, shortcut hint,
// submit button) beside the act picker. Pros are found by typing their name
// (an exact handle opens their main account); the browsable pro library
// popover beside the act picker was removed on 16 Dec 2026, on request.
// The landing page is the search row alone (16 Dec 2026, on request: no
// headline, example pros or feature line); once a player loads it moves into a
// Card with the account's rank and region badges and the status line.
// Since 17 Dec 2026 (on request) the landing bar is frosted glass, after the
// Windows clipboard panel: a translucent tile with a light hairline border, a
// top highlight and a soft drop shadow, its button and shortcut keys lighter
// glass tiles inside it. The act picker shows only once a profile loads.

// The bar's glass without its corners, shared by the act picker since 17 Dec
// 2026 (on request: the act selector "in the same style just as minimal").
const GLASS_SURFACE='border-white/[0.12] bg-transparent dark:bg-transparent bg-linear-to-b from-white/[0.09] to-white/[0.03] backdrop-blur-xl backdrop-saturate-150 shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_16px_48px_rgb(0_0_0/0.5)]';
const GLASS_FOCUS='has-[[data-slot=input-group-control]:focus-visible]:border-white/25 has-[[data-slot=input-group-control]:focus-visible]:ring-white/10';
const GLASS=cn('rounded-2xl',GLASS_SURFACE,GLASS_FOCUS);
// The loaded card's bar: the same glass at 40px, so it matches the act picker.
const GLASS_LOADED=cn('rounded-xl',GLASS_SURFACE,GLASS_FOCUS);

// Act picker: a Button (beside the search input) opening a Command list of
// played acts with their match counts. Since 17 Dec 2026 (on request) it is
// the search bar's glass: the act and a muted chevron, no icon; the list
// is a rounded glass panel with soft rows and a small muted check. Its
// scrollbar sits at the panel's right edge with a 6px gap to the rows (the
// panel has no right padding, the list has 6px), since the rounded highlight
// touched the thumb (17 Dec 2026, on request).
const ACT_TRIGGER=cn('min-w-0 gap-2 rounded-xl border px-3 font-normal text-foreground disabled:cursor-wait',GLASS_SURFACE,
  'hover:border-white/20 hover:bg-transparent hover:from-white/[0.12] hover:to-white/[0.04] hover:text-foreground dark:hover:bg-transparent');
export function ActPicker({className,align='end'}){
  const s=useEngine();
  const [open,setOpen]=useState(false);
  useSignal(s.seasonOpenSignal,()=>setOpen(true));
  const loading=s.seasonUi.mode==='loading';
  useEffect(()=>{if(loading)setOpen(false);},[loading]);
  const options=[{value:'',label:'Most recent act',countKind:null},...s.seasonOptions];
  const shown=open&&!loading&&s.seasonOptions.length>0;
  return (
    <Popover open={shown} onOpenChange={next=>{
      if(!next){setOpen(false);return;}
      if(s.seasonOptions.length)setOpen(true);
      else requestSeasonDropdown();
    }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" disabled={loading} aria-label={`Act: ${s.seasonTriggerLabel}`}
          className={cn(ACT_TRIGGER,shown&&'border-white/25',className)}>
          <span className="min-w-0 flex-1 truncate text-left" title={s.seasonTriggerLabel}>{s.seasonTriggerLabel}</span>
          {loading?<Spinner className="text-muted-foreground"/>:<ChevronDown className={cn('text-muted-foreground transition-transform',shown&&'rotate-180')} aria-hidden="true"/>}
        </Button>
      </PopoverTrigger>
      {/* As wide as the button (fixed beside the search input), never
          narrower than the counts need. */}
      <PopoverContent align={align} sideOffset={6} className="w-(--radix-popover-trigger-width) min-w-44 max-w-[calc(100vw-24px)] rounded-2xl p-1.5 pr-0">
        <Command label="Played acts" value={s.seasonValue||'recent'} className="bg-transparent">
          <CommandList className="max-h-[min(320px,calc(100dvh-24px))] scrollbar-list pr-1.5">
            <CommandGroup className="p-0">
              {options.map(option=>{
                const countText=seasonOptionCountText(option);
                const selected=option.value===s.seasonValue;
                return (
                  <CommandItem key={option.value||'recent'} value={option.value||'recent'} onSelect={()=>{setOpen(false);selectSeasonOption(option.value);}}
                    aria-label={countText?`${option.label}, ${countText}`:option.label}
                    className="relative flex-col items-start gap-0.5 rounded-xl px-2.5 py-2 pr-7">
                    <span className={cn('max-w-full truncate',selected?'font-medium':'text-foreground/80')}>{option.label}</span>
                    {countText&&<span className="text-xs text-muted-foreground tabular-nums">{countText}</span>}
                    {selected&&<Check className="absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true"/>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// The loaded account slides into the right end of the search input as three
// separate pills (current rank, region, Tracker.gg), one after another. Phones
// lack the width, so there the same pills slide in on their own row below.
const SLIDE='animate-in fade-in-0 slide-in-from-right-4 duration-300 ease-out fill-mode-backwards motion-reduce:animate-none';
// 32px tall with 14px text since 16 Dec 2026 (on request: bigger); 24px/12px before.
// Glass tiles like every raised control since 17 Dec 2026 (on request).
const PILL='inline-flex h-8 shrink-0 items-center gap-2 rounded-md border glass-tile px-3 text-sm font-medium whitespace-nowrap';

// The Tracker.gg wordmark is 78px wide at 14px tall; compact, only its 14px
// square logo shows, giving the typed name 64px more room.
const TRACKER_WORDMARK_SAVING=78-14;

// Compact once the input's text no longer fits beside the full wordmark. While
// compact, the room it would have with the wordmark is the current room minus
// the saving, so the pill does not flip back and forth at the boundary.
export function trackerNeedsCompact(textWidth,room,compact){
  return textWidth>room-(compact?TRACKER_WORDMARK_SAVING:0);
}

let measureContext;
function inputTextWidth(input){
  measureContext??=document.createElement('canvas').getContext('2d');
  const style=getComputedStyle(input);
  measureContext.font=`${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return measureContext.measureText(input.value).width;
}

// Whether the Tracker.gg pill shrinks to its logo, rechecked as the name is
// typed, the account changes, the input resizes or the web font loads.
function useCompactTracker(inputRef,info,text){
  const [compact,setCompact]=useState(false);
  const active=!!(info?.showTracker&&info.trackerHref);
  useLayoutEffect(()=>{
    const input=inputRef.current;
    if(!active||!input){setCompact(false);return;}
    let live=true;
    const check=()=>{
      if(!live)return;
      const style=getComputedStyle(input);
      const room=input.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
      const width=inputTextWidth(input);
      setCompact(prev=>trackerNeedsCompact(width,room,prev));
    };
    check();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(check);
    observer?.observe(input);
    document.fonts?.ready.then(check);
    return()=>{live=false;observer?.disconnect();};
  },[inputRef,active,info?.riotId,text]);
  return compact;
}

export function AccountBadges({info,compactTracker=false}){
  const current=info.current;
  const hasRank=current?.tier?.name||Number.isInteger(current?.tier?.id);
  const rankName=hasRank?(current.tier.id<=2?'Unranked':current.tier.name||rName(current.tier.id)):'';
  const showRR=hasRank&&current.tier.id>=3&&current.rr!=null;
  return (
    <>
      {hasRank&&(
        <span data-slot="account-pill" className={cn(SLIDE,PILL,'pl-2 text-foreground')} aria-label={`Current rank: ${rankName}${showRR?`, ${current.rr} RR`:''}`}>
          <RankIcon tier={current.tier.id} size={18}/>
          <span style={{color:rColor(current.tier.id)}}>{rankName}</span>
          {showRR&&<span className="font-normal text-muted-foreground tabular-nums">{current.rr} RR</span>}
        </span>
      )}
      {info.region&&<span data-slot="account-pill" className={cn(SLIDE,PILL,'text-foreground [animation-delay:90ms]')} aria-label={`Region: ${info.region.toUpperCase()}`}>{info.region.toUpperCase()}</span>}
      {info.showTracker&&info.trackerHref&&(
        // A Button (outline) rendered as the link, sized down to the shared pill.
        <Button data-slot="account-pill" variant="outline" size="sm" asChild
          className={cn(SLIDE,PILL,'text-muted-foreground [animation-delay:180ms] has-[>svg]:px-3 hover:text-foreground max-sm:ml-auto')}>
          <a href={info.trackerHref} target="_blank" rel="noopener noreferrer" aria-label={`Open ${info.riotId} on Tracker.gg`}>
            {/* Compact: the wordmark cropped to its square logo at the left. */}
            <img src="/assets/tracker-gg.svg" alt="" data-compact={compactTracker||undefined}
              className={compactTracker?'size-3.5 object-cover object-left':'h-3.5 w-[78px]'}/>
            <ExternalLink className="size-3.5" aria-hidden="true"/>
          </a>
        </Button>
      )}
    </>
  );
}

// `bar={false}`: text only (the phone top bar draws its own progress line).
export function StatusBar({bar=true}){
  const s=useEngine();
  if(!s.statusText)return null;
  return (
    <div className="flex flex-col gap-2">
      <div role="status" aria-live="polite" className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground tabular-nums">
        {s.statusSpin&&<Spinner className="size-3.5"/>}
        <span>{s.statusText}</span>
      </div>
      {bar&&s.statusSpin&&<Progress value={s.progressValue==null?null:Math.min(s.progressValue||0,100)} className="h-1" indicatorClassName="rounded-full" aria-label="Loading matches"/>}
    </div>
  );
}

const GLASS_TILE='border border-white/[0.14] bg-linear-to-b from-white/[0.16] to-white/[0.07] shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_2px_8px_rgb(0_0_0/0.3)]';
// A soft blue and violet glow behind the landing bar (17 Dec 2026, on
// request), so the blur has colour to work on and the glass reads as glass.
const LANDING_GLOW='pointer-events-none absolute -inset-x-6 -inset-y-14 -z-10 bg-[radial-gradient(45%_70%_at_28%_50%,rgb(59_130_246/0.42),transparent_72%),radial-gradient(45%_70%_at_72%_50%,rgb(168_85_247/0.34),transparent_72%)] blur-2xl';

const IS_MAC=typeof navigator!=='undefined'&&/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent||'');

export function SearchHeader(){
  const s=useEngine();
  const inputRef=useRef(null);
  const [shaking,setShaking]=useState(false);
  const landing=!s.hasAnalysis&&s.activePage==='overview';
  const info=s.headerInfo;
  const searchText=useSearchText();
  const compactTracker=useCompactTracker(inputRef,info,searchText);
  useSignal(s.searchShakeSignal,()=>{setShaking(false);requestAnimationFrame(()=>setShaking(true));});
  useSignal(s.searchFocusSignal,()=>inputRef.current?.focus());
  useEffect(()=>{
    const onKey=event=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    document.addEventListener('keydown',onKey);
    return()=>document.removeEventListener('keydown',onKey);
  },[]);
  // Phones swap the search card for a sticky app bar once a player is loaded
  // (the landing page keeps the full search form).
  const mobile=useIsMobile();
  if(mobile&&!landing)return <MobileTopBar/>;
  const height=landing?'h-12':'h-10';
  const search=(
    <form role="search" className="flex flex-wrap items-stretch gap-2 sm:flex-nowrap"
      onSubmit={event=>{event.preventDefault();submitSearch();}}>
      <InputGroup className={cn(height,'min-w-0 flex-1 max-sm:basis-full',landing?GLASS:GLASS_LOADED,shaking&&'animate-[shake-bar_.4s_ease]')}
        onAnimationEnd={()=>setShaking(false)}>
        <InputGroupAddon><Search aria-hidden="true"/></InputGroupAddon>
        <InputGroupInput ref={inputRef} value={searchText} onChange={event=>setSearchText(event.target.value)}
          placeholder="name#tag, pro player or PUUID" aria-label="Player name and tag, pro player, or PUUID"
          autoComplete="off" spellCheck={false} className="max-sm:text-base"/>
        <InputGroupAddon align="inline-end">
          {info
            ?<span key={info.riotId} className="flex items-center gap-1.5 max-sm:hidden" data-slot="account-badges"><AccountBadges info={info} compactTracker={compactTracker}/></span>
            :<KbdGroup className="max-sm:hidden" aria-hidden="true">
              <Kbd className={cn(landing&&GLASS_TILE)}>{IS_MAC?'⌘':'Ctrl'}</Kbd><Kbd className={cn(landing&&GLASS_TILE)}>K</Kbd>
            </KbdGroup>}
          <InputGroupButton type="submit" variant={landing?'ghost':'default'} size="sm" aria-label="Search"
            className={cn(landing&&[GLASS_TILE,'h-8 rounded-xl px-3.5 text-foreground hover:from-white/[0.22] hover:to-white/[0.1] hover:bg-transparent hover:text-foreground'])}>
            <span className="max-sm:hidden">Search</span><ArrowRight className="sm:hidden" aria-hidden="true"/>
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {!landing&&(
        <div role="group" className="flex gap-2 max-sm:w-full" aria-label="Search options" data-slot="search-options">
          <ActPicker className={cn(height,'w-44 max-sm:w-auto max-sm:flex-auto')}/>
        </div>
      )}
    </form>
  );
  if(landing){
    return (
      <div className="mx-auto flex w-full max-w-[720px] -translate-y-[4vh] flex-col gap-4 max-[700px]:translate-y-0" data-slot="landing">
        <h1 className="sr-only">vlravg: Valorant stats search</h1>
        <div className="relative isolate">
          <div aria-hidden="true" data-slot="landing-glow" className={LANDING_GLOW}/>
          {search}
        </div>
        <StatusBar/>
      </div>
    );
  }
  return (
    <Card className="mb-8 gap-3 py-4">
      <CardContent className="flex flex-col gap-3 px-4">
        {search}
        {info&&<div key={info.riotId} className="flex flex-wrap items-center gap-1.5 sm:hidden"><AccountBadges info={info}/></div>}
        <StatusBar/>
      </CardContent>
    </Card>
  );
}
