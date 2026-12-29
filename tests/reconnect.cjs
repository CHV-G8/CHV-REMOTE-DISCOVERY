'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync('docs/app.js','utf8'),html=fs.readFileSync('docs/index.html','utf8');
const noop=()=>{},els={},events=[],timers=new Map(),intervals=new Map(),sockets=[];
let now=100000,serial=0;
class TestDate extends Date { static now(){return now} }
const element=()=>({style:{setProperty:noop,removeProperty:noop},dataset:{},classList:{remove:noop,add:noop,contains:()=>false,toggle:noop},value:'',appendChild:noop,
 querySelector:()=>element(),setAttribute:noop,addEventListener:noop,removeAttribute(k){delete this[k]},
 getBoundingClientRect:()=>({top:0,left:0,width:640,height:480}),blur:noop,focus:noop,matches:()=>false,
 getContext:()=>({fillRect:noop,drawImage:noop}),toDataURL:()=>'jpeg'});
const $=s=>{if(/^#[\w-]+$/.test(s))assert(html.includes('id="'+s.slice(1)+'"'),s);return els[s]??=element()};
const doc={body:element(),documentElement:element(),createElement:element,addEventListener:noop,querySelector:$,querySelectorAll:()=>[],visibilityState:'visible'};
class FakeWS {constructor(url){this.url=url;this.readyState=0;this.out=[];sockets.push(this)} open(){this.readyState=1;this.onopen?.()} send(v){const data=JSON.parse(v);this.out.push(data);events.push(data)} receive(v){this.onmessage?.({data:JSON.stringify(v)})} close(){this.readyState=3} die(){this.readyState=3;this.onclose?.()}}
const context=vm.createContext({document:doc,window:{addEventListener:noop,innerHeight:720},navigator:{},TextEncoder,performance:{now:()=>now},Date:TestDate,Blob,
 URL:{createObjectURL:()=> 'blob:test',revokeObjectURL:noop},localStorage:{getItem:()=>null,setItem:noop},
 setTimeout:(fn,ms=0)=>{const id=++serial;timers.set(id,{fn,at:now+ms});return id},clearTimeout:id=>timers.delete(id),
 setInterval:(fn,ms)=>{const id=++serial;intervals.set(id,{fn,ms});return id},clearInterval:id=>intervals.delete(id),
 requestAnimationFrame:()=>++serial,cancelAnimationFrame:noop,AbortController,fetch:()=>new Promise(noop),WebSocket:FakeWS,console});
const run=src=>vm.runInContext(src,context);run(app);const state=run('state');
async function advance(ms){const end=now+ms;for(;;){let chosen=null;for(const [id,t] of timers)if(t.at<=end&&(!chosen||t.at<chosen.t.at))chosen={id,t};if(!chosen)break;now=chosen.t.at;timers.delete(chosen.id);await chosen.t.fn();await Promise.resolve()}now=end;await Promise.resolve()}
async function setup(){run('disconnect()');timers.clear();intervals.clear();sockets.length=0;events.length=0;$('#remoteId').value='111111';$('#remotePassword').value='mock-secret';run("settings.autoAudio=settings.autoMic=false;state.relay='wss://test.example';state.relayOnline=true;state.relayCheckedAt=Date.now()");await run('connect()');const ws=state.ws;ws.open();assert.equal(ws.out[0].type,'hello');ws.receive({type:'ready',paired:true});assert(state.connected);return ws}
(async()=>{
 let initial=await setup();
 initial.receive({type:'peer_status',connected:false});assert(!state.connected);assert(state.connecting);assert.equal(state.ws,null);assert.equal(run('sessionRetry.code'),'111111');
 run("tapKey('a')");assert.equal(events.filter(x=>x.type==='input').length,0);
 await advance(1000);let retry=state.ws;assert(retry&&retry!==initial);retry.open();assert.deepEqual(retry.out[0],{type:'hello',role:'control',code:'111111',secret:'mock-secret'});
 retry.receive({type:'error',code:'host_offline'});assert.equal(state.ws,null);await advance(1500);retry=state.ws;retry.open();retry.receive({type:'ready',paired:true});assert(state.connected);assert.equal(run('sessionRetry'),null);
 retry.receive({type:'permission_state',privileged:true,full_control:true,clipboard:false,audio:false,microphone:false});
 retry.receive({type:'cursor_state',secure_desktop:false,portable_blocked:false});
 retry.onmessage({data:Uint8Array.of(70,0,0,2,128,0,0,1,224,255,216,255,217).buffer});
 const img=$('#remoteScreen');img.naturalWidth=640;img.naturalHeight=480;img.onload();
 assert(!run('videoPaused'));const sentBefore=events.filter(x=>x.type==='input').length;run("tapKey('a')");assert.equal(events.filter(x=>x.type==='input').length,sentBefore+2);
 initial.receive({type:'peer_status',connected:false});initial.onclose();assert(state.connected);assert.equal(state.ws,retry);
 console.log('OK: passagem offline, nova autenticação, sucesso e isolamento de socket antigo.');
 retry.die();assert(!state.connected);assert(state.connecting);assert(run('sessionRetry!==null'));run('disconnect()');assert.equal(run('sessionRetry'),null);await advance(50000);assert.equal(state.ws,null);
 console.log('OK: fechamento e cancelamento explícito limpam tentativas.');
 initial=await setup();initial.receive({type:'peer_status',connected:false});await advance(1000);retry=state.ws;retry.open();retry.receive({type:'error',code:'bad_password'});assert.equal(run('sessionRetry'),null);assert(!state.connected);assert(!state.connecting);const n=sockets.length;await advance(46000);assert.equal(sockets.length,n);
 console.log('OK: senha recusada encerra as tentativas.');
 initial=await setup();initial.receive({type:'peer_status',connected:false});await advance(46000);assert.equal(run('sessionRetry'),null);assert(!state.connected);assert(!state.connecting);
 console.log('OK: limite de 45 segundos encerra e libera sessão.');
 initial=await setup();initial.die();assert(run('sessionRetry!==null'));assert(!state.connected);await advance(1000);retry=state.ws;retry.open();retry.die();await advance(1500);assert(state.ws&&state.ws!==retry);run('disconnect()');
 console.log('OK: falha de rede após conexão é tentada novamente.');
})().catch(e=>{console.error(e);process.exitCode=1});
