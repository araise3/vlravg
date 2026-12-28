const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const d3=require('../assets/ping-map/d3.min.js');
const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'assets/ping-map/map.js'),'utf8');
// data.js is the committed snapshot of araise3/pingmap.
const context=vm.createContext({d3});
vm.runInContext(fs.readFileSync(path.join(root,'assets/ping-map/data.js'),'utf8'),context);
const reading=city=>context.PING_MAP_DATA.observations.find(o=>o.city===city);
const model=vm.runInContext(source.slice(source.indexOf('const PING_DATA='),source.indexOf('let selectedRegion='))+
  '\n({estimatePing,pingSurface,buildPingContours,routingModels,serverBaseline,PING_REGIONS,PING_SERVERS:PING_REGIONS.eu.servers,PING_RING_THRESHOLDS,PING_COUNTRIES,PING_STATES,typicalOffset,fitRoutingModel,placeDots,sharedCity})',context);

test('ping contours use consecutive 10 ms thresholds',()=>{
  const bands=Array.from(model.PING_RING_THRESHOLDS);
  assert.equal(bands[0],10);assert.equal(bands.at(-1),150);
  for(let i=1;i<bands.length;i++)assert.equal(bands[i]-bands[i-1],10);
});

test('country selection preserves exact Berlin and Tbilisi observations for every server',()=>{
  for(const [city,country] of [['Berlin','DEU'],['Tbilisi','GEO']]){
    const reference=model.PING_COUNTRIES.find(c=>c.code===country);
    for(const server of model.PING_SERVERS){
      const ping=model.estimatePing(reference.coords,server);
      assert.equal(ping.observed,true);assert.equal(ping.reference,city);
      assert.equal(ping.ms,reading(city).pings[server.id]);
    }
  }
});

test('the continuous field approaches every screenshot without a jump',()=>{
  // Both regions: a 3 ms reading (Dallas) must not meet a 5 ms floor.
  for(const server of Object.values(model.PING_REGIONS).flatMap(r=>Array.from(r.servers))){
    for(const sample of model.routingModels.get(server.id).samples){
      for(const delta of [-.00001,.00001]){
        const nearby=model.pingSurface([sample.coords[0]+delta,sample.coords[1]],server);
        assert.ok(Math.abs(nearby-sample.ms)<.001,`${sample.name} to ${server.name}: ${nearby}`);
      }
    }
  }
});

test('each observation influences estimates outside the exact measured coordinate',()=>{
  for(const server of model.PING_SERVERS){
    const routing=model.routingModels.get(server.id);
    for(const sample of routing.samples){
      const nearby=[sample.coords[0]+.1,sample.coords[1]+.1];
      const before=model.pingSurface(nearby,server);
      const original=sample.offset;
      try{
        sample.offset+=10;
        assert.ok(model.pingSurface(nearby,server)-before>9,`${sample.name} to ${server.name}`);
      }finally{sample.offset=original;}
    }
  }
});

test('equal server distances can have different pings due to routing samples',()=>{
  const server=model.PING_SERVERS.find(s=>s.id==='stockholm');
  const circle=d3.geoCircle().center(server.coords).radius(10).precision(5)().coordinates[0];
  const values=circle.map(coords=>model.pingSurface(coords,server));
  assert.ok(Math.max(...values)-Math.min(...values)>5);
});

test('the surface stays finite and positive across the map for every server',()=>{
  for(const server of model.PING_SERVERS)for(let lat=15;lat<=75;lat+=5)for(let lon=-30;lon<=80;lon+=5){
    const value=model.pingSurface([lon,lat],server);
    assert.ok(Number.isFinite(value)&&value>=5,`${server.name} at ${lon},${lat}`);
  }
});

test('contours follow the ping field and retain interior hole boundaries',()=>{
  const projection=d3.geoMercator().center([21,51]).scale(500).translate([500,355]);
  let holeCount=0,checked=0;
  for(const server of model.PING_SERVERS){
    const contours=model.buildPingContours(server,projection);
    assert.equal(contours.length,15);
    for(const contour of contours)for(const points of contour.lines){
      // Grid-edge closures are deliberately excluded from rendered lines.
      const interior=points.filter(p=>p[2]);
      if(!interior.length)continue;
      if(interior.length===points.length&&d3.polygonArea(points)<0)holeCount++;
      for(let i=0;i<interior.length;i+=30){
        const point=interior[i],value=model.pingSurface(projection.invert(point),server);
        assert.ok(Math.abs(value-contour.ms)<1.5,`${server.name} ${contour.ms} contour: ${value}`);
        checked++;
      }
    }
  }
  assert.ok(checked>100);
  assert.ok(holeCount>0,'routing field produces holes that must remain in the contours');
});

