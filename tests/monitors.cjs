'use strict';
// Integration test of the actual viewer, with an isolated DOM, clock and socket.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync('docs/app.js','utf8'),html=fs.readFileSync('docs/index.html','utf8'),css=fs.readFileSync('docs/app.css','utf8');
const noop=()=>{},events=[],els={},timeouts=new Map(),intervals=new Map(),refs=new Set();
let now=100,serial=0;
function element(selector=''){
  const names=new Set(selector==='#monitorSwitchBtn'?['hidden']:[]),listeners={};
  return {style:{setProperty:noop,removeProperty:noop},dataset:{},value:'',textContent:'',listeners,
    classList:{remove:(...n)=>n.forEach(x=>names.delete(x)),add:(...n)=>n.forEach(x=>names.add(x)),contains:n=>names.has(n),toggle(n,on){if(on===undefined)on=!names.has(n);on?names.add(n):names.delete(n);return on}},
    appendChild:noop,querySelector:()=>element(),setAttribute(k,v){this[k]=v},
    addEventListener(t,cb){(listeners[t]??=[]).push(cb)},removeAttribute(k){delete this[k]},
    getBoundingClientRect:()=>({top:0,left:0,width:640,height:480}),blur:noop,focus:noop,matches:()=>false,
    getContext:()=>({fillRect:noop,drawImage:noop}),toDataURL:()=>'jpeg'};
}
const $=s=>{if(/^#[\w-]+$/.test(s))assert(html.includes('id="'+s.slice(1)+'"'),s);return els[s]??=element(s)};
const doc={body:element(),documentElement:element(),createElement:()=>element(),addEventListener:noop,querySelector:$,querySelectorAll:()=>[],visibilityState:'visible'};
const context=vm.createContext({document:doc,window:{addEventListener:noop,innerHeight:720},navigator:{},TextEncoder,performance:{now:()=>now},Blob,
  URL:{createObjectURL:()=>{let url='blob:'+(++serial);refs.add(url);return url},revokeObjectURL:v=>refs.delete(v)},
  localStorage:{getItem:()=>null,setItem:noop},setTimeout:(fn,ms)=>{const id=++serial;timeouts.set(id,{fn,ms});return id},clearTimeout:id=>timeouts.delete(id),
  setInterval:(fn,ms)=>{const id=++serial;intervals.set(id,{fn,ms});return id},clearInterval:id=>intervals.delete(id),
  requestAnimationFrame:fn=>{fn();return ++serial},cancelAnimationFrame:noop,AbortController,fetch:()=>new Promise(noop),
  WebSocket:class{readyState=1;send(v){events.push(JSON.parse(v))}close(){this.readyState=3}},console
});
const run=src=>vm.runInContext(src,context);run(app);
const state=run('state'),button=$('#monitorSwitchBtn'),number=$('#monitorNumber'),img=$('#remoteScreen');
const visible=()=>!button.classList.contains('hidden');
const send=o=>state.ws.onmessage({data:JSON.stringify(o)});
const packet=()=>state.ws.onmessage({data:Uint8Array.of(70,0,0,2,128,0,0,1,224,255,216,255,217).buffer});
const draw=()=>{packet();assert.equal(typeof img.onload,'function');img.naturalWidth=640;img.naturalHeight=480;now+=35;img.onload()};
const count=type=>events.filter(e=>e.type===type).length;
const select=()=>{let stopped=0;button.onclick({stopPropagation:()=>stopped++});assert.equal(stopped,1)};
const info=(ids,selected)=>send({type:'display_info',monitors:ids.map(index=>({index})),selected});
const timeout=()=>{const t=[...timeouts.values()].find(t=>t.ms===6000);assert(t,'timeout da troca ausente');t.fn()};
(async()=>{
  assert.match(html,/id="edgeHandle"[\s\S]*?id="monitorSwitchBtn"[\s\S]*?id="edgeMenu"/);
  assert.match(html,/<span class="monitor-symbol"[\s\S]*?<svg[\s\S]*?<rect[\s\S]*?<span id="monitorNumber" class="monitor-number"><\/span>/);
  assert.match(css,/\.monitor-number\{position:absolute;[^}]*justify-content:center/);
  for(const id of ['quickKeyboardBtn','edgeHandle','monitorSwitchBtn'])assert.match(html,new RegExp('id="'+id+'" class="side-control '));
  assert.match(css,/\.side-control\{[^}]*width:44px;height:44px/);
  assert(!visible());
  $('#remoteId').value='111111';$('#remotePassword').value='mock';
  run("settings.autoAudio=settings.autoMic=false;state.relay='mock';state.relayOnline=true;state.relayCheckedAt=Date.now()");
  await run('connect()');send({type:'ready',paired:true});
  assert(events.some(x=>x.type==='display_info_request'));
  draw();
  info([0],0);assert(!visible());
  info([0,0],0);assert(!visible());
  info([0,1],0);assert(visible());assert.equal(number.textContent,'1/2');
  assert.match(button['aria-label'],/Tela 1 de 2/);
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','wheel']){
    let stopped=0;button.listeners[type][0]({stopPropagation:()=>stopped++});assert.equal(stopped,1);
  }
  // Mouse/keyboard releases are sent to the old monitor before selection.
  state.modifiers.add('ctrl');state.pressedMouse.set('left',{x:.2,y:.2});
  const start=events.length;select();
  const actions=events.slice(start),switchAt=actions.findIndex(x=>x.type==='monitor_select');
  assert(switchAt>0);assert(actions.slice(0,switchAt).some(x=>x.type==='input'&&x.kind==='mouse'&&x.action==='up'));
  assert.deepEqual(actions[switchAt],{type:'monitor_select',index:1});
  assert(button.disabled);assert.equal(run('inputAllowed()'),false);
  const refCount=refs.size;packet();assert.equal(refs.size,refCount,'quadro antigo enquanto aguarda confirmação');
  // An early display_info is accepted only after its corresponding acknowledgement.
  info([0,1],1);assert(button.disabled);assert.equal(run('inputAllowed()'),false);
  send({type:'monitor_select_result',ok:true,index:1});
  assert(!button.disabled);assert.equal(number.textContent,'2/2');assert.equal(run('inputAllowed()'),false);
  assert(events.some(x=>x.type==='request_frame'&&x.reason==='monitor_switch'));
  draw();assert.equal(run('inputAllowed()'),true);
  select();assert.deepEqual(events.filter(e=>e.type==='monitor_select').at(-1),{type:'monitor_select',index:0});
  send({type:'monitor_select_result',ok:true,index:0});assert(button.disabled);
  info([0,1],0);draw();assert.equal(number.textContent,'1/2');
  // Three monitors, non-contiguous host indexes and wraparound.
  info([0,2,5],2);assert.equal(number.textContent,'2/3');select();
  assert.deepEqual(events.filter(e=>e.type==='monitor_select').at(-1),{type:'monitor_select',index:5});
  send({type:'monitor_select_result',ok:true,index:5});info([0,2,5],5);draw();assert.equal(number.textContent,'3/3');
  select();assert.equal(events.filter(e=>e.type==='monitor_select').at(-1).index,0);
  send({type:'monitor_select_result',ok:true,index:0});info([0,2,5],0);draw();
  // Refusal keeps the previous screen; input waits for a new picture.
  select();send({type:'monitor_select_result',ok:false,index:2});
  assert(!button.disabled);assert.equal(number.textContent,'1/3');assert.equal(run('inputAllowed()'),false);draw();
  // Missing confirmation does not invent success and forces rediscovery.
  select();send({type:'monitor_select_result',ok:true,index:2});timeout();
  assert(!visible());assert.equal(number.textContent,'');assert.equal(run('inputAllowed()'),false);
  info([0,2,5],2);assert(visible());draw();assert.equal(number.textContent,'2/3');
  const poll=[...intervals.values()].find(x=>x.ms===20000);assert(poll);
  const beforePoll=count('display_info_request');poll.fn();assert.equal(count('display_info_request'),beforePoll+1);
  select();const during=count('display_info_request');poll.fn();assert.equal(count('display_info_request'),during);
  run('disconnect()');assert(!visible());assert.equal(run('monitorSelection.pending'),null);
  console.log('OK: monitores, retorno ao primeiro, confirmações, imagens, timeout e desconexão.');
})().catch(err=>{console.error(err);process.exitCode=1});

