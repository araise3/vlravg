import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {closeRenderer,load,renderHtml} from './helpers/react-render.mjs';

after(closeRenderer);
const {matchColumns,serverNameParts}=await load('/src/app/match-columns.js');
// About what 14px semibold Geist takes.
const measure=text=>text.length*7;
const match=(serverName,extra={})=>({serverName,avgRank:25,...extra});
const exact={exact:{lobby:{tier:23,rr:88}}};
// What the card needs besides the two columns and their three gaps.
const FIXED=589;
const used=c=>FIXED+c.server+c.lobby+3*c.gap;

test('a server name splits into its region and the place in brackets',()=>{
  assert.deepEqual(serverNameParts('US West (N. California)'),['US West (','N. California',')']);
  for(const name of ['Frankfurt','Hong Kong','(odd)','A (b) c'])assert.deepEqual(serverNameParts(name),['',name,'']);
});

test('the longest full name fits beside a lobby without RR, with even gaps',()=>{
  const columns=matchColumns([match('US Central (Illinois)'),match('Frankfurt')],910,measure);
  assert.equal(columns.short,false);
  assert.equal(columns.server,21*7+1);
  assert.ok(columns.gap>=16);
  assert.ok(used(columns)<=910&&used(columns)>907);
});

test('beside exact lobbies long names give their place alone, in every card',()=>{
  const columns=matchColumns([match('US West (N. California)',exact),match('Frankfurt')],910,measure);
  assert.equal(columns.short,true);
  assert.equal(columns.server,13*7+1);
  assert.equal(columns.lobby,'Ascendant 3 (88 RR)'.length*7+1);
  assert.ok(columns.gap>=16&&used(columns)<=910);
  // Short names alone need no cut, so they stay whole.
  assert.equal(matchColumns([match('Frankfurt',exact)],910,measure).short,false);
});

test('the other columns keep their room even with a name that cannot fit',()=>{
  const columns=matchColumns([match('W'.repeat(60),exact),match(null,{avgRank:null})],910,measure);
  assert.equal(columns.gap,16);
  assert.ok(used(columns)<=910);
  // The labels need their width too.
  assert.equal(matchColumns([match(null,{avgRank:null})],910,measure).server,44);
});

test('the card marks the region, and hiding it leaves the place',async()=>{
  const {loadFixture}=await load('/src/dev/fixtures.mjs'),{getSnapshot}=await load('/src/engine/core.mjs');
  await loadFixture('servers');
  const s=getSnapshot(),m=s.allMatches.find(m=>m.serverName==='US Central (Illinois)');
  const html=await renderHtml('/src/app/pages/Matches.jsx','MatchCard',{m,s,maps:null,agents:null,open:false,onOpenChange(){}});
  assert.match(html,/title="US Central \(Illinois\)"><span class="mc-server-region">US Central \(<\/span>Illinois<span class="mc-server-region">\)<\/span><\/span>/);
});