test('Finland, UK, Spain, Sweden and Russia use the Helsinki, Luton, Jerez, Gothenburg and Saint Petersburg screenshot readings',()=>{
  const screenshots=[
    {code:'FIN',city:'Helsinki',coords:[24.9384,60.1699],pings:[33,39,38,28,15,63,64,117]},
    {code:'GBR',city:'Luton',coords:[-.4175,51.8787],pings:[17,13,8,37,34,49,40,104]},
    {code:'ESP',city:'Jerez',coords:[-6.137,36.685],pings:[42,34,41,59,60,71,19,108]},
    {code:'SWE',city:'Gothenburg',coords:[11.9746,57.7089],pings:[35,42,40,30,19,68,68,119]},
    {code:'RUS',city:'Saint Petersburg',coords:[30.3351,59.9343],pings:[37,44,44,33,23,67,73,123]},
  ];
  for(const screenshot of screenshots){
    const country=model.PING_COUNTRIES.find(c=>c.code===screenshot.code);
    assert.equal(country.capital,screenshot.city);
    assert.deepEqual(Array.from(country.coords),screenshot.coords);
    model.PING_SERVERS.forEach((server,i)=>{
      const ping=model.estimatePing(country.coords,server);
      assert.equal(ping.observed,true);assert.equal(ping.reference,screenshot.city);
      assert.equal(ping.ms,screenshot.pings[i]);
    });
  }
});

test('city dots stay clear of server pins and of each other, moving no more than needed',()=>{
  const spots=(points,pins)=>Array.from(model.placeDots(points,pins),(o,i)=>[points[i][0]+o[0],points[i][1]+o[1]]);
  const apart=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  assert.deepEqual(spots([[100,100]],[[200,200]]),[[100,100]]);
  assert.deepEqual(spots([[100,100]],[]),[[100,100]]);
  // Luton is just north of London and stays north of it.
  const [luton]=spots([[50,45]],[[50,50]]);
  assert.ok(Math.abs(luton[0]-50)<1e-9&&luton[1]<=32&&luton[1]>=30);
  // Right on a pin, with another dot 21 px below it.
  const [austin,dallas]=spots([[182,496],[189,476]],[[189,476],[268,463]]);
  assert.deepEqual(austin,[182,496]);
  assert.ok(apart(dallas,austin)>=18&&apart(dallas,[189,476])>=18&&apart(dallas,[189,476])<=20);
  // A crowd still ends up apart.
  const crowd=spots(Array.from({length:6},(_,i)=>[i,0]),[[0,0]]);
  for(let i=0;i<crowd.length;i++)for(let j=0;j<i;j++)assert.ok(apart(crowd[i],crowd[j])>=18);
});

test('a measured city in a server\'s own city shares its pin, and only there',()=>{
  const cityFor=(region,id)=>{
    const places=context.PING_MAP_DATA.observations.filter(o=>o.region===region);
    return model.sharedCity(model.PING_REGIONS[region].servers.find(s=>s.id===id),places)?.city||null;
  };
  assert.equal(cityFor('na','texas'),'Dallas');
  assert.equal(cityFor('na','oregon'),null);
  assert.equal(cityFor('eu','london'),null,'Luton is its own city');
  // One click picks both, and the shared city gets no second marker.
  assert.match(source,/if\(city\)selectedPlace=city;selectServer\(s\);/);
  assert.match(source,/data\(measured\.filter\(c=>!shared\.has\(c\)\)\)/);
});

