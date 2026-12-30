import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {closeRenderer,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);

const row=(handle,team,region,extra={})=>({handle,team,region,countryCode:'US',puuid:`${handle}-0000-0000-0000-000000000000`,accountIndex:0,accountCount:1,...extra});
const source=file=>readFileSync(new URL(`../src/app/${file}`,import.meta.url),'utf8');

test('a row is one line of text, without a letter circle or league colour',async()=>{
  // The letter circles were removed on request, 30 Dec 2026.
  const html=await renderHtml('/src/app/pro-library.jsx','ProAccount',{row:row('Boaster','Gentle Mates','EMEA',{accountCount:2}),query:'bo'});
  assert.doesNotMatch(html,/avatar|--region|flex-col/);
  assert.equal(html.replace(/<[^>]*>/g,'|').replace(/\|+/g,'|'),'|Boaster|Main|Gentle Mates|United States|');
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
  // Removed on request, 16 Dec 2026; a pro's exact handle in the search box still opens them.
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

test('the search box suggests neither saved accounts nor pros, and nothing of it is left in the schema',()=>{
  // Removed on request, 30 Dec 2026: saved names can be out of date.
  for(const file of ['src/app/SearchHeader.jsx','src/app/MobileShell.jsx','functions/api/[[path]].js','schema.sql'])
    assert.doesNotMatch(readFileSync(new URL('../'+file,import.meta.url),'utf8'),/player-suggest|PlayerSuggest|ProSuggest|suggest_exclusions|rr_players_riot_id/,file);
});
