import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';

// Builds the ping map's shapes outside Europe from Natural Earth (public
// domain), one file per region in assets/ping-map/:
//
//   node scripts/build-ping-geography.mjs <folder with the .geojson files> [region ...]
//
// The files are from github.com/nvkelso/natural-earth-vector:
//   ne_50m_admin_0_countries, ne_50m_admin_1_states_provinces_lakes,
//   ne_10m_admin_0_countries, ne_10m_admin_1_states_provinces (Korea only)
// Shared borders are simplified once, so neighbours never gap or overlap.

const d3=createRequire(import.meta.url)('../assets/ping-map/d3.min.js');
const [folder,...wanted]=process.argv.slice(2);
if(!folder){console.error('Usage: node scripts/build-ping-geography.mjs <folder> [region ...]');process.exit(2);}
const loaded=new Map();
const load=name=>loaded.get(name)||loaded.set(name,JSON.parse(readFileSync(path.join(folder,name+'.geojson'),'utf8')).features).get(name);
const codes=text=>new Set(text.split(' '));
// states: the countries whose states or provinces people pick.
// countries: the countries people pick, and neighbours drawn for context only,
// for which the map offers no estimate; map.js lists what can be picked.
// tolerance: the largest distance in km a dropped vertex may lie from its line.
// island: smaller islands in km2 are dropped, except in places that only have
// such islands, which keep all but their tiniest.
const REGIONS={
  na:{file:'north-america',scale:'50m',tolerance:4,island:400,states:codes('USA CAN'),
    countries:codes('MEX GTM BLZ HND SLV NIC CRI PAN CUB HTI DOM JAM BHS PRI GRL')},
  ap:{file:'asia-pacific',scale:'50m',tolerance:6,island:300,states:codes(''),
    countries:codes('JPN TWN HKG MAC MNG PHL VNM LAO KHM THA MMR MYS SGP IDN BRN TLS PNG AUS NZL IND PAK BGD LKA NPL BTN MDV FJI NCL VUT SLB CHN KOR PRK RUS KAZ KGZ TJK UZB TKM AFG IRN OMN')},
  kr:{file:'korea',scale:'10m',tolerance:.8,island:15,states:codes('KOR'),countries:codes('PRK JPN CHN')},
  br:{file:'brazil',scale:'50m',tolerance:4,island:400,states:codes('BRA'),
    countries:codes('ARG URY PRY BOL PER ECU COL VEN GUY SUR FRA CHL PAN TTO')},
  latam:{file:'latin-america',scale:'50m',tolerance:5,island:150,states:codes(''),
    countries:codes('MEX GTM BLZ SLV HND NIC CRI PAN CUB HTI DOM JAM BHS PRI TTO BRB ATG DMA GRD KNA LCA VCT ABW CUW COL VEN GUY SUR ECU PER BOL PRY URY ARG CHL FRA FLK BRA USA CAN')},
};
// Of these only the part near the map is drawn, as [west, south, east, north].
const PARTS={FRA:[-63,2,-51,19],CHN:{kr:[117,28,136,54]},RUS:[20,40,180,82]};
const partOf=(code,id)=>Array.isArray(PARTS[code])?PARTS[code]:PARTS[code]?.[id];
const adminOne=scale=>scale==='50m'?'ne_50m_admin_1_states_provinces_lakes':'ne_10m_admin_1_states_provinces';

for(const id of wanted.length?wanted:Object.keys(REGIONS))build(id,REGIONS[id]);

function build(id,region){
  const TOLERANCE_KM=region.tolerance,MIN_ISLAND_KM2=region.island;
  const key=p=>p[0]+','+p[1];
  const features=[
    ...load(`ne_${region.scale}_admin_0_countries`).filter(f=>region.countries.has(f.properties.ADM0_A3)).map(f=>({name:f.properties.NAME,code:f.properties.ADM0_A3,geometry:f.geometry})),
    ...(region.states.has('')?[]:load(adminOne(region.scale)).filter(f=>region.states.has(f.properties.adm0_a3)).map(f=>({name:f.properties.name,code:f.properties.iso_3166_2,geometry:f.geometry}))),
  ].map(({geometry,...f})=>({...f,polygons:(geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates)
    .filter(rings=>inPart(partOf(f.code,id),rings[0]))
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
    return polygons.filter(rings=>areaKm2(rings[0])>=(largest<MIN_ISLAND_KM2?largest*.1:MIN_ISLAND_KM2)).map(rings=>{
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
  const target=new URL(`../assets/ping-map/${region.file}.js`,import.meta.url);
  const text=`// Natural Earth 1:${region.scale} ${region.states.has('')?'':'Admin 1 and '}Admin 0, public domain. See SOURCES.md.
// Generated by scripts/build-ping-geography.mjs; do not edit by hand.
globalThis.PING_GEOGRAPHY_${id.toUpperCase()}=${JSON.stringify({type:'FeatureCollection',features:output})};
`;
  writeFileSync(target,text);
  console.log(`${region.file}: ${output.length} shapes, ${d3.sum(output,f=>d3.sum(f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates,p=>d3.sum(p,r=>r.length)))} points, ${(text.length/1024).toFixed(0)} KB.`);
}
// Whether a polygon touches the box.
function inPart(box,ring){
  return !box||ring.some(([x,y])=>x>=box[0]&&x<=box[2]&&y>=box[1]&&y<=box[3]);
}
