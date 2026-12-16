const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),V=require('../web/view-tools.js');
for(const [text,expected]of [['MILITARY EXERCISE WITHIN AREA','exercise'],['ROCKET LAUNCHING','missile'],['LIVE FIRING','firing'],['BIRDTAM BIRD ACTIVITY','birds'],['MILITARY AIRPORT RWY CLOSED DUE WIP','airport'],['RWY LIGHTING U/S','airport'],['UAS ACTIVITY','general'],['MILITARY UAV ACTIVITY','candidate'],['MILITARY OPERATIONS','candidate'],['TERRORISM WARNING','security'],['GNSS INTERFERENCE','security'],['RESTRICTED AREA ACTIVATED','general']])assert.equal(V.category({text}),expected,text);
assert.equal(V.emphasized({text:'MILITARY AIRPORT RWY CLOSED'}),false);
assert.equal(V.emphasized({text:'MISSILE FIRING'}),true);
assert.equal(V.category({text:'SPECIAL RESTRICTED AREA. FLIGHTS FOR MILITARY, CUSTOMS AND POLICE SERVICES'}),'general');
assert.equal(V.category({text:'RESTRICTED AREA ACTIVATED',criticalReasons:['restricted-area-candidate']}),'general');
assert.equal(V.category({text:'A MILITARY NOTICE',criticalReasons:['military-word-candidate']}),'candidate');
assert.equal(V.category({text:'ROCKET LAUNCHING',militaryAssessment:'confirmed'}),'missile');
const raw='ORIGINAL\r\n  3500N14000E';assert.equal(V.original({originalText:raw,text:'different'}).text,raw);assert.match(V.original({text:'fallback'}).label,/原文フィールドなし/);
const state={version:1,center:[35,140],zoom:7,url:'/?region=range&box=1',query:'?region=range',controls:{'include-future':false},rangeCollapsed:true};assert.deepEqual(V.readState({getItem:()=>JSON.stringify(state)}),state);assert.equal(V.readState({getItem:()=>'{broken'}),null);assert.equal(V.readState({getItem:()=>JSON.stringify({...state,version:6})}).version,6);assert.equal(V.readState({getItem:()=>JSON.stringify({...state,version:7})}).version,7);assert.equal(V.readState({getItem:()=>JSON.stringify({...state,version:8})}).version,8);
assert.deepEqual(V.migratedControls({...state,version:3,controls:{other:true,birds:true,airport:true,weather:true,'layer-active':true,'layer-official':true,'data-category':'x'}}),{});
assert.deepEqual(V.migratedControls({...state,version:6,controls:{other:true,'layer-notam':false,'period-future':false,search:'stale'}}),{});
assert.deepEqual(V.migratedControls({...state,version:6,controls:{other:false,'layer-notam':true,'period-future':true}}),{});
assert.deepEqual(V.migratedControls({...state,version:7,controls:{other:false,'layer-notam':true,'period-future':true}}),{});assert.deepEqual(V.migratedControls({...state,version:8,controls:{other:false,'layer-notam':true,'period-future':true}}),{});
assert.deepEqual(V.migratedControls({...state,version:9,controls:{other:false,'layer-notam':true,'period-future':true}}),{});
assert.deepEqual(V.migratedControls({...state,version:10,controls:{candidate:false,general:true,'layer-notam':true}}),{candidate:false,general:true,'layer-notam':true});
assert.equal(V.readState({getItem:()=>JSON.stringify({...state,version:9})}).version,9);
assert.equal(V.readState({getItem:()=>JSON.stringify({...state,version:10})}).version,10);
assert.deepEqual(V.migratedControls(null),{});
assert.equal(V.validGeometry({type:'Point',coordinates:[140,35]}),true);
assert.equal(V.validGeometry({type:'MultiPolygon',coordinates:[[[[140,35],[141,35],[141,36],[140,35]]]]}),true);
assert.equal(V.validGeometry({type:'Point',coordinates:[140,95]}),false);
assert.equal(V.validGeometry({type:'Point',coordinates:[NaN,35]}),false);
assert.equal(V.validGeometry(null),false);
const U=require('../web/monitor-ui.js'),now=Date.parse('2026-12-08T12:00:00Z'),ongoing={validFrom:'2026-12-08T11:00:00Z',validTo:'2026-12-08T13:00:00Z'};
assert.equal(V.activeVisible(ongoing,now,false,U.activity),false);
assert.equal(V.activeVisible(ongoing,now,true,U.activity),true);
assert.equal(V.activeVisible({...ongoing,validFrom:'2026-12-08T13:00:00Z'},now,false,U.activity),true);
assert.equal(V.activeVisible({officialUpdate:true,...ongoing},now,false,U.activity),true);
const links=[{},{}];const context={sessionStorage:{getItem:()=>JSON.stringify(state)},location:{href:'https://alta-system.github.io/help.html',origin:'https://alta-system.github.io'},document:{querySelectorAll:()=>links},URL};vm.runInNewContext(fs.readFileSync('web/help-return.js','utf8'),context);assert.equal(links[0].href,'https://alta-system.github.io/?region=range&box=1');state.url='https://example.com';links[0].href='safe';vm.runInNewContext(fs.readFileSync('web/help-return.js','utf8'),context);assert.equal(links[0].href,'safe');
console.log('Activity categories, raw text preservation, session view and safe help return passed');
const app=fs.readFileSync('web/app.js','utf8');
const renderStart=app.indexOf('function renderNow('),renderEnd=app.indexOf('\nasync function json',renderStart),renderBody=app.slice(renderStart,renderEnd);
const anchorDeclaration=renderBody.indexOf('const drawable=new Set(visible.filter(f=>AltaView.validGeometry(f.geometry)))'),drawCall=renderBody.indexOf('try{l=draw(f,anchor);}',anchorDeclaration);
assert(anchorDeclaration>=0&&drawCall>anchorDeclaration,'renderNow must validate geometry and isolate each alert drawing failure');
assert.match(renderBody,/drawFailures\+\+;console\.error/,'a failed marker must not abort the alert list render');
const start=app.indexOf('let previewId=null;'),end=app.indexOf('function draw(f,anchor)',start);
const features=[{id:'a',properties:{text:'MISSILE FIRING',layer:'NOTAM'}},{id:'b',properties:{text:'RESTRICTED AREA',layer:'NAVWARN'}}];const painted=new Map(features.map(f=>[f.id,{setStyle(s){this.style=s},bringToFront(){this.front=true}}]));
const cx={AltaView:V,AltaUI:require('../web/monitor-ui.js'),clock:()=>Date.now(),map:null,selectedAlerts:new Set(),activeId:null,baseColor:f=>f.properties.layer==='NAVWARN'?'orange':'red',visible:features,layers:painted};vm.createContext(cx);vm.runInContext(app.slice(start,end),cx);cx.previewFeature(features[0]);assert.equal(painted.get('a').style.color,'#f5f2e8');cx.previewFeature(features[1]);assert.equal(painted.get('a').style.color,'red');assert.equal(painted.get('a').style.weight,2);cx.clearPreview();assert.equal(painted.get('b').style.color,'orange');assert.equal(painted.get('b').style.weight,2);
console.log('Hover candidate highlight and restored hazard emphasis passed');

