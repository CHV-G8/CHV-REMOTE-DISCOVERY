'use strict';
// Offline integration test for the Web viewer: isolated DOM, clock, JPEG events and socket.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync('docs/app.js','utf8');
const html=fs.readFileSync('docs/index.html','utf8');
const noop=()=>{};
const events=[],els={},refs=new Set(),raf=[],intervals=new Map();
let now=100,serial=0;
const element=()=>({style:{setProperty:noop,removeProperty:noop},dataset:{},classList:{remove:noop,add:noop,contains:()=>false,toggle:noop},value:'',appendChild:noop,
  querySelector:()=>element(),setAttribute:noop,addEventListener:noop,removeAttribute(k){delete this[k]},
  getBoundingClientRect:()=>({top:0,left:0,width:640,height:480}),blur:noop,focus:noop,matches:()=>false,
  getContext:()=>({fillRect:noop,drawImage:noop}),toDataURL:()=>'jpeg'});
const $=s=>{
  if(/^#[\w-]+$/.test(s))assert(html.includes('id="'+s.slice(1)+'"'),s);
  return els[s]??=element()
};
const doc={body:element(),documentElement:element(),createElement:element,addEventListener:noop,querySelector:$,querySelectorAll:()=>[],visibilityState:'visible'};
const context=vm.createContext({document:doc,window:{addEventListener:noop,innerHeight:720},navigator:{},TextEncoder,performance:{now:()=>now},Blob,
  URL:{createObjectURL:()=>{let url='blob:'+(++serial);refs.add(url);return url},revokeObjectURL:v=>refs.delete(v)},
  localStorage:{getItem:()=>null,setItem:noop},setTimeout:()=>++serial,clearTimeout:noop,
  setInterval:(fn,ms)=>{intervals.set(++serial,{fn,ms});return serial},clearInterval:id=>intervals.delete(id),
  requestAnimationFrame:fn=>{raf.push(fn);return ++serial},cancelAnimationFrame:noop,AbortController,fetch:()=>new Promise(noop),
  WebSocket:class{readyState=1;send(v){events.push(JSON.parse(v))}close(){this.readyState=3}},
  console
});
const run=src=>vm.runInContext(src,context);
run(app);
const state=run('state'),img=$('#remoteScreen'),placeholder=$('#screenPlaceholder');
const pause=()=>run('videoPaused'),watchers=()=>[...intervals.values()].filter(x=>x.ms===500);
const tick=dt=>{now+=dt;for(const {fn} of watchers())fn()};
const send=obj=>state.ws.onmessage({data:JSON.stringify(obj)});
const packet=(w=640)=>state.ws.onmessage({data:Uint8Array.of(70,0,0,w>>8,w&255,0,0,1,224,255,216,255,217).buffer});
const decode=()=>{img.naturalWidth=640;img.naturalHeight=480;now+=35;img.onload()};
const ready=()=>{packet();decode();assert.equal(img.style.visibility,'visible');assert(!pause())};
const count=type=>events.filter(e=>e.type===type).length;
const recoveries=()=>events.filter(e=>e.type==='screen_profile'&&e.reason==='video_recovery');
async function connect(){
  $('#remoteId').value='111111';$('#remotePassword').value='mock';
  run("settings.autoAudio=settings.autoMic=false;state.relay='mock';state.relayOnline=true;state.relayCheckedAt=Date.now()");
  await run('connect()');
  send({type:'ready',paired:true});
  send({type:'permission_state',privileged:true,audio:false,microphone:false});
  assert(pause());assert.equal(watchers().length,1);ready();
}
(async()=>{
  await connect();
  const ws=state.ws;
  assert.equal(run("sendClipboardText('blocked')"),false);
  send({type:'permission_state',privileged:true,audio:false,microphone:false,clipboard:true,files:true});
  assert.equal(run("sendClipboardText('Olá, ação!')"),true);
  assert.deepEqual(events.find(e=>e.type==='clipboard_text_push'),{type:'clipboard_text_push',text:'Olá, ação!'});
  assert.equal(run("sendClipboardText('stale',{})"),false);
  const sent=[],oldSend=ws.send.bind(ws);
  ws.send=v=>{if(typeof v==='string'){oldSend(v);sent.push(JSON.parse(v))}else sent.push(v)};
  context.testFiles=[{name:'um.txt',size:0},{name:'dois.txt',size:0}];
  await run('sendFiles(testFiles,true)');
  ws.send=oldSend;
  const offers=sent.filter(x=>x.type==='file_offer');
  assert.equal(offers.length,2);assert.equal(offers[0].clipboard,true);assert.equal(offers[1].clipboard,true);
  assert.equal(offers[0].batch_id,offers[1].batch_id);
  assert.equal(offers[0].batch_final,false);assert.equal(offers[1].batch_final,true);
  assert.equal(sent.filter(x=>ArrayBuffer.isView(x)&&x[0]===68).length,2);
  assert.equal(state.fileSending,false);
  {
  for(const id of ['clipboardSheet','keyboardClipboardBtn','actionClipboardBtn']){assert(!html.includes('id="'+id+'"'));assert(!app.includes("$('#"+id+"')"))}
  $('#sessionView').classList.contains=name=>name==='active';
  let prevented=0;
  context.pasteEvent={isTrusted:true,target:$('#screenWrap'),preventDefault:()=>prevented++,clipboardData:{files:[],items:[],types:['text/plain'],getData:t=>t==='text/plain'?'Texto direto ç':''}};
  const before=count('clipboard_text_push');run('pasteLocalEvent(pasteEvent)');
  assert.equal(count('clipboard_text_push'),before+1);assert.equal(prevented,1);
  assert.equal(events.filter(e=>e.type==='clipboard_text_push').at(-1).text,'Texto direto ç');
  run('pasteLocalEvent({...pasteEvent,isTrusted:false})');assert.equal(count('clipboard_text_push'),before+1);
  context.pasteEvent.target=$('#nativeKeyboardInput');
  run('pasteLocalEvent(pasteEvent)');assert.equal(count('clipboard_text_push'),before+2);
  context.nativeInputEvent={isTrusted:true,inputType:'insertFromPaste',target:$('#nativeKeyboardInput')};
  context.nativeInputEvent.target.value='Texto do iOS';run('nativePasteInput(nativeInputEvent)');
  assert.equal(count('clipboard_text_push'),before+3);
  context.navigator.clipboard={readText:async()=>'Texto do botão'};
  await run('readLocalClipboard()');
  assert.equal(count('clipboard_text_push'),before+4);
  assert.equal(events.filter(e=>e.type==='clipboard_text_push').at(-1).text,'Texto do botão');
  context.navigator.clipboard={readText:()=>new Promise(resolve=>context.finishClipboard=resolve)};
  const pendingPaste=run('readLocalClipboard()');run('cancelLocalPaste()');context.finishClipboard('Não enviar');await pendingPaste;
  assert.equal(count('clipboard_text_push'),before+4);
  $('#sessionView').classList.contains=()=>false;
  // Direct paste of real File objects must not depend on any custom button.
  $('#sessionView').classList.contains=name=>name==='active';
  const fileEvents=[],saveSend=ws.send.bind(ws);
  ws.send=v=>{if(typeof v==='string'){saveSend(v);fileEvents.push(JSON.parse(v))}else fileEvents.push(v)};
  context.filePaste={isTrusted:true,target:$('#screenWrap'),preventDefault:noop,clipboardData:{files:[{name:'teste.txt',size:0}],items:[],types:['Files'],getData:()=>''}};
  run('pasteLocalEvent(filePaste)');
  for(let step=0;step<20&&state.fileSending;step++)await Promise.resolve();
  ws.send=saveSend;
  assert.equal(state.fileSending,false);
  assert.equal(fileEvents.filter(e=>e.type==='file_offer').length,1);
  assert.equal(fileEvents.find(e=>e.type==='file_offer').clipboard,true);
  assert.equal(fileEvents.filter(x=>ArrayBuffer.isView(x)&&x[0]===68).length,1);
  $('#sessionView').classList.contains=()=>false;
  {
    $('#sessionView').classList.contains=name=>name==='active';
    let reads=0;context.navigator.clipboard={readText:async()=>{reads++;return 'Texto copiado no celular'}};
    const before=count('clipboard_text_push');
    assert.equal(run("showPasteContext({x:.5,y:.5})"),true);
    assert.equal(reads,0);
    run('acceptContextPaste()');
    await Promise.resolve();await Promise.resolve();
    assert.equal(reads,1);assert.equal(count('clipboard_text_push'),before+1);
    assert.equal(events.filter(e=>e.type==='clipboard_text_push').at(-1).text,'Texto copiado no celular');
    run("showPasteContext({x:.5,y:.5});hidePasteContext();acceptContextPaste()");
    assert.equal(reads,1);
    const beforeRight=count('input');
    run("showPasteContext({x:.5,y:.5});acceptContextRightClick()");
    assert.equal(reads,1);assert.equal(count('input'),beforeRight+2);
    $('#sessionView').classList.contains=()=>false;
    console.log('OK: colar no ponto do toque, sem ler clipboard no clique direito');
  }
  console.log('OK: colagem direta de texto e arquivo, sem botões adicionais');
  }
  send({type:'permission_state',privileged:true,audio:false,microphone:false,clipboard:false,files:false});
  assert.equal(run("sendClipboardText('blocked')"),false);
  events.length=0;
  console.log('OK: clipboard explícito, Unicode, permissões e isolamento de sessão');
  // Physical input is scoped to the remote image on the ordinary desktop.
  const wrap=$('#screenWrap'),inputEvents=()=>events.filter(x=>x.type==='input');
  $('#sessionView').classList.contains=name=>name==='active';
  wrap.focus=()=>doc.activeElement=wrap;
  wrap.blur=()=>doc.activeElement=null;
  const mouse={pointerId:18,pointerType:'mouse',target:wrap,button:0,buttons:0,clientX:320,clientY:120,preventDefault:noop};
  const key={target:wrap,key:'a',preventDefault:noop};
  context.mouse=mouse;context.key=key;
  events.length=0;
  run('screenKeyDown(key);pointerMove({...mouse,clientX:-5});pointerMove({...mouse,pointerType:"touch"});flushMouseMove()');
  assert.equal(count('input'),0);
  run('pointerMove(mouse);pointerMove({...mouse,clientX:480});flushMouseMove()');
  assert.equal(count('input'),1);
  assert.deepEqual(inputEvents()[0],{type:'input',kind:'mouse',action:'move',x:.75,y:.25,buttons:0});
  run('pointerDown({...mouse,buttons:1});pointerUp(mouse)');
  assert.equal(doc.activeElement,wrap);
  assert.deepEqual(inputEvents().slice(-3).map(e=>e.action),['down','move','up']);
  send({type:'text_focus',editable:false});
  events.length=0;
  run('screenKeyDown(key);screenKeyDown({...key,key:"ArrowDown"})');
  assert.deepEqual(inputEvents().map(e=>[e.key,e.down]),[['a',true],['a',false],['down',true],['down',false]]);
  events.length=0;
  run('screenKeyDown({...key,ctrlKey:true});screenKeyDown({...key,target:document.body});screenKeyDown({...key,isComposing:true})');
  doc.activeElement=$('#remotePassword');run('screenKeyDown(key)');
  assert.equal(count('input'),0);
  console.log('OK: mouse físico sem clique, foco, setas e isolamento dos campos locais');
  run("pointerDown({...mouse,buttons:1});toggleModifier('ctrl',document.body);pointerMove({...mouse,clientX:420,buttons:1})");
  events.length=0;
  run('resetViewerInput()');
  assert.deepEqual(inputEvents().map(e=>e.action||[e.key,e.down]),['up',['ctrl',false]]);
  assert.equal(state.pendingMouseMove,null);assert(!state.pointers.size&&!state.modifiers.size&&!state.pressedMouse.size);
  assert.equal(state.ws,ws);assert(!pause());
  events.length=0;run("pointerUp(mouse);flushMouseMove()");assert.equal(count('input'),0);
  run("pointerDown({...mouse,buttons:1});pointerUp(mouse)");assert.equal(count('input'),3);
  events.length=0;
  send({type:'cursor_state',secure_desktop:true,portable_blocked:true});
  run('screenKeyDown(key);pointerMove(mouse);flushMouseMove()');run('resetViewerInput()');
  assert.equal(count('input'),0);assert(state.portableBlocked);
  send({type:'cursor_state',secure_desktop:false,portable_blocked:false});ready();
  events.length=0;
  console.log('OK: reinício sem repetir clique, manter sessão e respeitar bloqueio');
  doc.visibilityState='hidden';run('pointerMove(mouse);flushMouseMove()');doc.visibilityState='visible';
  run('pointerDown({...mouse,buttons:1,clientX:680});pointerMove(mouse);leaveViewer();flushMouseMove();screenKeyDown(key)');
  assert.equal(count('input'),0);
  run("applyPointerMode('touch');pointerDown({...mouse,pointerType:'touch'});pointerUp({...mouse,pointerType:'touch'})");
  assert.deepEqual(inputEvents().map(e=>e.action),['down','up']);
  events.length=0;run("applyPointerMode('mouse')");
  console.log('OK: aba oculta, margem, perda de foco e toque único');
  // R21: touch-as-mouse sensitivity follows rendered zoom, without changing physical mouse.
  const f=run('fitImageBase()');
  const d1=run('relativeCursorDelta(30,-30,fitImageBase(),1)');
  assert.equal(d1.x,30/Math.max(150,f.wrapW*.78));
  assert.equal(d1.y,-30/Math.max(150,f.wrapH*.78));
  const d4=run('relativeCursorDelta(30,-30,fitImageBase(),4)');
  assert(d4.x*f.width*4<=25.500001);
  assert(Math.abs(d4.y*f.height*4)<=25.500001);
  run('state.zoom=4;state.panX=state.panY=0;{const f=fitImageBase(),margin=Math.max(38,Math.min(82,f.wrapW*.15));state.cursor={x:.5+(f.wrapW/2-margin-5)/(f.width*4),y:.5}}applyTransform()');
  const panBefore=state.panX,cursorBefore=state.cursor.x;
  // Reference silhouettes, monotonic size and unchanged hotspot.
  assert.equal(run("cursorMetrics('arrow',1).size"),30);
  assert.equal(run("cursorMetrics('arrow',4).size"),20.3);
  assert(html.includes(run("cursorMarkup('arrow')")));
  const cursor=$('#mouseCursor');
  for(const shape of ['arrow','ibeam','hand','size_we','size_ns','size_nwse','size_nesw','cross','size_all','wait','appstarting']){
    let last=Infinity;
    for(const z of [1,1.5,2,3,4]){
      const m=run('cursorMetrics('+JSON.stringify(shape)+','+z+')');
      assert(m.size<last);last=m.size;
      assert(m.hotX>=0&&m.hotX<=m.size&&m.hotY>=0&&m.hotY<=m.size);
    }
    send({type:'cursor_state',shape});
    const m=run('cursorMetrics('+JSON.stringify(shape)+',state.zoom)');
    const g=run('remoteImageGeometry(fitImageBase(),state.zoom,state.panX,state.panY)');
    assert.equal(parseFloat(cursor.style.width),m.size);
    assert(Math.abs(parseFloat(cursor.style.left)+m.hotX-g.left-state.cursor.x*g.width)<1e-7);
    assert(Math.abs(parseFloat(cursor.style.top)+m.hotY-g.top-state.cursor.y*g.height)<1e-7);
  }
  send({type:'cursor_state',shape:'arrow'});
  assert.equal(run("normalizeCursorShape('nwse-resize')"),'size_nwse');
  assert.equal(run("normalizeCursorShape('unknown')"),'arrow');
  assert(run("cursorMarkup('arrow')").includes('L20.2 18.4'));
  assert(run("cursorMarkup('hand')").includes('M14.3 5.5V13.9'));
  assert(run("cursorMarkup('ibeam')").includes('M10.6 3.2Q12.3 4'));
  console.log('OK: cursores Windows, escala progressiva e ponto de clique');
  const box=run('imageBox()');assert.equal(parseFloat(img.style.width),box.width);
  assert.equal(parseFloat(img.style.height),box.height);
  assert.equal(parseFloat(img.style.left),box.left);
  assert.equal(parseFloat(img.style.top),box.top);
  assert(!$('#screenViewport').style.transform);
  const center=run('normalizedPoint('+String(box.left+box.width/2)+','+String(box.top+box.height/2)+')');
  assert(Math.abs(center.x-.5)<1e-9&&Math.abs(center.y-.5)<1e-9);
  assert.equal(box.width,f.width*4);
  assert.equal(box.height,f.height*4);
  context.touch={...mouse,pointerType:'touch',pointerId:29,clientX:320,clientY:240};
  run('pointerDown(touch);pointerMove({...touch,clientX:350});flushMouseMove();pointerUp({...touch,clientX:350})');
  assert(Math.abs(state.cursor.x-cursorBefore-d4.x)<1e-9);
  assert(state.panX<panBefore);
  assert(Math.abs(state.panX-panBefore)<=25.500001);
  run('resetViewTransform()');
  assert.equal(parseFloat(img.style.width),f.width);assert.equal(parseFloat(img.style.height),f.height);
  events.length=0;
  console.log('OK: zoom 400%, movimento relativo suave e retorno a 100%');
  run("settings.quality='quality';state.zoom=4;state.decodeMs=0;state.profileKey='';sendAdaptiveStreamProfile('zoom')");
  const profile=events.filter(e=>e.type==='stream_tuning').at(-1);
  assert.equal(profile.width,5120);assert.equal(profile.jpeg_quality,96);assert.equal(profile.subsampling,0);
  const fastProfile=run("videoProfile('quality',4,0,0)"),loadProfile=run("videoProfile('quality',4,50,2)");
  assert.equal(fastProfile.fps,40);assert.equal(loadProfile.fps,20);
  assert.equal(loadProfile.width,fastProfile.width);assert.equal(loadProfile.height,fastProfile.height);
  assert.equal(loadProfile.subsampling,0);assert.equal(loadProfile.jpeg_quality,92);
  const profilesBefore=count('stream_tuning');run('noteInteraction();noteInteraction()');
  assert.equal(count('stream_tuning'),profilesBefore);
  run("settings.quality='balanced';resetViewTransform();sendAdaptiveStreamProfile('reset')");
  run('state.audioEnabled=true;state.remotePermissions.audio=true;state.canAdmin=true;syncAudioFeatures()');
  assert(events.some(e=>e.type==='audio_start'));
  run('state.remotePermissions.audio=false');assert.equal(run('audioAllowed(65)'),false);
  run('state.audioEnabled=false;stopAudioSources();state.remotePermissions.audio=false');
  events.length=0;
  const tally=()=>Array.from(run('[clickCount,keyCount]'));
  const [m0,k0]=tally();
  run("clickAt({x:.5,y:.5});tapKey('j')");
  $('#sessionSettingsBtn').onclick();
  assert.deepEqual(tally(),[m0+1,k0+1]);
  assert(!html.includes('id="inputTotals"')&&!html.includes('id="sessionFullscreenBtn"')&&!html.includes('id="resetViewerInput"'));
  run('closeAllSheets()');
  send({type:'cursor_state',secure_desktop:true,portable_blocked:true});
  ready();events.length=0;
  tick(500);ready();
  assert.equal(count('cursor_probe'),1);
  tick(1000);ready();tick(1000);ready();
  assert.equal(count('cursor_probe'),1);
  tick(1000);ready();assert.equal(count('cursor_probe'),2);
  run("tapKey('x');clickAt({x:.5,y:.5})");assert.equal(count('input'),0);
  assert.deepEqual(tally(),[m0+1,k0+1]);
  doc.visibilityState='hidden';tick(2000);ready();tick(1500);ready();
  assert.equal(count('cursor_probe'),2);doc.visibilityState='visible';
  send({type:'cursor_state',secure_desktop:false,portable_blocked:false});
  run("tapKey('x')");assert.equal(count('input'),0);
  ready();tick(500);assert.equal(count('input'),0);assert.equal(state.ws,ws);
  run("tapKey('j')");assert.equal(count('input'),2);assert.deepEqual(tally(),[m0+1,k0+2]);
  events.length=0;
  console.log('OK: vídeo ativo, estado restrito, nova consulta, sem repetir entradas, totais da sessão');
  ready();assert(!pause()); // normal static desktop
  $('#actionCadBtn').onclick();send({type:'secure_attention_result',ok:true});
  packet();assert(pause());assert(!state.frameDecoding);
  packet(720);decode();assert(!pause());assert.equal(state.remoteW,720);ready();
  $('#actionCadBtn').onclick();send({type:'secure_attention_result',ok:true});
  for(let i=0;i<4;i++){tick(1000);packet();assert(pause())}
  tick(3500);ready(); // desktop igual depois de uma interrupção real
  events.length=0;
  console.log('OK: repetição legítima em tela estática e descarte da imagem anterior após Ctrl+Alt+Del');
  packet();let late=img.onload;
  $('#actionCadBtn').onclick();assert.equal(count('secure_attention_request'),1);
  send({type:'secure_attention_result',ok:true});
  late();assert(pause());assert.equal(img.style.visibility,'hidden');assert.equal(placeholder.style.display,'flex');
  const n=count('input');
  run("tapKey('x');clickAt({x:.5,y:.5});sendCtrlAltDel();captureRemoteScreen()");assert.equal(count('input'),n);assert.equal(count('secure_attention_request'),1);
  packet();assert(!state.frameDecoding);assert(pause());
  send({type:'cursor_state',secure_desktop:true});tick(3500);assert.equal(recoveries().length,1);
  assert.equal(state.ws,ws);assert(state.connected);assert.match($('#screenPlaceholder span').textContent,/serviço administrativo/);
  send({type:'cursor_state',secure_desktop:false});assert(pause());ready();
  run("tapKey('a')");assert.equal(count('input'),n+2);
  // An explicitly authorized installed host can send secure frames; portable cannot take input.
  send({type:'cursor_state',secure_desktop:true,portable_blocked:false});packet(720);decode();
  const before=count('input');run("tapKey('a')");assert.equal(count('input'),before+2);
  send({type:'cursor_state',secure_desktop:true,portable_blocked:true});packet(720);decode();
  run("tapKey('a')");assert.equal(count('input'),before+2);
  const rc=recoveries().length;tick(3500);assert.equal(recoveries().length,rc);
  send({type:'cursor_state',secure_desktop:false,portable_blocked:false});ready();
  // Keep the independent recovery assertions below scoped to the next outage.
  for(let i=events.length-1;i>=0;i--)if(events[i].reason==='video_recovery')events.splice(i,1);
  console.log('OK: transição, quadro antigo, pausa de entrada, retorno na mesma conexão');
  tick(2999);assert(!pause());tick(1);assert(pause());assert.equal(recoveries().length,1);assert.equal(recoveries()[0].type,'screen_profile');
  tick(5999);assert.equal(recoveries().length,1);tick(1);assert.equal(recoveries().length,2);
  ready();assert.equal(count('secure_attention_request'),1);
  console.log('OK: perda de vídeo, intervalo crescente e recuperação sem novo comando');
  packet();img.onerror();assert(pause());packet(0);assert(!state.frameDecoding);
  state.ws.onmessage({data:Uint8Array.of(70,0,0,1,2,0,0,1,2,0,0).buffer});assert(!state.frameDecoding);
  ready();
  packet();late=img.onload;packet(821);packet(825);tick(3300);assert(pause());late();assert(pause());decode();assert.equal(state.remoteW,825);assert(!pause());
  console.log('OK: JPEG inválido, tamanho nulo, decodificação travada e fila mais recente');
  packet();packet(815);decode();packet(818);raf.splice(0).forEach(fn=>fn());decode();assert.equal(state.remoteW,818);
  packet();packet(850);decode();
  send({type:'cursor_state',secure_desktop:true});raf.splice(0).forEach(fn=>fn());assert(pause());assert(!state.frameDecoding);
  send({type:'cursor_state',secure_desktop:false});ready();
  run("settings.pointerMode='touch'");$('#keyboardCadBtn').onclick();send({type:'secure_attention_result',ok:false});assert(!pause());
  tick(3400);assert(pause());ready();
  console.log('OK: fila de pintura cancelada, modo toque e comando negado');
  packet();late=img.onload;run('disconnect()');assert.equal(refs.size,0);assert.equal(watchers().length,0);
  await connect();const newUrl=img.src;
  assert.deepEqual(tally(),[0,0]);
  late();ws.onmessage({data:JSON.stringify({type:'secure_attention_result',ok:true})});ws.onclose();
  assert.equal(img.src,newUrl);assert(!pause());assert(state.connected);
  state.ws.onclose();assert(!state.connected);assert.equal(watchers().length,0);assert.equal(refs.size,0);
  console.log('OK: troca de sessão, isolamento dos eventos antigos e liberação de recursos');
})().catch(e=>{console.error(e);process.exitCode=1});
