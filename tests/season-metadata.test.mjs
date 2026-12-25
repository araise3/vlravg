import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../src/engine/core.mjs',import.meta.url),'utf8');
const slice=(from,to)=>{
  const start=source.indexOf(from),end=source.indexOf(to,start);
  assert.ok(start>=0&&end>start,from);
  return source.slice(start,end);
};
function setup(fetchImpl){
  const clock={now:Date.UTC(2026,11,25)};
  const context={AbortSignal,URL,Map,Set,fetch:fetchImpl,emits:0,emit(){context.emits++;},
    Date:class extends Date{static now(){return clock.now;}}};
  const api=runInNewContext(slice('const HARDCODED_ACT_META={','// Looks up a match')
    +slice('function currentActId(){','\n// Pages share one search')
    +slice('const loadMatchMapMetadata=','// Match MVP is the highest')
    +'\n({loadSeasonDates,loadMatchMapMetadata,loadAgentMetadata,currentActId,HARDCODED_ACT_META,meta:()=>_actMeta})',context);
  return{...api,clock,context};
}
const ok=data=>({ok:true,json:async()=>({data})});

// The V27 shape of valorant-api.com/v1/seasons on 25 Dec 2026: the half-years
// are children of a year and start with their first act.
const SEASONS=[
  {uuid:'HALF-1',startTime:'2027-01-06T00:00:00Z',parentUuid:'YEAR'},
  {uuid:'act-1',startTime:'2027-01-06T00:00:00Z',parentUuid:'half-1'},
  {uuid:'act-2',startTime:'2027-03-17T00:00:00Z',parentUuid:'half-1'},
  {uuid:'HALF-2',startTime:'2027-06-23T00:00:00Z',parentUuid:'YEAR'},
  {uuid:'act-4',startTime:'2027-06-23T00:00:00Z',parentUuid:'half-2'},
  {uuid:'YEAR',startTime:'2027-01-06T00:00:00Z',parentUuid:null},
];

test('half-year containers with a parent are not mistaken for acts',async()=>{
  const api=setup(async()=>ok(SEASONS));
  await api.loadSeasonDates();
  assert.deepEqual(Object.keys(api.meta()),['act-1','act-2','act-4']);
  assert.deepEqual(Object.values(api.meta()).map(info=>info.resetAct),[true,false,true]);
  api.clock.now=Date.UTC(2027,0,7);
  assert.equal(api.currentActId(),'act-1');
  api.clock.now=Date.UTC(2027,5,24);
  assert.equal(api.currentActId(),'act-4');
  assert.equal(api.context.emits,1,'labels already on screen are drawn again');
});

test('a failed metadata request is shared for a minute, then retried',async()=>{
  let up=false;const calls=[];
  const api=setup(async url=>{calls.push(url);if(!up)throw new Error('offline');
    return url.includes('/seasons')?ok(SEASONS)
      :ok([{displayName:'Ascent',splash:'https://media.valorant-api.com/a.png',displayIcon:'https://media.valorant-api.com/i.png'}]);});
  const loaders=[api.loadSeasonDates,api.loadMatchMapMetadata,api.loadAgentMetadata];
  for(const load of loaders){await load();await load();}
  assert.equal(calls.length,3,'one request each while the failure is fresh');
  assert.equal(api.meta(),null);
  assert.equal(api.currentActId(),'d816f426-48ea-f052-117f-9697a155b319','the built-in list still answers');
  up=true;api.clock.now+=60000;
  for(const load of loaders)await load();
  assert.equal(calls.length,6);
  assert.equal((await api.loadMatchMapMetadata()).get('ascent'),'https://media.valorant-api.com/a.png');
  assert.equal((await api.loadAgentMetadata()).get('ascent').name,'Ascent');
  api.clock.now+=3600000;
  for(const load of loaders)await load();
  assert.equal(calls.length,6,'a success is kept');
});

test('an empty season list is a failure, not a year without acts',async()=>{
  const api=setup(async()=>ok([]));
  await api.loadSeasonDates();
  assert.equal(api.meta(),null);
});
