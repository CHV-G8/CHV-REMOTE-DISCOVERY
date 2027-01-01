'use strict';
// Native Windows cursor packets: renderer, asynchronous decoding, hotspot, and session lifecycle.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('docs/index.html','utf8'),app=fs.readFileSync('docs/app.js','utf8');
const sw=fs.readFileSync('docs/sw.js','utf8');
const version=html.match(/app\.js\?v=([\d.]+)/)[1];
assert(html.includes('app.css?v='+version));
assert(app.includes('sw.js?v='+version));
assert(sw.includes('chv-remote-pwa-original-r'+version));
assert(sw.includes('app.js?v='+version)&&sw.includes('app.css?v='+version));
const noop=()=>{},elements=[],ids=new Map(),timers=new Map(),sent=[];
const images=[];
let serial=0,document,presentedKeyboard=null,lastKeyboardElement=null;
function element(tag='div',attrs={}){
  const classes=new Set((attrs.class||'').split(/\s+/).filter(Boolean)),props={},listeners={};
  const el={tagName:tag.toUpperCase(),id:attrs.id||'',dataset:{},value:'',textContent:'',listeners,
    style:{setProperty:(k,v)=>props[k]=v,removeProperty:k=>delete props[k],getPropertyValue:k=>props[k]||''},
    children:[],replaceChildren(...children){this.children=children},get firstElementChild(){return this.children[0]||null},classList:{contains:k=>classes.has(k),add:(...v)=>v.forEach(k=>classes.add(k)),remove:(...v)=>v.forEach(k=>classes.delete(k)),toggle(k,on){on??=!classes.has(k);on?classes.add(k):classes.delete(k);return on}},
    setAttribute(k,v){attrs[k]=String(v)},getAttribute:k=>attrs[k]??null,removeAttribute:k=>delete attrs[k],
    addEventListener(t,cb){(listeners[t]??=[]).push(cb)},appendChild:noop,remove:noop,
    dispatch(t,extra={}){const e={target:el,isTrusted:true,preventDefault:noop,stopPropagation:noop,...extra};for(const cb of listeners[t]||[])cb(e)},
    focus(){if(document.activeElement===el)return;const old=document.activeElement;document.activeElement=el;old?.dispatch('blur');if(classes.has('native-keyboard-input')&&lastKeyboardElement!==el){presentedKeyboard=attrs.inputmode;lastKeyboardElement=el}el.dispatch('focus')},
    blur(){if(document.activeElement===el){document.activeElement=document.body;el.dispatch('blur')}},
    setSelectionRange:noop,matches:s=>s===':focus'&&document.activeElement===el,querySelector:()=>element(),closest:s=>s==='button'&&tag==='button'?el:null,
    getBoundingClientRect(){let h=480;if(el.id==='keyboardSheet')h=classes.has('hidden')?0:ids.get('specialKeyboard').classList.contains('hidden')?54:286;return {x:0,y:0,left:0,top:0,right:390,bottom:h,width:390,height:h}},
    getContext:()=>({fillRect:noop,drawImage:noop}),toDataURL:()=>''};
  for(const [k,v] of Object.entries(attrs))if(k.startsWith('data-'))el.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=v;
  elements.push(el);if(el.id)ids.set(el.id,el);return el;
}
for(const m of html.matchAll(/<([a-z][\w:-]*)\b([^>]*)>/g)){
  const attrs={};for(const a of m[2].matchAll(/([\w-]+)="([^"]*)"/g))attrs[a[1]]=a[2];element(m[1],attrs);
}
const fallback=new Map();
const $=s=>{if(/^#[\w-]+$/.test(s)){assert(ids.has(s.slice(1)),s);return ids.get(s.slice(1))}if(!fallback.has(s))fallback.set(s,element());return fallback.get(s)};
const $$=s=>{
  if(s==='.sheet'||s==='.view')return elements.filter(e=>e.classList.contains(s.slice(1)));
  if(s==='[data-modifier]'||s==='#specialKeyboard [data-modifier]')return elements.filter(e=>e.dataset.modifier);
  if(s==='[data-keyboard-mode]')return elements.filter(e=>e.dataset.keyboardMode);
  if(s==='#specialKeyboard [data-key]')return elements.filter(e=>e.dataset.key);
  if(s==='[data-close-sheet]')return elements.filter(e=>e.dataset.closeSheet);
  return [];
};
document={body:element('body'),documentElement:element('html'),createElement:tag=>{const el=element(tag);if(tag==='img')images.push(el);return el},querySelector:$,querySelectorAll:$$,addEventListener:noop,visibilityState:'visible'};
document.activeElement=document.body;
const vv={height:844,width:390,offsetTop:0,offsetLeft:0,addEventListener:noop};
const socket=()=>({readyState:1,send:v=>sent.push(JSON.parse(v)),close:noop});
const context=vm.createContext({document,window:{innerHeight:844,innerWidth:390,visualViewport:vv,addEventListener:noop},navigator:{userAgent:'iPhone',maxTouchPoints:5},
  atob,localStorage:{getItem:()=>null,setItem:noop},performance:{now:()=>100},TextEncoder,Blob,AbortController,console,
  URL:{createObjectURL:()=>'',revokeObjectURL:noop},setTimeout:(fn,ms)=>{timers.set(++serial,{fn,ms});return serial},clearTimeout:i=>timers.delete(i),setInterval:()=>++serial,clearInterval:noop,
  requestAnimationFrame:fn=>{fn();return ++serial},cancelAnimationFrame:noop,fetch:()=>new Promise(noop),WebSocket:class{}});
const run=s=>vm.runInContext(s,context);run(app);const state=run('state');
const click=el=>el.onclick({target:el,isTrusted:true,cancelable:true,preventDefault:noop,stopPropagation:noop});
const keys=()=>sent.filter(e=>e.type==='input'&&e.kind==='key').map(e=>[e.key,e.down]);
const visible=id=>!$('#'+id).classList.contains('hidden');
const findKey=k=>elements.find(e=>e.dataset.key===k),modifier=k=>elements.find(e=>e.dataset.modifier===k);

// Small real PNGs with different pixels and sizes, matching the installed host's wire format.
const {deflateSync}=require('node:zlib');
function png(w,h,color){
  const crc=buffer=>{let n=-1;for(const b of buffer){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)}return (n^-1)>>>0};
  const chunk=(type,bytes)=>{const data=Buffer.concat([Buffer.from(type),bytes]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(bytes.length);tail.writeUInt32BE(crc(data));return Buffer.concat([head,data,tail])};
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
  const pixels=Buffer.alloc((w*4+1)*h);for(let y=0;y<h;y++)for(let x=0;x<w;x++)Buffer.from([...color,255]).copy(pixels,y*(w*4+1)+1+x*4);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
const square={png:png(32,32,[255,255,255]),w:32,h:32,hot_x:15,hot_y:15};
const wide={png:png(64,24,[0,0,0]),w:64,h:24,hot_x:17,hot_y:11};
const packet=(native,extra={})=>{context.message={type:'cursor_state',shape:'arrow',interactive_desktop:true,secure_desktop:false,native_cursor:native,...extra};run("handleMessage({data:JSON.stringify(message)},'111111','test',null)")};
const complete=()=>{const pending=state.cursorNativePending;assert(pending,'expected pending PNG');pending.image.naturalWidth=pending.w;pending.image.naturalHeight=pending.h;pending.image.onload();return pending};
state.connected=true;state.ws=socket();state.remoteW=1920;state.remoteH=1080;
run("videoPaused=false;showView('sessionView')");
const cursor=$('#mouseCursor'),inputPackets=()=>sent.filter(p=>p.type==='input').length;
const beforeInput=inputPackets();
packet(square);assert.equal(state.cursorShape,'arrow');assert.equal(state.cursorNative,null);
const first=complete();assert.equal(state.cursorNative,first);assert.equal(cursor.dataset.source,'windows');
assert.equal(cursor.firstElementChild,first.image);assert.equal(first.image.src,'data:image/png;base64,'+square.png);
const imageCount=images.length;packet({...square});assert.equal(images.length,imageCount,'unchanged cursor must not decode again');

// Different custom application cursors commonly share the generic shape "arrow".
packet(wide);assert.equal(state.cursorShape,'arrow');assert.equal(state.cursorNative,null);
assert.equal(cursor.dataset.source,'vector','old art must not remain while a different cursor is loading');
complete();assert.equal(cursor.dataset.source,'windows');
for(const zoom of [1,2,4]){
  state.zoom=zoom;state.panX=13;state.panY=-7;state.cursor={x:.37,y:.61};run('updateCursorVisual()');
  const m=run('cursorMetrics(state.cursorShape,state.zoom,state.cursorNative)'),g=run('remoteImageGeometry(fitImageBase(),state.zoom,state.panX,state.panY)');
  assert.equal(parseFloat(cursor.style.width),m.width);assert.equal(parseFloat(cursor.style.height),m.height);
  assert(Math.abs(m.width/m.height-wide.w/wide.h)<1e-12,'native art must retain its aspect ratio');
  assert(Math.abs(parseFloat(cursor.style.left)+m.hotX-g.left-state.cursor.x*g.width)<1e-7);
  assert(Math.abs(parseFloat(cursor.style.top)+m.hotY-g.top-state.cursor.y*g.height)<1e-7);
}
assert.equal(inputPackets(),beforeInput,'cursor art must not move, click or resize the remote desktop');

// Legacy hosts, explicit removals and partial telemetry use the vector fallback.
run("applyCursorState({shape:'size_we'})");assert.equal(state.cursorNative,null);assert.equal(cursor.dataset.source,'vector');
assert.equal(cursor.dataset.shape,'size_we');assert.equal(cursor.innerHTML,run("cursorMarkup('size_we')"));
for(const name of ['size_ns','size_nwse','size_nesw','size_all','cross','ibeam','hand','wait','appstarting','up','forbidden','help']){
  context.shape=name;run('applyCursorState({shape})');assert.equal(cursor.dataset.shape,name);assert.notEqual(run('cursorMarkup(shape)'),run("cursorMarkup('arrow')"));
}
for(const [id,name] of [[32516,'up'],[32648,'forbidden'],[32651,'help']])assert.equal(run('normalizeCursorShape('+id+')'),name);
packet(square);complete();packet(null);assert.equal(state.cursorNative,null);
packet(square);complete();run('applyCursorState({interactive_desktop:false})');assert.equal(state.cursorNative,null);

// A text-focus message must retain native art rather than replace it with an I-beam.
packet(square,{type:'text_focus',editable:true});assert(state.cursorNativePending);complete();
assert.equal(cursor.dataset.source,'windows');assert.equal(state.cursorShape,'arrow');run('closeRemoteKeyboard()');

// Invalid input cannot load external images, expand the cursor, or inject markup.
for(const invalid of [null,{},'https://example.com/cursor.png',{...square,png:'data:image/svg+xml,<svg onload=alert(1)>'},
  {...square,png:square.png+'!'},{...square,png:'A'.repeat(53340)},{...square,w:97},{...square,h:0},
  {...square,w:'32'},{...square,hot_x:-1},{...square,hot_y:32},{...square,hot_x:1.2},
  {...square,w:31},{...square,h:31}]){
  const count=images.length;packet(invalid);assert.equal(state.cursorNative,null);assert.equal(state.cursorNativePending,null);assert.equal(images.length,count);
}
packet(square,{interactive_desktop:false});assert.equal(state.cursorNativePending,null);
packet(square);const damaged=state.cursorNativePending;damaged.image.onerror();assert.equal(state.cursorNative,null);assert.equal(cursor.dataset.source,'vector');
packet(square);const mismatch=state.cursorNativePending;mismatch.image.naturalWidth=64;mismatch.image.naturalHeight=64;mismatch.image.onload();assert.equal(state.cursorNative,null);

// Stale asynchronous decodes must not overwrite newer art or another session.
packet(square);const oldLoad=state.cursorNativePending.image.onload;
packet(wide);complete();oldLoad();assert.equal(state.cursorNative.w,64);
packet(square);const oldSocketLoad=state.cursorNativePending.image.onload;
state.ws=socket();oldSocketLoad();assert.equal(state.cursorNative,null);packet(square);complete();assert.equal(state.cursorNative.socket,state.ws);

packet(wide);const beforeSecureLoad=state.cursorNativePending.image.onload;
packet(square,{secure_desktop:true});assert.equal(state.cursorNative,null);assert.equal(state.cursorNativePending,null);beforeSecureLoad();assert.equal(state.cursorNative,null);
packet(square,{secure_desktop:false,portable_blocked:true});assert.equal(state.cursorNativePending,null);
packet(null,{secure_desktop:false,portable_blocked:false});run('videoPaused=false');
packet(square);const afterResetLoad=state.cursorNativePending.image.onload;run('resetVideo()');afterResetLoad();assert.equal(state.cursorNative,null);assert.equal(state.cursorNativePending,null);
run('videoPaused=false');packet(square);complete();run('beginHostHandoff(false,true)');assert.equal(state.cursorNative,null);
run('clearHostHandoff();videoPaused=false');packet(square);complete();run('disconnect()');assert.equal(state.cursorNative,null);assert.equal(state.cursorNativePending,null);
console.log('OK: native Windows/custom app cursors, PNG validation/decoding, aspect ratio, exact hotspot through zoom, legacy fallback, focus, stale packets and session/desktop transitions.');

