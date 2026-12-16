import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight,CalendarDays,Check,ChevronDown,Crosshair,ExternalLink,Gauge,History,Search,Server,TrendingUp,Users} from 'lucide-react';
import {
  analyzeProAccount,proSearchResults,requestSeasonDropdown,rColor,rName,
  seasonOptionCountText,selectSeasonOption,setSearchText,submitSearch,
} from '@/engine/core.mjs';
import {useEngine,useIsMobile,useSearchText,useSignal} from '@/app/hooks.js';
import {RankIcon} from '@/app/shared.jsx';
import {PRO_REGION_STYLE} from '@/app/pro-library.jsx';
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
// On the landing page it sits under the intro with example pros and what a
// search shows; once a player loads it moves into a Card with the account's
// rank and region badges and the status line.

function BrandMark({className}){
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <path d="M3 4.5 7.6 15h4.8L17 4.5h-3.6L10 12.2 6.6 4.5H3Z" stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round"/>
    </svg>
  );
}

// Landing page redesign (16 Dec 2026, on request): a larger wordmark and
// headline over a faint brand-blue wash, a bigger search bar, example pros to
// try and a line naming what a search shows.
function Intro(){
  return (
    <header className="mx-auto mb-7 max-w-[720px] text-center max-[700px]:mb-5">
      <div className="mb-7 inline-flex items-center gap-2 rounded-full border bg-card/60 py-1 pr-3.5 pl-1 text-[15px] font-[650] tracking-[-.035em] text-foreground shadow-xs backdrop-blur max-[700px]:mb-5" aria-label="vlravg">
        <span className="inline-grid size-7 place-items-center rounded-full border bg-background" aria-hidden="true">
          <BrandMark className="size-4 text-brand"/>
        </span>
        <span><span>vlr</span><span className="font-normal text-muted-foreground">/</span><span>avg</span></span>
      </div>
      <h1 className="text-[clamp(2.4rem,6.4vw,4.6rem)] leading-[.98] font-semibold tracking-[-.055em] text-balance">Read the lobby,<br/><span className="text-muted-foreground">not just the rank.</span></h1>
      <p className="mx-auto mt-5 max-w-[600px] text-base leading-[1.65] text-balance text-muted-foreground max-[700px]:text-[15px]">Search any Valorant account or pro player to uncover lobby strength, RR movement, teammates, clutch performance, and match history.</p>
    </header>
  );
}

// One main account per VCT league, opened by name like a typed search. Only
// pros still in the loaded pro list are shown.
export const EXAMPLE_PROS=['Boaster','zekken','f0rsakeN','ZmjjKK'];

function ProExamples(){
  const s=useEngine();
  if(s.proLibraryState!=='ready')return null;
  const rows=EXAMPLE_PROS.map(handle=>proSearchResults(handle).find(row=>row.handle===handle&&row.accountIndex===0)).filter(Boolean);
  if(!rows.length)return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm" data-slot="pro-examples">
      <span className="text-muted-foreground">Try a pro</span>
      {rows.map(row=>(
        <Button key={row.puuid} type="button" variant="outline" size="sm" onClick={()=>analyzeProAccount(row)}
          aria-label={`Open ${row.handle}${row.team?`, ${row.team}`:''}`}
          className="h-8 rounded-full pr-3 pl-2 text-[13px]" style={PRO_REGION_STYLE[row.region]?{'--region':PRO_REGION_STYLE[row.region].color}:undefined}>
          <span className="size-2 rounded-full bg-(--region,var(--muted-foreground))" aria-hidden="true"/>
          {row.handle}
        </Button>
      ))}
    </div>
  );
}

const LANDING_FEATURES=[
  {icon:Gauge,label:'Average lobby rank'},
  {icon:TrendingUp,label:'RR gains and trends'},
  {icon:Users,label:'Duos and encounters'},
  {icon:Server,label:'Servers and ping map'},
  {icon:Crosshair,label:'Clutches'},
  {icon:History,label:'Match history'},
];

function LandingFeatures(){
  return (
    <ul aria-label="What a search shows" className="mx-auto mt-2 flex flex-wrap justify-center gap-x-4 gap-y-2 text-[13px] text-muted-foreground max-sm:grid max-sm:w-fit max-sm:grid-cols-2 max-sm:gap-x-4 max-sm:text-xs max-[360px]:grid-cols-1!">
      {LANDING_FEATURES.map(({icon:Icon,label})=>(
        <li key={label} className="flex items-center gap-1.5"><Icon className="size-3.5 text-brand/80" aria-hidden="true"/>{label}</li>
      ))}
    </ul>
  );
}

