const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('web/app.js','utf8');
const line=source.split('\n').find(s=>s.startsWith('function draw(f,anchor)'));
const rendered=[],hover={hidden:true,children:[],style:{},replaceChildren(...x){this.children=x},append(x){this.children.push(x)},offsetWidth:160,offsetHeight:60};
const elements={'#hover-detail':hover,'#alt-labels':{checked:true},'#map':{getBoundingClientRect:()=>({left:0,top:0,width:500,height:300})}};
const layer=()=>({handlers:{},options:{radius:6,fill:true},bindTooltip(){throw Error('Per-layer tooltip must not be created')},on(name,fn){this.handlers[name]=fn;return this}});
const context={displayAltitude:p=>require('../web/view-tools.js').altitudeText(p,'ft'),$:s=>elements[s],node:(tag,text)=>({tag,text}),shiftedGeometry:g=>g,selectedAlerts:new Set(),baseColor:()=> '#ef4444',
 L:{circle:layer,circleMarker:layer,featureGroup:children=>({...layer(),children}),geoJSON:layer},group:{addLayer:l=>rendered.push(l)},layers:new Map(),showDetail(){},pdfMode:false,toggleAlert(){},alertStyle:()=>({}),previewFeature(){},clearPreview(){}};
vm.createContext(context);
const start=source.indexOf('function hideHover()'),end=source.indexOf("$('#map').addEventListener",start);
vm.runInContext(source.slice(start,end)+'\n'+line,context);
for(let i=0;i<8;i++)context.draw({id:String(i),geometry:{type:'Point',coordinates:[140,35]},properties:{name:'Warning '+i,radius_m:1852,altitude:{label:'SFC — FL100'}}},0);
for(const l of rendered){l.handlers.mouseover({originalEvent:{clientX:490,clientY:290}});assert.equal(hover.hidden,false);assert.equal(hover.children.length,2);assert.equal(hover.style.left,'332px');l.handlers.mouseout();assert.equal(hover.hidden,true);}
rendered[0].handlers.mouseover({originalEvent:{clientX:25,clientY:25}});
rendered[1].handlers.mouseover({originalEvent:{clientX:50,clientY:50}});
assert.equal(hover.children[0].text,'Warning 1');assert.equal(hover.children.length,2);
rendered[1].handlers.remove();assert.equal(hover.hidden,true);
assert(rendered[0].children?.some(child=>child.options?.radius===6)||rendered[0].children?.length===2,'point alerts with a reported radius must also draw a filled center marker');
console.log('Single hover panel regression passed');


context.L.polyline=(coords,options)=>{assert.equal(options.fill,false);return {...layer(),coords}};
context.L.featureGroup=children=>({...layer(),children});
context.draw({id:'partial',geometry:{type:'Polygon',coordinates:[[[140,35],[141,35],[141,36],[140,35]]]},properties:{referenceLines:[[[142,35],[143,36],[142,36],[143,35],[142,35]]]}},140);
assert.equal(rendered.at(-1).children.length,2);
assert.deepEqual(Array.from(rendered.at(-1).children[1].coords[0]),[35,142]);
console.log('Independent polygon and unfilled source-order trace rendered under one alert');

const coordinateHandlers={},coordinateOutput={textContent:''};
const coordinateContext={map:{on:(name,handler)=>{coordinateHandlers[name]=handler;}},$:()=>coordinateOutput};
vm.createContext(coordinateContext);
const coordinateStart=source.indexOf('function cursorCoordinateText('),coordinateEnd=source.indexOf('\nfunction syncURL',coordinateStart);
assert(coordinateStart>=0&&coordinateEnd>coordinateStart,'cursor coordinate handlers must be installed');
vm.runInContext(source.slice(coordinateStart,coordinateEnd),coordinateContext);
assert.equal(coordinateContext.cursorCoordinateText({lat:35.123456,lng:139.123456}),'緯度 35.12346°N / 経度 139.12346°E');
assert.equal(coordinateContext.cursorCoordinateText({lat:-33.9,lng:-70.6}),'緯度 33.90000°S / 経度 70.60000°W');
coordinateHandlers.mousemove({latlng:{lat:35.5,lng:139.75}});
assert.equal(coordinateOutput.textContent,'緯度 35.50000°N / 経度 139.75000°E');
coordinateHandlers.mouseout();
assert.equal(coordinateOutput.textContent,'カーソル位置 —');
console.log('Live cursor coordinates: decimal precision, hemispheres and mouse events passed');
