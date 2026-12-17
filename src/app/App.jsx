import {Activity,useEffect,useRef} from 'react';
import {AlertCircle} from 'lucide-react';
import {hexToRgb,navigateToPage} from '@/engine/core.mjs';
import {useEngine,useIsMobile,useSignal} from '@/app/hooks.js';
import {PageLink,WIP_PAGES,WipBadge} from '@/app/shared.jsx';
import {SearchHeader} from '@/app/SearchHeader.jsx';
import {MobileTabBar} from '@/app/MobileShell.jsx';
import {OverviewPage} from '@/app/pages/Overview.jsx';
import {DuosPage} from '@/app/pages/Duos.jsx';
import {LobbyRankPage} from '@/app/pages/LobbyRank.jsx';
import {ServersPage} from '@/app/pages/Servers.jsx';
import {RRPage} from '@/app/pages/RR.jsx';
import {MatchesPage} from '@/app/pages/Matches.jsx';
import {ClutchesPage} from '@/app/pages/Clutches.jsx';
import {NamesPage} from '@/app/pages/Names.jsx';
import {Alert,AlertDescription,AlertTitle} from '@/components/ui/alert';
import {Tabs,TabsList,TabsTrigger} from '@/components/ui/tabs';
import {TooltipProvider} from '@/components/ui/tooltip';
import {cn} from '@/lib/utils';

const NAV=[
  ['overview','Overview'],['duos','Duos'],['lobby-rank','Lobby Rank'],['servers','Servers'],
  ['rr','RR Breakdown'],['clutches','Clutches'],['matches','Match History'],['names','Name History'],
];