// Act picker: an outline Button (beside the search input) opening a Command
// list of played acts with their match counts.
export function ActPicker({className}){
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
        <Button type="button" variant="outline" disabled={loading} aria-label={`Act: ${s.seasonTriggerLabel}`}
          className={cn('min-w-0 justify-between disabled:cursor-wait',shown&&'bg-accent dark:bg-input/50',className)}>
          {loading?<Spinner/>:<CalendarDays aria-hidden="true"/>}
          <span className="truncate" title={s.seasonTriggerLabel}>{s.seasonTriggerLabel}</span>
          <ChevronDown className={cn('opacity-60 transition-transform',shown&&'rotate-180')} aria-hidden="true"/>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-[min(220px,calc(100vw-24px))] p-1">
        <Command label="Played acts" value={s.seasonValue||'recent'} className="bg-transparent">
          <CommandList className="max-h-[min(320px,calc(100dvh-24px))] scrollbar-thin">
            <CommandGroup className="p-0">
              {options.map(option=>{
                const countText=seasonOptionCountText(option);
                const selected=option.value===s.seasonValue;
                return (
                  <CommandItem key={option.value||'recent'} value={option.value||'recent'} onSelect={()=>{setOpen(false);selectSeasonOption(option.value);}}
                    aria-label={countText?`${option.label}, ${countText}`:option.label}
                    className="relative flex-col items-start gap-0.5 py-2 pr-8">
                    <span className={cn('max-w-full truncate',selected&&'font-medium')}>{option.label}</span>
                    {countText&&<span className="text-xs text-muted-foreground tabular-nums">{countText}</span>}
                    {selected&&<Check className="absolute top-1/2 right-2 -translate-y-1/2" aria-hidden="true"/>}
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
const PILL='inline-flex h-8 shrink-0 items-center gap-2 rounded-md border bg-background/60 px-3 text-sm font-medium whitespace-nowrap shadow-xs dark:border-input dark:bg-input/40';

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
  const height=landing?'h-11':'h-10';
  const search=(
    <form role="search" className="flex flex-wrap items-stretch gap-2 sm:flex-nowrap"
      onSubmit={event=>{event.preventDefault();submitSearch();}}>
      <InputGroup className={cn(height,'min-w-0 flex-1 max-sm:basis-full',shaking&&'animate-[shake-bar_.4s_ease]')}
        onAnimationEnd={()=>setShaking(false)}>
        <InputGroupAddon><Search aria-hidden="true"/></InputGroupAddon>
        <InputGroupInput ref={inputRef} value={searchText} onChange={event=>setSearchText(event.target.value)}
          placeholder="name#tag, pro player or PUUID" aria-label="Player name and tag, pro player, or PUUID"
          autoComplete="off" spellCheck={false} className="max-sm:text-base"/>
        <InputGroupAddon align="inline-end">
          {info
            ?<span key={info.riotId} className="flex items-center gap-1.5 max-sm:hidden" data-slot="account-badges"><AccountBadges info={info} compactTracker={compactTracker}/></span>
            :<KbdGroup className="max-sm:hidden" aria-hidden="true"><Kbd>{IS_MAC?'⌘':'Ctrl'}</Kbd><Kbd>K</Kbd></KbdGroup>}
          <InputGroupButton type="submit" variant="default" size="sm" aria-label="Search">
            <span className="max-sm:hidden">Search</span><ArrowRight className="sm:hidden" aria-hidden="true"/>
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <div role="group" className="flex gap-2 max-sm:w-full" aria-label="Search options" data-slot="search-options">
        <ActPicker className={cn(height,'max-w-48 max-sm:max-w-none max-sm:flex-auto')}/>
      </div>
    </form>
  );
  if(landing){
    return (
      <div className="mx-auto flex w-full max-w-[880px] -translate-y-[4vh] flex-col gap-4 max-[700px]:translate-y-0">
        {/* A faint brand-blue wash behind the intro. Portalled to <body>: the
            translate above would otherwise clip a fixed layer to this box. */}
        {typeof document!=='undefined'&&createPortal(<div aria-hidden="true" data-slot="landing-wash" className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[70vh] bg-[radial-gradient(60%_55%_at_50%_0%,color-mix(in_oklab,var(--brand)_14%,transparent),transparent)]"/>,document.body)}
        <Intro/>
        {search}
        <StatusBar/>
        <ProExamples/>
        <LandingFeatures/>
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
