import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {closeRenderer,load,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);

test('recent searches and teammate links use the same compact Riot ID',async()=>{
  const player={name:'WanderingWarrior',tag:'12345'};
  const label=await renderHtml('/src/app/shared.jsx','PlayerName',player);
  const link=await renderHtml('/src/app/shared.jsx','PlayerLink',{...player,href:'/player/test'});
  const list=await renderHtml('/src/app/RecentSearches.jsx','RecentSearches',{
    history:{matches:[{...player,puuid:'test',region:'EU'}],query:''},
  });
  assert.ok(link.includes(label)&&list.includes(label));
  assert.match(label,/items-baseline gap-0\.5/);
  assert.match(label,/class="truncate">WanderingWarrior<\/span><span class="shrink-0 [^"]*">#12345/);
});

test('search bar is a shadcn input group with a submit button beside a button group',async()=>{
  const html=await renderHtml('/src/app/SearchHeader.jsx','SearchHeader');
  assert.match(html,/<form[^>]*role="search"/);
  assert.match(html,/data-slot="input-group"/);
  assert.match(html,/data-slot="input-group-control"[^>]*aria-label="Player name and tag, pro player, or PUUID"|aria-label="Player name and tag, pro player, or PUUID"[^>]*data-slot="input-group-control"/);
  assert.match(html,/<button[^>]*type="submit"[^>]*aria-label="Search"/);
  // Engine state is shared across test files (isolation=none), so the header
  // may render empty or with an account already loaded: the input's right
  // end then holds either the shortcut hint or the account badges, never both.
  const end=html.slice(html.indexOf('data-align="inline-end"'),html.indexOf('</form>'));
  assert.equal(/data-slot="kbd"/.test(end)+/data-slot="account-badges"/.test(end),1);
  // The landing page has no act picker (17 Dec 2026, on request); a loaded
  // profile does.
  if(html.includes('data-slot="landing"')){
    assert.doesNotMatch(html,/data-slot="search-options"|aria-label="Act: /);
    return;
  }
  const group=html.slice(html.indexOf('data-slot="search-options"'));
  // The pro library popover was removed (16 Dec 2026): pros are found by name in the input.
  assert.doesNotMatch(group,/Pro players/);
  // The act picker is the only popover left beside the input.
  assert.equal(html.match(/data-slot="popover-trigger"/g)?.length,1);
  assert.match(group,/aria-label="Act: /);
  // The act picker sits beside the input on its own, not in a joined ButtonGroup.
  assert.doesNotMatch(html,/data-slot="button-group"/);
  assert.match(html,/<div role="group" class="flex gap-2[^"]*" aria-label="Search options" data-slot="search-options">/);
});

test('a loaded account slides its rank, region and Tracker.gg link into the search input',async()=>{
  const source=(await import('node:fs')).readFileSync(new URL('../src/app/SearchHeader.jsx',import.meta.url),'utf8');
  // Inside the InputGroup's inline-end addon, replacing the Ctrl/⌘ K hint.
  const addon=source.slice(source.indexOf('<InputGroupAddon align="inline-end">'),source.indexOf('</InputGroupAddon>',source.indexOf('align="inline-end"')));
  assert.match(addon,/info\s*\n?\s*\?<span key=\{info\.riotId\}[^>]*data-slot="account-badges"><AccountBadges info=\{info\} compactTracker=\{compactTracker\}\/>/);
  assert.match(addon,/:<KbdGroup/);
  // The chip slides in from the right and respects reduced motion.
  assert.match(source,/const SLIDE='animate-in fade-in-0 slide-in-from-right-4 duration-300[^']*fill-mode-backwards motion-reduce:animate-none'/);
  // 32px tall with 14px text since 16 Dec 2026 (on request: bigger). It was
  // 24px/12px; a 28px/13px size was tried and reverted on 24 Nov 2026.
  assert.match(source,/const ACCOUNT_CHIP='inline-flex h-8 [^']*text-sm /);
  // One recessed chip since 17 Dec 2026 (on request): glass-tile pills passed
  // for the Search button and plain text was rejected. Sunk into the bar
  // (darker, inner shadow), parts split by hairlines, no glass.
  assert.match(source,/const ACCOUNT_CHIP='[^']*rounded-lg border border-white\/\[0\.07\] bg-black\/25 shadow-\[inset_[^']*divide-x divide-white\/\[0\.07\]/);
  assert.doesNotMatch(source,/const (ACCOUNT_CHIP|PILL)='[^']*glass/);
  assert.match(source,/<span data-slot="account-chip" className=\{cn\(SLIDE,ACCOUNT_CHIP\)\}>/);
  assert.match(source,/<Button data-slot="account-pill" variant="ghost" size="sm" asChild\s*className=\{cn\(PILL,'h-auto rounded-none text-muted-foreground [^']*hover:bg-white\/\[0\.07\]/);
  assert.match(source,/<RankIcon tier=\{current\.tier\.id\} size=\{18\}\/>/);
  assert.match(source,/tracker-gg\.svg" alt="" data-compact=\{compactTracker\|\|undefined\}\s*className=\{compactTracker\?'size-3\.5 object-cover object-left':'h-3\.5 w-\[78px\]'\}/);
  const badges=source.slice(source.indexOf('function AccountBadges'),source.indexOf('function StatusBar'));
  assert.equal(badges.match(/data-slot="account-pill" [^>]*?className=\{cn\(PILL,/gs)?.length,3);
  assert.match(badges,/aria-label=\{`Current rank: /);
  assert.match(badges,/aria-label=\{`Region: /);
  assert.match(badges,/aria-label=\{`Open \$\{info\.riotId\} on Tracker\.gg`\}/);
});

test('a name too long for the input shrinks the Tracker.gg pill to its logo and link icon',async()=>{
  const {trackerNeedsCompact}=await load('/src/app/SearchHeader.jsx');
  // Full wordmark while the text fits.
  assert.equal(trackerNeedsCompact(100,200,false),false);
  assert.equal(trackerNeedsCompact(200,200,false),false);
  assert.equal(trackerNeedsCompact(201,200,false),true);
  // Compact, the input is 64px wider (the 78px wordmark against its 14px
  // logo); it stays compact until the text would fit beside the full wordmark
  // again, so it never flickers at the edge.
  assert.equal(trackerNeedsCompact(200,264,true),false);
  assert.equal(trackerNeedsCompact(201,264,true),true);
  assert.equal(trackerNeedsCompact(230,264,true),true);
});

test('the landing page is the search row and its status line, nothing else',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../src/app/SearchHeader.jsx',import.meta.url),'utf8');
  const landing=source.slice(source.indexOf('  if(landing){'),source.indexOf('  return (\n    <Card'));
  // 16 Dec 2026, on request: no headline, example pros, feature line or wash.
  assert.match(landing,/data-slot="landing">\s*<h1 className="sr-only">[^<]+<\/h1>\s*<div className="relative isolate">\s*<div aria-hidden="true" data-slot="landing-glow"[^>]*\/>\s*\{search\}\s*<\/div>\s*<StatusBar\/>\s*\{nav\}\s*<\/div>/);
  assert.doesNotMatch(source,/EXAMPLE_PROS|ProExamples|LandingFeatures|landing-wash|createPortal/);
});

test('the landing bar is frosted glass and the act picker waits for a profile',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../src/app/SearchHeader.jsx',import.meta.url),'utf8');
  // 17 Dec 2026, on request: glass after the Windows clipboard panel.
  assert.match(source,/const GLASS_SURFACE='[^']*bg-linear-to-b from-white\/\[0\.09\] to-white\/\[0\.03\] backdrop-blur-xl [^']*inset_0_1px_0_[^']*'/);
  assert.match(source,/const GLASS=cn\('rounded-2xl',GLASS_SURFACE,GLASS_FOCUS\);/);
  // The loaded bar is the same glass at 40px with smaller corners (17 Dec 2026).
  assert.match(source,/const GLASS_LOADED=cn\('rounded-xl',GLASS_SURFACE,GLASS_FOCUS\);/);
  assert.match(source,/<InputGroup className=\{cn\(height,'min-w-0 flex-1 max-sm:basis-full',landing\?GLASS:GLASS_LOADED,/);
  // Button and shortcut keys are lighter glass tiles inside the bar.
  assert.match(source,/<Kbd className=\{cn\(landing&&GLASS_TILE\)\}>/);
  assert.match(source,/variant=\{landing\?'ghost':'default'\}[\s\S]*?className=\{cn\(landing&&\[GLASS_TILE,/);
  // Only the loaded card carries the act picker.
  assert.match(source,/\{!landing&&\(\s*<div role="group"[^>]*data-slot="search-options">\s*<ActPicker /);
});

test('the act picker is the search bar glass, minimal: the act name, a muted chevron, one-line rows',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
  const source=read('src/app/SearchHeader.jsx');
  // 17 Dec 2026, on request: "redo the act selector in the same style just as minimal".
  assert.ok(source.indexOf('const GLASS_SURFACE=')<source.indexOf('const ACT_TRIGGER='),'defined before use');
  // Tighter since 17 Dec 2026 (on request: "more width to save").
  assert.match(source,/const ACT_TRIGGER=cn\('min-w-0 gap-1\.5 rounded-xl border px-2\.5 font-normal text-foreground [^']*',GLASS_SURFACE,/);
  assert.match(source,/<Button type="button" variant="ghost" disabled=\{loading\} aria-label=\{`Act: \$\{label==='Act'\?'most recent':label\}`\}\s*className=\{cn\(ACT_TRIGGER,shown&&'border-white\/25',className\)\}>/);
  // No icon; a spinner takes the chevron's place while acts load.
  assert.doesNotMatch(source,/CalendarDays/);
  assert.match(source,/\{loading\?<Spinner className="size-3\.5 text-muted-foreground"\/>:<ChevronDown className=\{cn\('size-3\.5 text-muted-foreground transition-transform'/);
  // Only the played acts, no counts, no "Most recent act" row: the default
  // (the most recent act) just reads "Act" (17 Dec 2026, on request).
  assert.match(source,/const options=s\.seasonOptions;/);
  assert.doesNotMatch(source,/seasonOptionCountText|Most recent act'|<Check /);
  const core=read('src/engine/core.mjs');
  assert.match(core,/let seasonUi=\{mode:'idle',label:'Act'\};/);
  assert.doesNotMatch(core,/'Most recent act'/);
  // The scrollbar keeps clear of the rows: no right padding on the panel, a
  // 6px gap inside the list, then the 10px gutter at the panel's edge.
  assert.match(source,/<PopoverContent [^>]*className="[^"]* rounded-xl p-1 pr-0">/);
  // A scrolling list pulls its rows 10px back from the bar so a hover
  // highlight never meets the thumb; a short list keeps even 4px sides.
  assert.match(source,/<CommandList ref=\{markScrolling\} className="[^"]*scrollbar-list pr-1 data-\[scrolls=true\]:pr-2\.5">/);
  assert.match(source,/function markScrolling\(node\)\{\s*if\(node\)node\.dataset\.scrolls=String\(node\.scrollHeight>node\.clientHeight\);/);
  // The current act is the brighter, medium-weight row.
  assert.match(source,/aria-current=\{selected\|\|undefined\} className=\{cn\('rounded-lg px-2 py-1\.5',selected\?'font-medium text-foreground':'text-foreground\/70'\)\}>/);
  // The phone top bar's smaller picker keeps smaller corners.
  assert.match(read('src/app/MobileShell.jsx'),/<ActPicker align="start" className="h-8 max-w-56 shrink-0 rounded-lg /);
});

test('the landing bar sits on a blue and violet glow, and the input inside a group draws no glass of its own',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
  const source=read('src/app/SearchHeader.jsx');
  // 17 Dec 2026, on request: a background glow to emphasize the glass,
  // neutral zinc grey rather than blue and violet (same day, on request).
  assert.match(source,/const LANDING_GLOW='pointer-events-none absolute [^']*-z-10 [^']*rgb\(212_212_216\/0\.16\)[^']*blur-2xl'/);
  assert.doesNotMatch(source,/59_130_246|168_85_247/);
  assert.match(source,/<div className="relative isolate">\s*<div aria-hidden="true" data-slot="landing-glow" className=\{LANDING_GLOW\}\/>\s*\{search\}/);
  assert.equal(source.match(/LANDING_GLOW/g).length,2,'only the landing page has the glow');
  // Input carries glass-field; inside a group the group is the glass, so the
  // input drops the gradient (bg-transparent alone leaves background-image).
  assert.match(read('src/components/ui/input.jsx'),/border glass-field/);
  assert.match(read('src/components/ui/input-group.jsx'),/data-slot="input-group-control"\s*className=\{cn\(\s*\/\/[^\n]*\n[^\n]*\n\s*"flex-1 rounded-none border-0 bg-transparent bg-none shadow-none/);
});

test('the act list is as wide as its button and scrolls on a slim bar without arrows beside the items',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
  const source=read('src/app/SearchHeader.jsx');
  // 16 Dec 2026, on request: the list matched neither the button's width nor its edge.
  // As wide as the button; wider only if a scrolling list's bar would cut a name.
  assert.match(source,/<PopoverContent align=\{align\} sideOffset=\{6\} className="w-max min-w-\(--radix-popover-trigger-width\) /);
  // As wide as the act's name since 17 Dec 2026 (on request); 192px, then 176px before.
  assert.match(source,/<ActPicker className=\{cn\(height,'shrink-0'\)\}\/>/);
  assert.match(read('src/app/MobileShell.jsx'),/<ActPicker align="start" className="h-8 /);
  assert.match(source,/<CommandList [^>]*className="[^"]*scrollbar-list[^"]*">/);
  const css=read('src/index.css');
  const rules=css.slice(css.indexOf('.scrollbar-list {'),css.indexOf('@keyframes shake'));
  // Room for the bar only once the list scrolls: the list is as narrow as
  // its button (17 Dec 2026). The styled bar is a classic one, beside the rows.
  assert.match(rules,/\.scrollbar-list \{\s*\/\*[^*]*\*\/\s*scrollbar-gutter: auto;/);
  // Chrome ignores ::-webkit-scrollbar (and draws arrows) while either standard property is set.
  assert.match(rules,/scrollbar-width: auto;\s*scrollbar-color: auto;/);
  assert.match(rules,/\.scrollbar-list::-webkit-scrollbar-button \{ display: none; \}/);
});

test('focus border and glow animate together, so a click shows one outline, not two in a row',async()=>{
  const {readdirSync,readFileSync}=await import('node:fs');
  const dir=new URL('../src/components/ui/',import.meta.url);
  for(const file of readdirSync(dir)){
    const source=readFileSync(new URL(file,dir),'utf8');
    // Controls whose border changes on focus must transition border-color with the ring.
    if(!/focus-visible:border-ring|:focus-visible\]:border-ring/.test(source))continue;
    assert.doesNotMatch(source,/transition-\[color,box-shadow\]/,`${file} snaps its border before the ring fades in`);
  }
  const group=readFileSync(new URL('input-group.jsx',dir),'utf8');
  assert.match(group,/transition-\[color,border-color,box-shadow\]/);
});

test('text boxes use a slim 1px focus ring around the 1px border',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=file=>readFileSync(new URL('../src/components/ui/'+file,import.meta.url),'utf8');
  assert.match(read('input-group.jsx'),/has-\[\[data-slot=input-group-control\]:focus-visible\]:ring-1 /);
  for(const file of ['input.jsx','textarea.jsx']){
    assert.match(read(file),/focus-visible:ring-1 /,file);
    assert.doesNotMatch(read(file),/focus-visible:ring-\[3px\]/,file);
  }
});

test('replay import is marked work in progress on the match card, and no page is',async()=>{
  const {readFileSync}=await import('node:fs');
  const src=f=>readFileSync(new URL('../src/app/'+f,import.meta.url),'utf8');
  const {WIP_PAGES}=await load('/src/app/shared.jsx');
  assert.deepEqual([...WIP_PAGES],[]);
  const badge=await renderHtml('/src/app/shared.jsx','WipBadge');
  assert.match(badge,/data-slot="wip-badge"[^>]*><span aria-hidden="true">WIP<\/span><span class="sr-only">work in progress<\/span>/);
  assert.match(src('App.jsx'),/\{label\}\{WIP_PAGES\.has\(page\)&&<WipBadge\/>\}<\/PageLink>/);
  assert.match(src('MobileShell.jsx'),/\{label\}\{WIP_PAGES\.has\(target\)&&<WipBadge\/>\}<\/ItemTitle>/);
  assert.match(src('replay-section.jsx'),/<Hint content=\{DEMOS_HINT\}>Replay<\/Hint><WipBadge\/>/);
  assert.match(src('replay-section.jsx'),/Replay import is still being built/);
});

test('the whole site uses the glass styles of the landing bar',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
  // 17 Dec 2026, on request: "make the whole website in the same style".
  const css=read('src/index.css');
  for(const name of ['glass','glass-field','glass-tile','glass-tile-hover','glass-overlay'])
    assert.match(css,new RegExp(`@utility ${name} \\{`));
  // Only what floats above the page blurs.
  assert.match(css.slice(css.indexOf('@utility glass-overlay'),css.indexOf('@layer base')),/backdrop-filter: blur\(24px\)/);
  assert.doesNotMatch(css.slice(css.indexOf('@utility glass {'),css.indexOf('@utility glass-overlay')),/backdrop-filter/);
  const ui=file=>read('src/components/ui/'+file);
  assert.match(ui('card.jsx'),/rounded-2xl border glass /);
  assert.match(ui('button.jsx'),/outline:\s*"border glass-tile hover:glass-tile-hover/);
  assert.match(ui('button.jsx'),/default: "border glass-tile text-foreground hover:glass-tile-hover"/);
  assert.match(ui('tabs.jsx'),/rounded-xl border glass-field/);
  assert.match(ui('tabs.jsx'),/rounded-lg border glass-tile"/);
  for(const file of ['popover.jsx','select.jsx','tooltip.jsx','sheet.jsx','dialog.jsx'])assert.match(ui(file),/glass-overlay/,file);
  for(const file of ['input.jsx','input-group.jsx','native-select.jsx'])assert.match(ui(file),/border glass-field/,file);
  assert.match(read('src/app/data-table.jsx'),/export const TABLE_FRAME='overflow-hidden border glass';/);
  assert.equal(read('src/app/MobileShell.jsx').match(/ glass-overlay /g)?.length,2,'the phone top bar and tab bar');
});

test('desktop page tabs are the search card bottom row, as wide as the search row',async()=>{
  // 17 Dec 2026, on request: on its own the pill bar looked like it was
  // floating, then it jumped as the status line came and went. An underline
  // style, bare pills and a status beside the tabs were tried and rejected.
  const {readFileSync}=await import('node:fs');
  const src=f=>readFileSync(new URL('../src/'+f,import.meta.url),'utf8');
  const app=src('app/App.jsx');
  assert.match(app,/<SearchHeader nav=\{!mobile&&navVisible&&<PageNav navRef=\{navRef\}\/>\}\/>\n\s*\{mobile&&<PageNav navRef=\{navRef\} mobile\/>\}/);
  assert.match(app,/<TabsList className="h-auto w-full flex-wrap justify-start max-\[900px\]:grid max-\[900px\]:grid-cols-4">/);
  assert.match(app,/<TabsTrigger key=\{page\} value=\{page\} asChild className="h-8 flex-1 px-3">/);
  assert.doesNotMatch(src('components/ui/tabs.jsx'),/variant/);
  const header=src('app/SearchHeader.jsx');
  assert.match(header,/<Card className="relative mb-8 gap-3 overflow-hidden py-4" data-slot="search-card">/);
  assert.match(header,/<div data-slot="header-nav">\{nav\}<\/div>\n\s*<HeaderStatus\/>\n\s*<\/CardContent>\n\s*<HeaderProgress\/>/);
  // The loading bar rides the card's bottom edge and takes no space; every
  // status reaches screen readers.
  assert.match(header,/className="absolute inset-x-0 bottom-0 h-0\.5 rounded-none bg-white\/\[0\.06\]"/);
  assert.match(header,/<span role="status" aria-live="polite" className="sr-only" data-slot="header-status">\{s\.statusText\}<\/span>/);
  // Below the tabs a line with the step and the matches so far opens only while
  // matches load (28 Dec 2026, on request); closed it takes no room.
  assert.match(header,/const open=!!\(s\.statusSpin&&s\.statusText\)/);
  assert.match(header,/className="flex items-center gap-2 px-1 pt-1 text-xs/);
  assert.match(header,/className="min-w-0 flex-1 truncate text-left">\{last.current\}<\/span>\s*<LoadedCount/);
  assert.match(header,/aria-label="Recent searches"/);
  assert.match(src('engine/core.mjs'),/fromUrl:true,initialAct:route.act,remember:true/);
  assert.match(header,/data-slot="header-loading" data-open=\{open\|\|undefined\} aria-hidden="true"\s+className="-mt-3 grid grid-rows-\[0fr\] opacity-0 [^"]*data-open:mt-0 data-open:grid-rows-\[1fr\]/);
  // The step's text leaves the count to the right end of the line.
  assert.doesNotMatch(src('engine/core.mjs'),/setStatus\([^\n]*Showing[^\n]*,true\)/);
});