cx.activeId='b';cx.clearPreview();assert.equal(cx.alertStyle(features[1]).color,'#f5f2e8');assert.match(app,/b.onclick=\(\)=>focusFeature\(f\)/);

cx.activeId=null;assert.equal(cx.alertStyle({id:'sea',properties:{text:'MISSILE FIRING',layer:'NAVWARN'}}).color,'orange');assert.equal(cx.alertStyle(features[0]).weight,cx.alertStyle(features[1]).weight);

cx.clock=()=>Date.parse('2026-10-20T03:00:00Z');const live={id:'live',properties:{validFrom:'2026-10-20T02:00:00Z',validTo:'2026-10-20T04:00:00Z'}};
assert.equal(cx.alertStyle(live).fill,false);assert.equal(cx.alertStyle(live).fillOpacity,0);assert.equal(cx.alertStyle(live).dashArray,null);assert.equal(cx.alertStyle({...live,properties:{...live.properties,validFrom:'2026-10-20T03:30:00Z'}}).fill,false);assert.equal(cx.alertStyle({...live,properties:{...live.properties,accuracy:'text-trace'}}).fill,false);

assert.equal(V.category({text:'RWY LOW VISIBILITY DUE FOG'}),'weather');assert.equal(V.category({text:'MILITARY EXERCISE SUBJECT TO WEATHER'}),'exercise');

for(const properties of [{...live.properties,validFrom:"2026-10-20T03:30:00Z"},{},{...live.properties,schedule:"DLY 0400-0500"}]){const style=cx.alertStyle({id:"inactive",properties});assert.equal(style.fill,false);assert.equal(style.fillOpacity,0);assert.equal(style.dashArray,"6 5");}
assert.equal(cx.alertStyle({...live,properties:{...live.properties,accuracy:"qline-envelope"}}).dashArray,null);
