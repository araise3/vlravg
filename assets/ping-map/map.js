'use strict';
(()=>{
// Readings come from araise3/pingmap via data.js, which loads
// before this script and sets globalThis.PING_MAP_DATA (the newest release at
// build time, else the committed snapshot; scripts/ping-map-source.mjs).
// Each server has its own smooth routing correction fitted to its region's readings.
const PING_DATA=globalThis.PING_MAP_DATA;
const OBSERVED_REFERENCES=PING_DATA.observations.map(o=>({name:o.city,region:o.region,place:o.state||o.country,coords:o.coords,pings:o.pings,countryReference:o.countryReference}));
const PING_SERVERS=PING_DATA.servers.map(({id,region,name,country,coords})=>({id,region,name,country,coords}));
// Reference points, longitude then latitude: a country's capital, or the largest
// city of a state or province. A reference reading replaces it when the data
// has one (its city and exact pings). One city never represents routing across
// the whole country, state or province.
const withReadings=places=>places.map(([code,name,capital,lon,lat])=>{
  const reading=OBSERVED_REFERENCES.find(r=>r.countryReference&&r.place===code);
  return reading?{code,name,capital:reading.name,coords:reading.coords}:{code,name,capital,coords:[lon,lat]};
}).sort((a,b)=>a.name.localeCompare(b.name,'en'));
const PING_COUNTRIES=withReadings([
  ['ALB','Albania','Tirana',19.8187,41.3275],['AND','Andorra','Andorra la Vella',1.5218,42.5063],
  ['AUT','Austria','Vienna',16.3738,48.2082],['BLR','Belarus','Minsk',27.5615,53.9045],
  ['BEL','Belgium','Brussels',4.3517,50.8503],['BIH','Bosnia and Herzegovina','Sarajevo',18.4131,43.8563],
  ['BGR','Bulgaria','Sofia',23.3219,42.6977],['HRV','Croatia','Zagreb',15.9819,45.815],
  ['CYP','Cyprus','Nicosia',33.3823,35.1856],['CZE','Czechia','Prague',14.4378,50.0755],
  ['DNK','Denmark','Copenhagen',12.5683,55.6761],['EST','Estonia','Tallinn',24.7536,59.437],
  ['FIN','Finland','Helsinki',24.9384,60.1699],['FRA','France','Paris',2.3522,48.8566],
  ['DEU','Germany','Berlin',13.405,52.52],['GRC','Greece','Athens',23.7275,37.9838],
  ['HUN','Hungary','Budapest',19.0402,47.4979],['ISL','Iceland','Reykjavík',-21.9426,64.1466],
  ['IRL','Ireland','Dublin',-6.2603,53.3498],['ITA','Italy','Rome',12.4964,41.9028],
  ['KOS','Kosovo','Pristina',21.1655,42.6629],['LVA','Latvia','Riga',24.1052,56.9496],
  ['LIE','Liechtenstein','Vaduz',9.5209,47.141],['LTU','Lithuania','Vilnius',25.2797,54.6872],
  ['LUX','Luxembourg','Luxembourg',6.1319,49.6116],['MLT','Malta','Valletta',14.5146,35.8992],
  ['MDA','Moldova','Chișinău',28.8638,47.0105],['MCO','Monaco','Monaco',7.4246,43.7384],
  ['MNE','Montenegro','Podgorica',19.2594,42.4304],['NLD','Netherlands','Amsterdam',4.9041,52.3676],
  ['MKD','North Macedonia','Skopje',21.4314,41.9981],['NOR','Norway','Oslo',10.7522,59.9139],
  ['POL','Poland','Warsaw',21.0122,52.2297],['PRT','Portugal','Lisbon',-9.1393,38.7223],
  ['ROU','Romania','Bucharest',26.1025,44.4268],['RUS','Russia','Moscow',37.6173,55.7558],
  ['SMR','San Marino','San Marino',12.4473,43.9367],['SRB','Serbia','Belgrade',20.4489,44.7866],
  ['SVK','Slovakia','Bratislava',17.1077,48.1486],['SVN','Slovenia','Ljubljana',14.5058,46.0569],
  ['ESP','Spain','Madrid',-3.7038,40.4168],['SWE','Sweden','Stockholm',18.0686,59.3293],
  ['CHE','Switzerland','Bern',7.4474,46.948],['TUR','Türkiye','Ankara',32.8597,39.9334],
  ['UKR','Ukraine','Kyiv',30.5234,50.4501],['GBR','United Kingdom','London',-.1276,51.5072],
  ['VAT','Vatican City','Vatican City',12.4534,41.9029],['GEO','Georgia','Tbilisi',44.8271,41.7151],
  ['ARM','Armenia','Yerevan',44.5152,40.1872],['AZE','Azerbaijan','Baku',49.8671,40.4093],
  ['KAZ','Kazakhstan','Astana',71.4304,51.1282],['MAR','Morocco','Rabat',-6.8498,34.0209],
  ['DZA','Algeria','Algiers',3.0588,36.7538],['TUN','Tunisia','Tunis',10.1815,36.8065],
  ['LBY','Libya','Tripoli',13.1913,32.8872],['EGY','Egypt','Cairo',31.2357,30.0444],
  ['SYR','Syria','Damascus',36.2765,33.5138],['LBN','Lebanon','Beirut',35.5018,33.8938],
  ['ISR','Israel','Jerusalem',35.2137,31.7683],['PSX','Palestine','Ramallah (reference)',35.2034,31.9038],
  ['JOR','Jordan','Amman',35.9304,31.9539],['IRQ','Iraq','Baghdad',44.3661,33.3152],
  ['IRN','Iran','Tehran',51.389,35.6892],['SAU','Saudi Arabia','Riyadh',46.6753,24.7136],
  ['BHR','Bahrain','Manama',50.586,26.2235],['QAT','Qatar','Doha',51.531,25.2854],
  ['ARE','United Arab Emirates','Abu Dhabi',54.3773,24.4539],['KWT','Kuwait','Kuwait City',47.9774,29.3759],
]);
const PING_STATES=withReadings([
  ['US-AL','Alabama','Huntsville',-86.5861,34.7304],['US-AK','Alaska','Anchorage',-149.9003,61.2181],
  ['US-AZ','Arizona','Phoenix',-112.074,33.4484],['US-AR','Arkansas','Little Rock',-92.2896,34.7465],
  ['US-CA','California','Los Angeles',-118.2437,34.0522],['US-CO','Colorado','Denver',-104.9903,39.7392],
  ['US-CT','Connecticut','Bridgeport',-73.1894,41.1792],['US-DE','Delaware','Wilmington',-75.5398,39.7391],
  ['US-DC','District of Columbia','Washington',-77.0369,38.9072],['US-FL','Florida','Jacksonville',-81.6557,30.3322],
  ['US-GA','Georgia','Atlanta',-84.388,33.749],['US-HI','Hawaii','Honolulu',-157.8583,21.3069],
  ['US-ID','Idaho','Boise',-116.2023,43.615],['US-IL','Illinois','Chicago',-87.6298,41.8781],
  ['US-IN','Indiana','Indianapolis',-86.1581,39.7684],['US-IA','Iowa','Des Moines',-93.6091,41.6005],
  ['US-KS','Kansas','Wichita',-97.3301,37.6872],['US-KY','Kentucky','Louisville',-85.7585,38.2527],
  ['US-LA','Louisiana','New Orleans',-90.0715,29.9511],['US-ME','Maine','Portland',-70.2553,43.6591],
  ['US-MD','Maryland','Baltimore',-76.6122,39.2904],['US-MA','Massachusetts','Boston',-71.0589,42.3601],
  ['US-MI','Michigan','Detroit',-83.0458,42.3314],['US-MN','Minnesota','Minneapolis',-93.265,44.9778],
  ['US-MS','Mississippi','Jackson',-90.1848,32.2988],['US-MO','Missouri','Kansas City',-94.5786,39.0997],
  ['US-MT','Montana','Billings',-108.5007,45.7833],['US-NE','Nebraska','Omaha',-95.9345,41.2565],
  ['US-NV','Nevada','Las Vegas',-115.1398,36.1699],['US-NH','New Hampshire','Manchester',-71.4548,42.9956],
  ['US-NJ','New Jersey','Newark',-74.1724,40.7357],['US-NM','New Mexico','Albuquerque',-106.6504,35.0844],
  ['US-NY','New York','New York City',-74.006,40.7128],['US-NC','North Carolina','Charlotte',-80.8431,35.2271],
  ['US-ND','North Dakota','Fargo',-96.7898,46.8772],['US-OH','Ohio','Columbus',-82.9988,39.9612],
  ['US-OK','Oklahoma','Oklahoma City',-97.5164,35.4676],['US-OR','Oregon','Portland',-122.6784,45.5152],
  ['US-PA','Pennsylvania','Philadelphia',-75.1652,39.9526],['US-RI','Rhode Island','Providence',-71.4128,41.824],
  ['US-SC','South Carolina','Charleston',-79.9311,32.7765],['US-SD','South Dakota','Sioux Falls',-96.7311,43.5446],
  ['US-TN','Tennessee','Nashville',-86.7816,36.1627],['US-TX','Texas','Houston',-95.3698,29.7604],
  ['US-UT','Utah','Salt Lake City',-111.891,40.7608],['US-VT','Vermont','Burlington',-73.2121,44.4759],
  ['US-VA','Virginia','Virginia Beach',-75.978,36.8529],['US-WA','Washington','Seattle',-122.3321,47.6062],
  ['US-WV','West Virginia','Charleston',-81.6326,38.3498],['US-WI','Wisconsin','Milwaukee',-87.9065,43.0389],
  ['US-WY','Wyoming','Cheyenne',-104.8202,41.14],
  ['CA-AB','Alberta','Calgary',-114.0719,51.0447],['CA-BC','British Columbia','Vancouver',-123.1207,49.2827],
  ['CA-MB','Manitoba','Winnipeg',-97.1384,49.8951],['CA-NB','New Brunswick','Moncton',-64.7782,46.0878],
  ['CA-NL','Newfoundland and Labrador',"St. John's",-52.7126,47.5615],['CA-NS','Nova Scotia','Halifax',-63.5752,44.6488],
  ['CA-NT','Northwest Territories','Yellowknife',-114.3718,62.454],['CA-NU','Nunavut','Iqaluit',-68.517,63.7467],
  ['CA-ON','Ontario','Toronto',-79.3832,43.6532],['CA-PE','Prince Edward Island','Charlottetown',-63.1311,46.2382],
  ['CA-QC','Québec','Montréal',-73.5673,45.5017],['CA-SK','Saskatchewan','Saskatoon',-106.67,52.1332],
  ['CA-YT','Yukon','Whitehorse',-135.0568,60.7212],
]);
// Asia Pacific. Mainland China plays on its own service, so it is not offered.
const PING_AP_COUNTRIES=withReadings([
  ['JPN','Japan','Tokyo',139.6917,35.6895],['TWN','Taiwan','Taipei',121.5654,25.033],
  ['HKG','Hong Kong','Hong Kong',114.1694,22.3193],['MAC','Macao','Macao',113.5439,22.1987],
  ['MNG','Mongolia','Ulaanbaatar',106.9057,47.8864],['PHL','Philippines','Manila',120.9842,14.5995],
  ['VNM','Vietnam','Hanoi',105.8342,21.0278],['LAO','Laos','Vientiane',102.6331,17.9757],
  ['KHM','Cambodia','Phnom Penh',104.9282,11.5564],['THA','Thailand','Bangkok',100.5018,13.7563],
  ['MMR','Myanmar','Naypyidaw',96.0785,19.7633],['MYS','Malaysia','Kuala Lumpur',101.6869,3.139],
  ['SGP','Singapore','Singapore',103.8198,1.3521],['IDN','Indonesia','Jakarta',106.8456,-6.2088],
  ['BRN','Brunei','Bandar Seri Begawan',114.9398,4.9031],['TLS','Timor-Leste','Dili',125.5603,-8.5569],
  ['PNG','Papua New Guinea','Port Moresby',147.1803,-9.4438],['AUS','Australia','Canberra',149.13,-35.2809],
  ['NZL','New Zealand','Wellington',174.7762,-41.2865],['IND','India','New Delhi',77.209,28.6139],
  ['PAK','Pakistan','Islamabad',73.0479,33.6844],['BGD','Bangladesh','Dhaka',90.4125,23.8103],
  ['LKA','Sri Lanka','Colombo',79.8612,6.9271],['NPL','Nepal','Kathmandu',85.324,27.7172],
  ['BTN','Bhutan','Thimphu',89.639,27.4728],['MDV','Maldives','Malé',73.5093,4.1755],
  ['FJI','Fiji','Suva',178.4419,-18.1416],['NCL','New Caledonia','Nouméa',166.458,-22.2758],
  ['VUT','Vanuatu','Port Vila',168.3219,-17.7333],['SLB','Solomon Islands','Honiara',159.9729,-9.4456],
]);
const PING_KOREA=withReadings([
  ['KR-11','Seoul','Seoul',126.978,37.5665],['KR-26','Busan','Busan',129.0756,35.1796],
  ['KR-27','Daegu','Daegu',128.6014,35.8714],['KR-28','Incheon','Incheon',126.7052,37.4563],
  ['KR-29','Gwangju','Gwangju',126.8526,35.1595],['KR-30','Daejeon','Daejeon',127.3845,36.3504],
  ['KR-31','Ulsan','Ulsan',129.3114,35.5384],['KR-41','Gyeonggi','Suwon',127.0286,37.2636],
  ['KR-42','Gangwon','Wonju',127.9202,37.3422],['KR-43','North Chungcheong','Cheongju',127.489,36.6424],
  ['KR-44','South Chungcheong','Cheonan',127.1139,36.8151],['KR-45','North Jeolla','Jeonju',127.148,35.8242],
  ['KR-46','South Jeolla','Suncheon',127.4872,34.9506],['KR-47','North Gyeongsang','Pohang',129.3435,36.019],
  ['KR-48','South Gyeongsang','Changwon',128.6811,35.228],['KR-49','Jeju','Jeju',126.5312,33.4996],
  ['KR-50','Sejong','Sejong',127.289,36.48],
]);
const PING_BRAZIL=withReadings([
  ['BR-AC','Acre','Rio Branco',-67.8243,-9.9754],['BR-AL','Alagoas','Maceió',-35.735,-9.6658],
  ['BR-AP','Amapá','Macapá',-51.0694,.0349],['BR-AM','Amazonas','Manaus',-60.0217,-3.119],
  ['BR-BA','Bahia','Salvador',-38.5014,-12.9714],['BR-CE','Ceará','Fortaleza',-38.5267,-3.7319],
  ['BR-DF','Federal District','Brasília',-47.8825,-15.7942],['BR-ES','Espírito Santo','Serra',-40.3078,-20.1286],
  ['BR-GO','Goiás','Goiânia',-49.2648,-16.6869],['BR-MA','Maranhão','São Luís',-44.3028,-2.5307],
  ['BR-MT','Mato Grosso','Cuiabá',-56.0974,-15.601],['BR-MS','Mato Grosso do Sul','Campo Grande',-54.6201,-20.4697],
  ['BR-MG','Minas Gerais','Belo Horizonte',-43.9345,-19.9167],['BR-PA','Pará','Belém',-48.5044,-1.4558],
  ['BR-PB','Paraíba','João Pessoa',-34.8641,-7.1195],['BR-PR','Paraná','Curitiba',-49.2733,-25.4284],
  ['BR-PE','Pernambuco','Recife',-34.877,-8.0476],['BR-PI','Piauí','Teresina',-42.8034,-5.0892],
  ['BR-RJ','Rio de Janeiro','Rio de Janeiro',-43.1729,-22.9068],['BR-RN','Rio Grande do Norte','Natal',-35.2094,-5.7945],
  ['BR-RS','Rio Grande do Sul','Porto Alegre',-51.2177,-30.0346],['BR-RO','Rondônia','Porto Velho',-63.9004,-8.7612],
  ['BR-RR','Roraima','Boa Vista',-60.6719,2.8235],['BR-SC','Santa Catarina','Joinville',-48.8456,-26.3045],
  ['BR-SP','São Paulo','São Paulo',-46.6333,-23.5505],['BR-SE','Sergipe','Aracaju',-37.0731,-10.9472],
  ['BR-TO','Tocantins','Palmas',-48.3336,-10.184],
]);
const PING_LATAM_COUNTRIES=withReadings([
  ['MEX','Mexico','Mexico City',-99.1332,19.4326],['GTM','Guatemala','Guatemala City',-90.5069,14.6349],
  ['BLZ','Belize','Belmopan',-88.7713,17.251],['SLV','El Salvador','San Salvador',-89.2182,13.6929],
  ['HND','Honduras','Tegucigalpa',-87.1921,14.0723],['NIC','Nicaragua','Managua',-86.2514,12.115],
  ['CRI','Costa Rica','San José',-84.0907,9.9281],['PAN','Panama','Panama City',-79.5199,8.9824],
  ['CUB','Cuba','Havana',-82.3666,23.1136],['HTI','Haiti','Port-au-Prince',-72.3074,18.5944],
  ['DOM','Dominican Republic','Santo Domingo',-69.9312,18.4861],['JAM','Jamaica','Kingston',-76.7936,17.9712],
  ['BHS','Bahamas','Nassau',-77.3554,25.0443],['PRI','Puerto Rico','San Juan',-66.1057,18.4655],
  ['TTO','Trinidad and Tobago','Port of Spain',-61.5167,10.6596],['BRB','Barbados','Bridgetown',-59.6167,13.0975],
  ['ATG','Antigua and Barbuda',"St. John's",-61.8468,17.1274],['DMA','Dominica','Roseau',-61.3794,15.3092],
  ['GRD','Grenada',"St. George's",-61.7486,12.0561],['KNA','Saint Kitts and Nevis','Basseterre',-62.7177,17.3026],
  ['LCA','Saint Lucia','Castries',-60.9875,14.0101],['VCT','Saint Vincent and the Grenadines','Kingstown',-61.2248,13.1561],
  ['ABW','Aruba','Oranjestad',-70.027,12.5092],['CUW','Curaçao','Willemstad',-68.9335,12.1224],
  ['COL','Colombia','Bogotá',-74.0721,4.711],['VEN','Venezuela','Caracas',-66.9036,10.4806],
  ['GUY','Guyana','Georgetown',-58.1551,6.8013],['SUR','Suriname','Paramaribo',-55.2038,5.852],
  ['ECU','Ecuador','Quito',-78.4678,-.1807],['PER','Peru','Lima',-77.0428,-12.0464],
  ['BOL','Bolivia','La Paz',-68.1193,-16.4897],['PRY','Paraguay','Asunción',-57.5759,-25.2637],
  ['URY','Uruguay','Montevideo',-56.1645,-34.9011],['ARG','Argentina','Buenos Aires',-58.3816,-34.6037],
  ['CHL','Chile','Santiago',-70.6693,-33.4489],
]);
const PING_BANDS=[{ms:20,color:'#62dfb4'},{ms:35,color:'#9ad579'},{ms:50,color:'#e2c06c'},{ms:75,color:'#e99a68'},{ms:100,color:'#dc758d'}];
const PING_RING_INTERVAL_MS=10;
const PING_RING_THRESHOLDS=Array.from({length:15},(_,i)=>(i+1)*PING_RING_INTERVAL_MS);
const PING_DISTANCE_SLOPE=.016;
const PING_INFLUENCE_KM=1000;
// A region nobody has sent a reading from yet: distance plus what the other
// regions' readings typically add to it.
const typicalOffset=d3.median(PING_SERVERS.flatMap(server=>OBSERVED_REFERENCES.filter(r=>r.region===server.region)
  .map(r=>r.pings[server.id]-d3.geoDistance(r.coords,server.coords)*6371*PING_DISTANCE_SLOPE)));
const routingModels=new Map(PING_SERVERS.map(server=>{
  const samples=OBSERVED_REFERENCES.filter(r=>r.region===server.region).map(r=>({name:r.name,coords:r.coords,ms:r.pings[server.id]}));
  return [server.id,samples.length?fitRoutingModel(server,samples):{samples,baseline:typicalOffset,floor:5}];
}));
function fitRoutingModel(server,observations){
  const samples=observations.map(s=>({...s,offset:s.ms-d3.geoDistance(s.coords,server.coords)*6371*PING_DISTANCE_SLOPE}));
  // 5 ms, or less where a reading shows less, so the surface still meets it.
  return {samples,baseline:d3.median(samples,s=>s.offset),floor:Math.min(5,d3.min(samples,s=>s.ms))};
}
function serverBaseline(server){return routingModels.get(server.id).baseline;}
function pingSurface(from,server,model=routingModels.get(server.id)){
  const km=d3.geoDistance(from,server.coords)*6371;
  let correction=0,totalWeight=1;
  // Inverse-square residual interpolation: nearby screenshots dominate, while
  // the prior (weight 1) gradually restores distance-based extrapolation far away.
  // No hard regions or nearest-city switches; the surface is continuous at samples.
  for(const sample of model.samples){
    const distance=d3.geoDistance(from,sample.coords)*6371;
    if(distance<.000001)return sample.ms;
    const weight=(PING_INFLUENCE_KM/distance)**2;
    correction+=weight*(sample.offset-model.baseline);totalWeight+=weight;
  }
  return Math.max(model.floor,model.baseline+km*PING_DISTANCE_SLOPE+correction/totalWeight);
}
function estimatePing(from,server){
  const km=d3.geoDistance(from,server.coords)*6371;
  const observation=routingModels.get(server.id).samples.find(r=>from[0]===r.coords[0]&&from[1]===r.coords[1]);
  const observed=!!observation,reference=observation?.name||null;
  const ms=Math.round(pingSurface(from,server));
  // Without readings the range is twice as wide (SOURCES.md).
  const margin=routingModels.get(server.id).samples.length?Math.max(5,Math.round(ms*.25)):Math.max(10,Math.round(ms*.5));
  return {km,ms,observed,reference,low:Math.max(1,ms-margin),high:ms+margin};
}
function pingColor(ms){return (PING_BANDS.find(b=>ms<b.ms)||PING_BANDS.at(-1)).color;}

// One map per region. extent is how far each can be panned, and grid samples the
// ping field across all of it. phoneFrame is what a phone must show below the
// map's heading and region buttons, which cover much of its height. file holds the shapes; codes labels places with
// the end of their code. D3 is only needed once a map is drawn.
const PING_REGIONS={
  eu:{name:'Europe',places:PING_COUNTRIES,servers:PING_SERVERS.filter(s=>s.region==='eu'),
    start:{server:'frankfurt',place:'DEU'},
    projection:()=>d3.geoMercator().center([21,51]).scale(500).translate([500,355]),
    extent:[[-450,-350],[1450,1110]],grid:{x:-450,y:-350,step:6,width:317,height:244}},
  // Lambert conformal keeps the shapes Americans know; panning reaches Hawaii,
  // Alaska and the Arctic islands.
  na:{name:'North America',file:'north-america.js',codes:true,places:PING_STATES,servers:PING_SERVERS.filter(s=>s.region==='na'),
    start:{server:'texas',place:'US-TX'},
    projection:()=>d3.geoConicConformal().rotate([97,0]).center([0,42]).parallels([33,50]).scale(1150).translate([500,355]),
    fitWidth:900,extent:[[-750,-650],[1300,1110]],grid:{x:-750,y:-650,step:6,width:342,height:294}},
  ap:{name:'Asia Pacific',file:'asia-pacific.js',places:PING_AP_COUNTRIES,servers:PING_SERVERS.filter(s=>s.region==='ap'),
    start:{server:'singapore',place:'MYS'},
    projection:()=>d3.geoMercator().rotate([-120,0]).center([0,1]).scale(385).translate([500,380]),
    phoneFrame:[[175,115],[905,650]],extent:[[-450,-350],[1450,1110]],grid:{x:-450,y:-350,step:6,width:317,height:244}},
  kr:{name:'Korea',file:'korea.js',places:PING_KOREA,servers:PING_SERVERS.filter(s=>s.region==='kr'),
    start:{server:'seoul',place:'KR-26'},
    projection:()=>d3.geoMercator().center([127.9,35.9]).scale(5500).translate([500,390]),
    phoneFrame:[[290,50],[720,740]],extent:[[-450,-350],[1450,1110]],grid:{x:-450,y:-350,step:6,width:317,height:244}},
  br:{name:'Brazil',file:'brazil.js',codes:true,places:PING_BRAZIL,servers:PING_SERVERS.filter(s=>s.region==='br'),
    start:{server:'sao-paulo',place:'BR-RJ'},
    projection:()=>d3.geoMercator().center([-54,-14.6]).scale(930).translate([500,390]),
    phoneFrame:[[165,60],[850,740]],extent:[[-450,-350],[1450,1110]],grid:{x:-450,y:-350,step:6,width:317,height:244}},
  latam:{name:'Latin America',file:'latin-america.js',places:PING_LATAM_COUNTRIES,servers:PING_SERVERS.filter(s=>s.region==='latam'),
    start:{server:'santiago',place:'ARG'},
    projection:()=>d3.geoMercator().center([-78,-14.5]).scale(375).translate([550,400]),
    phoneFrame:[[290,90],[830,745]],extent:[[-450,-350],[1450,1110]],grid:{x:-450,y:-350,step:6,width:317,height:244}},
};
const regionReadings=region=>OBSERVED_REFERENCES.filter(r=>r.region===region);
// One reading only sets the offset of a pure distance estimate.
const estimateNote=region=>['Distance estimate, no readings here yet','Distance estimate from one reading'][regionReadings(region).length]||'Sample-informed estimate';

// Sample the same unrounded field as the readouts. D3 keeps separate islands
// and interior holes; drawing all polygon rings preserves both topologies.
function buildPingContours(server,projection,grid=PING_REGIONS[server.region].grid){
  const values=new Float64Array(grid.width*grid.height);
  for(let y=0;y<grid.height;y++)for(let x=0;x<grid.width;x++){
    const coords=projection.invert([grid.x+(x+.5)*grid.step,grid.y+(y+.5)*grid.step]);
    values[y*grid.width+x]=-pingSurface(coords,server);
  }
  const contours=d3.contours().size([grid.width,grid.height])
    .thresholds(PING_RING_THRESHOLDS.map(ms=>-ms))(values);
  return contours.map(contour=>({ms:-contour.value,lines:contour.coordinates.flatMap(polygon=>polygon.map(ring=>
    ring.map(([x,y])=>[grid.x+x*grid.step,grid.y+y*grid.step,
      x>0&&x<grid.width&&y>0&&y<grid.height])))}));
}

// Where to draw the measured cities' dots, as [x,y] screen pixels from their
// places, so each stays clickable next to server pins and other dots (Luton is
// just north of London). A dot in the way takes the nearest free spot; zooming
// in moves it back to its place.
function placeDots(points,pinPoints,gap=18){
  const apart=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const taken=[...pinPoints],offsets=points.map(()=>[0,0]);
  const pinDistance=point=>d3.min(pinPoints,p=>apart(point,p))??Infinity;
  // The cities furthest from a pin keep their places first.
  for(const i of d3.sort(d3.range(points.length),i=>-pinDistance(points[i]))){
    const [x,y]=points[i],free=p=>taken.every(q=>apart(p,q)>=gap);
    let spot=[x,y];
    if(!free(spot)){
      const near=d3.least(taken,p=>apart(p,spot));
      // Straight away from what is in the way, or down and left from right on it.
      const away=apart(near,spot)<.5?Math.PI*.75:Math.atan2(y-near[1],x-near[0]);
      const turns=d3.range(16).map(n=>(n%2?1:-1)*Math.ceil(n/2)*Math.PI/8);
      const spots=d3.range(2,61,2).flatMap(r=>turns.map(turn=>[x+r*Math.cos(away+turn),y+r*Math.sin(away+turn)]));
      spot=spots.find(free)||spot;
    }
    taken.push(spot);offsets[i]=[spot[0]-x,spot[1]-y];
  }
  return offsets;
}

// A measured city in the server's own city shares its pin (Dallas and Texas).
// Two markers in one spot could not be told apart at any zoom.
const sharedCity=(server,places)=>places.find(p=>d3.geoDistance(p.coords,server.coords)*6371<5)||null;

let selectedRegion='eu',region=PING_REGIONS.eu;
// selectedPlace is a country, state or province, or a measured city.
let selectedServer,selectedPlace,countryByCode,projection,countryPaths,serverPins,cityDots,measured;
const contourCache=new Map();
let renderedContourServer=null;
const svg=d3.select('#map'),scene=d3.select('#map-scene');
const land=scene.append('g'),rings=scene.append('g').attr('aria-hidden','true'),labels=scene.append('g').attr('aria-hidden','true');
const origin=scene.append('g').attr('class','country-origin').attr('aria-hidden','true');
const pins=scene.append('g'),cities=scene.append('g');
const largeLabels=new Set(['ISL','IRL','GBR','FRA','ESP','PRT','DEU','ITA','NOR','SWE','FIN','POL','ROU','UKR','RUS','TUR','GRC','DZA','MAR','EGY','SAU','IRN',
  'JPN','TWN','MNG','PHL','VNM','THA','MMR','IDN','PNG','AUS','NZL','IND','PAK','BGD',
  'KR-41','KR-42','KR-43','KR-44','KR-45','KR-46','KR-47','KR-48','KR-49',
  'MEX','CUB','COL','VEN','ECU','PER','BOL','PRY','URY','ARG','CHL']);
const labelCoords={NOR:[9,64],SWE:[16,64],FIN:[27,64],RUS:[43,61],FRA:[2,46],ESP:[-4,39],ITA:[13,43],TUR:[34,39],DEU:[10.5,51.5],POL:[19,51],GBR:[-3,55],UKR:[32,49],SAU:[44,27],IRN:[55,33],
  'US-FL':[-81.6,28.2],'US-LA':[-92.4,30.9],'US-MI':[-84.7,43.6],'US-ID':[-114.4,43.6],'US-TX':[-100.3,31.6],'US-CA':[-119.9,36.6],'US-IL':[-89.3,40],'US-GA':[-83.2,31.6],'US-VA':[-78.6,37.4],'US-OR':[-120.4,43.9],'CA-ON':[-86,50.2],'CA-QC':[-72.5,52],'CA-BC':[-124.5,54.5],'CA-NL':[-61.5,53.5],'CA-NT':[-119,64.5],'CA-NU':[-97,65.5],
  JPN:[138,37.2],PHL:[122.5,11.5],VNM:[110.8,14.2],MMR:[95.6,22.6],THA:[100.9,16.3],IDN:[114,-1],PNG:[143.5,-6.2],NZL:[171.5,-43.5],BGD:[89.8,25.2],PAK:[69,29.5],
  'KR-41':[127.3,37.15],'KR-44':[126.85,36.45],'KR-46':[126.9,34.8],
  MEX:[-103,24.5],CHL:[-71.2,-28],ECU:[-78.6,-1.4],PER:[-75,-9.5],CUB:[-79,21.8],URY:[-56,-32.8]};
// Too small for a two-letter label at the starting zoom.
const smallStates=new Set(['US-CT','US-DE','US-DC','US-MD','US-MA','US-NH','US-NJ','US-RI','US-VT','CA-NB','CA-NS','CA-PE','BR-DF','BR-SE','BR-AL']);
const leftLabels=new Set(['london','paris','riyadh','n-california','oregon','mumbai','hong-kong','seoul','santiago','mexico-city']);
const coastal=new Set(['n-california','oregon','n-virginia','mumbai']);
const labelled=c=>region.codes?!smallStates.has(c.code):largeLabels.has(c.code);
const placeText=c=>region.codes?c.code.slice(3):c.name.toUpperCase();
// "US West (N. California)" is "N. California" on its pin.
const pinText=s=>s.name.match(/\((.+)\)$/)?.[1]||s.name;
const onKey=action=>(event,d)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();action(d);}};

