'use strict';
// Exercise the real viewer with focus events, a mobile viewport and its socket protocol.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('docs/index.html','utf8'),app=fs.readFileSync('docs/app.js','utf8');
const sw=fs.readFileSync('docs/sw.js','utf8');
const version=html.match(/app\.js\?v=([\d.]+)/)[1];
assert(html.includes('app.css?v='+version));
assert(app.includes('sw.js?v='+version));
assert(sw.includes('chv-remote-pwa-original-r'+version));
assert(sw.includes('app.js?v='+version)&&sw.includes('app.css?v='+version));
const noop=()=>{},elements=[],ids=new Map(),timers=new Map(),sent=[];
let serial=0,document;
function element(tag='div',attrs={}){
  const classes=new Set((attrs.class||'').split(/\s+/).filter(Boolean)),props={},listeners={};
  const el={tagName:tag.toUpperCase(),id:attrs.id||'',dataset:{},value:'',textContent:'',listeners,
    style:{setProperty:(k,v)=>props[k]=v,removeProperty:k=>delete props[k],getPropertyValue:k=>props[k]||''},
    classList:{contains:k=>classes.has(k),add:(...v)=>v.forEach(k=>classes.add(k)),remove:(...v)=>v.forEach(k=>classes.delete(k)),toggle(k,on){on??=!classes.has(k);on?classes.add(k):classes.delete(k);return on}},
    setAttribute(k,v){attrs[k]=String(v)},getAttribute:k=>attrs[k]??null,removeAttribute:k=>delete attrs[k],
    addEventListener(t,cb){(listeners[t]??=[]).push(cb)},appendChild:noop,remove:noop,
    dispatch(t,extra={}){const e={target:el,isTrusted:true,preventDefault:noop,stopPropagation:noop,...extra};for(const cb of listeners[t]||[])cb(e)},
    focus(){if(document.activeElement===el)return;const old=document.activeElement;document.activeElement=el;old?.dispatch('blur');el.dispatch('focus')},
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
document={body:element('body'),documentElement:element('html'),createElement:()=>element(),querySelector:$,querySelectorAll:$$,addEventListener:noop,visibilityState:'visible'};
document.activeElement=document.body;
const vv={height:844,width:390,offsetTop:0,offsetLeft:0,addEventListener:noop};
const socket=()=>({readyState:1,send:v=>sent.push(JSON.parse(v)),close:noop});
const context=vm.createContext({document,window:{innerHeight:844,innerWidth:390,visualViewport:vv,addEventListener:noop},navigator:{userAgent:'iPhone',maxTouchPoints:5},
  localStorage:{getItem:()=>null,setItem:noop},performance:{now:()=>100},TextEncoder,Blob,AbortController,console,
  URL:{createObjectURL:()=>'',revokeObjectURL:noop},setTimeout:(fn,ms)=>{timers.set(++serial,{fn,ms});return serial},clearTimeout:i=>timers.delete(i),setInterval:()=>++serial,clearInterval:noop,
  requestAnimationFrame:fn=>{fn();return ++serial},cancelAnimationFrame:noop,fetch:()=>new Promise(noop),WebSocket:class{}});
const run=s=>vm.runInContext(s,context);run(app);const state=run('state');
const click=el=>el.onclick({target:el,isTrusted:true,cancelable:true,preventDefault:noop,stopPropagation:noop});
const keys=()=>sent.filter(e=>e.type==='input'&&e.kind==='key').map(e=>[e.key,e.down]);
const visible=id=>!$('#'+id).classList.contains('hidden');
const findKey=k=>elements.find(e=>e.dataset.key===k),modifier=k=>elements.find(e=>e.dataset.modifier===k);

click($('#quickKeyboardBtn'));assert.equal(state.keyboardMode,'closed');assert.equal(document.activeElement,document.body);
state.ws=socket();state.connected=true;run("videoPaused=false;showView('sessionView')");
click($('#quickKeyboardBtn'));
assert.equal(document.activeElement,$('#nativeKeyboardInput'),'quick access must focus during the click');
assert.equal(state.keyboardMode,'text');assert(visible('keyboardSheet'));assert(!visible('specialKeyboard'));assert.equal(keys().length,0);
assert.equal($('#quickKeyboardBtn').getAttribute('aria-expanded'),'true');assert.equal($('#nativeKeyboardBtn').getAttribute('aria-pressed'),'true');
vv.height=500;vv.offsetTop=16;run('syncKeyboardViewport()');
assert.equal($('#keyboardSheet').style.getPropertyValue('--keyboard-dock-bottom'),'328px');
assert.equal($('#sessionView').style.getPropertyValue('--keyboard-vh'),'500px');
assert.equal($('#sessionView').style.getPropertyValue('--keyboard-dock-height'),'54px');

click($('#specialKeyboardBtn'));assert.equal(state.keyboardMode,'special');assert(visible('specialKeyboard'));assert.equal(document.activeElement,document.body);
assert.equal($('#sessionView').style.getPropertyValue('--keyboard-dock-height'),'286px');
// Remote text-focus reports must not replace the selected special layout.
run('resolveTextFocus(true,false)');assert.equal(document.activeElement,document.body);assert.equal(state.keyboardMode,'special');
for(let i=1;i<=12;i++)click(findKey('f'+i));
assert.deepEqual(keys().slice(0,4),[['f1',true],['f1',false],['f2',true],['f2',false]]);
assert.deepEqual(keys().slice(-2),[['f12',true],['f12',false]]);
for(const k of ['tab','escape','enter','backspace','insert','home','page up','delete','end','page down',' ','print screen','scroll lock','num lock','left','right','up','down']){
  const n=keys().length;click(findKey(k));assert.deepEqual(keys().slice(n),[[k,true],[k,false]]);
}
click(modifier('ctrl'));assert.equal(modifier('ctrl').getAttribute('aria-pressed'),'true');
click($('#nativeKeyboardBtn'));assert.equal(state.keyboardMode,'text');assert(state.modifiers.has('ctrl'),'layout changes preserve explicit modifier selection');
run("nativeBeforeInput({inputType:'insertText',data:'c',preventDefault(){}})");
assert.deepEqual(keys().slice(-3),[['ctrl',true],['c',true],['c',false]]);
click($('#keyboardHideBtn'));assert.deepEqual(keys().slice(-1),[['ctrl',false]]);assert.equal(state.modifiers.size,0);
assert.equal(state.keyboardMode,'closed');assert(!visible('keyboardSheet'));assert.equal(document.activeElement,document.body);
assert(!$('#sessionView').classList.contains('keyboard-docked'));assert.equal($('#quickKeyboardBtn').getAttribute('aria-expanded'),'false');

vv.height=844;vv.offsetTop=0;
click($('#quickKeyboardBtn'));click($('#numericKeyboardBtn'));assert.equal($('#nativeKeyboardInput').getAttribute('inputmode'),'numeric');
click($('#specialKeyboardBtn'));click(modifier('altgr'));assert.deepEqual(keys().slice(-2),[['ctrl',true],['alt',true]]);
click($('#keyboardHideBtn'));assert.deepEqual(keys().slice(-2),[['alt',false],['ctrl',false]]);
for(const k of ['shift','alt','cmd']){
  click($('#quickKeyboardBtn'));click($('#specialKeyboardBtn'));click(modifier(k));click($('#keyboardHideBtn'));assert.deepEqual(keys().slice(-2),[[k,true],[k,false]]);
}

click($('#quickKeyboardBtn'));run('resolveTextFocus(false,false)');assert.equal(document.activeElement,$('#nativeKeyboardInput'),'manual keyboard stays available outside editable controls');
$('#nativeKeyboardInput').blur();const oldBlur=[...timers.values()].find(t=>t.ms===100).fn;
state.ws=socket();click($('#quickKeyboardBtn'));click($('#quickKeyboardBtn'));oldBlur();assert.equal(document.activeElement,$('#nativeKeyboardInput'),'old socket blur must not close a new session keyboard');

click($('#specialKeyboardBtn'));click(modifier('ctrl'));run('suspendRemoteKeyboardForFiles()');
assert.equal(state.keyboardMode,'closed');assert(!visible('keyboardSheet'));assert.deepEqual(keys().slice(-1),[['ctrl',false]]);
state.filePicker={id:1};const n=keys().length;click($('#quickKeyboardBtn'));assert.equal(state.keyboardMode,'closed');assert.equal(keys().length,n);
state.filePicker=null;state.suppressRemoteKeyboard=false;click($('#quickKeyboardBtn'));click($('#specialKeyboardBtn'));
const beforeCad=sent.length;click($('#keyboardCadBtn'));assert(!sent.slice(beforeCad).some(e=>e.type==='secure_attention_request'),'full-control permission remains required');
run("pauseVideo('Aguardando imagem')");assert.equal(state.keyboardMode,'closed');assert(!visible('keyboardSheet'));
const before=keys().length;click($('#quickKeyboardBtn'));click($('#specialKeyboardBtn'));click(findKey('f1'));assert.equal(keys().length,before);assert.equal(state.keyboardMode,'closed');
run('videoPaused=false');state.connected=false;click($('#quickKeyboardBtn'));assert.equal(state.keyboardMode,'closed');
console.log('OK: quick keyboard, native focus, numeric/special layouts, F1–F12, navigation, modifiers, viewport, file picker, session changes and permissions.');
