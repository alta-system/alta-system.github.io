const assert=require('node:assert/strict');const m=require('../web/monitor-core.js');
assert.equal(m.countryRegion({code:'US',region:'Americas'}),'NorthAmerica');assert.equal(m.countryRegion({code:'BR',region:'Americas'}),'SouthAmerica');
assert.deepEqual(m.coordinate('35.5','-140'),[35.5,-140]);for(const p of [['','0'],['91','0'],['0','181'],['x','0']])assert.throws(()=>m.coordinate(...p));
const f=(id,x,y)=>({id,geometry:{type:'Point',coordinates:[x,y]},properties:{radius_m:1852}}),a=f('old',140,35),b=f('new',141,35),c=f('off',0,0),all=new Map([a,b,c].map(f=>[f.id,f]));
assert.deepEqual(m.additions(null,all,[a,b,c],[30,130,40,150]),[]);assert.deepEqual(m.additions(new Set(['old']),all,[a,b,c],[30,130,40,150]).map(f=>f.id),['new']);assert(m.inBox(f('wrapped',-170,20),[10,180,30,200]));
console.log('monitor: region mapping, valid coordinates, initial suppression, new visible alerts and world wrap passed');

assert.equal(m.countryRegion({code:'IR',region:'Asia'}),'MiddleEast');
assert.deepEqual(m.coordinateText('3530N13945E'),[35.5,139.75]);
assert.deepEqual(m.coordinateText('353000N1394500E'),[35.5,139.75]);
assert.deepEqual(m.coordinateText('3530S0030W'),[-35.5,-.5]);
assert.deepEqual(m.coordinateText('35.5,139.75'),[35.5,139.75]);
for(const s of ['3560N13945E','9100N13945E','3530N18100E','3530N1394560E','hello'])assert.throws(()=>m.coordinateText(s));

const scopeCatalog=[{code:'US',region:'Americas'},{code:'JP',region:'Asia'},{code:'IR',region:'Asia'},{code:'ZZ',region:'Other'}];
const scopeEntries=[{code:'US',region:'Americas'},{code:'JP',region:'Asia'},{code:'IR',region:'Asia'},{code:'ZZ',region:'Other'}];
assert.deepEqual(m.feedScope(scopeEntries,scopeCatalog,'Asia',new Set()).map(x=>x.code),['JP','ZZ']);
assert.deepEqual(m.feedScope(scopeEntries,scopeCatalog,'MiddleEast',new Set()).map(x=>x.code),['IR','ZZ']);
assert.deepEqual(m.feedScope(scopeEntries,scopeCatalog,'custom',new Set(['US'])).map(x=>x.code),['US','ZZ']);
assert.deepEqual(m.feedScope(scopeEntries,scopeCatalog,'all',new Set()).map(x=>x.code),['US','JP','IR','ZZ']);
const merged=m.mergeFeed({features:[{id:'a'},{id:'b',version:1}],unplotted:[{id:'u'}]},{features:[{id:'b',version:2},{id:'c'}],unplotted:[{id:'u',version:2},{id:'v'}]});
assert.deepEqual(merged.features,[{id:'a'},{id:'b',version:2},{id:'c'}]);
assert.deepEqual(merged.unplotted,[{id:'u',version:2},{id:'v'}]);
console.log('monitor: region-first feed scope, cached-feed merge, and duplicate prevention passed');

const eastAsia={type:'Feature',geometry:{type:'Point',coordinates:[120,30]},properties:{radius_m:900000}};
const europeRadius={type:'Feature',geometry:{type:'Point',coordinates:[10,45]},properties:{radius_m:5000000}};
assert.equal(m.centerInBox(eastAsia,[ -12,25,82,180 ]),true);
assert.equal(m.centerInBox(europeRadius,[ -12,25,82,180 ]),false,'a European alert radius must not leak into the Asia region');
assert.equal(m.centerInBox({geometry:null,properties:{additionalCircles:[{center:[140,35]}]}},[-12,25,82,180]),true);

const mixed={type:'Feature',id:'IN:mixed',geometry:{type:'MultiPoint',coordinates:[[-122.3103,47.4479],[72.82888888888888,18.91361111111111],[24.9633,60.3184]]},properties:{country:'IN'}};
const clipped=m.clipFeatureToBox(mixed,m.regions.Asia.box);
assert.deepEqual(clipped.geometry.coordinates,[[72.82888888888888,18.91361111111111]],'only the Asian coordinate is retained from a mixed-country multipoint');
assert.equal(m.clipFeatureToBox({type:'Feature',geometry:{type:'Point',coordinates:[-122.31,47.44]},properties:{country:'IN'}},m.regions.Asia.box),null,'a US point in an Asia feed is excluded');
const oceania=m.clipFeatureToBox({type:'Feature',geometry:{type:'Point',coordinates:[-170,-20]},properties:{}},m.regions.Oceania.box);
assert.deepEqual(oceania.geometry.coordinates,[190,-20],'Oceania dateline coordinates are unwrapped into the regional map copy');
assert.equal(m.centerInBox({geometry:null,properties:{referencePoints:[[-122.31,47.44],[139.7,35.6]]}},m.regions.Asia.box),true,'unplotted reference locations are tested against the selected region');
const crossBorder={type:'Feature',geometry:{type:'Polygon',coordinates:[[[20,10],[30,10],[30,20],[20,20],[20,10]]]},properties:{}};
const clippedPolygon=m.clipFeatureToBox(crossBorder,m.regions.Asia.box);
assert.equal(clippedPolygon.geometry.type,'Polygon');
const clippedRing=clippedPolygon.geometry.coordinates[0];
assert(clippedRing.every(p=>p[0]>=25-1e-8&&p[0]<=180+1e-8&&p[1]>=-12&&p[1]<=82),'polygon edges are cut to the selected region bounds');
assert.equal(Math.min(...clippedRing.map(p=>p[0])),25,'cross-border polygon is clipped at the western Asia boundary');
const mixedPolygons={type:'Feature',geometry:{type:'MultiPolygon',coordinates:[
 [[[ -120,30],[-110,30],[-110,40],[-120,40],[-120,30]]],
 [[[130,30],[140,30],[140,40],[130,40],[130,30]]]
]},properties:{}};
const oneRegion=m.clipFeatureToBox(mixedPolygons,m.regions.Asia.box);
assert.equal(oneRegion.geometry.type,'Polygon','out-of-region polygon components are removed from a mixed multipolygon');

