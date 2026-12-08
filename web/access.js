/* Prototype entrance only. Public static assets and JSON remain publicly readable. */
'use strict';
window.altaAccessReady=(async()=>{
 const panel=document.querySelector('#access-panel'),form=document.querySelector('#access-form'),message=document.querySelector('#access-message');
 const state=document.querySelector('#access-state'),input=document.querySelector('#access-password');
 const lifetime=12*60*60*1000,hashKey='alta-gate',timeKey='alta-gate-at';
 let config;try{const r=await fetch('access-config.json',{cache:'no-store'});if(!r.ok)throw Error();config=await r.json();}catch{message.textContent='入口設定を読み込めません。再読み込みしてください。';return new Promise(()=>{});}
 if(!config.enabled){state.textContent=config.serverAuthenticated?'共通パスワード確認済み':'共通パスワード設定待ち';panel.hidden=true;return;}
 let resolveReady,readyResolved=false,timer=null;
 const ready=new Promise(resolve=>{resolveReady=resolve;});
 function lock(){
  if(timer!==null)clearTimeout(timer);timer=null;
  try{sessionStorage.removeItem(hashKey);sessionStorage.removeItem(timeKey);}catch{}
  panel.hidden=false;state.textContent='再認証が必要です';message.textContent='認証の有効期限（12時間）が切れました。再度パスワードを入力してください。';
  input.value='';input.focus();
 }
 function scheduleExpiry(at){
  if(timer!==null)clearTimeout(timer);
  const remaining=at+lifetime-Date.now();
  if(remaining<=0){lock();return false;}
  timer=setTimeout(lock,remaining);return true;
 }
 function authorize(hash,at){
  if(!Number.isFinite(at)||at>Date.now()||Date.now()-at>=lifetime){lock();return false;}
  try{sessionStorage.setItem(hashKey,hash);sessionStorage.setItem(timeKey,String(at));}catch{}
  panel.hidden=true;state.textContent='簡易認証済み（12時間）';
  if(!scheduleExpiry(at))return false;
  if(!readyResolved){readyResolved=true;resolveReady();}
  return true;
 }
 let saved=null,at=NaN;try{saved=sessionStorage.getItem(hashKey);at=Number(sessionStorage.getItem(timeKey));}catch{}
 if(saved===config.hash&&authorize(saved,at))return ready;
 panel.hidden=false;
 form.onsubmit=async e=>{
  e.preventDefault();form.querySelector('button').disabled=true;message.textContent='認証中…';
  const password=input.value;input.value='';
  try{
   const bytes=new TextEncoder(),key=await crypto.subtle.importKey('raw',bytes.encode(password),'PBKDF2',false,['deriveBits']);
   const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes.encode(config.salt),iterations:config.iterations,hash:'SHA-256'},key,256);
   const hash=[...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join('');
   if(hash!==config.hash){message.textContent='パスワードが一致しません。';return;}
   authorize(hash,Date.now());
  }catch{message.textContent='認証処理を利用できません。HTTPS接続をご確認ください。';}
  finally{form.querySelector('button').disabled=false;}
 };
 document.addEventListener('visibilitychange',()=>{if(!panel.hidden)return;let issued=NaN;try{issued=Number(sessionStorage.getItem(timeKey));}catch{}if(!Number.isFinite(issued)||Date.now()-issued>=lifetime)lock();});
 return ready;
})();
