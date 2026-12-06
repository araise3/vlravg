import test from 'node:test';
import assert from 'node:assert/strict';
import {clusterRegion,rrTransferCandidate,rrWindowIds} from '../src/engine/core.mjs';

// Cluster names as HenrikDev reported them on 6 Dec 2026.
test('server clusters suggest a region, unknown ones none',()=>{
  assert.equal(clusterRegion('Frankfurt'),'eu');
  assert.equal(clusterRegion('US Central (Illinois)'),'na');
  assert.equal(clusterRegion('Sao Paulo'),'br');
  assert.equal(clusterRegion('São Paulo'),'br');
  assert.equal(clusterRegion('Santiago'),'latam');
  assert.equal(clusterRegion('Hong Kong'),'ap');
  assert.equal(clusterRegion('Tokyo'),'ap');
  assert.equal(clusterRegion('Seoul'),'kr');
  assert.equal(clusterRegion('Atlantis'),null);
  assert.equal(clusterRegion(null),null);
});

test('the live RR window comes from the proxy mark, else the history itself',()=>{
  assert.deepEqual([...rrWindowIds({data:{history:[{match_id:'a'},{match_id:'b'}],vlravg_window:['a']}})],['a']);
  assert.deepEqual([...rrWindowIds({data:{history:[{match_id:'a'},{match_id:'b'}]}})],['a','b']);
});

const row=(id,cluster)=>({metadata:{match_id:id,cluster}});
test('only newest matches missing from the window and played in another region group suggest a transfer',()=>{
  const rows=[row('m3','Frankfurt'),row('m2','Frankfurt'),row('m1','Frankfurt'),row('m0','Frankfurt')];
  assert.deepEqual(rrTransferCandidate(rows,'na',new Set(['old'])),{region:'eu',ids:['m3','m2','m1']});
  // A match RR has not reached yet is not a transfer while its neighbours are in the window.
  assert.equal(rrTransferCandidate(rows,'na',new Set(['m2'])),null);
  // A failed RR read still allows the check.
  assert.equal(rrTransferCandidate(rows,'na',null)?.region,'eu');
  // na, latam and br share RR history; unknown servers decide nothing.
  assert.equal(rrTransferCandidate([row('m','Sao Paulo')],'na',new Set()),null);
  assert.equal(rrTransferCandidate([row('m','Atlantis')],'na',new Set()),null);
  assert.equal(rrTransferCandidate([row('m','Frankfurt')],'eu',new Set()),null);
  assert.equal(rrTransferCandidate([],'na',new Set()),null);
});