function drawRegion(id,geography){
  selectedRegion=id;region=PING_REGIONS[id];
  countryByCode=new Map(region.places.map(c=>[c.code,c]));
  selectedServer=region.servers.find(s=>s.id===region.start.server)||region.servers[0];
  selectedPlace=countryByCode.get(region.start.place);
  projection=region.projection();
  const path=d3.geoPath(projection),placeOf=f=>countryByCode.get(f.properties.code);
  for(const layer of [land,rings,labels,origin,pins,cities])layer.selectAll('*').remove();
  renderedContourServer=null;
  countryPaths=land.selectAll('path').data(geography.features).join('path').attr('d',path).attr('class',f=>placeOf(f)?'country':'country context')
    .attr('tabindex',f=>placeOf(f)?0:null).attr('role',f=>placeOf(f)?'button':null)
    .on('click',(event,f)=>{const c=placeOf(f);if(c)selectPlace(c);})
    .on('keydown',onKey(f=>{const c=placeOf(f);if(c)selectPlace(c);}))
    .on('pointermove',(event,f)=>{const c=placeOf(f);if(c)showTooltip(event,c,c.name);else hideTooltip();}).on('pointerleave',hideTooltip);
  const centre=new Map(geography.features.map(f=>[f.properties.code,f]));
  labels.selectAll('text').data(region.places.filter(labelled)).join('text').attr('class','country-label').attr('text-anchor','middle')
    .attr('transform',c=>'translate('+projection(labelCoords[c.code]||(id==='eu'||!centre.has(c.code)?c.coords:d3.geoCentroid(centre.get(c.code))))+')').text(placeText);
  // Natural Earth's small-scale map omits some microstates; keep them selectable.
  land.selectAll('circle').data(region.places.filter(c=>!centre.has(c.code))).join('circle').attr('class','country')
    .attr('cx',c=>projection(c.coords)[0]).attr('cy',c=>projection(c.coords)[1]).attr('r',2).attr('fill','#63636b').attr('tabindex',0).attr('role','button').attr('aria-label',c=>c.name)
    .on('click',(event,c)=>selectPlace(c)).on('keydown',onKey(selectPlace))
    .on('pointermove',(event,c)=>showTooltip(event,c,c.name)).on('pointerleave',hideTooltip);
  // On phones the coastal names face inland, or the map's edge would cut them;
  // N. Virginia's sits lower there, off the Illinois pin.
  const phone=homeView().k<1,onLeft=s=>phone&&coastal.has(s.id)?!leftLabels.has(s.id):leftLabels.has(s.id);
  // Every measured city, whether or not it is its country's reference.
  measured=regionReadings(id).map(r=>({code:r.place,name:countryByCode.get(r.place)?.name||r.name,capital:r.name,coords:r.coords}));
  const cityAt=new Map(region.servers.map(s=>[s,sharedCity(s,measured)])),shared=new Set(cityAt.values());
  const pickPin=s=>{const city=cityAt.get(s);if(city)selectedPlace=city;selectServer(s);};
  serverPins=pins.selectAll('g').data(region.servers).join('g').attr('class','server-pin').attr('transform',s=>'translate('+projection(s.coords)+')')
    .attr('tabindex',0).attr('role','button').attr('aria-label',s=>'Select '+s.name+' server'+(cityAt.get(s)?' and '+cityAt.get(s).capital:'')).on('click',(event,s)=>pickPin(s))
    .on('keydown',onKey(pickPin));
  serverPins.append('circle').attr('class','pin-hit').attr('r',22);
  serverPins.append('circle').attr('class','halo').attr('r',10);
  serverPins.append('circle').attr('class','pin-dot').attr('r',5);
  const sharedPins=serverPins.filter(s=>cityAt.get(s)).classed('with-city',true)
    .on('pointermove',(event,s)=>showTooltip(event,cityAt.get(s),cityAt.get(s).capital)).on('pointerleave',hideTooltip);
  sharedPins.append('circle').attr('class','city-ring').attr('r',8.5);
  sharedPins.append('circle').attr('class','city-halo').attr('r',12);
  serverPins.append('text').attr('x',s=>(onLeft(s)?-1:1)*(cityAt.get(s)?17:12)).attr('y',s=>s.id==='paris'||(phone&&s.id==='n-virginia')?17:4)
    .attr('text-anchor',s=>onLeft(s)?'end':'start').text(pinText);
  serverPins.each(function(){const group=d3.select(this),box=group.select('text').node().getBBox();group.insert('rect',':first-child').attr('class','pin-hit').attr('x',box.x-6).attr('y',box.y-10).attr('width',box.width+12).attr('height',box.height+20);});
  serverPins.filter(s=>!cityAt.get(s)).append('title').text(s=>s.name+', '+s.country);

  cityDots=cities.selectAll('g').data(measured.filter(c=>!shared.has(c))).join('g').attr('class','city-dot').attr('tabindex',0).attr('role','button')
    .on('click',(event,c)=>selectPlace(c)).on('keydown',onKey(selectPlace))
    .on('pointermove',(event,c)=>showTooltip(event,c,c.capital)).on('pointerleave',hideTooltip);
  cityDots.append('line').attr('class','city-line');
  cityDots.append('circle').attr('class','city-hit').attr('r',12);
  cityDots.append('circle').attr('class','city-halo').attr('r',7.5);
  cityDots.append('circle').attr('class','city-mark').attr('r',4);

  const count=measured.length;
  setText('map-reading-count',count||'distance');setText('map-reading-noun',!count?'only, no readings yet':count===1?'measured location':'measured locations');
  document.getElementById('server-ping-map').setAttribute('aria-label',region.name+' server ping map');
  for(const button of regionButtons)button.setAttribute('aria-pressed',String(button.dataset.region===id));
  zoom.translateExtent(region.extent);svg.call(zoom.transform,homeView());
  hideTooltip();render();
}
// How many map units one screen pixel is, and how many units wide the map shows
// before any zoom. Null while the page is hidden.
function screenView(){
  const screenScale=svg.node().getScreenCTM()?.a;
  return screenScale?{unit:1/screenScale,visible:svg.node().clientWidth/screenScale}:null;
}
// Phones crop the map's sides; start zoomed out when that would hide servers.
const PHONE_WIDTH=700,PHONE_TOP=195;
function homeView(){
  const visible=screenView()?.visible||0;
  if(visible&&visible<PHONE_WIDTH&&region.phoneFrame){
    const [[left,top],[right,bottom]]=region.phoneFrame,room=750-PHONE_TOP;
    const k=Math.min(1,visible/(right-left),room/(bottom-top));
    return d3.zoomIdentity.translate(500-k*(left+right)/2,PHONE_TOP+room/2-k*(top+bottom)/2).scale(k);
  }
  const k=visible&&region.fitWidth?Math.max(.7,Math.min(1,visible/region.fitWidth)):1;
  return d3.zoomIdentity.translate(500*(1-k),380*(1-k)).scale(k);
}
function setText(id,text){const node=document.getElementById(id);if(node)node.textContent=text;}
// The legacy page has no region buttons and stays on Europe. The other regions'
// shapes load the first time each is picked.
const regionButtons=[...document.querySelectorAll('#map-region button')];
let wantedRegion='eu';
const geographyLoads=new Map([['eu',Promise.resolve(PING_GEOGRAPHY)]]);
function loadGeography(id){
  if(!geographyLoads.has(id))geographyLoads.set(id,new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src='/assets/ping-map/'+PING_REGIONS[id].file;
    script.onload=()=>resolve(globalThis['PING_GEOGRAPHY_'+id.toUpperCase()]);
    script.onerror=()=>{script.remove();geographyLoads.delete(id);reject(new Error('Map asset unavailable'));};document.head.appendChild(script);
  }));
  return geographyLoads.get(id);
}
async function pickRegion(id){
  wantedRegion=id;
  if(id===selectedRegion)return;
  try{
    const geography=await loadGeography(id);
    // Ignore a slow load when another region was picked meanwhile.
    if(wantedRegion===id&&selectedRegion!==id)drawRegion(id,geography);
  }catch{if(wantedRegion===id){wantedRegion=selectedRegion;setText('map-readout',PING_REGIONS[id].name+' map unavailable. Pick it again to retry.');}}
}
for(const button of regionButtons)button.addEventListener('click',()=>pickRegion(button.dataset.region));