// shadcn Tabs as page navigation. Each trigger is a real link (new-tab and
// copy-link keep working). On desktop the pill bar is the search card's
// bottom row (17 Dec 2026, on request: on its own it looked like it was
// floating), spread over the card's full width so it lines up with the act
// picker. An underline style and bare pills without the bar's field were
// tried the same day and rejected; the bar, its pills and the sliding
// highlight stay as they were.
function PageNav({navRef,mobile}){
  const s=useEngine();
  const visible=s.analysisState==='ready'||s.nameHistoryState==='ready';
  // Phones get a fixed bottom tab bar, shown as soon as a search starts so the
  // pages' own loading states are reachable.
  if(mobile)return s.hasAnalysis||visible?<MobileTabBar/>:null;
  if(!visible)return null;
  return (
    <nav aria-label="Main navigation" ref={navRef} data-slot="page-nav">
      <Tabs value={s.activePage} onValueChange={navigateToPage} activationMode="manual">
        {/* Too narrow for one row (below 900px), the eight tabs form an even
            4 by 2 grid instead of a wrapped row with two stretched tabs. */}
        <TabsList className="h-auto w-full flex-wrap justify-start max-[900px]:grid max-[900px]:grid-cols-4">
          {NAV.map(([page,label])=>(
            <TabsTrigger key={page} value={page} asChild className="h-8 flex-1 px-3">
              <PageLink page={page} aria-current={s.activePage===page?'page':undefined}>{label}{WIP_PAGES.has(page)&&<WipBadge/>}</PageLink>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </nav>
  );
}

// One page of the shared dataset. Every page stays mounted, so navigation keeps
// open matches, sorting and scroll state, but a hidden page sits in a hidden
// <Activity> (23 Nov 2026): React keeps its state and DOM and renders its
// updates only when the main thread is idle, in small interruptible slices.
// During a search the engine publishes dozens of updates, and re-rendering
// all nine pages on each one blocked the main thread for seconds (Duos,
// Match History and RR Breakdown cost the most while hidden). Effects inside
// a hidden page pause and run again when it is shown.
function PageSlot({id,page,children}){
  const shown=id===page;
  return <div hidden={!shown}><Activity mode={shown?'visible':'hidden'}>{children}</Activity></div>;
}

export default function App(){
  const s=useEngine();
  const navRef=useRef(null);
  const resultsRef=useRef(null);
  useEffect(()=>{
    const root=document.documentElement.style;
    root.setProperty('--rank',s.accentColor);
    root.setProperty('--rank-rgb',hexToRgb(s.accentColor).replaceAll(',',' '));
  },[s.accentColor]);
  useSignal(s.pageFocusSignal,()=>{
    const target=s.activePage==='overview'
      ?navRef.current?.querySelector('[aria-current="page"]')
      :document.getElementById(`${s.activePage}-title`);
    target?.focus({preventScroll:true});
  });
  useSignal(s.scrollResultsSignal,()=>resultsRef.current?.scrollIntoView({behavior:'smooth',block:'start'}));
  const page=s.activePage;
  const mobile=useIsMobile();
  // Phones behave like app tabs: each page keeps its own scroll position and a
  // page opened for the first time starts at the top.
  const scrollByPage=useRef(new Map());
  const shownPage=useRef(page);
  useEffect(()=>{
    const previous=shownPage.current;
    shownPage.current=page;
    if(!mobile||previous===page)return;
    scrollByPage.current.set(previous,window.scrollY);
    window.scrollTo({top:scrollByPage.current.get(page)||0,behavior:'instant'});
  },[page,mobile]);
  useEffect(()=>{if(s.analysisState==='loading')scrollByPage.current.clear();},[s.analysisState]);
  // Before any search the overview is a centered landing console.
  const landing=!s.hasAnalysis&&page==='overview';
  // Phones: the sticky top bar is full-bleed and the fixed tab bar needs room
  // at the bottom (plus the home-indicator inset).
  const tabBar=mobile&&(s.hasAnalysis||s.analysisState==='ready'||s.nameHistoryState==='ready');
  const navVisible=s.analysisState==='ready'||s.nameHistoryState==='ready';
  return (
    <TooltipProvider delayDuration={200}>
      <div data-layout={mobile?'mobile':'desktop'} className={cn('mx-auto w-full px-6',landing
        ?'flex min-h-dvh max-w-[1040px] flex-col justify-center py-12 max-[700px]:justify-start max-[700px]:px-5 max-[700px]:pt-[clamp(72px,15vh,128px)]'
        :mobile?'space-y-5 px-4 pt-0':'max-w-[960px] space-y-6 pt-10 pb-20 max-[700px]:pt-6',
        tabBar?'pb-[calc(6rem+env(safe-area-inset-bottom))]':mobile&&!landing&&'pb-12')}>
        <SearchHeader nav={!mobile&&navVisible&&<PageNav navRef={navRef}/>}/>
        {mobile&&<PageNav navRef={navRef} mobile/>}
        <div ref={resultsRef} className="scroll-mt-4">
          {s.errorMessage&&(
            <Alert variant="destructive" className="mb-6">
              <AlertCircle aria-hidden="true"/>
              <AlertTitle>Error: {s.errorMessage}</AlertTitle>
              <AlertDescription>{mobile?'Search again in a moment.':'Check the browser console (F12) for details.'}</AlertDescription>
            </Alert>
          )}
          {/* Pages stay mounted so navigation keeps open matches and scroll state;
              hidden pages render at idle priority (PageSlot). */}
          <PageSlot id="overview" page={page}><OverviewPage/></PageSlot>
          <PageSlot id="duos" page={page}><DuosPage/></PageSlot>
          <PageSlot id="lobby-rank" page={page}><LobbyRankPage/></PageSlot>
          <PageSlot id="servers" page={page}><ServersPage active={page==='servers'}/></PageSlot>
          <PageSlot id="rr" page={page}><RRPage/></PageSlot>
          <PageSlot id="clutches" page={page}><ClutchesPage/></PageSlot>
          <PageSlot id="matches" page={page}><MatchesPage/></PageSlot>
          <PageSlot id="names" page={page}><NamesPage/></PageSlot>
        </div>
      </div>
    </TooltipProvider>
  );
}
