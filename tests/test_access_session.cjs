const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('web/access.js','utf8'),lifetime=12*60*60*1000;
function harness(savedHash=null,savedAt=null,now=Date.parse('2026-12-08T12:00:00Z')){
 const store=new Map();if(savedHash)store.set('alta-gate',savedHash);if(savedAt!==null)store.set('alta-gate-at',String(savedAt));
 const sessionStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
 const panel={hidden:false},message={textContent:''},state={textContent:''},input={value:'',focus(){}};
 const button={disabled:false},form={onsubmit:null,querySelector:()=>button};
 const elements={'#access-panel':panel,'#access-form':form,'#access-message':message,'#access-state':state,'#access-password':input};
 const listeners={},timers=[];
 const document={querySelector:s=>elements[s],addEventListener:(n,fn)=>listeners[n]=fn};
 const config={enabled:true,hash:'0a'.repeat(32),salt:'salt',iterations:1000};
 const context={window:{},document,sessionStorage,Date:{now:()=>now},Number,Promise,TextEncoder,Uint8Array,
  fetch:async()=>({ok:true,json:async()=>config}),
  crypto:{subtle:{importKey:async()=>({}),deriveBits:async()=>new Uint8Array(32).fill(10).buffer}},
  setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length;},clearTimeout:()=>{},
 };
 context.window=context.window;vm.runInNewContext(source,context);
 return {context,store,panel,message,state,input,form,button,listeners,timers,config};
}
(async()=>{
 const fresh=harness();await new Promise(r=>setImmediate(r));
 assert.equal(fresh.panel.hidden,false);
 await fresh.form.onsubmit({preventDefault(){}});
 assert.equal(fresh.panel.hidden,true);
 assert.equal(Number(fresh.store.get('alta-gate-at'))>0,true);
 assert.equal(fresh.timers.at(-1).delay,lifetime);
 fresh.timers.at(-1).fn();
 assert.equal(fresh.panel.hidden,false);
 assert.equal(fresh.store.has('alta-gate'),false);
 assert.match(fresh.message.textContent,/12時間/);

 const valid=harness('0a'.repeat(32),Date.parse('2026-12-08T08:00:00Z'));
 await valid.context.window.altaAccessReady;
 assert.equal(valid.panel.hidden,true);
 assert.equal(valid.timers[0].delay,8*60*60*1000);

 const legacy=harness('0a'.repeat(32),null);
 await new Promise(r=>setImmediate(r));
 assert.equal(legacy.panel.hidden,false,'old session without timestamp must re-authenticate');

 const elapsed=harness('0a'.repeat(32),Date.parse('2026-12-08T00:00:00Z'));
 await new Promise(r=>setImmediate(r));
 assert.equal(elapsed.panel.hidden,false,'session older than 12 hours must re-authenticate');

 console.log('12-hour fixed login expiry, in-tab relock, valid session restore and legacy session rejection passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