const zoom=d3.zoom().scaleExtent([.6,5]).extent([[0,0],[1000,760]])
  .on('zoom',event=>{scene.attr('transform',event.transform);positionPins();hideTooltip();});
svg.call(zoom).on('dblclick.zoom',null);
document.getElementById('zoom-in').onclick=()=>svg.call(zoom.scaleBy,1.35);
document.getElementById('zoom-out').onclick=()=>svg.call(zoom.scaleBy,1/1.35);
document.getElementById('reset-map').onclick=()=>svg.call(zoom.transform,homeView());

// Keep server names and tap targets readable at every map and zoom size.
function positionPins(){
  const screenScale=svg.node().getScreenCTM()?.a;
  if(!screenScale||!cityDots)return;
  const scale=1/(screenScale*d3.zoomTransform(svg.node()).k);
  serverPins.attr('transform',s=>'translate('+projection(s.coords)+') scale('+scale+')');
  const onScreen=place=>projection(place.coords).map(v=>v/scale),offsets=placeDots(cityDots.data().map(onScreen),region.servers.map(onScreen));
  cityDots.attr('transform',c=>'translate('+projection(c.coords)+') scale('+scale+')').each(function(c,i){
    const [x,y]=offsets[i],dot=d3.select(this);
    dot.selectAll('circle').attr('cx',x).attr('cy',y);dot.select('line').attr('x2',x).attr('y2',y);
  });
  rings.selectAll('.ring-label').style('font-size',11*scale+'px').style('stroke-width',3*scale+'px');
}
new ResizeObserver(positionPins).observe(svg.node());

