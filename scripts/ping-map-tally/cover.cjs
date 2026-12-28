// World in dots, coloured with the ping map's own estimate to the nearest server.
// White dots are the measured cities. Usage: node cover.cjs <Natural Earth ne_50m_admin_0_countries.geojson> <output.html>,
// then screenshot the page at 3200x900.
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.join(__dirname,'../..'),[geojson,output]=process.argv.slice(2);
const d3=require(root+'/assets/ping-map/d3.min.js');
const ctx=vm.createContext({d3,console});ctx.globalThis=ctx;
vm.runInContext(fs.readFileSync(root+'/assets/ping-map/data.js','utf8'),ctx);
const src=fs.readFileSync(root+'/assets/ping-map/map.js','utf8');
const a=src.indexOf('const PING_DATA='),b=src.indexOf('let selectedRegion=');
const m=vm.runInContext('(()=>{'+src.slice(a,b)+';return {PING_SERVERS,PING_REGIONS,pingSurface,OBSERVED_REFERENCES}})()',ctx);
const world=JSON.parse(fs.readFileSync(geojson,'utf8'));
// Tally shows only the middle of the picture: about 450 of its 900 px height on
// wide screens, about 1700 of its 3200 px width on phones. The whole map fits in
// both, and the empty rest has the form's own background colour, so no edge shows.
const W=3200,H=900,step=8.5;
const proj=d3.geoEquirectangular().rotate([-22,0]).center([0,14]).scale(238).translate([W/2,H/2]);
const [WEST,EAST]=[-140,180];
// The far north and south fade out instead of ending in a cut edge.
const fade=y=>Math.max(0,Math.min(1,(262-Math.abs(y-H/2))/62));
const feats=world.features.filter(f=>f.properties.ADM0_A3!=='ATA').map(f=>({f,b:d3.geoBounds(f)}));
const land=p=>feats.find(({f,b})=>p[1]>=b[0][1]&&p[1]<=b[1][1]&&(b[0][0]>b[1][0]||(p[0]>=b[0][0]&&p[0]<=b[1][0]))&&d3.geoContains(f,p))?.f;
const regionOf=new Map(Object.entries(m.PING_REGIONS).flatMap(([id,r])=>r.places.map(c=>[c.code.slice(0,3),id])));
for(const [code,id] of [['USA','na'],['CAN','na'],['KOR','kr'],['BRA','br']])regionOf.set(code,id);
const ramp=d3.scaleLinear().domain([8,26,42,62,95]).range(['#62dfb4','#9ad579','#e2c06c','#e99a68','#dc758d']).interpolate(d3.interpolateRgb).clamp(true);
const cities=m.OBSERVED_REFERENCES.map(o=>proj(o.coords));
const near=(x,y)=>cities.some(c=>Math.hypot(c[0]-x,c[1]-y)<8);
let out='';let row=0;
for(let y=step/2;y<H;y+=step*.866,row++)for(let x=(row%2?step/2:0);x<=W;x+=step){
  const p=proj.invert([x,y]);if(!p||p[0]<WEST||p[0]>EAST||!fade(y)||Math.abs(proj(p)[0]-x)>1)continue;if(near(x,y))continue;const f=land(p);if(!f)continue;
  const region=regionOf.get(f.properties.ADM0_A3);
  if(region){
    const ms=Math.min(...m.PING_SERVERS.filter(s=>s.region===region).map(s=>m.pingSurface(p,s)));
    const o=Math.max(.4,Math.min(.95,1.05-ms/170)),r=Math.max(2,3.1-ms/90);
    out+=`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${ramp(ms)}" opacity="${(o*fade(y)).toFixed(2)}"/>`;
  }else out+=`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.8" fill="#34343c" opacity="${fade(y).toFixed(2)}"/>`;
}
for(const [x,y] of cities)out+=`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="#fff"/>`;
const html=`<!doctype html><style>*{margin:0}body{background:#09090b}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#09090b"/>${out}</svg>`;
fs.writeFileSync(output,html);console.log(out.length);
