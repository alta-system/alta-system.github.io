/* ALTA SYSTEM: multi-country selection, independent region browsing, local PDF export. */
'use strict';
(async()=>{await window.altaAccessReady;
const $=s=>document.querySelector(s);
const busy=AltaBusy.mount(document);
const params=new URLSearchParams(location.search),demoMode=false,dataRoot='production/';
let savedView=null;try{savedView=AltaView.readState(sessionStorage);}catch{}
const viewKey=p=>['region','countries','box'].map(k=>p.get(k)||'').join('|');
// Saved v6 views can contain a stale region, search, or filter combination that
// leaves the map empty. Start once from the reviewed defaults after this migration.
if(savedView&&savedView.version<8){
 savedView=null;
 for(const key of ['region','countries','country','box'])params.delete(key);
 const query=params.toString();
 history.replaceState(null,'',location.pathname+(query?'?'+query:'')+location.hash);
}
if(savedView&&params.has('region')&&viewKey(params)!==viewKey(new URLSearchParams(savedView.query||'')))savedView=null;
if(savedView&&!params.has('region'))for(const [k,v]of new URLSearchParams(savedView.query||''))if(['region','countries','box'].includes(k))params.set(k,v);
const legacyDisplayState=Boolean(savedView&&savedView.version<10);
const rememberedControls=AltaView.migratedControls(savedView);
const filterSelector='[data-kind],[data-category],[data-altitude],[data-period],#layer-notam,#layer-marine,#layer-official,#layer-active,#alt-labels';
for(const el of document.querySelectorAll(filterSelector)){const key=el.id||el.dataset.kind||el.dataset.category||(el.dataset.period?'period-'+el.dataset.period:'altitude-'+el.dataset.altitude);if(typeof rememberedControls[key]==='boolean')el.checked=rememberedControls[key];}
if(savedView&&!legacyDisplayState)$('#search').value=typeof savedView.search==='string'?savedView.search:'';
else $('#search').value='';

const regions={...Object.fromEntries(Object.entries(AltaMonitor.regions).map(([k,v])=>[k,v.name])),Antarctic:'南極',Other:'国未特定 / 国際海域'};
let marineFeed=null,archiveAt=null,archiveManifest=null,pdfMode=false,activeId=null;const unread=new Map();let restoredNotifications=false;let notificationState=null;const notificationKey='alta-notifications-v1';try{notificationState=JSON.parse(localStorage.getItem(notificationKey)||'null');}catch{}
let region=params.get('region')||(params.has('countries')?'custom':'Asia'),index=null,catalog=[],feeds=new Map(),visible=[],layers=new Map(),loading=false,failures=[];
let selectedCountries=new Set((params.get('countries')??params.get('country')??(demoMode?'JP,KR,US,GB,AU':'')).toUpperCase().split(',').filter(c=>/^[A-Z]{2}$/.test(c)));
const selectedAlerts=new Set();
let rangeBox=null,rangeStart=null,rangeDrawing=false,rangeLayer=null,rangeCollapsed=Boolean(savedView?.rangeCollapsed);
try{const b=JSON.parse(params.get('box')||'null');if(Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[0]>=-90&&b[2]<=90&&b[0]<b[2]&&b[1]<b[3]&&b[3]-b[1]<=360)rangeBox=b;}catch{}
// A stale saved custom/range view with no actual selection or box must never
// open into an empty map after the filter migration.
if(region==='custom'&&!selectedCountries.size||region==='range'&&!rangeBox)region='Asia';
let shapeURL=null,shapeBusy=false;
let reportURL=null,pdfBusy=false,initialCountries=!params.has('countries')&&!params.has('country')&&!demoMode;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const time=v=>v?new Date(v).toLocaleString('ja-JP',{timeZone:'UTC'})+' UTC':'未取得';
const displayAltitude=(p,includeOriginal=false)=>AltaView.altitudeText(p,'ft',includeOriginal);
const timeState=p=>({active:'実施時間内',future:'開始前',expired:'終了済み',scheduled:'実施時間外',unknown:'実施日時は原文を確認'})[AltaUI.activity(p,clock())];
const accuracy={'provider-boundary':'提供元の境界','provider-circle':'提供元の円','qline-envelope':'Q行の概略円（正確な境界ではありません）','text-boundary':'本文の直線境界から抽出','text-arc-boundary':'原文指定の円弧を中心・半径から分割近似','text-circle':'本文の中心・半径から抽出','text-trace':'原文の座標を記載順に結線・塗りつぶしなし','reference-point':'参照点のみ・危険区域の境界や半径は不明'};
const clock=()=>archiveAt?Date.parse(archiveAt):Date.now();
const expired=p=>p.validTo&&p.validTo!=='PERM'&&Date.parse(p.validTo)<=clock();
const issuedAt=p=>{const n=Date.parse(p.issuedISO||p.issued||p.issueDate||'');return Number.isFinite(n)?n:null;};
const recent=p=>{const t=issuedAt(p);return t!==null&&t<=clock()&&clock()-t<=10800000;};
const uncertain=p=>!p.validFrom||(!p.validTo&&p.validTo!=='PERM')||/unparsed|unknown|invalid/.test(p.timeStatus||'')||Boolean(p.schedule&&!/^H24$/i.test(p.schedule.trim()));
const baseColor=f=>f.properties.layer==='NAVWARN'?'#ffad42':f.properties.layer==='OFFICIAL'?'#7397ff':'#fb5267';
function viewFeature(f){if(region==='all')return f;if(region==='range')return AltaSpatial.intersects(f,rangeBox)?f:null;if(region==='custom')return selectedCountries.has(f.properties.country)?f:null;const c=catalog.find(c=>c.code===f.properties.country);if(c&&c.code!=='ZZ'&&AltaMonitor.countryRegion(c)!==region)return null;return AltaMonitor.clipFeatureToBox(f,AltaMonitor.regions[region].box);}
function viewMatch(f){return Boolean(viewFeature(f));}
const countryName=c=>catalog.find(x=>x.code===c)?.name||c;
const map=typeof L!=='undefined'?L.map('map',{worldCopyJump:false,zoomControl:false,preferCanvas:true,zoomSnap:0.25,zoomDelta:0.25}).setView([28,125],3):null;
let group=null;
if(map&&savedView&&!AltaMonitor.regions[region])map.setView(savedView.center,savedView.zoom,{animate:false});
if(map){L.control.zoom({position:'bottomright'}).addTo(map);L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);group=L.featureGroup().addTo(map);}
function fitRegionView(key=region,animate=false){if(!map)return false;const target=AltaMonitor.regions[key];if(!target)return false;const [south,west,north,east]=target.box;map.fitBounds([[south,west],[north,east]],{padding:[48,48],maxZoom:4,animate:false});return true;}
if(AltaMonitor.regions[region])fitRegionView(region,false);

function cursorCoordinateText(ll){
 const lat=`${Math.abs(ll.lat).toFixed(5)}°${ll.lat<0?'S':'N'}`;
 const lon=`${Math.abs(ll.lng).toFixed(5)}°${ll.lng<0?'W':'E'}`;
 return `緯度 ${lat} / 経度 ${lon}`;
}
if(map){
 const output=$('#cursor-coordinates');
 map.on('mousemove',event=>{output.textContent=cursorCoordinateText(event.latlng);});
 map.on('mouseout',()=>{output.textContent='カーソル位置 —';});
}
function syncURL(){const p=new URLSearchParams(location.search);p.delete('country');p.set('countries',[...selectedCountries].sort().join(','));p.set('region',region);if(rangeBox)p.set('box',JSON.stringify(rangeBox));else p.delete('box');history.replaceState(null,'',location.pathname+'?'+p.toString());}
function saveView(){if(!map||!index)return;const c=map.getCenter();const controls={};for(const el of document.querySelectorAll(filterSelector))controls[el.id||el.dataset.kind||el.dataset.category||(el.dataset.period?'period-'+el.dataset.period:'altitude-'+el.dataset.altitude)]=el.checked;try{sessionStorage.setItem('alta-view-v1',JSON.stringify({version:10,url:location.pathname+location.search,query:location.search,center:[c.lat,c.lng],zoom:map.getZoom(),controls,search:$('#search').value,rangeCollapsed,archiveFile:archiveAt?$('#archive-time').value:null,archiveDate:archiveAt?$('#archive-date').value:null,pdf:[...selectedAlerts]}));}catch{}}
window.addEventListener('pagehide',saveView);if(map)map.on('moveend',saveView);$('#help-link').addEventListener('click',saveView);
function allFeatures(){const m=new Map();for(const data of feeds.values()){
 for(const f of data.features||[])if(!expired(f.properties))m.set(f.id,f);
 for(const p of data.unplotted||[])if(!expired(p)){const id=p.featureId||p.country+':'+p.id;m.set(id,{type:'Feature',id,geometry:null,properties:p});}
}return m;}
function reportSelection(){const all=allFeatures();return [...selectedAlerts].map(id=>all.get(id)).filter(Boolean);}
function pruneSelection(){const all=allFeatures();for(const id of selectedAlerts)if(!all.has(id))selectedAlerts.delete(id);}
function updateReportUI(){const all=allFeatures(),selected=reportSelection();$('#pdf-button').disabled=pdfBusy||!selected.length;$('#shape-button').disabled=shapeBusy||!selected.length;$('#pdf-count').textContent=`選択 ${selected.length}件（表示条件に隠れた選択も含む）`;document.querySelectorAll('[data-alert-id]').forEach(n=>n.checked=selectedAlerts.has(n.dataset.alertId));for(const [id,l] of layers){const f=all.get(id);if(f)l.setStyle(alertStyle(f));}updateHalo();}
function toggleAlert(id,checked){checked?selectedAlerts.add(id):selectedAlerts.delete(id);updateReportUI();}
function alertCheck(f){const label=node('label',null,'report-check');label.hidden=!pdfMode;const c=node('input');c.type='checkbox';c.dataset.alertId=f.id;c.checked=selectedAlerts.has(f.id);c.setAttribute('aria-label',f.properties.name+'を出力対象に選択');c.onchange=()=>toggleAlert(f.id,c.checked);label.append(c,node('span','出力に選択'));return label;}
function details(f){const p=f.properties,el=node('article',null,'popup');el.append(node('small',p.officialUpdate?`${p.authority||p.source||'公式発表'} / 発信元 ${countryName(p.issuerCountry)} / 対象 ${p.targetCountry||'原文参照'}`:p.type+' / '+countryName(p.country)),node('h3',p.name),node('p','実施国：'+(AltaUI.operators(p).join('・')||'原文に明記なし'),'operator-line'),node('small',p.officialUpdate?'発信元の国と対象国を区別して表示しています':'発行・参照地点の国：'+countryName(p.country)),alertCheck(f));const dl=node('dl');for(const [k,v] of [['識別子',p.id],['Qコード',p.qcode||'未提供'],['区域情報',accuracy[p.accuracy]||'未描画'],['座標化した航空コード',(p.airportReferences||[]).map(x=>x.code+'（'+x.kind+'）').join(' / ')||'—'],['国・地域の判定根拠',p.officialUpdate?'発信元 '+countryName(p.issuerCountry)+'。対象 '+(p.targetCountry||'原文を確認'):p.countryBasis||'情報なし'],['所在地コード',p.icaoLocation||p.location||'未提供'],['形状の注意',[p.geometryWarning,p.geometryNote,p.textGeometryWarning].filter(Boolean).join(' / ')||'—'],['時刻の注意',p.timeWarning||'—'],['高度',displayAltitude(p,true)],['高度の根拠',AltaView.altitudeBasis(p)],['表示対象とした理由',AltaView.reasonText(p)],['警報の種類',p.officialUpdate?'政府・軍事機関の公式発表・注意喚起':p.layer==='NAVWARN'?'海域の航行警報（NAVWARN）':'空域の航空警報（NOTAM）'],['発表時刻',p.issuedISO?time(p.issuedISO):(p.issued||p.issueDate||'未提供（取得時刻とは異なります）')],['取得時刻',time(p.fetchedAt)],['開始日時',AltaView.startKnown(p)?time(p.validFrom):'不明（原文を確認）'],['終了日時',p.validTo==='PERM'?'恒久（PERM）':Number.isFinite(Date.parse(p.validTo||''))?time(p.validTo):'不明（原文を確認）'],['実施時間・日程',p.schedule||timeState(p)],['出典',p.source]])dl.append(node('dt',k),node('dd',v));el.append(dl);const raw=node('details');raw.append(node('summary','本文・運用時間を確認'),node('p',p.text||''));el.append(raw);if(p.sourceURL){try{const u=new URL(p.sourceURL);if(u.protocol==='https:'&&['msi.nga.mil','www1.kaiho.mlit.go.jp','hydrography.paknavy.gov.pk','www.msa.gov.cn','hydrobharat.gov.in','www.hydrobharat.gov.in','www.mod.go.jp','www.gov.uk','www.smartraveller.gov.au','www.maritime.dot.gov','travel.state.gov','eng.mod.gov.cn','pib.gov.in','www.pib.gov.in'].includes(u.hostname)){const a=node('a','発行元の公式ページを開く ↗');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';a.className='source-link';el.append(a);}}catch{}}return el;}
function positions(g){if(g.type==='Point')return [g.coordinates];if(g.type==='MultiPoint')return g.coordinates;return g.type==='Polygon'?g.coordinates.flat():g.coordinates.flat(2);}
// The largest empty longitude gap places JP + US around the Pacific, avoiding an unnecessary world-wide view.
function longitudeAnchor(fs){const xs=fs.flatMap(f=>positions(f.geometry).map(p=>(p[0]+360)%360)).sort((a,b)=>a-b);if(!xs.length)return 0;let gap=-1,start=xs[0];for(let i=0;i<xs.length;i++){const next=i+1<xs.length?xs[i+1]:xs[0]+360;if(next-xs[i]>gap){gap=next-xs[i];start=next%360;}}return start;}
function longitudeCenter(fs){const start=longitudeAnchor(fs),xs=fs.flatMap(f=>positions(f.geometry).map(p=>{let x=(p[0]+360)%360;return x<start?x+360:x;}));return xs.length?(Math.min(...xs)+Math.max(...xs))/2:0;}
function shiftedGeometry(g,anchor){const pts=positions(g),center=pts.reduce((s,p)=>s+p[0],0)/pts.length;const offset=360*Math.round((anchor-center)/360);const shift=p=>[p[0]+offset,p[1]];return {type:g.type,coordinates:g.type==='Point'?shift(g.coordinates):g.type==='MultiPoint'?g.coordinates.map(shift):g.type==='Polygon'?g.coordinates.map(r=>r.map(shift)):g.coordinates.map(poly=>poly.map(r=>r.map(shift)))};}
// Resize the canvas after toolbar/sidebar/viewport changes without moving the camera.
if(map){
  let resizeFrame;
  const resizeMap=()=>{cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(()=>map.invalidateSize({pan:false,debounceMoveend:true}));};
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(resizeMap).observe($('#map'));
  window.addEventListener('resize',resizeMap);
  const closeHover=hideHover;
  map.on('zoomstart movestart',closeHover);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)closeHover();});
}
$('#sidebar-toggle').onclick=()=>{const open=document.body.classList.toggle('sidebar-open');$('#sidebar-toggle').setAttribute('aria-expanded',String(open));};
$('#sidebar-close').onclick=()=>{document.body.classList.remove('sidebar-open');$('#sidebar-toggle').setAttribute('aria-expanded','false');};
document.addEventListener('keydown',e=>{if(e.key==='Escape'){$('#sidebar-close').click();$('#picker-close').click();}});
function hideHover(){const tip=$('#hover-detail');if(tip){tip.hidden=true;tip.replaceChildren();}}
function showHover(f,event){
 const e=event.originalEvent;
 if(!e||e.pointerType==='touch')return;
 const box=$('#map').getBoundingClientRect(),tip=$('#hover-detail'),p=f.properties;
 tip.replaceChildren(node('strong',p.name));
 if($('#alt-labels').checked)tip.append(node('div',displayAltitude(p)));
 tip.hidden=false;
 tip.style.left=Math.max(8,Math.min(e.clientX-box.left+14,box.width-tip.offsetWidth-8))+'px';
 tip.style.top=Math.max(8,Math.min(e.clientY-box.top+14,box.height-tip.offsetHeight-8))+'px';
}
$('#map').addEventListener('pointerleave',hideHover);
window.addEventListener('blur',hideHover);
let previewId=null;
function alertStyle(f){const p=f.properties,preview=previewId===f.id,selected=selectedAlerts.has(f.id),focus=activeId===f.id,accent=preview||focus||selected?'#f5f2e8':baseColor(f),active=AltaUI.activity(p,clock())==='active',point=f.geometry?.type==='Point',area=point&&Number.isFinite(p.radius_m)&&p.radius_m>0;return {color:accent,weight:preview||selected||focus?3:2,fillColor:accent,fill:point,fillOpacity:point?(area ? .08 : .9):0,dashArray:active?null:'6 5'};}
let highlightUnderlay=null;
function clearHalo(){if(highlightUnderlay&&map)map.removeLayer(highlightUnderlay);highlightUnderlay=null;}
function updateHalo(){clearHalo();if(!map)return;const id=previewId||activeId,f=visible.find(f=>f.id===id);if(!f||!layers.has(id))return;const anchor=map.getCenter().lng,g=shiftedGeometry(f.geometry,anchor),style={color:'#07111c',weight:7,fill:false,dashArray:alertStyle(f).dashArray,interactive:false};let h;if(g.type==='Point'){const [lon,lat]=g.coordinates;const outline=f.properties.radius_m?L.circle([lat,lon],{...style,radius:f.properties.radius_m}):null;const center=L.circleMarker([lat,lon],{...style,radius:9,fill:true,fillOpacity:.95,weight:3});h=outline?L.featureGroup([outline,center]):center;}else h=L.geoJSON({...f,geometry:g},{style,interactive:false,pointToLayer:(_,ll)=>L.circleMarker(ll,{...style,radius:f.properties.accuracy==='text-trace'?0:6})});const extra=(f.properties.referenceLines||[]).map(line=>L.polyline(shiftedGeometry({type:'MultiPoint',coordinates:line},anchor).coordinates.map(([x,y])=>[y,x]),style));for(const c of f.properties.additionalCircles||[])extra.push(L.circle([c.center[1],c.center[0]],{...style,radius:c.radius_m}));highlightUnderlay=L.featureGroup([h,...extra]).addTo(map);highlightUnderlay.bringToFront?.();layers.get(id).bringToFront?.();}

function clearPreview(){const id=previewId;previewId=null;const f=visible.find(f=>f.id===id);if(f)layers.get(id)?.setStyle(alertStyle(f));updateHalo();}
function previewFeature(f){clearPreview();previewId=f.id;const l=layers.get(f.id);if(l){l.setStyle(alertStyle(f));l.bringToFront?.();}updateHalo();}
function draw(f,anchor){const p=f.properties,g=shiftedGeometry(f.geometry,anchor),selected=selectedAlerts.has(f.id);const style=alertStyle(f);let l;if(g.type==='Point'){const [lon,lat]=g.coordinates;if(Number.isFinite(p.radius_m)&&p.radius_m>0){const area=L.circle([lat,lon],{...style,radius:p.radius_m,fill:true,fillOpacity:.06});const center=L.circleMarker([lat,lon],{...style,radius:6,fill:true,fillOpacity:.95,weight:2});l=L.featureGroup([area,center]);}else l=L.circleMarker([lat,lon],{...style,radius:6,fill:true,fillOpacity:.95,weight:2});}else l=L.geoJSON({...f,geometry:g},{style,pointToLayer:(_,latlng)=>L.circleMarker(latlng,{...style,radius:p.accuracy==='text-trace'?0:6,stroke:p.accuracy!=='text-trace',fill:p.accuracy!=='text-trace',fillOpacity:.5,dashArray:'2 3'})});if(p.referenceLines?.length){const traces=p.referenceLines.map(line=>L.polyline(shiftedGeometry({type:'MultiPoint',coordinates:line},anchor).coordinates.map(([lon,lat])=>[lat,lon]),{...style,fill:false}));l=L.featureGroup([l,...traces]);}if(p.additionalCircles?.length)l=L.featureGroup([l,...p.additionalCircles.map(c=>L.circle([c.center[1],c.center[0]],{...style,radius:c.radius_m}))]);l.on('mouseover',e=>{previewFeature(f);showHover(f,e);});l.on('mousemove',e=>showHover(f,e));l.on('mouseout',()=>{clearPreview();hideHover();});l.on('remove',hideHover);l.on('click',e=>{if(e.originalEvent)L.DomEvent.stopPropagation(e.originalEvent);if(rangeDrawing)return;selectAt(e.latlng,f);});group.addLayer(l);layers.set(f.id,l);return l;}

let lockedMapHandlers=null;
function lockRangeMap(on){
 if(!map)return;
 if(on&&!lockedMapHandlers){map.stop();lockedMapHandlers=['dragging','touchZoom','doubleClickZoom','scrollWheelZoom','boxZoom','keyboard'].filter(k=>map[k]?.enabled());for(const k of lockedMapHandlers)map[k].disable();hideHover();$('#detail-panel').hidden=true;$('#overlap-panel').hidden=true;}
 else if(!on&&lockedMapHandlers){for(const k of lockedMapHandlers)map[k].enable();lockedMapHandlers=null;}
 $('.map-shell').classList.toggle('drawing-range',on);
}
function updateRangeUI(){
 $('#range-tools').hidden=region!=='range'||(rangeCollapsed&&!rangeDrawing);$('#range-reopen').hidden=region!=='range'||!rangeCollapsed||rangeDrawing;
 const drawing=region==='range'&&rangeDrawing;lockRangeMap(drawing);$('#range-drag-surface').hidden=!drawing;if(!drawing)rangeDrag.reset();
 $('#range-draw').textContent=drawing?'範囲指定を中止':'範囲指定を開始';
 $('#range-status').textContent=rangeDrawing?'地図をドラッグして、離すと範囲が確定します（Escで中止）':rangeBox?`北緯 ${rangeBox[0].toFixed(2)}〜${rangeBox[2].toFixed(2)} / 経度 ${rangeBox[1].toFixed(2)}〜${rangeBox[3].toFixed(2)}`:'範囲を指定してください';
 $('#range-draw').setAttribute('aria-pressed',String(rangeDrawing));
 if(rangeLayer)map?.removeLayer(rangeLayer);rangeLayer=null;
 if(region==='range'&&rangeBox&&map)rangeLayer=L.rectangle([[rangeBox[0],rangeBox[1]],[rangeBox[2],rangeBox[3]]],{color:'#5eead4',weight:2,dashArray:'8 6',fill:false,interactive:false}).addTo(map);
}
function useCurrentRange(){if(!map)return;const b=map.getBounds(),w=b.getWest(),e=Math.min(b.getEast(),w+360);rangeBox=[Math.max(-90,b.getSouth()),w,Math.min(90,b.getNorth()),e];rangeDrawing=false;rangeStart=null;syncURL();}
function openFeature(f){clearPreview();$('#overlap-panel').hidden=true;showDetail(f);if(pdfMode)toggleAlert(f.id,!selectedAlerts.has(f.id));}
function selectAt(ll,fallback){
 if(!ll){openFeature(fallback);return;}
 hideHover();const anchor=map.getCenter().lng,p=map.latLngToContainerPoint(ll),project=xy=>{const q=map.latLngToContainerPoint([xy[1],xy[0]]);return [q.x,q.y];};
 const hits=visible.filter(f=>AltaSpatial.hit(f,[p.x,p.y],project,anchor));
 if(fallback&&!hits.some(f=>f.id===fallback.id))hits.push(fallback);
 if(hits.length===1){openFeature(hits[0]);return;}if(!hits.length)return;
 $('#detail-panel').hidden=true;activeId=null;clearPreview();updateReportUI();
 $('#overlap-title').textContent=`この場所の警報 ${hits.length}件`;
 $('#overlap-list').replaceChildren(...hits.map(f=>{const b=node('button',`${f.properties.layer||'NOTAM'} / ${f.properties.id} / ${f.properties.name}`);b.onmouseenter=b.onfocus=()=>previewFeature(f);b.onmouseleave=b.onblur=clearPreview;b.onclick=()=>openFeature(f);return b;}));
 $('#overlap-panel').hidden=false;requestAnimationFrame(()=>moveBesidePanel(ll,$('#overlap-panel')));
}
$('#overlap-close').onclick=()=>{clearPreview();$('#overlap-panel').hidden=true;};
$('#range-current').onclick=()=>{useCurrentRange();rangeCollapsed=true;render();};
$('#range-reopen').onclick=()=>{rangeCollapsed=false;updateRangeUI();};
$('#range-draw').onclick=()=>{rangeDrawing=!rangeDrawing;rangeStart=null;updateRangeUI();};
const rangeDrag=AltaRangeDrag.attach($('#range-drag-surface'),$('#range-drag-preview'),(a,b)=>{
 if(!map||region!=='range'||!rangeDrawing)return;
 const p=map.containerPointToLatLng(a),q=map.containerPointToLatLng(b);
 const w=Math.min(p.lng,q.lng),e=Math.max(p.lng,q.lng);
 if(e-w>360){$('#range-status').textContent='世界一周（360度）以内の幅で指定してください';return;}
 rangeBox=[Math.max(-90,Math.min(p.lat,q.lat)),w,Math.min(90,Math.max(p.lat,q.lat)),e];
 rangeDrawing=false;rangeStart=null;rangeCollapsed=true;syncURL();render();
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&rangeDrawing){rangeDrawing=false;rangeStart=null;updateRangeUI();}});
function cancelRangeDrag(){if(rangeDrawing){rangeDrawing=false;rangeStart=null;updateRangeUI();}else rangeDrag.reset();}
window.addEventListener('blur',cancelRangeDrag);
if(map)map.on('resize',cancelRangeDrag);

function fitVisible(){if(!map)return;if(AltaMonitor.regions[region]){fitRegionView(region,false);return;}map.setMinZoom(0);if(group.getLayers().length){map.fitBounds(group.getBounds(),{padding:[50,50],maxZoom:8,animate:false});}else{const chosen=catalog.filter(c=>selectedCountries.has(c.code));if(chosen.length===1)map.setView(chosen[0].center,4,{animate:false});else if(chosen.length){const a=longitudeAnchor(chosen.map(c=>({geometry:{type:'Point',coordinates:[c.center[1],c.center[0]]}})));map.fitBounds(chosen.map(c=>{let lon=(c.center[1]+360)%360;if(lon<a)lon+=360;return [c.center[0],lon]}),{padding:[50,50],maxZoom:5,animate:false});}else map.setView([25,20],2);}}
function jumpCountry(code){if(!map)return;const ls=visible.filter(f=>f.properties.country===code).map(f=>layers.get(f.id)).filter(Boolean);if(ls.length)map.fitBounds(L.featureGroup(ls).getBounds(),{padding:[45,45],maxZoom:8,animate:false});else{const c=catalog.find(c=>c.code===code);if(c)map.setView(c.center,4,{animate:false});}}
function countryStatus(code){const c=index?.countries.find(c=>c.code===code);if(!c)return demoMode?'デモなし':'今回の取得範囲にデータなし';const m=feeds.get(code)?.metadata;if(failures.includes(code))return '再読込失敗';if(m?.status==='unconfigured')return 'API未接続';return demoMode?'架空デモ':(index?.status==='error'||m?.status==='error')?'取得失敗':m?.lastSuccess?`${c.count+c.unplotted}件`:'未取得';}
function updateChoices(){const list=catalog;const openGroups=new Set([...document.querySelectorAll('.country-region[open]')].map(n=>n.dataset.region));const groups=[];for(const [r,title]of Object.entries(regions)){const members=list.filter(c=>AltaMonitor.countryRegion(c)===r);if(!members.length)continue;const section=node('details',null,'country-region');section.dataset.region=r;section.open=openGroups.has(r);section.append(node('summary',`${title}（選択 ${members.filter(c=>selectedCountries.has(c.code)).length} / ${members.length}）`));for(const c of members){const row=node('div',null,'country-row'),check=node('input'),jump=node('button',c.name+' / '+c.code+' ↗');check.type='checkbox';check.checked=selectedCountries.has(c.code);check.setAttribute('aria-label',c.name+'を表示');check.onchange=()=>{region='custom';check.checked?selectedCountries.add(c.code):selectedCountries.delete(c.code);syncURL();if(index)refresher.manual();else render(true);updateChoices();};jump.type='button';jump.title='地図を'+c.name+'へ移動';jump.setAttribute('aria-label',c.name+'へ移動');jump.onclick=()=>jumpCountry(c.code);row.append(check,jump,node('small',countryStatus(c.code)));section.append(row);}groups.push(section);}$('#country-list').replaceChildren(...groups);$('#country-count').textContent=`選択 ${selectedCountries.size} / 250 国・地域＋国未特定`;document.querySelectorAll('#tabs button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.region===region)));}
let renderedTimeState='';
function timeStateKey(){const now=clock(),states=[];for(const data of feeds.values())for(const list of [data.features||[],data.unplotted||[]])for(const entry of list){const p=entry.properties||entry;states.push(AltaUI.activity(p,now),AltaView.startPeriod(p,now),Boolean(p.validTo&&p.validTo!=='PERM'&&Date.parse(p.validTo)<=now),recent(p));}return states.join('|');}
const renderQueue=AltaBusy.renderer({busy,draw:fit=>renderNow(fit),onError:()=>{$('#notice').textContent='表示を更新できませんでした。再読み込みしてください。';$('#notice').classList.add('warning');}});
function render(fit=false){return renderQueue.request(fit);}
function renderNow(fit=false){clearHalo();clearPreview();hideHover();$('#overlap-panel').hidden=true;updateRangeUI();group?.clearLayers();layers.clear();visible=[];const rows=[],missing=[],officialUpdates=[];const kinds=new Set([...document.querySelectorAll('[data-kind]:checked')].map(x=>x.dataset.kind));const query=$('#search').value.trim().toLowerCase();const chosen=catalog;const categories=new Set([...document.querySelectorAll('[data-category]:checked')].map(x=>x.dataset.category));const altitudeBands=new Set([...document.querySelectorAll('[data-altitude]:checked')].map(x=>x.dataset.altitude));const periods=new Set([...document.querySelectorAll('[data-period]:checked')].map(x=>x.dataset.period));const matches=p=>{
 const textMatch=!query||`${p.id} ${p.name} ${p.text} ${p.qcode}`.toLowerCase().includes(query);
 if(p.officialUpdate===true)return $('#layer-official').checked&&!expired(p)&&textMatch;
 return AltaView.periodMatches(p,clock(),periods)&&AltaView.altitudeMatches(p,altitudeBands)&&AltaView.activeVisible(p,clock(),$('#layer-active').checked,AltaUI.activity)&&categories.has(AltaView.category(p))&&(p.layer==='NAVWARN'?$('#layer-marine').checked:$('#layer-notam').checked)&&!expired(p)&&kinds.has(p.type)&&textMatch;
};for(const c of chosen){const data=feeds.get(c.code);if(!data)continue;for(const f of data.features){const p=f.properties;if(!matches(p))continue;if(p.officialUpdate===true)officialUpdates.push(f);const scoped=viewFeature(f);if(scoped)visible.push(scoped);}for(const p of data.unplotted||[]){if(!matches(p))continue;const f={type:'Feature',id:p.featureId||p.country+':'+p.id,geometry:null,properties:p};if(p.officialUpdate===true){officialUpdates.push(f);continue;}if(region!=='range'&&(region==='all'||(region==='custom'?selectedCountries.has(p.country):c.code==='ZZ'?AltaMonitor.centerInBox(f,AltaMonitor.regions[region].box):AltaMonitor.countryRegion(c)===region))){const el=node('details',null,'unplotted-item');el.append(node('summary',`${c.code==='ZZ'?'地域未判定':c.code} / ${p.name} — 範囲・位置を描画できません`),details(f));missing.push(el);}}}const priority=p=>({missile:0,firing:1,exercise:2,security:3,drone:4}[AltaView.category(p)]??5);visible.sort((a,b)=>priority(a.properties)-priority(b.properties)||(issuedAt(b.properties)||0)-(issuedAt(a.properties)||0));officialUpdates.sort((a,b)=>priority(a.properties)-priority(b.properties)||(issuedAt(b.properties)||0)-(issuedAt(a.properties)||0));const drawable=new Set(visible.filter(f=>AltaView.validGeometry(f.geometry)));const anchor=map?(region==='all'?longitudeCenter([...drawable]):map.getCenter().lng):0;let drawFailures=0;const recentRows=[];for(const f of visible){const p=f.properties;let l=null;if(map&&drawable.has(f)){try{l=draw(f,anchor);}catch(error){drawFailures++;console.error('[ALTA] alert draw failed',f.id,error);}}const row=node('div',null,'area');row.dataset.featureId=f.id;row.classList.toggle('active-alert',activeId===f.id);const b=node('button',null,'area-detail');b.append(node('span',p.country+' / '+AltaView.labels[AltaView.category(p)],'area-type'),node('strong',p.name),node('small',`発表 ${issuedAt(p)?time(new Date(issuedAt(p)).toISOString()):(p.issued||'未提供')} / ${timeState(p)}`),node('small',(displayAltitude(p))+' · '+p.id+(p.timeStatus==='future'?' · 開始前':'')+(p.accuracy==='qline-envelope'?' · 概略円':p.accuracy==='reference-point'?' · 参照点／範囲不明':'')));b.onmouseenter=b.onfocus=()=>previewFeature(f);b.onmouseleave=b.onblur=clearPreview;b.onclick=()=>focusFeature(f);const locate=node('button','地図へ ↗','locate-alert');locate.onclick=()=>focusFeature(f);row.append(b,locate,alertCheck(f));if(recent(p)){row.classList.add('recent-alert');recentRows.push(row);}else rows.push(row);}$('#count').textContent=String(visible.length).padStart(2,'0');$('#recent-areas').replaceChildren(node('h3',`発表から3時間以内 ${recentRows.length}件`),...(recentRows.length?recentRows:[node('p','該当なし（発表時刻が未提供の警報は含みません）','micro')]));$('#areas').replaceChildren(node('h3','その他の表示中警報'),...(rows.length?rows:[node('p','表示対象はありません。未描画の警報・取得範囲・選択条件もご確認ください。','empty')]));$('#unplotted-count').textContent=`地図に描けない警報 ${missing.length}件`;$('#unplotted-list').replaceChildren(...missing);const officialCards=officialUpdates.slice(0,50).map(f=>{const p=f.properties,card=node('article',null,'official-update-item'),heading=node('div',null,'official-update-heading'),a=node('a',p.name);if(p.sourceURL){try{const u=new URL(p.sourceURL);if(u.protocol==='https:'&&['www.mod.go.jp','www.gov.uk','www.smartraveller.gov.au','www.maritime.dot.gov','travel.state.gov','eng.mod.gov.cn','pib.gov.in','www.pib.gov.in'].includes(u.hostname)){a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';}}catch{}}heading.append(a);card.append(heading,node('small',`${p.authority||p.source||'公式発表'} · ${p.targetCountry||'対象国は原文参照'} · ${p.issuedISO?time(p.issuedISO):p.issued||'発表日時不明'}`));if(p.summary)card.append(node('p',p.summary));const raw=node('details');raw.append(node('summary','取得した原文を表示'),node('pre',p.originalText||p.text||''));card.append(raw);return card;});$('#official-updates-count').textContent=`${officialUpdates.length}件`;$('#official-updates-list').replaceChildren(...(officialCards.length?officialCards:[node('p','現在の表示条件に該当する公式発表・注意喚起はありません。','micro')]));const officialStatuses=marineFeed?.metadata?.officialFeedSources||[];$('#official-updates-status').textContent=officialStatuses.map(s=>`${s.authority}: ${s.status==='ok'?'取得成功':'取得失敗・前回分を保持'}（${s.count??0}件）`).join(' ／ ')||'公式情報源の取得状況は未取得です。';const portalLinks=(marineFeed?.metadata?.officialPortals||[]).map(p=>{const a=node('a',p.name);try{const u=new URL(p.url);if(u.protocol==='https:') {a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';}}catch{}a.title=p.scope||'';return a;});$('#official-source-links').replaceChildren(...portalLinks);$('#map-title').textContent=region==='range'?'指定した範囲':region==='custom'?`選択した ${selectedCountries.size} 国・地域`:region==='all'?'世界全体':regions[region];
const stale=index.status==='error'||failures.length>0||(!demoMode&&(!index.lastSuccess||Date.now()-Date.parse(index.lastSuccess)>3600000));
const note=[];if(failures.length)note.push(`この地域の国別データ ${failures.length}件を取得できませんでした（取得済みデータを表示中）`);if(drawFailures)note.push(`地図描画に失敗した警報 ${drawFailures}件。警報一覧には表示しています`);if(!visible.length&&!demoMode)note.push('表示対象の警報が0件です。絞り込み条件を確認してください');if(demoMode)note.push('DEMO：すべて架空');else note.push(index.lastSuccess?'FAA本番環境・定期取得':'FAA本番環境・取得未完了');
if(!demoMode&&index.status==='error')note.push(index.error==='http_401'||index.error==='http_403'?'本番の認証・アクセス権を確認してください':`取得エラー：${index.error||'unknown'}`);
if(!demoMode&&index.coverage&&!index.coverageComplete)note.push('初回取得の一部が未完了');
if(index.coverageGap)note.push('同期の空白期間あり・再取得待ち');
if(stale)note.push(index.lastSuccess?'取得失敗または古いデータ：前回の成功分を表示':'本番データは未取得です');
if(region==='custom'&&!selectedCountries.size)note.push('対象国をチェックしてください');if(!map)note.push('地図ライブラリの読込失敗');
$('#notice').textContent=archiveAt?'保存時点 '+time(archiveAt)+' の観測記録（現在の警報ではありません）':note.join(' / ');$('#notice').classList.toggle('warning',Boolean(stale));

$('#updated').textContent=demoMode?'架空データ・API未使用':'FAA取得成功：'+time(index.lastSuccess);
const st=index.stats;$('#feed-summary').textContent=demoMode?'架空データの操作デモ':st?`FAAから今回受信 ${st.received}件。保存中の対象警報 ${st.retained}件（本文から形状を読み取れたもの ${st.textShapes||0}件）。${index.countries.filter(c=>c.count+c.unplotted>0).length}の国・地域に分類しています。`:'本番データはまだ取得できていません。取得状態をご確認ください。';
const scopeFeatures=[...feeds.values()].flatMap(d=>d.features||[]).filter(f=>viewMatch(f)&&!expired(f.properties));
const future=scopeFeatures.filter(f=>f.properties.validFrom&&Date.parse(f.properties.validFrom)>clock()).length;
const approximate=scopeFeatures.filter(f=>f.properties.accuracy==='qline-envelope').length;
const periodCount=k=>scopeFeatures.filter(f=>AltaView.startPeriod(f.properties,clock())===k).length;
const activeNotShown=scopeFeatures.filter(f=>AltaUI.activity(f.properties,clock())==='active').length;
$('#visibility-summary').textContent=`この地域の警報 ${scopeFeatures.length}件のうち、選択条件に合う ${visible.length}件を表示。開始から3か月〜1年未満 ${periodCount('months')}件／1年以上 ${periodCount('year')}件。開始日時不明：空域 ${periodCount('unknown-notam')}件・海域 ${periodCount('unknown-marine')}件。開始前 ${future}件／実施中（初期非表示）${activeNotShown}件／概略円 ${approximate}件。位置を描けない警報 ${missing.length}件は下の一覧で確認できます。`;
pruneSelection();updateReportUI();saveView();renderedTimeState=timeStateKey();if(fit){if(AltaMonitor.regions[region])fitRegionView(region,false);else if(region==='range'){if(rangeBox)map?.fitBounds([[rangeBox[0],rangeBox[1]],[rangeBox[2],rangeBox[3]]],{padding:[20,20],animate:false});}else fitVisible();}}
async function json(url){const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json();}
async function refresh(first=false){
 if(archiveAt)return 'success';
 if(loading)return;loading=true;$('#refresh').disabled=true;const releaseBusy=busy.begin(first?'警報データを読み込んでいます…':'最新の警報データを読み込んでいます…');
 try{
  await AltaBusy.nextPaint();
  const [next,countries,nav]=await Promise.all([json(dataRoot+'index.json'),catalog.length?Promise.resolve(null):json('countries.json'),demoMode?Promise.resolve(null):json('maritime/index.json').catch(()=>null)]);
  if(next.schemaVersion!==1||!Array.isArray(next.countries)||(!demoMode&&next.environment!=='production'))throw Error('schema');
  if(countries)catalog=[...countries.countries,{code:'ZZ',name:'国未特定',english:'Unassigned',region:'Other',center:[0,0]}].sort((a,b)=>a.name.localeCompare(b.name,'ja'));
  const availableCodes=new Set(next.countries.map(c=>c.code));
  const nextFeeds=index?.generation===next.generation?new Map([...feeds].filter(([code])=>availableCodes.has(code))):new Map();
  failures=[];
  const requestedFeeds=AltaMonitor.feedScope(next.countries,catalog,region,selectedCountries);
  const pendingFeeds=requestedFeeds.filter(c=>!nextFeeds.has(c.code));
  for(let i=0;i<pendingFeeds.length;i+=8){await Promise.all(pendingFeeds.slice(i,i+8).map(async c=>{
   try{
    if(!/^[A-Z]{2}$/.test(c.code)||c.file!==c.code+'.json')throw Error('path');
    const data=await json(dataRoot+c.file+(next.generation?'?v='+encodeURIComponent(next.generation):''));
    if(!Array.isArray(data.features)||!Array.isArray(data.unplotted)||data.metadata.country!==c.code||data.metadata.demo!==next.demo||(!demoMode&&(data.metadata.environment!=='production'||data.metadata.generation!==next.generation)))throw Error('snapshot');
    nextFeeds.set(c.code,data);
   }catch(error){failures.push(c.code);console.warn('[ALTA] country feed unavailable',c.code,error);}
  }));}
  // Keep validated data from the active generation even if another country's request failed.
  if(!nextFeeds.size){$('#notice').textContent='表示対象の国別データを取得できませんでした。通信状態を確認して再読込してください。';return 'partial';}
  index=next;feeds=nextFeeds;
  if(nav?.type==='FeatureCollection'&&Array.isArray(nav.features)&&Array.isArray(nav.unplotted)){marineFeed=nav;}
  if(marineFeed){const zz=feeds.get('ZZ')||{features:[],unplotted:[],metadata:{country:'ZZ'}};feeds.set('ZZ',AltaMonitor.mergeFeed(zz,marineFeed));}
  $('#marine-status').textContent=demoMode?'海域の架空データなし':!nav?'海域JSONの取得失敗・前回分を保持':(nav.metadata.sources||[nav.metadata]).map(m=>`${m.source}: 受信${m.received??'—'}件 → 対象${m.retained??0}件 / ${m.status==='ok'?'取得成功':'取得失敗・前回分'} ${m.errorCode||''} / ${time(m.lastSuccess)}`).join(' ｜ ')+` / 海域の未描画 ${nav.unplotted.length}件。配信範囲のみ・掲載中でも実施日時は原文参照。`;

  if(initialCountries){selectedCountries=new Set();initialCountries=false;}
  selectedCountries=new Set([...selectedCountries].filter(c=>catalog.some(x=>x.code===c)));
  if(first&&savedView?.pdf)for(const id of savedView.pdf)if(typeof id==='string')selectedAlerts.add(id);updateChoices();syncURL();if(!await render(first&&!savedView))throw Error('render');detectNewAlerts();return demoMode||(!failures.length&&nav&&nav.metadata.status==='ok')?'success':'partial';
 }catch{$('#notice').textContent='警報一覧を読み込めませんでした。前回の表示を残しています。';throw Error('JSON synchronization failed');}
 finally{loading=false;$('#refresh').disabled=false;releaseBusy();}
}
$('#tabs').onclick=e=>{const b=e.target.closest('[data-region]');if(!b)return;rangeDrawing=false;rangeStart=null;region=b.dataset.region;if(region==='range'){rangeCollapsed=false;if(!rangeBox)useCurrentRange();}else if(AltaMonitor.regions[region])fitRegionView(region,false);updateChoices();syncURL();if(index)refresher.manual();};
$('#countries-clear').onclick=()=>{region='custom';selectedCountries.clear();syncURL();updateChoices();render(true);};
$('#map-style').onchange=()=>{const value=$('#map-style').value;$('#map').dataset.style=value;try{localStorage.setItem('alta-map-style',value);}catch{}};
try{const saved=localStorage.getItem('alta-map-style');if(['standard','light','dark'].includes(saved))$('#map-style').value=saved;}catch{}
$('#map-style').onchange();

for(const id of ['altitude-unlimited','altitude-all'])$('#'+id).onclick=()=>{$('#filter-reset-status').textContent='';document.querySelectorAll('[data-altitude]').forEach(el=>el.checked=id==='altitude-all'||el.dataset.altitude==='unlimited');render();};
$('#filter-reset').onclick=async()=>{for(const el of document.querySelectorAll(filterSelector))el.checked=el.defaultChecked;$('#search').value='';const ok=await render();$('#filter-reset-status').textContent=ok?'初期の表示条件に戻しました。':'表示を更新できませんでした。再読み込みしてください。';};
$('#search').oninput=()=>{$('#filter-reset-status').textContent='';render();};document.querySelectorAll(filterSelector).forEach(el=>el.onchange=()=>{$('#filter-reset-status').textContent='';render();});$('#refresh').onclick=()=>archiveAt?loadArchive():refresher.manual();$('#fit').onclick=fitVisible;$('#pdf-clear').onclick=()=>{selectedAlerts.clear();updateReportUI();};
$('#shape-button').onclick=async()=>{const releaseBusy=busy.begin('シェープファイルを作成しています…');shapeBusy=true;updateReportUI();$('#shape-status').textContent='シェープファイルを作成中…';try{const records=structuredClone(reportSelection());await AltaBusy.nextPaint();const result=AltaShape.build(records);if(shapeURL)URL.revokeObjectURL(shapeURL);shapeURL=URL.createObjectURL(new Blob([result.bytes],{type:'application/zip'}));const save=node('a','ZIPを保存');save.href=shapeURL;save.download=result.filename;save.className='pdf-save';$('#shape-status').replaceChildren(node('span',`${records.length}警報・${result.shapeCount}形状を保存。${result.issues.length?'一部の形状は出力できません。ZIP内 alerts.json を確認してください。 ':''}自動保存が始まらない場合： `),save);save.click();}catch(e){$('#shape-status').textContent='シェープファイル作成失敗：'+e.message;}finally{shapeBusy=false;updateReportUI();releaseBusy();}};
$('#pdf-button').onclick=async()=>{const releaseBusy=busy.begin('PDFレポートを作成しています…');const button=$('#pdf-button');pdfBusy=true;button.disabled=true;$('#pdf-status').textContent='PDFを作成中…';try{await AltaBusy.nextPaint();const records=structuredClone(reportSelection());if(!records.length)throw Error('警報を選択してください。');const result=await AltaReport.download(records,{demo:demoMode,staging:false,countryName,feeds});if(reportURL)URL.revokeObjectURL(reportURL);reportURL=URL.createObjectURL(result.blob);const save=node('a','PDFを保存');save.href=reportURL;save.download=result.filename;save.className='pdf-save';$('#pdf-status').replaceChildren(node('span',`${records.length}件のPDFを作成しました。自動保存が始まらない場合はこちら： `),save);save.click();}catch(e){$('#pdf-status').textContent='PDF作成失敗：'+e.message;}finally{pdfBusy=false;updateReportUI();releaseBusy();}};
if(!['custom','range',...Object.keys(AltaMonitor.regions)].includes(region))region='Asia';
let firstRefresh=true;
const refresher=new AltaRefreshController({load:async()=>{const first=firstRefresh;const result=await refresh(first);firstRefresh=false;if(first&&savedView?.archiveFile)await restoreSavedArchive();return result;},onState:s=>{
 const stamp=v=>v==null?'未同期':new Date(v).toLocaleTimeString('ja-JP',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});
 $('#sync-time').textContent=stamp(s.lastSuccess);
 const seconds=Math.ceil(s.remaining/1000);$('#sync-countdown').textContent=`${String(Math.floor(seconds/60)).padStart(2,'0')}分${String(seconds%60).padStart(2,'0')}秒`;
 $('#sync-result').textContent=archiveAt?'過去の保存データを表示中':({idle:'待機中',loading:'警報データを読み込み中…',success:'読み込み完了',partial:'一部を読み込めませんでした。前回のデータを表示',error:'通信できませんでした。前回の表示を維持'})[s.status];
 $('#sync-panel').dataset.state=s.status;
 $('#sync-attempt').textContent=s.lastAttempt==null?'—':stamp(s.lastAttempt);
 $('#refresh').disabled=s.busy;
}});
refresher.start();
setInterval(async()=>{updateBell();if(index&&!loading&&!busy.active&&!rangeDrawing&&!previewId&&$('#overlap-panel').hidden){if(timeStateKey()===renderedTimeState)detectNewAlerts();else if(await render())detectNewAlerts();}},60000);
// Background tabs and sleeping devices may throttle timers. Catch up once when overdue.
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresher.due();});
window.addEventListener('online',()=>refresher.due());

function updateBell(){for(const [id,f]of unread)if(!AltaUI.freshNotice({at:f.notificationReceivedAt},Date.now()))unread.delete(id);const count=unread.size;$('#bell-count').textContent=count;$('#bell').classList.toggle('has-new',count>0);$('#bell').setAttribute('aria-label',`新着・更新 ${count}件`);const rows=[];for(const f of unread.values()){const b=node('button',(f.notificationReason||'新着・更新')+' / '+(f.properties.layer||'NOTAM')+' / '+f.properties.name);b.onclick=()=>{showDetail(f);$('#notifications').hidden=true;$('#bell').setAttribute('aria-expanded','false');};rows.push(b);}$('#notification-list').replaceChildren(...(rows.length?rows:[node('p','未読の新着・更新はありません。')]));}
function detectNewAlerts(){
 if(archiveAt){$('#notification-status').textContent='アーカイブ表示中：通知監視は一時停止';return;}
 const all=allFeatures(),bounds=map?.getBounds();if(!bounds)return;
 if(!restoredNotifications){for(const [id,entry]of Object.entries(notificationState?.unread||{})){const f=all.get(id);if(f&&AltaUI.freshNotice(entry,Date.now()))unread.set(id,{...f,notificationReason:entry.reason,notificationReceivedAt:entry.at});}restoredNotifications=true;}
 const result=AltaMonitor.notificationScan(notificationState,all,visible,[bounds.getSouth(),bounds.getWest(),bounds.getNorth(),bounds.getEast()],Date.now());
 notificationState=result.state;
 for(const {feature,reason}of result.events)unread.set(feature.id,{...feature,notificationReason:reason,notificationReceivedAt:Date.now()});
 for(const id of unread.keys())if(!all.has(id)||expired(all.get(id).properties))unread.delete(id);
 for(const [id,f]of unread)if(!AltaUI.freshNotice({at:f.notificationReceivedAt},Date.now()))unread.delete(id);
 notificationState.unread=Object.fromEntries([...unread].map(([id,f])=>[id,{reason:f.notificationReason,at:f.notificationReceivedAt}]));
 try{localStorage.setItem(notificationKey,JSON.stringify(notificationState));}catch{}
 $('#notification-status').textContent='監視中・最終確認 '+new Date(notificationState.lastScan).toLocaleTimeString('ja-JP',{hour12:false})+' ／ 今回検出 '+result.events.length+'件';
 updateBell();
}
$('#bell').onclick=()=>{const panel=$('#notifications');panel.hidden=!panel.hidden;$('#bell').setAttribute('aria-expanded',String(!panel.hidden));};
$('#notifications-clear').onclick=()=>{unread.clear();if(notificationState){notificationState.unread={};try{localStorage.setItem(notificationKey,JSON.stringify(notificationState));}catch{}}updateBell();};
let jumpMarker=null;
function removeJumpMarker(){if(jumpMarker)map.removeLayer(jumpMarker);jumpMarker=null;$('#jump-status').textContent='入力座標のピンを削除しました。';}
$('#jump-form').onsubmit=e=>{e.preventDefault();try{const ll=AltaMonitor.coordinateText($('#jump-coordinate').value);map.setView(ll,9,{animate:false});if(jumpMarker)map.removeLayer(jumpMarker);jumpMarker=L.marker(ll,{icon:L.divIcon({className:'jump-pin-icon',html:'<span class="jump-pin"></span>',iconSize:[28,36],iconAnchor:[12,30]}),title:'入力座標（右クリックで削除）',keyboard:true,zIndexOffset:2000}).addTo(map);const popup=node('div');popup.append(node('p','入力座標 '+ll.map(n=>n.toFixed(5)).join(', ')));const remove=node('button','ピンを削除');remove.onclick=removeJumpMarker;popup.append(remove);jumpMarker.bindPopup(popup);jumpMarker.on('contextmenu',e=>{if(e.originalEvent)L.DomEvent.preventDefault(e.originalEvent);removeJumpMarker();});$('#jump-status').textContent=ll.map(n=>n.toFixed(5)).join(', ')+' ／ ピンを押すか右クリックで削除';}catch(error){$('#jump-status').textContent=error.message;}};



function panelSpace(panel){return AltaUI.panelSpace($('#map').getBoundingClientRect(),panel.getBoundingClientRect());}
function moveBesidePanel(ll,panel){if(!map||panel.hidden)return;const space=panelSpace(panel),p=map.latLngToContainerPoint(ll);map.panBy([p.x-space.target[0],p.y-space.target[1]],{animate:false});}
function fitBesidePanel(f,panel){const l=layers.get(f.id);if(!map||!l||panel.hidden)return;const bounds=l.getBounds?l.getBounds():L.latLngBounds([l.getLatLng()]),space=panelSpace(panel);map.fitBounds(bounds,{paddingTopLeft:space.topLeft,paddingBottomRight:space.bottomRight,maxZoom:8,animate:false});}
function showDetail(f){$('#overlap-panel').hidden=true;$('#notifications').hidden=true;$('#bell').setAttribute('aria-expanded','false');clearPreview();if(rangeDrawing){rangeDrawing=false;updateRangeUI();}rangeCollapsed=true;updateRangeUI();activeId=f.id;$('#detail-body').replaceChildren(details(f));AltaTranslation.show(f.properties);$('#detail-panel').hidden=false;document.querySelectorAll('.area').forEach(n=>n.classList.toggle('active-alert',n.dataset.featureId===f.id));for(const item of visible)layers.get(item.id)?.setStyle(alertStyle(item));updateHalo();requestAnimationFrame(()=>fitBesidePanel(f,$('#detail-panel')));}
function focusFeature(f){showDetail(f);}
$('#detail-close').onclick=()=>{AltaTranslation.cancel();$('#detail-panel').hidden=true;activeId=null;updateReportUI();};
$('#detail-focus').onclick=()=>{const f=allFeatures().get(activeId);if(f)focusFeature(f);};
$('#original-toggle').onclick=()=>{$('#original-body').hidden=!$('#original-body').hidden;$('#detail-panel').classList.toggle('show-original',!$('#original-body').hidden);$('#original-toggle').setAttribute('aria-expanded',String(!$('#original-body').hidden));if($('#original-body').hidden)AltaTranslation.cancel();const f=allFeatures().get(activeId);if(f)requestAnimationFrame(()=>fitBesidePanel(f,$('#detail-panel')));};
$('#pdf-mode').onclick=()=>{pdfMode=!pdfMode;$('#pdf-mode').setAttribute('aria-pressed',String(pdfMode));$('#pdf-mode').textContent=pdfMode?'出力対象の選択を終了':'出力する警報を選択';document.querySelectorAll('.report-check').forEach(n=>n.hidden=!pdfMode);};
function picker(open){$('#country-picker').hidden=!open;$('#picker-toggle').setAttribute('aria-expanded',String(open));}
$('#picker-toggle').onclick=()=>picker($('#country-picker').hidden);$('#picker-close').onclick=()=>picker(false);
$('#history-mode').onchange=async()=>{const on=$('#history-mode').value==='archive';for(const id of ['archive-date','archive-time','archive-load'])$('#'+id).hidden=!on;if(!on){archiveAt=null;$('#archive-status').textContent='';await refresher.manual();return;}const releaseBusy=busy.begin('保存済みの日時を読み込んでいます…');try{archiveManifest=await json('archive/index.json');const entries=archiveManifest.snapshots||[];if(!entries.length)throw Error();$('#archive-date').value=entries[entries.length-1].at.slice(0,10);archiveChoices();$('#archive-status').textContent='保存日・時刻はUTC。選択後「この時点を表示」を押してください。';}catch{$('#archive-status').textContent='過去の保存データはまだありません。定期更新に合わせて保存されます。';}finally{releaseBusy();}};
async function restoreSavedArchive(){const releaseBusy=busy.begin('前回の表示を復元しています…');try{archiveManifest=await json('archive/index.json');if(!archiveManifest.snapshots.some(e=>e.file===savedView.archiveFile))return;$('#history-mode').value='archive';for(const id of ['archive-date','archive-time','archive-load'])$('#'+id).hidden=false;$('#archive-date').value=savedView.archiveDate;archiveChoices();$('#archive-time').value=savedView.archiveFile;await loadArchive();}catch{$('#archive-status').textContent='保存時点を復元できなかったため、最新データを表示しています。';}finally{releaseBusy();}}
function archiveChoices(){const date=$('#archive-date').value;$('#archive-time').replaceChildren(...(archiveManifest?.snapshots||[]).filter(e=>e.at.startsWith(date)).map(e=>{const o=node('option',e.at.slice(11,19)+' UTC');o.value=e.file;return o;}));}
$('#archive-date').onchange=archiveChoices;$('#archive-load').onclick=loadArchive;
async function loadArchive(){if(loading){$('#archive-status').textContent='同期中です。完了後に選択してください。';return;}const entry=archiveManifest?.snapshots.find(e=>e.file===$('#archive-time').value);if(!entry||!/^\d{8}T\d{4}Z\.json\.gz$/.test(entry.file)){$('#archive-status').textContent='この日の保存データはありません。';return;}const releaseBusy=busy.begin('過去の保存データを読み込んでいます…');try{loading=true;$('#history-mode').disabled=true;await AltaBusy.nextPaint();const r=await fetch('archive/'+entry.file,{cache:'no-store',signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error();const stream=r.body.pipeThrough(new DecompressionStream('gzip'));const data=await new Response(stream).json();if(data.schemaVersion!==1||!Array.isArray(data.feeds))throw Error();archiveAt=data.capturedAt;index=data.index;feeds=new Map(data.feeds);selectedAlerts.clear();unread.clear();updateBell();$('#detail-panel').hidden=true;updateChoices();if(!await render())throw Error('render');$('#archive-status').textContent='アーカイブ '+time(archiveAt)+' ／ 当時取得できた情報です。';}catch{$('#archive-status').textContent='アーカイブ読込失敗。現在の表示を保持しました。';}finally{loading=false;$('#history-mode').disabled=false;releaseBusy();}}
})();
