const assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('web/index.html','utf8'),app=fs.readFileSync('web/app.js','utf8');
function checked(selector){
 const escaped=selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const m=html.match(new RegExp('<input[^>]*'+escaped+'[^>]*>','i'));
 assert(m,'missing '+selector);
 return /\schecked(?:\s|>)/i.test(m[0]);
}
for(const key of ['missile','firing','exercise','security','drone'])assert.equal(checked('data-category="'+key+'"'),true,key);
for(const key of ['other','birds','airport','weather'])assert.equal(checked('data-category="'+key+'"'),false,key);
assert.equal(checked('id="layer-notam"'),true);
assert.equal(checked('id="layer-marine"'),true);
assert.equal(checked('id="layer-official"'),false);
assert.equal(checked('id="layer-active"'),true);
for(const key of ['future','recent','months','year','unknown-notam','unknown-marine'])assert.equal(checked('data-period="'+key+'"'),true,key);
assert.match(app,/savedView&&savedView\.version<6/);
assert.match(app,/version:6,url:/);
assert.match(app,/else \$\('#search'\)\.value=''/);
assert.match(app,/region==='custom'&&!selectedCountries\.size\|\|region==='range'&&!rangeBox\)region='Asia'/);
console.log('Military-first defaults, non-military opt-in, layers, period defaults, and legacy view reset checks passed');