function selectServer(server){selectedServer=server;hideTooltip();render();}
function selectPlace(place){selectedPlace=place;hideTooltip();render();}
const samePlace=(a,b)=>a.coords[0]===b.coords[0]&&a.coords[1]===b.coords[1];
function render(){
  document.getElementById('map-server-name').textContent=selectedServer.name;
  serverPins.attr('aria-pressed',s=>s===selectedServer?'true':'false').classed('selected',s=>s===selectedServer);
  serverPins.select('.pin-dot').attr('fill',s=>s===selectedServer?'#60a5fa':'#a1a1aa').attr('r',s=>s===selectedServer?5:4);
  serverPins.select('.halo').attr('visibility',s=>s===selectedServer?'visible':'hidden');
  serverPins.filter('.with-city').each(function(s){
    const city=sharedCity(s,measured);
    d3.select(this).classed('city-selected',samePlace(city,selectedPlace))
      .select('.city-ring').attr('stroke',pingColor(estimatePing(city.coords,selectedServer).ms));
  });
  countryPaths.attr('fill',f=>{const c=countryByCode.get(f.properties.code);return c?d3.color(pingColor(estimatePing(c.coords,selectedServer).ms)).darker(3).formatHex():'#1c1c20';})
    .classed('selected',f=>f.properties.code===selectedPlace.code)
    .attr('aria-label',f=>{const c=countryByCode.get(f.properties.code);return c?c.name+', '+estimatePing(c.coords,selectedServer).ms+' milliseconds from '+c.capital:null;});
  cityDots.classed('selected',c=>samePlace(c,selectedPlace)).attr('aria-pressed',c=>String(samePlace(c,selectedPlace)))
    .attr('aria-label',c=>{const ping=estimatePing(c.coords,selectedServer);return c.capital+', '+ping.ms+' milliseconds to '+selectedServer.name+', measured';});
  cityDots.select('.city-mark').attr('fill',c=>pingColor(estimatePing(c.coords,selectedServer).ms));
  renderContours();
  const place=selectedPlace,p=projection(place.coords);
  origin.selectAll('*').remove();
  // A measured city has its own dot or ring.
  if(!measured.some(c=>samePlace(c,place)))origin.append('circle').attr('cx',p[0]).attr('cy',p[1]).attr('r',3).attr('fill','#b4b4bd').attr('stroke','#111113').attr('stroke-width',1.5);
  const ping=estimatePing(place.coords,selectedServer),readout=document.getElementById('map-readout');
  readout.replaceChildren();
  const route=document.createElement('span');route.textContent=(place.capital===place.name?place.name:place.capital+', '+place.name)+' → '+selectedServer.name;
  const value=document.createElement('strong');value.style.color=pingColor(ping.ms);value.textContent=(ping.observed?'':'~')+ping.ms+' ms';
  const note=document.createElement('small');note.textContent=ping.observed?'Observed '+ping.reference+' reference':estimateNote(selectedRegion)+', '+ping.low+'–'+ping.high+' ms';
  readout.append(route,value,note);
  const names=regionReadings(selectedRegion).map(r=>r.name);
  readout.title=(!names.length?'Nobody has sent a reading from this region yet. Estimates and 10 ms contours use only distance to the server and what readings elsewhere typically add to it, so they can be far off.':names.length===1?'Estimates and 10 ms contours use one measured city, '+names[0]+', and distance to the server. Routing elsewhere is unmeasured and may differ by ISP.'
    :'Estimates and 10 ms contours use all '+names.length+' measured cities: '+new Intl.ListFormat('en-GB',{type:'conjunction'}).format(names)+'. Only those cities are measured; routing elsewhere is interpolated and may differ by ISP.')+' Ranges are heuristic, not confidence intervals.';
  positionPins();
}
function renderContours(){
  if(renderedContourServer===selectedServer.id)return;
  if(!contourCache.has(selectedServer.id))contourCache.set(selectedServer.id,buildPingContours(selectedServer,projection));
  rings.selectAll('*').remove();
  const line=d3.line().defined(p=>p[2]),labelPositions=[];
  // Phones show a narrow part of the map with larger writing, so labels stay in
  // that part and further apart.
  const view=screenView(),phone=view&&view.visible<PHONE_WIDTH,home=homeView();
  const between=phone?[home.invertX(510-view.visible/2),home.invertX(500+view.visible/2-48*view.unit)]:[35,930];
  const gap=phone?46*view.unit/home.k:42;
  for(const contour of contourCache.get(selectedServer.id)){
    const color=pingColor(contour.ms);
    // Exclude the artificial closing edges at the sampled grid's boundary.
    const geometry=contour.lines.map(points=>line(points)||'').join('');
    if(!geometry)continue;
    rings.append('path').attr('d',geometry).attr('class','ring').attr('fill','none').attr('stroke',color).attr('stroke-opacity',.6);
    const candidates=contour.lines.flat().filter(p=>p[2]&&p[0]>between[0]&&p[0]<between[1]&&p[1]>110&&p[1]<650)
      .sort((a,b)=>b[0]-a[0]);
    const p=candidates.find(p=>labelPositions.every(q=>Math.hypot(p[0]-q[0],p[1]-q[1])>gap));
    if(p){labelPositions.push(p);rings.append('text').attr('class','ring-label').attr('x',p[0]+5).attr('y',p[1]-6).attr('fill',color).text(contour.ms+' ms');}
  }
  renderedContourServer=selectedServer.id;
}
function showTooltip(event,c,title){
  const t=document.getElementById('tooltip'),ping=estimatePing(c.coords,selectedServer);
  t.replaceChildren();const name=document.createElement('strong');name.textContent=title;
  const value=document.createElement('div');value.textContent=(ping.observed?'':'~')+ping.ms+' ms to '+selectedServer.name;value.style.color=pingColor(ping.ms);
  const note=document.createElement('span');note.textContent=ping.observed?'Observed '+ping.reference+' reference':(c.capital+', '+estimateNote(selectedRegion).toLowerCase())+', '+ping.low+'–'+ping.high+' ms';t.append(name,value,note);t.hidden=false;
  const panel=document.getElementById('server-ping-map').getBoundingClientRect();
  t.style.left=Math.max(8,Math.min(event.clientX-panel.left+14,panel.width-t.offsetWidth-12))+'px';
  t.style.top=Math.max(8,Math.min(event.clientY-panel.top+14,panel.height-t.offsetHeight-70))+'px';
}
function hideTooltip(){document.getElementById('tooltip').hidden=true;}
drawRegion('eu',PING_GEOGRAPHY);
})();
