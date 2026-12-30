import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {closeRenderer,load,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);

const row=(handle,team,region,extra={})=>({handle,team,region,countryCode:'US',puuid:`${handle}-0000-0000-0000-000000000000`,accountIndex:0,accountCount:1,...extra});
const source=file=>readFileSync(new URL(`../src/app/${file}`,import.meta.url),'utf8');

test('each VCT region has its league colour',async()=>{
  const {PRO_REGIONS,PRO_REGION_STYLE}=await load('/src/app/pro-library.jsx');
  assert.deepEqual(Object.keys(PRO_REGION_STYLE),PRO_REGIONS);
  for(const region of PRO_REGIONS)assert.match(PRO_REGION_STYLE[region].color,/^#[0-9a-f]{6}$/);
});

test('avatars take the player region colour; a pro without a region stays grey',async()=>{
  const account=await renderHtml('/src/app/pro-library.jsx','ProAccount',{row:row('a','Fnatic','EMEA'),query:'a'});
  assert.match(account,/data-slot="avatar"[^>]*style="--region:#d3ff1e"/);
  const none=await renderHtml('/src/app/pro-library.jsx','ProAccount',{row:row('x',null,null),query:'x'});
  assert.doesNotMatch(none,/--region/);
  assert.match(none,/bg-zinc-700\/70/);
});

test('a result names team and country, or the PUUID when the search matched it',async()=>{
  const byName=await renderHtml('/src/app/pro-library.jsx','ProAccount',{row:row('asuna','100 Thieves','Americas'),query:'asu'});
  assert.match(byName,/100 Thieves/);
  assert.match(byName,/United States/);
  assert.doesNotMatch(byName,/asuna-0000/);
  const hit=await renderHtml('/src/app/pro-library.jsx','ProAccount',{row:row('asuna','100 Thieves','Americas'),query:'0000-0000'});
  assert.match(hit,/asuna-0000-0000-0000-000000000000/);
  assert.doesNotMatch(hit,/100 Thieves/);
});

test('the browsable pro library is gone: no desktop popover, and the phone sheet lists pros only for a search',()=>{
  // Removed on request, 16 Dec 2026. Since 30 Dec 2026 typing on desktop suggests up to four
  // matching pros (SearchSuggestions.jsx); there is still nothing to browse.
  const header=source('SearchHeader.jsx');
  assert.doesNotMatch(header,/ProLibraryPanel|Pro players|<ProAccount/);
  const library=source('pro-library.jsx');
  assert.doesNotMatch(library,/ProRegionFilter|proGroups|limitProGroups|TeamLogo/);
  const mobile=source('MobileShell.jsx');
  const sheet=mobile.slice(mobile.indexOf('export function MobileSearchSheet('),mobile.indexOf('/* ── Top bar'));
  assert.match(sheet,/const pros=query&&s\.proLibraryState==='ready'\?proSearchResults\(query\):\[\];/);
  assert.match(sheet,/\{query&&\(/);
  assert.doesNotMatch(sheet,/region/i);
});

test('rumored moves count like announced ones, with no marker',async()=>{
  // zekken's move to NRG is rumored on Rostermania (22 Nov 2026); he is listed under NRG.
  const data=JSON.parse(readFileSync(new URL('../pro-players.json',import.meta.url),'utf8'));
  assert.equal(data.players.find(p=>p.handle.toLowerCase()==='zekken')?.teamCode,'NRG');
  assert.ok(data.players.every(p=>!('rumored' in p)));
  const html=await renderHtml('/src/app/pro-library.jsx','ProAccount',{row:row('zekken','NRG','Americas',{teamCode:'NRG'}),query:'zek'});
  assert.doesNotMatch(html,/[Rr]umou?red/);
});

test('pro-players.json takes teams from rostermania partnered rosters only',()=>{
  const data=JSON.parse(readFileSync(new URL('../pro-players.json',import.meta.url),'utf8'));
  // The committed snapshot is a dated valorant-pro-players release (5 Dec 2026).
  assert.match(data.version,/^v\d{4}\.\d{2}\.\d{2}(\.\d+)?$/);
  const withTeam=data.players.filter(p=>p.team);
  assert.ok(withTeam.length>0);
  for(const p of withTeam)assert.match(p.teamCode,/^[A-Z0-9]+$/,p.handle);
  // Pros off partnered rosters keep no team.
  assert.ok(data.players.some(p=>!p.team&&!p.teamCode));
});
