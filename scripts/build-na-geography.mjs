import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';

// Builds assets/ping-map/north-america.js, the ping map's US states and
// Canadian provinces, from Natural Earth 1:50m (public domain):
//
//   node scripts/build-na-geography.mjs <folder with the two .geojson files>
//
// The files are ne_50m_admin_1_states_provinces_lakes and
// ne_50m_admin_0_countries from github.com/nvkelso/natural-earth-vector.
// Shared borders are simplified once, so neighbours never gap or overlap.

const d3=createRequire(import.meta.url)('../assets/ping-map/d3.min.js');
const folder=process.argv[2];
if(!folder){console.error('Usage: node scripts/build-na-geography.mjs <folder>');process.exit(2);}
const load=name=>JSON.parse(readFileSync(path.join(folder,name+'.geojson'),'utf8')).features;
const TOLERANCE_KM=4;       // largest distance a dropped vertex may lie from its line
const MIN_ISLAND_KM2=400;   // smaller islands are dropped, except a place's largest
// Neighbours drawn for context only; the map offers no estimate for them.
const CONTEXT=new Set(['MEX','GTM','BLZ','HND','SLV','NIC','CRI','PAN','CUB','HTI','DOM','JAM','BHS','PRI','GRL']);

const key=p=>p[0]+','+p[1];
const features=[
  ...load('ne_50m_admin_0_countries').filter(f=>CONTEXT.has(f.properties.ADM0_A3)).map(f=>({name:f.properties.NAME,code:f.properties.ADM0_A3,geometry:f.geometry})),
  ...load('ne_50m_admin_1_states_provinces_lakes').filter(f=>['USA','CAN'].includes(f.properties.adm0_a3)).map(f=>({name:f.properties.name,code:f.properties.iso_3166_2,geometry:f.geometry})),
].map(({geometry,...f})=>({...f,polygons:(geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates)
  .map(rings=>rings.map(ring=>dedupe(ring.map(([x,y])=>[+x.toFixed(3),+y.toFixed(3)])))
    .filter(ring=>ring.length>=3))}));

// Open ring without repeated points.
function dedupe(ring){
  const out=ring.filter((p,i)=>!i||p[0]!==ring[i-1][0]||p[1]!==ring[i-1][1]);
  if(out.length>1&&key(out[0])===key(out.at(-1)))out.pop();
  return out;
}
// Three or more different neighbours: borders meet here, so the point stays.
const neighbours=new Map();
for(const f of features)for(const rings of f.polygons)for(const ring of rings)ring.forEach((p,i)=>{
  const set=neighbours.get(key(p))||new Set();
  set.add(key(ring.at(i-1))).add(key(ring[(i+1)%ring.length]));neighbours.set(key(p),set);
});
const flat=([lon,lat])=>[lon*111.32*Math.cos(lat*Math.PI/180),lat*110.57];
function offLine(p,a,b){
  const [x,y]=flat(p),[ax,ay]=flat(a),[bx,by]=flat(b),dx=bx-ax,dy=by-ay;
  const t=dx||dy?Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy))):0;
  return Math.hypot(x-ax-t*dx,y-ay-t*dy);
}
function simplify(line){
  if(line.length<3)return line;
  let index=0,far=0;
  for(let i=1;i<line.length-1;i++){const d=offLine(line[i],line[0],line.at(-1));if(d>far){far=d;index=i;}}
  if(far<=TOLERANCE_KM)return [line[0],line.at(-1)];
  return [...simplify(line.slice(0,index+1)).slice(0,-1),...simplify(line.slice(index))];
}
// Same result whichever neighbour's ring the border is read from.
function simplifyArc(arc){
  const flip=key(arc[0])>key(arc.at(-1))||(key(arc[0])===key(arc.at(-1))&&key(arc[1])>key(arc.at(-2)));
  const result=simplify(flip?[...arc].reverse():arc);
  return flip?result.reverse():result;
}
function simplifyRing(ring){
  let cuts=ring.flatMap((p,i)=>neighbours.get(key(p)).size>2?[i]:[]);
  if(cuts.length<2){
    // An island: cut at a point that does not depend on where the ring starts.
    const start=cuts.length?cuts[0]:d3.minIndex(ring,p=>p[0]*1000+p[1]);
    const far=d3.maxIndex(ring,p=>Math.hypot(...flat(p).map((v,i)=>v-flat(ring[start])[i])));
    cuts=[start,far].sort((a,b)=>a-b);
  }
  const out=[];
  cuts.forEach((from,i)=>{
    const to=cuts[(i+1)%cuts.length];
    const arc=to>from?ring.slice(from,to+1):[...ring.slice(from),...ring.slice(0,to+1)];
    out.push(...simplifyArc(arc).slice(0,-1));
  });
  return out;
}
const areaKm2=ring=>Math.abs(d3.polygonArea(ring.map(flat)));
function clean(polygons){
  const largest=d3.max(polygons,rings=>areaKm2(rings[0]));
  return polygons.filter(rings=>areaKm2(rings[0])>=Math.min(largest,MIN_ISLAND_KM2)).map(rings=>{
    const kept=rings.map(simplifyRing).filter((ring,i)=>ring.length>=3&&(!i||areaKm2(ring)>=MIN_ISLAND_KM2));
    // Too small for the tolerance (Washington, D.C.): keep every point.
    if(!kept.length||areaKm2(kept[0])<areaKm2(rings[0])/2)kept[0]=rings[0];
    // D3 wants outer rings clockwise on the sphere and holes the other way.
    return kept.map((ring,i)=>{
      const closed=[...ring,ring[0]];
      const wound=d3.geoArea({type:'Polygon',coordinates:[closed]})>2*Math.PI;
      return wound===(i===0)?closed.reverse():closed;
    });
  });
}
const output=features.map(f=>{
  const polygons=clean(f.polygons).map(rings=>rings.map(ring=>ring.map(p=>p.map(v=>+v.toFixed(2)))));
  return {type:'Feature',properties:{name:f.name,code:f.code},geometry:polygons.length===1
    ?{type:'Polygon',coordinates:polygons[0]}:{type:'MultiPolygon',coordinates:polygons}};
});
const target=new URL('../assets/ping-map/north-america.js',import.meta.url);
const text=`// Natural Earth 1:50m Admin 1 and Admin 0, public domain. See SOURCES.md.
// Generated by scripts/build-na-geography.mjs; do not edit by hand.
globalThis.PING_GEOGRAPHY_NA=${JSON.stringify({type:'FeatureCollection',features:output})};
`;
writeFileSync(target,text);
console.log(`Wrote ${output.length} shapes, ${d3.sum(output,f=>d3.sum(f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates,p=>d3.sum(p,r=>r.length)))} points, ${(text.length/1024).toFixed(0)} KB.`);
