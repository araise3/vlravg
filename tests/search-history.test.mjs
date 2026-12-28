import test from 'node:test';
import assert from 'node:assert/strict';
import {HISTORY_KEY,clearSearches,playerCardArt,recentSearches,recordSearch,removeSearch} from '../src/engine/search-history.mjs';

function storage(t){
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const items=new Map();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>items.get(key)??null,setItem:(key,value)=>items.set(key,value),removeItem:key=>items.delete(key),
  }});
  t.after(()=>{if(saved)Object.defineProperty(globalThis,'localStorage',saved);else delete globalThis.localStorage;});
  return items;
}
const player=n=>({name:'Player '+n,tag:'EU1',puuid:'abcdef00-0000-4000-8000-'+String(n).padStart(12,'0')});

test('recent searches keep eight accounts newest first, including renames and reassigned Riot IDs',t=>{
  storage(t);
  for(let i=1;i<=10;i++)recordSearch(player(i));
  assert.deepEqual(recentSearches(),[10,9,8,7,6,5,4,3].map(player));
  recordSearch({...player(6),name:'New name',puuid:player(6).puuid.toUpperCase(),extra:'unused'});
  assert.deepEqual(recentSearches()[0],{...player(6),name:'New name'});
  assert.equal(recentSearches().length,8);
  recordSearch({...player(12),name:'NEW NAME'});
  assert.equal(recentSearches().length,8);
  assert.equal(recentSearches()[0].puuid,player(12).puuid);
  assert.ok(!recentSearches().some(row=>row.puuid===player(6).puuid));
});

test('a fresh search updates the card and storage cannot supply an arbitrary image URL',t=>{
  storage(t);
  const id=player(3).puuid;
  recordSearch({...player(1),region:'eu',card:{id,wide:'https://example.com/image'}});
  assert.deepEqual(recentSearches(),[{...player(1),region:'EU',cardId:id}]);
  assert.equal(playerCardArt(id),`https://media.valorant-api.com/playercards/${id}/smallart.png`);
  assert.equal(playerCardArt('../other'),null);
  recordSearch({...player(1),card:{id:'not an id'}});
  assert.deepEqual(recentSearches(),[player(1)]);
});

test('remove and clear affect only the recent searches list',t=>{
  const items=storage(t);
  items.set('other','keep');
  recordSearch(player(1));recordSearch(player(2));
  removeSearch(player(1).puuid);
  assert.deepEqual(recentSearches(),[player(2)]);
  clearSearches();
  assert.deepEqual([...items],[['other','keep']]);
});

test('invalid accounts, damaged history and unavailable storage leave search usable',t=>{
  const items=storage(t);
  items.set(HISTORY_KEY,'{');
  assert.deepEqual(recentSearches(),[]);
  items.set(HISTORY_KEY,JSON.stringify([null,{},player(1)]));
  recordSearch({...player(2),puuid:'not an id'});
  recordSearch({...player(3),tag:''});
  assert.deepEqual(recentSearches(),[player(1)]);
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new Error('disabled');}});
  recordSearch(player(1));removeSearch(player(1).puuid);clearSearches();
  assert.deepEqual(recentSearches(),[]);
});