test('places are picked on the map: every reading gets a dot, and there is no dropdown',()=>{
  assert.match(source,/cityDots=cities\.selectAll\('g'\)\.data\(measured\b/);
  assert.match(source,/measured=regionReadings\(id\)\.map/);
  for(const file of ['assets/ping-map/map.js','assets/ping-map/map.css','src/app/pages/Servers.jsx','src/index.css','legacy/index.html']){
    assert.doesNotMatch(fs.readFileSync(path.join(root,file),'utf8'),/map-country|map-location-selects|map-place-label/,file);
  }
  // A dot's country, state or province lights up with it.
  for(const region of Object.values(model.PING_REGIONS)){
    const id=region.servers[0].region,codes=new Set(region.places.map(p=>p.code));
    for(const o of context.PING_MAP_DATA.observations.filter(o=>o.region===id))assert.ok(codes.has(o.state||o.country),o.city);
  }
});

// Shapes outside Europe, generated by scripts/build-ping-geography.mjs.
const drawn=Object.entries(model.PING_REGIONS).filter(([id])=>id!=='eu');
const shapesOf=Object.fromEntries(drawn.map(([id,region])=>{
  vm.runInContext(fs.readFileSync(path.join(root,'assets/ping-map',region.file),'utf8'),context);
  return [id,new Map(context['PING_GEOGRAPHY_'+id.toUpperCase()].features.map(f=>[f.properties.code,f]))];
}));
const na=model.PING_REGIONS.na;

test('the NA map has the six in-game servers and Texas shows the exact Austin reading',()=>{
  assert.deepEqual(Array.from(na.servers,s=>s.name),['US Central (Texas)','US Central (Georgia)','US Central (Illinois)','US East (N. Virginia)','US West (N. California)','US West (Oregon)']);
  const texas=na.places.find(p=>p.code===na.start.place);
  assert.equal(texas.capital,'Austin');assert.deepEqual(Array.from(texas.coords),[-97.7431,30.2672]);
  assert.deepEqual(na.servers.map(s=>model.estimatePing(texas.coords,s)).map(p=>[p.ms,p.observed,p.reference].join()).join(' '),
    [7,17,26,28,39,54].map(ms=>[ms,true,'Austin'].join()).join(' '));
});

test('regions do not influence each other: each server is fitted to its own region',()=>{
  for(const [id,region] of Object.entries(model.PING_REGIONS)){
    const cities=context.PING_MAP_DATA.observations.filter(o=>o.region===id).map(o=>o.city);
    for(const server of region.servers)assert.equal(Array.from(model.routingModels.get(server.id).samples,s=>s.name).join(),cities.join());
  }
});

test('every place outside Europe has a shape that holds its reference city',()=>{
  assert.equal(na.places.length,64);
  assert.equal(na.places.filter(p=>p.code.startsWith('US-')).length,51);
  assert.deepEqual(drawn.map(([id,r])=>id+' '+r.places.length),['na 64','ap 30','kr 17','br 27','latam 35']);
  for(const [id,region] of drawn)for(const place of region.places){
    const shape=shapesOf[id].get(place.code);
    assert.ok(shape,place.code+' has no shape');
    assert.ok(d3.geoArea(shape)<.3,place.code+' is wound the wrong way');
    // Coastal and border cities may fall just outside the simplified outline.
    const near=d3.geoContains(shape,place.coords)||d3.min(shape.geometry.coordinates.flat(shape.geometry.type==='Polygon'?1:2),p=>d3.geoDistance(p,place.coords)*6371)<40;
    assert.ok(near,place.capital+' is not in '+place.name);
  }
});

for(const [id,region] of drawn)test(id+' estimates and contours are finite over the whole pannable map',()=>{
  const projection=region.projection(),{x,y,step,width,height}=region.grid;
  const [[left,top],[right,bottom]]=region.extent;
  assert.ok(x<=left&&y<=top&&x+step*width>=right&&y+step*height>=bottom,'the grid covers the pan extent');
  for(const server of region.servers){
    for(const place of region.places)assert.ok(Number.isFinite(model.pingSurface(place.coords,server)));
    for(const contour of model.buildPingContours(server,projection))for(const points of contour.lines)
      for(const p of points)assert.ok(Number.isFinite(p[0])&&Number.isFinite(p[1]));
  }
});

test('the other regions have the servers Riot lists, and start inside the drawn map',()=>{
  const names=id=>Array.from(model.PING_REGIONS[id].servers,s=>s.name);
  assert.deepEqual(names('ap'),['Hong Kong','Tokyo','Singapore','Sydney','Mumbai','Manila']);
  assert.deepEqual(names('kr'),['Seoul']);
  assert.deepEqual(names('br'),['São Paulo']);
  assert.deepEqual(names('latam'),['Santiago','Mexico City','Miami']);
  for(const [id,region] of Object.entries(model.PING_REGIONS)){
    assert.ok(region.servers.some(s=>s.id===region.start.server),id);
    assert.ok(region.places.some(p=>p.code===region.start.place),id);
    const project=region.projection();
    for(const server of region.servers){
      const [x,y]=project(server.coords);
      assert.ok(x>0&&x<1000&&y>0&&y<760,server.name);
      const frame=region.phoneFrame;
      if(frame)assert.ok(x>=frame[0][0]&&x<=frame[1][0]&&y>=frame[0][1]&&y<=frame[1][1],server.name+' on phones');
    }
  }
  // Every region has a button.
  const page=fs.readFileSync(path.join(root,'src/app/pages/Servers.jsx'),'utf8');
  for(const id of Object.keys(model.PING_REGIONS))assert.match(page,new RegExp("\\['"+id+"','[A-Z]+','"+model.PING_REGIONS[id].name+"'\\]"));
});

test('a region without readings uses distance and the typical offset, with a range twice as wide',()=>{
  const server=model.PING_REGIONS.eu.servers[0],routing=model.routingModels.get(server.id);
  const {samples}=routing,place=[-3.7038,40.4168];
  assert.ok(model.typicalOffset>0&&model.typicalOffset<30);
  model.routingModels.set(server.id,{samples:[],baseline:model.typicalOffset,floor:5});
  try{
    const ping=model.estimatePing(place,server);
    assert.equal(ping.ms,Math.round(model.typicalOffset+ping.km*.016));
    assert.equal(ping.observed,false);
    assert.equal(ping.high-ping.ms,Math.max(10,Math.round(ping.ms*.5)));
  }finally{model.routingModels.set(server.id,routing);}
  assert.equal(routing.samples,samples);
  // A region's first reading replaces the typical offset.
  assert.notEqual(model.fitRoutingModel(server,[{name:'x',coords:place,ms:90}]).baseline,model.typicalOffset);
});
