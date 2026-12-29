'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync('docs/app.js','utf8'),html=fs.readFileSync('docs/index.html','utf8');
const noop=()=>{},els={};
const element=()=>({style:{setProperty:noop,removeProperty:noop},dataset:{},classList:{remove:noop,add:noop,contains:()=>false,toggle:noop},value:'',appendChild:noop,
 querySelector:()=>element(),setAttribute:noop,addEventListener:noop,removeAttribute(k){delete this[k]},
 getBoundingClientRect:()=>({top:0,left:0,width:640,height:480}),blur:noop,focus:noop,matches:()=>false,
 getContext:()=>({fillRect:noop,drawImage:noop}),toDataURL:()=>'jpeg'});
const $=s=>{if(/^#[\w-]+$/.test(s))assert(html.includes('id="'+s.slice(1)+'"'),s);return els[s]??=element()};
const doc={body:element(),documentElement:element(),createElement:element,addEventListener:noop,querySelector:$,querySelectorAll:()=>[],visibilityState:'visible'};
let made=0;
class ObservedWS extends WebSocket {send(v){try{if(JSON.parse(v).role==='control')made++}catch{}super.send(v)}}
const context=vm.createContext({document:doc,window:{addEventListener:noop,innerHeight:720},navigator:{},TextEncoder,performance,Date,Blob,
 URL:{createObjectURL:()=> 'blob:test',revokeObjectURL:noop},localStorage:{getItem:()=>null,setItem:noop},
 setTimeout,clearTimeout,setInterval,clearInterval,requestAnimationFrame:fn=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,
 AbortController,fetch:()=>new Promise(noop),WebSocket:ObservedWS,console});
const run=src=>vm.runInContext(src,context);run(app);const state=run('state');
const wait=async(predicate,ms)=>{const end=Date.now()+ms;while(Date.now()<end){if(predicate())return;await new Promise(r=>setTimeout(r,20))}throw new Error('timeout connected='+state.connected+' connecting='+state.connecting+' status='+$('#sessionMeta').textContent+' made='+made+' ws='+(state.ws&&state.ws.readyState))};
(async()=>{
 $('#remoteId').value='111111';$('#remotePassword').value='mock-secret';
 run("settings.autoAudio=settings.autoMic=false;state.relay='ws://127.0.0.1:19876';state.relayOnline=true;state.relayCheckedAt=Date.now()");
 await run('connect()');await wait(()=>state.connected,2000);
 await wait(()=>run('sessionRetry!==null')&&!state.connected,2000);
 assert.equal(state.canAdmin,false);assert.equal(state.ws,null);
 await wait(()=>made>=3&&state.connected,7000);
 assert.equal(run('sessionRetry'),null);assert(state.ws&&state.ws.readyState===1);
 run('disconnect()');await new Promise(r=>setTimeout(r,100));
 assert(!state.connected);assert.equal(run('sessionRetry'),null);
 console.log('OK: WebSocket real local, saída, host offline, autenticação novamente e retorno.');
 process.exit(0)
})().catch(e=>{console.error(e);process.exit(1)});
