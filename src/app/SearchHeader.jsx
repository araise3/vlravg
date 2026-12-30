import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowRight,ChevronDown,ExternalLink,History,Search} from 'lucide-react';
import {
  requestSeasonDropdown,rColor,rName,
  selectSeasonOption,setSearchText,submitSearch,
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
import {Popover,PopoverAnchor,PopoverContent,PopoverTrigger} from '@/components/ui/popover';
import {RecentSearches,useRecentSearches} from '@/app/RecentSearches.jsx';
import {PlayerSuggestions,ProSuggestions,proSuggestions,usePlayerSuggestions} from '@/app/SearchSuggestions.jsx';
import {Progress} from '@/components/ui/progress';
import {Spinner} from '@/components/ui/spinner';

// Search built from shadcn parts: an InputGroup (icon, input, shortcut hint,
// submit button) beside the act picker. Pros are found by typing their name
// (an exact handle opens their main account); the browsable pro library
// popover beside the act picker was removed on 16 Dec 2026, on request.
// Typing suggests recent searches, pros and known accounts since 30 Dec 2026
// (docs/player-suggestions.md).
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
const ACT_TRIGGER=cn('min-w-0 gap-1.5 rounded-xl border px-2.5 font-normal text-foreground disabled:cursor-wait',GLASS_SURFACE,
  'hover:border-white/20 hover:bg-transparent hover:from-white/[0.12] hover:to-white/[0.04] hover:text-foreground dark:hover:bg-transparent');
function markScrolling(node){
  if(node)node.dataset.scrolls=String(node.scrollHeight>node.clientHeight);
}
export function ActPicker({className,align='end'}){
  const s=useEngine();
  const [open,setOpen]=useState(false);
  useSignal(s.seasonOpenSignal,()=>setOpen(true));
  const loading=s.seasonUi.mode==='loading';
  useEffect(()=>{if(loading)setOpen(false);},[loading]);
  // Only the played acts (17 Dec 2026, on request: no "Most recent act" row,
  // no match counts); the button is as wide as the act's name.
  const options=s.seasonOptions;
  const label=s.seasonTriggerLabel;
  const shown=open&&!loading&&s.seasonOptions.length>0;
  return (
    <Popover open={shown} onOpenChange={next=>{
      if(!next){setOpen(false);return;}
      if(s.seasonOptions.length)setOpen(true);
      else requestSeasonDropdown();
    }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" disabled={loading} aria-label={`Act: ${label==='Act'?'most recent':label}`}
          className={cn(ACT_TRIGGER,shown&&'border-white/25',className)}>
          <span className="min-w-0 truncate" title={label}>{label}</span>
          {loading?<Spinner className="size-3.5 text-muted-foreground"/>:<ChevronDown className={cn('size-3.5 text-muted-foreground transition-transform',shown&&'rotate-180')} aria-hidden="true"/>}
        </Button>
      </PopoverTrigger>
      {/* As wide as the button, which fits the act's name; wider only if a
          scrolling list's bar would otherwise cut a name short. */}
      <PopoverContent align={align} sideOffset={6} className="w-max min-w-(--radix-popover-trigger-width) max-w-[calc(100vw-24px)] rounded-xl p-1 pr-0">
        <Command label="Played acts" value={s.seasonValue||undefined} className="bg-transparent">
          {/* A scrolling list pulls its rows 10px back from the bar, so a hover
              highlight never runs into the thumb (17 Dec 2026, on request);
              a short list keeps even 4px sides. */}
          <CommandList ref={markScrolling} className="max-h-[min(320px,calc(100dvh-24px))] scrollbar-list pr-1 data-[scrolls=true]:pr-2.5">
            <CommandGroup className="p-0">
              {options.map(option=>{
                const selected=option.value===s.seasonValue;
                return (
                  <CommandItem key={option.value} value={option.value} onSelect={()=>{setOpen(false);selectSeasonOption(option.value);}}
                    aria-current={selected||undefined} className={cn('rounded-lg px-2 py-1.5',selected?'font-medium text-foreground':'text-foreground/70')}>
                    <span className="truncate">{option.label}</span>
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

// The loaded account slides into the right end of the search input: current
// rank, region and Tracker.gg, one after another. Phones lack the width, so
// there the same chip slides in on its own row below.
const SLIDE='animate-in fade-in-0 slide-in-from-right-4 duration-300 ease-out fill-mode-backwards motion-reduce:animate-none';
// 32px tall with 14px text since 16 Dec 2026 (on request: bigger); 24px/12px before.
// One recessed chip since 17 Dec 2026 (on request): three glass-tile pills
// looked out of place and passed for the Search button, and plain text was
// rejected. The chip is sunk into the bar (darker, inner shadow) where Search
// is raised, and its parts are split by hairlines; Tracker.gg is the part
// that lights up on hover.
const ACCOUNT_CHIP='inline-flex h-8 shrink-0 items-stretch overflow-hidden rounded-lg border border-white/[0.07] bg-black/25 shadow-[inset_0_1px_3px_rgb(0_0_0/0.45)] divide-x divide-white/[0.07] text-sm font-medium whitespace-nowrap';
const PILL='inline-flex items-center gap-1.5 px-2.5';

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
    <span data-slot="account-chip" className={cn(SLIDE,ACCOUNT_CHIP)}>
      {hasRank&&(
        <span data-slot="account-pill" className={cn(PILL,'text-foreground')} aria-label={`Current rank: ${rankName}${showRR?`, ${current.rr} RR`:''}`}>
          <RankIcon tier={current.tier.id} size={18}/>
          <span style={{color:rColor(current.tier.id)}}>{rankName}</span>
          {showRR&&<span className="font-normal text-muted-foreground tabular-nums">{current.rr} RR</span>}
        </span>
      )}
      {info.region&&<span data-slot="account-pill" className={cn(PILL,'text-muted-foreground')} aria-label={`Region: ${info.region.toUpperCase()}`}>{info.region.toUpperCase()}</span>}
      {info.showTracker&&info.trackerHref&&(
        // A ghost Button rendered as the link, flush with the chip's edge.
        <Button data-slot="account-pill" variant="ghost" size="sm" asChild
          className={cn(PILL,'h-auto rounded-none text-muted-foreground has-[>svg]:px-2.5 hover:bg-white/[0.07] hover:text-foreground dark:hover:bg-white/[0.07]')}>
          <a href={info.trackerHref} target="_blank" rel="noopener noreferrer" aria-label={`Open ${info.riotId} on Tracker.gg`}>
            {/* Compact: the wordmark cropped to its square logo at the left. */}
            <img src="/assets/tracker-gg.svg" alt="" data-compact={compactTracker||undefined}
              className={compactTracker?'size-3.5 object-cover object-left':'h-3.5 w-[78px]'}/>
            <ExternalLink className="size-3.5" aria-hidden="true"/>
          </a>
        </Button>
      )}
    </span>
  );
}

// How many matches are in so far. The API gives no reliable total to count towards.
function LoadedCount({count}){
  return count>0&&<span className="shrink-0" data-slot="loaded-count">{count} {count===1?'match':'matches'} loaded</span>;
}

// `bar={false}`: text only (the phone top bar draws its own progress line).
export function StatusBar({bar=true}){
  const s=useEngine();
  if(!s.statusText)return null;
  return (
    <div className="flex flex-col gap-2">
      <div role="status" aria-live="polite" className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground tabular-nums">
        {s.statusSpin&&<Spinner className="size-3.5"/>}
        <span className="min-w-0 flex-1">{s.statusText}</span>
        {s.statusSpin&&<LoadedCount count={s.allMatches.length}/>}
      </div>
      {bar&&s.statusSpin&&<Progress value={s.progressValue==null?null:Math.min(s.progressValue||0,100)} className="h-1" indicatorClassName="rounded-full" aria-label="Loading matches"/>}
    </div>
  );
}

const GLASS_TILE='border border-white/[0.14] bg-linear-to-b from-white/[0.16] to-white/[0.07] shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_2px_8px_rgb(0_0_0/0.3)]';
// A soft glow behind the landing bar (17 Dec 2026, on request), so the blur
// has light to work on and the glass reads as glass. Blue and violet at
// first; neutral zinc grey since the same day (on request: "more neutral").
const LANDING_GLOW='pointer-events-none absolute -inset-x-6 -inset-y-14 -z-10 bg-[radial-gradient(60%_70%_at_50%_50%,rgb(212_212_216/0.16),transparent_72%)] blur-2xl';

const IS_MAC=typeof navigator!=='undefined'&&/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent||'');

// nav: the desktop page tabs, the card's bottom row once a player is loaded.
export function SearchHeader({nav=null}){
  const s=useEngine();
  const inputRef=useRef(null);
  const [shaking,setShaking]=useState(false);
  const landing=!s.hasAnalysis&&s.activePage==='overview';
  const info=s.headerInfo;
  const searchText=useSearchText();
  const [showRecent,setShowRecent]=useState(false);
  const historyButton=useRef(null);
  const history=useRecentSearches(showRecent==='all'?'':searchText,s);
  // Under the recent searches, while typing: pros, then accounts vlravg knows.
  const listed=new Set(history.matches.map(row=>row.puuid.toLowerCase()));
  const pros=showRecent?proSuggestions(history.query,s.proLibraryState,listed):[];
  pros.forEach(row=>listed.add(row.puuid));
  const players=usePlayerSuggestions(history.query,{open:!!showRecent,skip:listed});
  const options=history.matches.length+pros.length+players.length;
  const recentOpen=showRecent==='all'||(showRecent&&options>0);
  const compactTracker=useCompactTracker(inputRef,info,searchText);
  useSignal(s.searchShakeSignal,()=>{setShaking(false);requestAnimationFrame(()=>setShaking(true));});
  useSignal(s.searchFocusSignal,()=>inputRef.current?.focus());
  useEffect(()=>{
    const onKey=event=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setShowRecent(!!inputRef.current);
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
      onSubmit={event=>{event.preventDefault();setShowRecent(false);submitSearch();}}>
      <Popover open={recentOpen} onOpenChange={setShowRecent}>
      <PopoverAnchor asChild data-slot="input-group">
      <InputGroup className={cn(height,'min-w-0 flex-1 max-sm:basis-full',landing?GLASS:GLASS_LOADED,shaking&&'animate-[shake-bar_.4s_ease]')}
        onAnimationEnd={()=>setShaking(false)}>
        <InputGroupAddon>
          {landing?<Search aria-hidden="true"/>:
            <InputGroupButton ref={historyButton} type="button" size="icon-sm" aria-label="Recent searches"
              title="Recent searches" aria-haspopup="dialog" aria-expanded={recentOpen}
              onClick={()=>setShowRecent(recentOpen?false:'all')} onKeyDown={history.navigate}>
              <History aria-hidden="true"/>
            </InputGroupButton>}
        </InputGroupAddon>
        <InputGroupInput ref={inputRef} value={searchText} onChange={event=>{setSearchText(event.target.value);setShowRecent(true);}}
          onFocus={()=>setShowRecent(true)} onClick={()=>setShowRecent(true)}
          onKeyDown={event=>{
            if(event.key==='Escape')setShowRecent(false);
            else history.navigate(event);
          }}
          aria-haspopup="dialog" aria-expanded={recentOpen}
          placeholder="name#tag, pro player or PUUID" aria-label="Player name and tag, pro player, or PUUID"
          autoComplete="off" spellCheck={false} className="max-sm:text-base"/>
        <InputGroupAddon align="inline-end">
          {info
            ?<span key={info.riotId} className="flex items-center max-sm:hidden" data-slot="account-badges"><AccountBadges info={info} compactTracker={compactTracker}/></span>
            :<KbdGroup className="max-sm:hidden" aria-hidden="true">
              <Kbd className={cn(landing&&GLASS_TILE)}>{IS_MAC?'⌘':'Ctrl'}</Kbd><Kbd className={cn(landing&&GLASS_TILE)}>K</Kbd>
            </KbdGroup>}
          <InputGroupButton type="submit" variant={landing?'ghost':'default'} size="sm" aria-label="Search"
            className={cn(landing&&[GLASS_TILE,'h-8 rounded-xl px-3.5 text-foreground hover:from-white/[0.22] hover:to-white/[0.1] hover:bg-transparent hover:text-foreground'])}>
            <span className="max-sm:hidden">Search</span><ArrowRight className="sm:hidden" aria-hidden="true"/>
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      </PopoverAnchor>
      <PopoverContent align="start" sideOffset={6} collisionPadding={10} aria-label="Search suggestions"
        className="max-h-[min(360px,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) overflow-y-auto p-1 scrollbar-list"
        onOpenAutoFocus={event=>event.preventDefault()} onCloseAutoFocus={event=>event.preventDefault()}
        onEscapeKeyDown={()=>inputRef.current?.focus()}
        onInteractOutside={event=>{
          if(event.target===inputRef.current||historyButton.current?.contains(event.target))event.preventDefault();
        }}>
        {options?(
          <div ref={history.list} onKeyDown={history.navigate}>
            <RecentSearches history={history} onPick={()=>setShowRecent(false)}/>
            <ProSuggestions rows={pros} query={history.query} onPick={()=>setShowRecent(false)}/>
            <PlayerSuggestions rows={players} onPick={()=>setShowRecent(false)}/>
          </div>
        ):showRecent==='all'&&<p className="px-3 py-4 text-sm text-muted-foreground">No recent searches yet.</p>}
      </PopoverContent>
      </Popover>
      {/* The list opens without taking focus, so say that it is there. */}
      <span role="status" className="sr-only">{history.query&&recentOpen?`${options} ${options===1?'suggestion':'suggestions'}, use the arrow keys`:''}</span>
      {!landing&&(
        <div role="group" className="flex gap-2 max-sm:w-full" aria-label="Search options" data-slot="search-options">
          <ActPicker className={cn(height,'shrink-0')}/>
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
        {nav}
      </div>
    );
  }
  if(nav){
    // With the page tabs (17 Dec 2026, on request): the pill bar is the
    // card's last row, as wide as the search row above it, and the loading
    // bar runs along the card's bottom edge without taking space, so loading
    // never moves the tabs.
    return (
      <Card className="relative mb-8 gap-3 overflow-hidden py-4" data-slot="search-card">
        <CardContent className="flex flex-col gap-3 px-4">
          {search}
          {info&&<div key={info.riotId} className="flex flex-wrap items-center gap-1.5 sm:hidden"><AccountBadges info={info}/></div>}
          <div data-slot="header-nav">{nav}</div>
          <HeaderStatus/>
        </CardContent>
        <HeaderProgress/>
      </Card>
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

// Under the page tabs a status line slides open while matches load: the
// current step on the left, the matches so far on the right. The extra top
// padding balances the 12px gap above with the card's 16px bottom padding.
// Otherwise it is closed and takes no room. It sits below the tabs,
// so they never move. Closing keeps the last text until it is out of sight.
// Screen readers get every status, also the final ones.
function HeaderStatus(){
  const s=useEngine();
  const open=!!(s.statusSpin&&s.statusText),last=useRef('');
  if(open)last.current=s.statusText;
  return (
    <>
      <span role="status" aria-live="polite" className="sr-only" data-slot="header-status">{s.statusText}</span>
      <div data-slot="header-loading" data-open={open||undefined} aria-hidden="true"
        className="-mt-3 grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,margin-top,opacity] duration-300 ease-out data-open:mt-0 data-open:grid-rows-[1fr] data-open:opacity-100 data-open:delay-150 motion-reduce:transition-none">
        <div className="min-h-0 overflow-hidden">
          <div className="flex items-center gap-2 px-1 pt-1 text-xs text-muted-foreground tabular-nums">
            {open&&<Spinner className="size-3.5 shrink-0"/>}
            <span className="min-w-0 flex-1 truncate text-left">{last.current}</span>
            <LoadedCount count={s.allMatches.length}/>
          </div>
        </div>
      </div>
    </>
  );
}

// The loading bar along the card's bottom edge, over the border, taking no space.
function HeaderProgress(){
  const s=useEngine();
  if(!s.statusSpin)return null;
  return (
    <Progress value={s.progressValue==null?null:Math.min(s.progressValue||0,100)} data-slot="header-progress"
      className="absolute inset-x-0 bottom-0 h-0.5 rounded-none bg-white/[0.06]" indicatorClassName="bg-white/60" aria-label="Loading matches"/>
  );
}
