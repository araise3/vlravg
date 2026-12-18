import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {closeRenderer,load,renderHtml,settle} from './helpers/react-render.mjs';

after(closeRenderer);

// 18 Dec 2026, on request: matches HenrikDev returned without a server
// (metadata.cluster null) form one "Unidentified" row instead of vanishing.
// They are never assigned to a named server and stay out of the summary.
test('matches without a server form an Unidentified row, left out of the summary',async()=>{
  const engine=await load('/src/engine/core.mjs');
  const player=(name,team,puuid)=>({name,tag:'EU',puuid,team_id:team,party_id:puuid,tier:{id:12},
    stats:{kills:10,deaths:10,assists:2,score:4000,rounds_played:20}});
  const match=(id,cluster,won)=>({metadata:{match_id:id,map:{name:'Sunset'},cluster,started_at:`2026-11-14T0${id.length}:00:00Z`,game_length_in_ms:1800000,season:{short:'e11a6',id:'act'}},
    players:[player('Me','Red','me'),player('Ally','Red','ally'),player('Foe','Blue','foe')],
    teams:[{team_id:'Red',rounds:{won:won?13:7}},{team_id:'Blue',rounds:{won:won?7:13}}]});
  engine.loadFixtureAnalysis({player:'Me',tag:'EU',puuid:'me',season:'act',current:null,
    rr:{change:{},pre:{},post:{},preTier:{},postTier:{},protected:{},details:{}},names:[],
    raw:[match('a','Frankfurt',true),match('bb','Frankfurt',false),match('ccc','Frankfurt',true),match('dddd',null,true),match('eeeee',null,true)]});
  await settle();
  const s=engine.getSnapshot();
  assert.deepEqual(s.serverData.map(r=>[r.name,!!r.unidentified,r.games,r.share==null?null:Math.round(r.share)]),
    [['Frankfurt',false,3,100],['Unidentified',true,2,null]]);
  const summary=Object.fromEntries(s.serverSummary.map(i=>[i.label,[i.value,i.note]]));
  assert.deepEqual(summary['Most played'],['Frankfurt','3 matches, 100% share']);
  assert.equal(summary['Best win rate'][0],'Frankfurt','2 unidentified wins never make it the best server');
  assert.deepEqual(summary['Servers played'],['1','Distinct servers this selection']);
  assert.deepEqual(summary['Server coverage'],['3/5','60% of matches identified']);
  const page=await renderHtml('/src/app/pages/Servers.jsx','ServersPage',{active:false});
  assert.match(page,/<span class="text-muted-foreground"><span tabindex="0" data-slot="hint"[^>]*>Unidentified<\/span><\/span>/);
});
