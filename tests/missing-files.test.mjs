import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Cloudflare Pages answers a missing file with the nearest 404.html above it and
// "no-store", or, when there is none, with the start page and "200 OK".
test('every folder of files gets a 404 page, the top never does',()=>{
  const config=fs.readFileSync(new URL('../vite.config.mjs',import.meta.url),'utf8');
  const folders=JSON.parse(config.match(/const FILE_FOLDERS=(\[[^\]]*\])/)[1].replaceAll("'",'"'));
  const assetsDir=config.match(/assetsDir:'([^']+)'/)[1];
  const copied=JSON.parse(config.match(/const STATIC_FILES=(\[[^\]]*\])/)[1].replaceAll("'",'"'));
  const root=new URL('../',import.meta.url);
  const needed=[assetsDir,...copied.filter(file=>fs.statSync(new URL(file,root)).isDirectory())];
  assert.deepEqual([...folders].sort(),needed.sort());
  assert.match(config,/for\(const folder of FILE_FOLDERS\)fs\.writeFileSync\(path\.join\('dist',folder,'404\.html'\),NOT_FOUND\)/);
  // One at the top would turn every /player/... address into a 404.
  assert.equal(copied.includes('404.html')||fs.existsSync(new URL('404.html',root)),false);
});
