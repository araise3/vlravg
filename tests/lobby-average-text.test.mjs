import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {lobbyRankText,lobbyTeamsChartRows,lobbyTeamsGapLabel,tierRR} from '../src/engine/core.mjs';
import {closeRenderer,renderHtml} from './helpers/react-render.mjs';

// Lobby averages from tier ids have no RR: it would only be the average's
// decimal part (28 Dec 2026, on request; from Immortal 1 up there was none since
// 20 Nov 2026). With exact ranks from Vesper for enough lobbies they have it.

after(closeRenderer);
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');

test('a lobby average is its rank alone',()=>{
  assert.equal(lobbyRankText(23.4),'Ascendant 3');
  assert.equal(lobbyRankText(23.4,true),'Asc 3');
  // 23.5 is the Immortal 1 edge.
  assert.equal(lobbyRankText(23.5),'Immortal 1');
  assert.equal(lobbyRankText(25.3),'Immortal 2');
  assert.equal(lobbyRankText(26.8,true),'Rad');
});

test('the team gap names the higher team, without RR',()=>{
  const rows=lobbyTeamsChartRows([
    {tier:22,total:2,teamRankSum:44,teamRankCount:2,enemyRankSum:44.6,enemyRankCount:2},
    {tier:25,total:1,teamRankSum:25.4,teamRankCount:1,enemyRankSum:24.9,enemyRankCount:1},
    {tier:13,total:1,teamRankSum:13,teamRankCount:1,enemyRankSum:13.001,enemyRankCount:1},
  ]);
  assert.deepEqual(rows.map(r=>lobbyTeamsGapLabel(r.gap)),['Enemy higher','Team higher','Even']);
  assert.equal(lobbyTeamsGapLabel(null),'—');
});

test('the Overview lobby rank card, table values and the Lobby Rank chart show no RR',async()=>{
  for(const [overall,name] of [[25.6,'Immortal 3'],[22.3,'Ascendant 2']]){
    const statMatches=Array.from({length:6},()=>({partySize:1,avgRank:overall}));
    const html=await renderHtml('/src/app/pages/Overview.jsx','LobbyRankCard',{s:{overviewStats:{overall,overallRR:tierRR(overall)},statMatches}});
    const hero=html.slice(html.indexOf('data-slot="lobby-rank-hero"'),html.indexOf('data-slot="separator"'));
    assert.match(text(hero),new RegExp(`${name} Across 6 rated lobbies`));
    assert.doesNotMatch(hero,/\bRR\b|data-slot="progress"/);
  }
  for(const [sum,name] of [[48,'Immortal 1'],[44,'Ascendant 2']]){
    const cell=await renderHtml('/src/app/shared.jsx','LobbyValue',{sum,count:2});
    assert.equal(text(cell).trim(),name);
    assert.match(cell,new RegExp(`title="${name}"`));
  }
});
