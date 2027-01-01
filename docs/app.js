'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const store={
  get(k,d){try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}
};
const state={
  ws:null,connected:false,canAdmin:true,relay:null,relayOnline:false,healthBusy:false,healthPromise:null,relayCheckedAt:0,connecting:false,presenceBusy:false,
  onlineCodes:new Set(),presenceKnown:new Set(),incoming:new Map(),audioCtx:null,audioNext:{65:0,77:0},audioSources:new Map(),audioEnabled:false,micEnabled:false,audioRequestAt:0,audioPacketAt:0,
  remoteW:0,remoteH:0,frameAt:0,fps:0,mbps:0,
  pointers:new Map(),gesture:null,pinchActive:false,pressedMouse:new Map(),contextHoldTimer:null,dragging:false,moved:false,
  cursor:{x:.5,y:.5},lastPointer:null,zoom:1,panX:0,panY:0,
  keyboardComposing:false,keyboardMode:'closed',keyboardManual:false,keyboardBlurTimer:null,edgeGesture:null,menuOpen:false,sideControlsVisible:false,sideControlsTimer:null,quickPasswordTarget:null,panGesture:null,
  modifiers:new Set(),ctrlHoldTimer:null,ctrlLong:false,fullscreenFallback:false,sharpTimer:null,lastFocusProbeAt:0,
  currentCode:null,lastThumbAt:0,mouseDragArmTimer:null,mouseDragArmed:false,
  pendingFrame:null,frameDecoding:false,pendingMouseMove:null,mouseMoveRaf:0,decodeMs:0,profileKey:'',profileAt:0,videoTier:0,slowWindows:0,goodWindows:0,statAt:0,statFrames:0,statBytes:0,statPainted:0,metricAt:0,receiveFps:0,
  lastTapAt:0,lastTapPos:null,doubleTapDrag:false,focusProbeTimer:null,keyboardProbeArmed:false,
  interactionBurstTimer:null,interactionBurst:false,postInputTimers:[],
  cursorShape:'arrow',cursorEditable:false,cursorNumeric:false,cursorProbeAt:0,cursorSettleTimer:null,cursorNative:null,cursorNativePending:null,
  remotePath:'',remoteParent:'',remoteEntries:[],remoteSelected:new Set(),receivedReady:[],
  remotePermissions:{audio:true,microphone:true,files:null,clipboard:false,full_control:false},keyboardReframeTimers:[],keyboardTarget:null,
  secureDesktop:false,portableBlocked:false,secureProbeTimers:[],filePicker:null,fileSelectionSocket:null,fileSelectionClipboard:false,clipboardRequest:0,clipboardKeyTimer:null,nativePasteAnchor:null,nativePasteArmed:false,nativePasteTimer:null,desktopClipboardTarget:null,remoteSelection:null,remoteMenuPending:false,remoteCopy:null,filePickerSerial:0,fileReturnTimers:[],suppressRemoteKeyboard:false,fileSending:false,captureBlob:null,captureUrl:null,localExport:false,localExportTimer:null,cadPending:false,cadTimer:null,cadDenied:false
};
const settings=Object.assign({
  quality:'balanced',savePasswords:false,autoAudio:true,autoMic:true,pointerMode:'mouse',theme:'light'
},store.get('settings',{}));
function applyTheme(theme){
  const selected=theme==='dark'?'dark':'light';
  document.documentElement.dataset.theme=selected;
  const color=document.querySelector('meta[name="theme-color"]');
  if(color)color.setAttribute('content',selected==='dark'?'#111216':'#f3f6f9');
  for(const id of ['theme','sessionTheme']){const select=$('#'+id);if(select)select.value=selected}
  return selected;
}
settings.theme=applyTheme(settings.theme);
// WEB32 changes the connection default to audio + remote microphone enabled.
// Migrate existing installs once; afterwards the user's manual choice is preserved.
if(!store.get('web32AudioDefaultsMigrated',false)){
  settings.autoAudio=true;settings.autoMic=true;store.set('settings',settings);store.set('web32AudioDefaultsMigrated',true);
}
let favorites=store.get('favorites',[]);
let history=store.get('history',[]);
let thumbnails=store.get('thumbnails',{});

function toast(msg){
  const t=$('#toast');t.textContent=msg;t.classList.remove('hidden');
  clearTimeout(toast._t);
  // A browser-required copy confirmation must survive unrelated status messages.
  const retry=state.remoteCopy?.retryButton;
  if(retry){t.appendChild(retry);return}
  if(state.remoteCopy)return;
  toast._t=setTimeout(()=>t.classList.add('hidden'),3000);
}
function cleanId(v){return (v||'').replace(/\D/g,'').slice(0,6)}
const hostHandoff={active:false,awaitPermission:false,liveVideo:false,timer:null,socket:null};
function clearHostHandoff(){
  if(hostHandoff.timer)clearTimeout(hostHandoff.timer);
  hostHandoff.active=false;hostHandoff.awaitPermission=false;hostHandoff.liveVideo=false;
  hostHandoff.timer=null;hostHandoff.socket=null;
}
function beginHostHandoff(waitPermission=false,liveVideo=false){
  if(!state.connected||state.ws?.readyState!==1)return;
  if(waitPermission)hostHandoff.awaitPermission=true;
  if(liveVideo)hostHandoff.liveVideo=true;
  if(!hostHandoff.active){
    clearNativeCursor();
    hostHandoff.active=true;hostHandoff.socket=state.ws;
    hostHandoff.timer=setTimeout(()=>{
      if(hostHandoff.active&&hostHandoff.socket===state.ws){
        disconnect();toast('O computador não retomou o envio de imagem após o login.');
      }
    },120000);
    state.pendingMouseMove=null;state.pressedMouse.clear();state.modifiers.clear();
    state.pointers.clear();state.dragging=false;
    cancelLocalPaste();clearRemoteCopy();closeDesktopClipboardMenu();
    stopAudioSources();resetMonitorSelection();clearAllFileBuffers();
    state.fileSending=false;state.fileSelectionSocket=null;
    closeAllSheets();closeEdgeMenu();
    if(!hostHandoff.liveVideo)waitForVideo('Aguarde, o sistema está iniciando…');
    if(!waitPermission)wsSend({type:'permission_state_request'});
  }
  setStatus(hostHandoff.liveVideo?'Conectado':'Aguarde, o sistema está iniciando…');
}
function resumeHostImage(){
  if(!hostHandoff.active)return;
  clearHostHandoff();setStatus('Conectado');
  requestDisplayInfo();sendAdaptiveStreamProfile('host_ready');syncAudioFeatures();
}
function clearAllFileBuffers(){
  state.incoming.clear();state.remoteSelected.clear();state.receivedReady=[];
}

function inputAllowed(){return !hostHandoff.active&&!videoPaused&&!state.portableBlocked&&(!state.secureDesktop||(state.canAdmin&&state.remotePermissions.full_control));}
// Only session totals, never key values, coordinates, credentials or IDs.
let clickCount=0,keyCount=0,nextControlCheck=0;

function wsSend(o){
  if(o.type==='input'&&!inputAllowed())return;
  if(state.ws?.readyState!==1)return;
  state.ws.send(JSON.stringify(o));
  if(o.type==='input'&&!state.secureDesktop&&!state.cadPending){
    if(o.kind==='mouse'&&o.action==='down')clickCount++;
    if(o.kind==='key'&&o.down===true)keyCount++;
  }
}
function setStatus(msg){$('#connectStatus').textContent=msg;$('#sessionMeta').textContent=msg}

// O computador é a fonte da lista e da seleção. Nunca presumir que ele tem
// mais de uma tela nem avançar o indicador antes da confirmação do host.
const monitorSelection={list:[],selected:null,pending:null};
function renderMonitorSwitch(){
  const button=$('#monitorSwitchBtn'),list=monitorSelection.list;
  button.classList.toggle('hidden',!state.connected||list.length<2);
  button.disabled=!!monitorSelection.pending;
  const ordinal=list.findIndex(m=>m.index===monitorSelection.selected);
  const number=ordinal<0?'':`${ordinal+1}/${list.length}`;
  $('#monitorNumber').textContent=number;
  const label=number?`Trocar monitor. Tela ${ordinal+1} de ${list.length}`:'Trocar monitor';
  button.setAttribute('aria-label',label);button.title=label;
}
function resetMonitorSelection(){
  if(monitorSelection.pending)clearTimeout(monitorSelection.pending.timer);
  monitorSelection.list=[];monitorSelection.selected=null;monitorSelection.pending=null;
  renderMonitorSwitch();
}
function requestDisplayInfo(){
  if(state.connected&&state.ws?.readyState===1&&!monitorSelection.pending)wsSend({type:'display_info_request'});
}
function finishMonitorSwitch(ok,uncertain=false){
  const pending=monitorSelection.pending;if(!pending)return;
  clearTimeout(pending.timer);monitorSelection.pending=null;
  if(ok){
    monitorSelection.selected=pending.target;resetViewTransform();
  }else if(uncertain){
    // Sem confirmação não sabemos qual tela ficou ativa; aguardar nova lista.
    monitorSelection.list=[];monitorSelection.selected=null;
  }
  renderMonitorSwitch();
  if(!state.connected)return;
  waitForVideo('Aguardando imagem do computador…');
  wsSend({type:'request_frame',reason:'monitor_switch'});
  if(!ok){toast('Não foi possível confirmar a troca de monitor.');requestDisplayInfo()}
}
function updateDisplayInfo(message){
  if(!state.connected||!Array.isArray(message.monitors))return;
  const used=new Set(),list=[];
  for(const monitor of message.monitors){
    const index=monitor?.index;
    if(!Number.isSafeInteger(index)||index<0||used.has(index))continue;
    used.add(index);list.push({index});
  }
  const previous=monitorSelection.selected;
  monitorSelection.list=list;
  monitorSelection.selected=Number.isSafeInteger(message.selected)&&used.has(message.selected)?message.selected:null;
  const pending=monitorSelection.pending;
  if(pending&&!used.has(pending.target)){finishMonitorSwitch(false);return}
  if(pending&&monitorSelection.selected===pending.target){
    pending.infoConfirmed=true;
    if(pending.acknowledged){finishMonitorSwitch(true);return}
  }
  if(!pending&&previous!==null&&previous!==monitorSelection.selected){
    resetViewTransform();waitForVideo('Monitor alterado pelo computador…');
    wsSend({type:'request_frame',reason:'monitor_topology'});
  }
  renderMonitorSwitch();
}
function handleMonitorSelectResult(message){
  const pending=monitorSelection.pending;
  if(!pending||message.index!==pending.target)return;
  if(message.ok!==true){finishMonitorSwitch(false);return}
  pending.acknowledged=true;
  if(pending.infoConfirmed)finishMonitorSwitch(true);
}
function cycleMonitor(){
  const list=monitorSelection.list;
  if(!state.connected||state.ws?.readyState!==1||monitorSelection.pending||list.length<2)return;
  const current=list.findIndex(m=>m.index===monitorSelection.selected);
  const target=list[(current+1)%list.length].index;
  // Soltar teclas e botões na tela anterior antes de mudar o destino.
  waitForVideo('Alterando monitor…');
  const pending={target,acknowledged:false,infoConfirmed:false,timer:null};
  monitorSelection.pending=pending;renderMonitorSwitch();
  pending.timer=setTimeout(()=>{if(monitorSelection.pending===pending)finishMonitorSwitch(false,true)},6000);
  try{wsSend({type:'monitor_select',index:target})}catch{finishMonitorSwitch(false,true)}
}
function showView(id){
  hideSideControls();
  if(id!=='sessionView')closeRemoteKeyboard(false);
  $$('.view').forEach(v=>v.classList.toggle('active',v.id===id));
  $('#bottomNav').style.display=id==='sessionView'?'none':'flex';
  $$('#bottomNav button').forEach(b=>b.classList.toggle('active',b.dataset.view===id));
  const active=id==='sessionView';
  document.documentElement.classList.toggle('session-active',active);
  document.body.classList.toggle('session-active',active);
}

function videoProfile(quality,zoom,decodeMs=0,tier=0){
 const high=quality==='quality',fast=quality==='speed';
 let width=high?2560:fast?1280:1920,height=high?1440:fast?720:1080;
 if(zoom>=1.45){width=Math.max(width,1920);height=Math.max(height,1080)}
 if(zoom>=2.15){width=Math.max(width,2560);height=Math.max(height,1440)}
 if(zoom>=3.25){width=Math.max(width,fast?2560:high?5120:3840);height=Math.max(height,fast?1440:high?2880:2160)}
 const target=high?40:fast?48:45;
 // Bucket frame-rate requests so minor decoding fluctuations do not reconfigure capture.
 const fps=decodeMs>0?Math.max(12,Math.min(target,Math.floor(1000/Math.max(1,decodeMs)/5)*5)):target;
 const base=high?(zoom>=2?96:94):fast?76:zoom>=2?92:88;
 return {width,height,fps,jpeg_quality:Math.max(high?92:fast?76:86,base-2*Math.max(0,Math.min(2,tier))),subsampling:high?0:fast?2:zoom>=1.45?0:1};
}
function adaptiveDimensions(){const p=videoProfile(settings.quality,state.zoom,state.decodeMs,state.videoTier);return [p.width,p.height]}
function sendAdaptiveStreamProfile(reason='view'){
 if(!state.connected)return;
 const p=videoProfile(settings.quality,state.zoom,state.decodeMs,state.videoTier),key=JSON.stringify(p);
 if(reason!=='connect'&&key===state.profileKey)return;
 state.profileKey=key;state.profileAt=performance.now();
 wsSend({type:'screen_profile',width:p.width,height:p.height,fit:false,reason});
 wsSend({type:'stream_tuning',...p,reason});
}
function noteInteraction(){
 if(!state.connected)return;
 clearTimeout(state.interactionBurstTimer);
 state.interactionBurstTimer=setTimeout(()=>sendAdaptiveStreamProfile('settled'),320);
}

function postInputRefresh(reason='input'){
  // request_frame is an event, not a frame queue. Coalescing avoids repeatedly
  // waking the encoder after one click/keystroke and keeps input ahead of video.
  for(const t of state.postInputTimers)clearTimeout(t);state.postInputTimers=[];
  for(const ms of [0,85,220])state.postInputTimers.push(setTimeout(()=>{
    if(state.connected)wsSend({type:'request_frame',reason});
  },ms));
  state.postInputTimers.push(setTimeout(()=>sendAdaptiveStreamProfile('post_'+reason),360));
}

function uniqueCodes(){
  const vals=[cleanId($('#remoteId').value),...history.map(x=>x.id),...favorites.map(x=>x.id)];
  return [...new Set(vals.filter(x=>x&&x.length===6))].slice(0,50);
}
function setRelayBadge(mode,text){
  const el=$('#relayBadge');el.classList.remove('online','offline','checking');el.classList.add(mode);
  $('#relayBadge span').textContent=text;
}
async function fetchRelayJson(url,api=false){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),6500);
  try{
    const r=await fetch(url,{cache:'no-store',signal:ctl.signal,headers:api?{'Accept':'application/vnd.github+json'}:{}});
    if(!r.ok)throw new Error('GitHub HTTP '+r.status);
    const j=await r.json();
    if(!api)return j;
    if(j.encoding!=='base64'||typeof j.content!=='string')throw new Error('Resposta GitHub inválida');
    return JSON.parse(atob(j.content.replace(/\s/g,'')));
  }finally{clearTimeout(timer)}
}
function validateRelayConfig(j,now=Math.floor(Date.now()/1000)){
  if(!j||![2,3].includes(j.schema)||j.service!=='chv-relay')throw new Error('Configuração inválida');
  if(j.status!=='online')throw new Error('Servidor informado como offline');
  if(!Number.isInteger(j.updated_at)||!Number.isInteger(j.expires_at)||j.updated_at>now+120||j.expires_at<=now||j.expires_at<=j.updated_at||j.expires_at-j.updated_at>3600)throw new Error('Endereço do servidor expirado ou relógio incorreto');
  if(!/^wss:\/\/[a-z0-9-]+\.trycloudflare\.com\/?$/i.test(j.url||''))throw new Error('Endereço do servidor inválido');
  return j.url;
}
async function readRelayConfig(){
  const ts=Date.now(),raw='https://raw.githubusercontent.com/CHV-G8/CHV-REMOTE-DISCOVERY/main/relay.json?ts='+ts;
  try{return validateRelayConfig(await fetchRelayJson(raw))}
  catch(first){
    // A fresh GitHub API read also recovers from a stale CDN response.
    try{return validateRelayConfig(await fetchRelayJson('https://api.github.com/repos/CHV-G8/CHV-REMOTE-DISCOVERY/contents/relay.json?ref=main&ts='+ts,true))}
    catch(second){throw new Error(first.message+'; alternativa: '+second.message)}
  }
}
function probeRelay(url,timeoutMs=10000){
  return new Promise(resolve=>{
    let done=false,ws,timer;
    const finish=ok=>{
      if(done)return;done=true;clearTimeout(timer);
      try{ws&&ws.close(1000)}catch{}
      resolve(ok);
    };
    try{
      ws=new WebSocket(url);
      timer=setTimeout(()=>finish(false),timeoutMs);
      ws.onopen=()=>ws.send(JSON.stringify({
        type:'hello',role:'probe',client:'chv-remote-pwa',version:25,nonce:String(Date.now())+Math.random()
      }));
      ws.onmessage=e=>{
        if(typeof e.data!=='string')return;
        try{
          const o=JSON.parse(e.data);
          finish(o.type==='health'&&o.status==='ok'&&o.service==='chv-relay');
        }catch{finish(false)}
      };
      ws.onerror=()=>finish(false);
      ws.onclose=()=>{if(!done)finish(false)};
    }catch{finish(false)}
  });
}
function refreshRelayHealth(){
  if(state.healthPromise)return state.healthPromise;
  state.healthBusy=true;
  if(!state.relayOnline)setRelayBadge('checking','Verificando servidor…');
  const badge=$('#relayBadge');
  state.healthPromise=(async()=>{
    try{
      const configured=await readRelayConfig();
      let ok=await probeRelay(configured);
      if(!ok&&document.visibilityState!=='hidden')ok=await probeRelay(configured,12000);
      if(!ok)throw new Error('Túnel publicado não respondeu à verificação');
      state.relay=configured;state.relayOnline=true;state.relayCheckedAt=Date.now();
      setRelayBadge('online','Servidor online');badge.title='Servidor verificado';refreshPresence();return true;
    }catch(err){
      state.relayOnline=false;state.relay=null;state.relayCheckedAt=0;
      setRelayBadge('offline','Servidor offline');badge.title=err?.message||'Falha na verificação';
      state.onlineCodes.clear();state.presenceKnown.clear();renderLists();renderCurrentPcStatus();return false;
    }finally{state.healthBusy=false;state.healthPromise=null;updateConnectButton()}
  })();
  return state.healthPromise;
}
function probePresence(url,codes,timeoutMs=5000){
  if(!url||!codes.length)return Promise.resolve(new Set());
  return new Promise((resolve,reject)=>{
    let done=false,ws,timer;
    const finish=(err,online)=>{
      if(done)return;done=true;clearTimeout(timer);try{ws&&ws.close(1000)}catch{}
      err?reject(err):resolve(online||new Set());
    };
    try{
      ws=new WebSocket(url);
      timer=setTimeout(()=>finish(new Error('timeout')),timeoutMs);
      ws.onopen=()=>ws.send(JSON.stringify({type:'hello',role:'presence',codes}));
      ws.onmessage=e=>{
        if(typeof e.data!=='string')return;
        try{
          const o=JSON.parse(e.data);
          if(o.type!=='presence')return finish(new Error('presence inválida'));
          finish(null,new Set((Array.isArray(o.online_codes)?o.online_codes:[]).map(String)));
        }catch(err){finish(err)}
      };
      ws.onerror=()=>finish(new Error('socket'));
      ws.onclose=()=>{if(!done)finish(new Error('closed'))};
    }catch(err){finish(err)}
  });
}
async function refreshPresence(){
  if(state.connected||state.connecting||state.presenceBusy||!state.relayOnline||!state.relay)return;
  const codes=uniqueCodes();
  if(!codes.length){state.onlineCodes.clear();state.presenceKnown.clear();renderLists();renderCurrentPcStatus();return}
  state.presenceBusy=true;
  try{
    state.onlineCodes=await probePresence(state.relay,codes);
    state.presenceKnown=new Set(codes);
    renderLists();renderCurrentPcStatus();
  }catch{
    // Não transforma "desconhecido" em offline quando só a consulta de presença falhar.
  }finally{state.presenceBusy=false}
}
function renderCurrentPcStatus(){
  const id=cleanId($('#remoteId').value),box=$('#remoteStatus'),txt=$('#remoteStatusText');
  box.classList.remove('online','offline','unknown');
  if(id.length!==6){box.classList.add('unknown');txt.textContent='Digite o ID para verificar o computador';return}
  if(!state.relayOnline){box.classList.add('offline');txt.textContent='Servidor CHV Remote está offline';return}
  if(!state.presenceKnown.has(id)){box.classList.add('unknown');txt.textContent='Verificando computador…';return}
  if(state.onlineCodes.has(id)){box.classList.add('online');txt.textContent='Computador online';return}
  box.classList.add('offline');txt.textContent='Computador offline';
}
function updateConnectButton(){
  const id=cleanId($('#remoteId').value);$('#remoteId').value=id;
  $('#connectBtn').disabled=state.connected||state.connecting||id.length!==6||$('#remotePassword').value.length<4;
}
function schedulePresence(){
  clearTimeout(schedulePresence._t);
  schedulePresence._t=setTimeout(()=>refreshPresence(),350);
}

async function connect(){
  if(state.connecting||state.connected)return;
  clearNativeCursor();
  clearHostHandoff();
  resetMonitorSelection();
  const code=cleanId($('#remoteId').value),secret=$('#remotePassword').value;
  state.filePicker=null;state.fileSending=false;state.fileSelectionSocket=null;state.fileSelectionClipboard=false;state.remoteSelection=null;state.remoteMenuPending=false;clearFileReturnTimers();state.suppressRemoteKeyboard=false;clearKeyboardViewport();
  state.remotePermissions={audio:true,microphone:true,files:null,clipboard:false,full_control:false};state.secureDesktop=false;state.portableBlocked=false;clearSecureProbeTimers();
  // connect() originates from a real tap, so resume WebAudio here while iOS still
  // considers it a user gesture. The host permission still decides what is sent.
  state.audioEnabled=!!settings.autoAudio;state.micEnabled=!!settings.autoMic;
  if(state.audioEnabled||state.micEnabled)ensureAudio().catch(()=>{});
  if(code.length!==6||secret.length<4)return toast('Informe o ID de 6 dígitos e a senha.');
  state.connecting=true;updateConnectButton();
  if(!state.relayOnline||Date.now()-state.relayCheckedAt>15000){
    const ok=await refreshRelayHealth();
    if(!ok){state.connecting=false;updateConnectButton();return toast($('#relayBadge').title||'Servidor CHV Remote está offline.')}
  }
  $('#connectBtn').disabled=true;setStatus('Conectando ao computador…');
  showView('sessionView');$('#sessionTitle').textContent='ID '+code;resetViewTransform();
  try{
    const url=state.relay||await readRelayConfig();
    const ws=new WebSocket(url);state.ws=ws;ws.binaryType='arraybuffer';
    const timeout=setTimeout(()=>{if(state.ws===ws&&!state.connected){try{ws.close()}catch{};failed('Tempo de conexão esgotado')}},18000);
    ws.onopen=()=>{if(ws===state.ws)wsSend({type:'hello',role:'control',code,secret})};
    ws.onmessage=e=>{if(ws===state.ws)handleMessage(e,code,secret,timeout)};
    ws.onerror=()=>{if(ws===state.ws&&!state.connected)failed('Falha ao conectar ao servidor')};
    ws.onclose=()=>{
      clearTimeout(timeout);
      if(state.ws!==ws)return;
      state.ws=null;
      resetMonitorSelection();
      if(state.connecting&&!state.connected){failed('Conexão encerrada antes de receber a tela.');return}
      state.connecting=false;
      if(state.connected){
        cancelPointerSequence();state.connected=false;resetVideo();state.onlineCodes.delete(code);toast('Computador desconectado');
        showView('homeView');renderLists();renderCurrentPcStatus();
      }
      updateConnectButton();
    };
  }catch(e){failed(e.message||'Falha na conexão')}
}
function failed(msg){
  cancelLocalPaste();state.connecting=false;
  setStatus(msg);toast(msg);showView('homeView');state.connected=false;resetVideo();
  resetMonitorSelection();
  updateConnectButton();refreshPresence();
}
function handleMessage(e,code,secret,timeout){
  if(typeof e.data==='string'){
    let o;try{o=JSON.parse(e.data)}catch{return}
    if(o.type==='pending_approval'){setStatus('Aguardando aprovação no computador…');return}
    if(o.type==='error'){
      clearTimeout(timeout);
      const m=o.code==='bad_password'?'Senha incorreta':o.code==='host_offline'?'Computador offline':o.message||'Conexão recusada';
      if(o.code==='host_offline')state.onlineCodes.delete(code);
      failed(m);try{state.ws.close()}catch{};return;
    }
    if(o.type==='ready'&&o.paired){
      clearTimeout(timeout);state.connected=true;state.connecting=false;watchVideo();
      state.canAdmin=((o.access_level||o.access||'admin')+'').toLowerCase()!=='basic';
      state.onlineCodes.add(code);setStatus('Conectado');state.currentCode=code;
      requestDisplayInfo();
      sendAdaptiveStreamProfile('connect');setTimeout(requestSharpFrame,160);
      saveConnection(code,secret);
      syncAudioFeatures();
      applyPointerMode(settings.pointerMode);applyCursorState({shape:'arrow',editable:false});setTimeout(()=>probeCursorState(true),120);renderLists();renderCurrentPcStatus();
      return;
    }
    if(o.type==='host_transition'){
      if(o.active===true)beginHostHandoff(true,o.live_video===true);
      else hostHandoff.awaitPermission=false;
      return;
    }
    if(o.type==='peer_status'){
      if(o.connected===false||o.online===false)beginHostHandoff(false);
      else if(hostHandoff.active){
        hostHandoff.awaitPermission=false;
        wsSend({type:'permission_state_request'});wsSend({type:'request_frame',reason:'host_ready'});
      }
      return;
    }
    if(o.type==='display_info'){updateDisplayInfo(o);return}
    if(o.type==='monitor_select_result'){handleMonitorSelectResult(o);return}
    if(['text_focus','editable_focus','input_focus'].includes(o.type)){
      // Desktop hover shape is authoritative from cursor_state, not text focus.
      if(!touchClipboardDevice()&&!state.secureDesktop&&o.secure_desktop!==true)return;
      const editable=o.editable!==false&&o.focused!==false;
      applyCursorState({...o,shape:o.shape||(editable?'ibeam':state.cursorShape),editable,numeric:!!o.numeric});
      resolveTextFocus(editable,!!o.numeric);
      return;
    }
    if(o.type==='clipboard_context'){resolveClipboardMenu(o);return}
    if(o.type==='cursor_state'){applyCursorState(o);return}
    if(o.type==='permission_state'){
      if(o.transition===true)beginHostHandoff(true,o.live_video===true);
      else if(hostHandoff.active)hostHandoff.awaitPermission=false;
      state.canAdmin=((o.access_level||'admin')+'').toLowerCase()!=='basic';
      state.remotePermissions={
        audio:o.audio!==false,
        microphone:o.microphone!==false,
        files:o.files===true?true:o.files===false?false:null,clipboard:o.clipboard===true,
        full_control:(o.full_control===true||o.elevated===true||o.privileged===true)&&o.full_control!==false&&o.elevated!==false&&o.privileged!==false
      };
      if(!state.remotePermissions.clipboard)clearRemoteCopy();
      syncAudioFeatures();syncNativePasteTarget();
      return;
    }
    if(o.type==='secure_attention_result'){
      clearTimeout(state.cadTimer);state.cadPending=false;
      if(o.ok===true){
        toast('Windows confirmou o comando');
        waitForVideo('Aguardando imagem após Ctrl + Alt + Del…');
        scheduleSecureCursorProbe();
      }else{
        beforeChange=null;
        if(!state.cadDenied)toast(o.message||'Windows recusou Ctrl + Alt + Del. Verifique o serviço CHV e o acesso completo.');
      }
      postInputRefresh('secure_attention_result');return
    }
    if(o.type==='reveal_received_folder_result'){toast(o.ok?'Pasta CHV Remote aberta no computador':'Não foi possível abrir a pasta no computador');return}
    if(o.type==='clipboard_text'){receiveRemoteCopy(o);return}
    if(o.type==='clipboard_copy_error'){
      if(state.remoteCopy&&remoteCopyActive(state.remoteCopy)){clearRemoteCopy();toast(o.message||'O Windows não conseguiu copiar o texto.');}
      return;
    }
    if(o.type==='clipboard_image'&&state.remoteCopy){clearRemoteCopy();toast('A cópia para o dispositivo suporta texto nesta versão.');return}
    if(o.type==='file_list'){renderRemoteFileList(o);return}
    if(o.type==='file_list_error'){toast('Não foi possível abrir essa pasta no computador');return}
    if(o.type==='file_offer'){acceptFile(o);return}
    if(o.type==='permission_denied'){
      if(o.feature==='privileged'){beforeChange=null;state.cadDenied=true;state.cadPending=false;clearTimeout(state.cadTimer)}
      if(o.feature==='audio'||o.feature==='system_audio'){state.remotePermissions.audio=false;stopAudioSources(65);renderAudioButtons()}
      if(o.feature==='microphone'){state.remotePermissions.microphone=false;stopAudioSources(77);renderAudioButtons()}
      if(o.feature==='clipboard'){state.remotePermissions.clipboard=false;cancelLocalPaste();clearRemoteCopy();closeDesktopClipboardMenu();disarmNativePaste()}
      if(o.feature==='files')state.remotePermissions.files=false;
      toast(o.message||'Ação bloqueada pelo computador remoto');
    }
    return;
  }
  handleBinary(new Uint8Array(e.data));
}
function handleBinary(u){
  if(!u.length)return;
  const m=u[0];if(m===70||m===76)return frame(u);if(m===65||m===77)return audioPacket(u);if(m===68)return fileChunk(u);
}
function be32(u,o){return ((u[o]<<24)>>>0)+(u[o+1]<<16)+(u[o+2]<<8)+u[o+3]}
function be16(u,o){return (u[o]<<8)+u[o+1]}
// Uma geração por sessão e por troca de tela. Um JPEG pendente no máximo.
const VIDEO_TIMEOUT=3000;
let videoPaused=true,videoTimer=null,videoEpoch=0,videoLast=0,decodeStart=0;
let nextRecovery=0,recoveryDelay=VIDEO_TIMEOUT;
let lastDisplayed=null,beforeChange=null,lastPacketAt=0;

// Alguns transmissores repetem o JPEG anterior durante a mudança.
// Só comparar durante a transição. Uma área de trabalho estática é válida.
function repeatsPreviousScreen(u){
  if(!beforeChange||beforeChange.length!==u.length)return false;
  for(let i=0;i<u.length;i++)if(u[i]!==beforeChange[i])return false;
  return true;
}

function pauseVideo(message){
  closeDesktopClipboardMenu();disarmNativePaste();
  cancelLocalPaste();clearRemoteCopy();
  if(!videoPaused){
    // Descartar movimentos, soltar botões já pressionados e cancelar gestos.
    state.pendingMouseMove=null;
    resetRemoteInputStateForDesktopTransition();
  }
  videoPaused=true;
  $('#screenWrap').classList.remove('cursor-live');
  $('#remoteScreen').style.visibility='hidden';
  $('#mouseCursor').style.visibility='hidden';
  const label=$('#screenPlaceholder span');
  if(label.textContent!==message)label.textContent=message;
  $('#screenPlaceholder').style.display='flex';
  $('#fpsMetric').textContent='— FPS';
  $('#mbpsMetric').textContent='— Mbps';
}
function clearDecoder(){
  ++videoEpoch;
  const img=$('#remoteScreen');
  img.onload=img.onerror=null;
  img.removeAttribute('src');
  if(img.dataset.url)URL.revokeObjectURL(img.dataset.url);
  delete img.dataset.url;
  state.frameDecoding=false;state.pendingFrame=null;
  state.frameAt=state.fps=state.mbps=0;
  state.statAt=state.statFrames=state.statBytes=state.statPainted=state.metricAt=state.receiveFps=0;
  state.slowWindows=state.goodWindows=0;
}
function resetVideo(){
  clearNativeCursor();
  closeDesktopClipboardMenu();disarmNativePaste();
  cancelLocalPaste();clearRemoteCopy();clickCount=keyCount=nextControlCheck=0;
  stopAudioSources();state.audioPacketAt=state.audioRequestAt=0;state.decodeMs=0;state.profileKey='';state.profileAt=0;state.videoTier=0;
  clearTimeout(state.interactionBurstTimer);clearTimeout(state.sharpTimer);for(const t of state.postInputTimers)clearTimeout(t);state.postInputTimers=[];
  clearInterval(videoTimer);videoTimer=null;
  beforeChange=lastDisplayed=null;lastPacketAt=0;
  clearTimeout(state.cadTimer);state.cadPending=false;
  clearSecureProbeTimers();
  clearDecoder();
  pauseVideo('Aguardando imagem do computador…');
}
function waitForVideo(message){
  clearDecoder();
  pauseVideo(message);
  videoLast=performance.now();
  recoveryDelay=VIDEO_TIMEOUT;
  nextRecovery=videoLast+recoveryDelay;
}
function checkVideo(){
  if(!state.connected||state.ws?.readyState!==1)return;
  if(hostHandoff.active)return;
  const now=performance.now();
  if(document.visibilityState!=='hidden'&&audioAllowed(65)&&now-Math.max(state.audioPacketAt,state.audioRequestAt)>=5000)requestSystemAudio();
  // A healthy video stream doesn't imply a fresh desktop state. Only ask
  // for status. Never clear a remote restriction locally or replay input.
  if((state.portableBlocked||state.secureDesktop)&&!state.cadPending&&
     document.visibilityState!=='hidden'&&now>=nextControlCheck){
    nextControlCheck=now+3000;
    probeCursorState(true);
  }
  if(now-videoLast<VIDEO_TIMEOUT)return;
  const stalled=state.frameDecoding&&now-decodeStart>=VIDEO_TIMEOUT;
  if(!videoPaused||stalled){
    const pending=state.pendingFrame;
    clearDecoder();
    if(pending)frame(pending);
  }
  pauseVideo(state.portableBlocked?'A tela protegida não está disponível no modo portátil.':state.secureDesktop?'Aguardando vídeo do serviço administrativo do CHV Remote…':'Vídeo pausado. Aguardando nova imagem do computador…');
  // O cliente Windows R9.2 reconhece screen_profile, mas ignora request_frame.
  // Não repetir o comando do usuário nem reabrir a conexão.
  if(now>=nextRecovery&&!state.portableBlocked&&!state.cadPending&&(!state.secureDesktop||(state.canAdmin&&state.remotePermissions.full_control))&&document.visibilityState!=='hidden'){
    const [width,height]=adaptiveDimensions();
    wsSend({type:'screen_profile',width,height,fit:false,reason:'video_recovery'});
    wsSend({type:'request_frame',reason:'video_recovery'});
    if(!state.secureDesktop)probeCursorState(true);
    recoveryDelay=Math.min(recoveryDelay*2,30000);
    nextRecovery=now+recoveryDelay;
  }
}
function watchVideo(){
  resetVideo();
  videoLast=performance.now();
  recoveryDelay=VIDEO_TIMEOUT;nextRecovery=videoLast+recoveryDelay;
  videoTimer=setInterval(checkVideo,500);
}
function observeVideo(now,bytes){
  if(!state.statAt)state.statAt=now;
  state.statFrames++;state.statBytes+=bytes;
  const dt=now-state.statAt;
  if(dt<2500)return;
  const received=state.statFrames*1000/dt,painted=state.statPainted*1000/dt,avg=state.statBytes/Math.max(1,state.statFrames);
  state.receiveFps=received;state.mbps=state.statBytes*8/(dt*1000);
  state.statAt=now;state.statFrames=state.statBytes=state.statPainted=0;
  // Only react to sustained pressure on ordinary video, never a protected screen or a hidden tab.
  if(videoPaused||state.secureDesktop||state.cadPending||document.visibilityState==='hidden'||settings.quality==='speed'){
    state.slowWindows=state.goodWindows=0;return;
  }
  if(Math.min(received,painted)<18&&avg>96*1024){
    state.goodWindows=0;
    if(++state.slowWindows>=2&&state.videoTier<2){state.videoTier++;state.slowWindows=0;sendAdaptiveStreamProfile('sustained_load')}
  }else if(received>=26&&painted>=23&&state.decodeMs<32){
    state.slowWindows=0;
    if(++state.goodWindows>=4&&state.videoTier>0){state.videoTier--;state.goodWindows=0;sendAdaptiveStreamProfile('headroom')}
  }else{state.slowWindows=state.goodWindows=0}
}
function frame(u){
  const transition=u[0]===76;
  if(transition&&(!hostHandoff.active||!hostHandoff.liveVideo||!hostHandoff.awaitPermission))return;
  if(hostHandoff.active&&hostHandoff.awaitPermission&&!transition)return;
  if(!state.connected||monitorSelection.pending||u.length<11||u[9]!==255||u[10]!==216||!be32(u,1)||!be32(u,5))return;
  const now=performance.now();observeVideo(now,u.length);
  // Se o fluxo realmente parou, a área de trabalho pode voltar sem alterações.
  if(now-lastPacketAt>=VIDEO_TIMEOUT&&!state.secureDesktop&&!state.portableBlocked&&!state.cadPending)beforeChange=null;
  lastPacketAt=now;
  if(!state.cadPending&&repeatsPreviousScreen(u))return;
  if(state.frameDecoding){state.pendingFrame=u;return}
  renderFrame(u);
}
function renderFrame(u){
  const epoch=videoEpoch,img=$('#remoteScreen');
  const url=URL.createObjectURL(new Blob([u.subarray(9)],{type:'image/jpeg'}));
  const old=img.dataset.url;
  decodeStart=performance.now();state.frameDecoding=true;
  const current=()=>epoch===videoEpoch&&img.dataset.url===url&&state.connected;
  function done(){
    if(!current())return;
    img.onload=img.onerror=null;
    if(!state.pendingFrame){state.frameDecoding=false;return}
    // O quadro pendente pode ser substituído até a próxima pintura.
    requestAnimationFrame(()=>{
      if(!current())return;
      const next=state.pendingFrame;
      state.pendingFrame=null;state.frameDecoding=false;
      if(next)renderFrame(next);
    });
  }
  img.onload=()=>{
    if(!current())return;
    try{
      if(!img.naturalWidth||!img.naturalHeight)return;
      if(u[0]===76&&(!hostHandoff.active||!hostHandoff.awaitPermission))return;
      const now=performance.now();
      if(now-decodeStart>=VIDEO_TIMEOUT)return;
      const cost=Math.max(1,now-decodeStart);state.decodeMs=state.decodeMs?state.decodeMs*.9+cost*.1:cost;
      if(now-state.profileAt>=4000){state.profileAt=now;sendAdaptiveStreamProfile('decoder_budget')}
      const dt=state.frameAt?Math.max(1,now-state.frameAt):0;
      state.frameAt=videoLast=now;
      lastDisplayed=u;
      if(!state.cadPending)beforeChange=null;
      recoveryDelay=VIDEO_TIMEOUT;nextRecovery=now+recoveryDelay;
      const w=be32(u,1),h=be32(u,5);
      const sizeChanged=w!==state.remoteW||h!==state.remoteH;
      state.remoteW=w;state.remoteH=h;
      if(sizeChanged){clampPan();layoutRemoteImage()}
      // Report decoded pixels, not the requested stream profile.
      state.statPainted++;
      const resumed=videoPaused;
      if(dt){const fps=1000/dt;state.fps=state.fps?state.fps*.82+fps*.18:fps}
      // Update labels only twice a second, and do not trigger layout on every JPEG.
      if(resumed||now-state.metricAt>=500){
        state.metricAt=now;
        const detail='Imagem recebida: '+img.naturalWidth+' × '+img.naturalHeight+' pixels | Recebidos: '+state.receiveFps.toFixed(1)+' FPS | Decodificação: '+state.decodeMs.toFixed(1)+' ms';
        $('#fpsMetric').title=detail;$('#zoomBadge').title=detail;
        $('#fpsMetric').textContent=state.fps.toFixed(0)+' FPS';
        $('#mbpsMetric').textContent=state.mbps.toFixed(1)+' Mbps';
      }
      videoPaused=false;
      if(u[0]!==76)resumeHostImage();
      if(resumed){
        img.style.visibility='visible';$('#mouseCursor').style.visibility='';
        $('#screenPlaceholder').style.display='none';
      }
      if(resumed||sizeChanged)updateCursorVisual();
      // History thumbnail is saved on disconnect, not synchronously during every stream. 
    }finally{done()}
  };
  img.onerror=()=>{
    if(!current())return;
    URL.revokeObjectURL(url);
    pauseVideo('Não foi possível exibir a imagem. Aguardando o próximo quadro…');
    done();
  };
  img.dataset.url=url;img.src=url;
  if(old)URL.revokeObjectURL(old);
}

// Use the same geometry for painting and remote input, independent of CSS raster scaling.
function remoteImageGeometry(f,zoom,panX,panY){
  const width=f.width*zoom,height=f.height*zoom;
  return {left:(f.wrapW-width)/2+panX,top:(f.wrapH-height)/2+panY,width,height};
}
function imageBox(){
  const r=$('#screenWrap').getBoundingClientRect(),g=remoteImageGeometry(fitImageBase(),state.zoom,state.panX,state.panY);
  return {left:r.left+g.left,top:r.top+g.top,width:g.width,height:g.height};
}
function layoutRemoteImage(){
  const img=$('#remoteScreen'),g=remoteImageGeometry(fitImageBase(),state.zoom,state.panX,state.panY);
  // Give the decoded JPEG its final CSS dimensions. Avoid upscaling a small
  // composited layer (especially WebKit's translateZ + scale combination).
  for(const [k,v] of Object.entries(g)){const value=v+'px';if(img.style[k]!==value)img.style[k]=value}
}
function normalizedPoint(x,y){
  const b=imageBox();
  return {
    x:Math.max(0,Math.min(1,(x-b.left)/Math.max(1,b.width))),
    y:Math.max(0,Math.min(1,(y-b.top)/Math.max(1,b.height)))
  };
}
function ordinaryViewerReady(){
  return state.connected&&state.ws?.readyState===1&&inputAllowed()&&!state.secureDesktop&&
    !state.cadPending&&!state.filePicker&&!state.menuOpen&&document.visibilityState!=='hidden'&&
    sessionActive()&&!document.querySelectorAll('.sheet:not(.hidden)').length;
}
function insideScreen(e){
  const b=imageBox();
  return b.width>0&&b.height>0&&e.clientX>=b.left&&e.clientX<b.left+b.width&&e.clientY>=b.top&&e.clientY<b.top+b.height;
}
function discardMouseMove(){
  if(state.mouseMoveRaf)cancelAnimationFrame(state.mouseMoveRaf);
  state.mouseMoveRaf=0;state.pendingMouseMove=null;
  clearTimeout(state.cursorSettleTimer);state.cursorSettleTimer=null;
}
function flushMouseMove(){
  if(state.mouseMoveRaf){cancelAnimationFrame(state.mouseMoveRaf);state.mouseMoveRaf=0}
  const item=state.pendingMouseMove;state.pendingMouseMove=null;
  if(item&&state.connected){
    wsSend({type:'input',kind:'mouse',action:'move',x:item.p.x,y:item.p.y,...item.extra});
    // Probe only after the corresponding move has been sent, including physical mice.
    scheduleCursorProbeAfterMove();
  }
}
function queueMouseMove(p,extra={}){
  state.pendingMouseMove={p:{x:p.x,y:p.y},extra:{...extra}};
  if(!state.mouseMoveRaf)state.mouseMoveRaf=requestAnimationFrame(()=>{state.mouseMoveRaf=0;flushMouseMove()});
}
function sendMouse(action,p,extra={}){
  if(!inputAllowed()||!state.connected||state.ws?.readyState!==1)return;
  noteInteraction();
  if(action==='move'){
    for(const button of state.pressedMouse.keys())state.pressedMouse.set(button,{x:p.x,y:p.y});
    queueMouseMove(p,extra);return
  }
  flushMouseMove();
  wsSend({type:'input',kind:'mouse',action,x:p.x,y:p.y,...extra});
  const button=extra.button||'left';
  if(action==='down')state.pressedMouse.set(button,{x:p.x,y:p.y});
  if(action==='up')state.pressedMouse.delete(button);
}
function requestImmediateFrame(reason='input'){
  if(!state.connected)return;
  wsSend({type:'request_frame',reason});
}
function clickAt(p,button='left'){
  sendMouse('down',p,{button});sendMouse('up',p,{button});
  postInputRefresh(button==='right'?'right_click':'click');
  scheduleCursorProbeAfterMove();
}
function virtualKeyboardDevice(info=navigator){
  const ua=info.userAgent||'',platform=info.userAgentData?.platform||info.platform||'';
  return /Android|iPhone|iPad|iPod|Windows Phone/i.test(ua)||
    /^(Android|iOS|iPadOS)$/i.test(platform)||
    ((platform==='MacIntel'||/Macintosh/.test(ua))&&Number(info.maxTouchPoints)>1);
}
function syncVirtualKeyboardAvailability(){
  const available=virtualKeyboardDevice();
  document.documentElement.classList.toggle('virtual-keyboard-device',available);
  if(!available&&state.keyboardMode!=='closed')closeRemoteKeyboard(false);
  return available;
}
function keyboardInputFor(mode='text'){return mode==='numeric'?$('#numericKeyboardInput'):$('#nativeKeyboardInput')}
function nativeKeyboardInputs(){return [keyboardInputFor('text'),keyboardInputFor('numeric')]}
function currentKeyboardInput(){
  const active=document.activeElement;
  return nativeKeyboardInputs().includes(active)?active:keyboardInputFor(state.keyboardMode);
}
function armKeyboardProbe(numeric=false){
  if(!virtualKeyboardDevice()||state.keyboardMode==='special')return;
  const input=keyboardInputFor(numeric?'numeric':'text');
  clearTimeout(state.focusProbeTimer);state.keyboardProbeArmed=true;
  // Never use inputmode=none here. iOS remembers the suppressed keyboard for the
  // trusted tap and may refuse a later asynchronous refocus from text_focus.
  input.setAttribute('inputmode',numeric?'numeric':'text');input.value='';
  try{input.focus({preventScroll:true});input.setSelectionRange(0,0)}catch{}
  state.focusProbeTimer=setTimeout(()=>{
    if(!state.keyboardProbeArmed)return;
    state.keyboardProbeArmed=false;try{input.blur()}catch{}
  },850);
}
function clearKeyboardViewport(){
  const session=$('#sessionView');if(!session)return;
  session.classList.remove('keyboard-visible');
  session.style.removeProperty('--keyboard-vh');session.style.removeProperty('--keyboard-offset');
}
function syncKeyboardViewport(){
  const session=$('#sessionView'),vv=window.visualViewport;
  if(!session)return false;
  // A native file picker, share sheet or browser resize is not a keyboard.
  if(!virtualKeyboardDevice()||!vv||state.filePicker||state.suppressRemoteKeyboard||(document.activeElement!==currentKeyboardInput()&&state.keyboardMode!=='special')){
    clearKeyboardViewport();syncKeyboardDock(false);return false;
  }
  const covered=Math.max(0,window.innerHeight-(vv.height+vv.offsetTop));
  const open=covered>110||vv.height<window.innerHeight*.78;
  session.classList.toggle('keyboard-visible',open);
  if(open){
    session.style.setProperty('--keyboard-vh',Math.max(140,vv.height)+'px');
    session.style.setProperty('--keyboard-offset',Math.max(0,vv.offsetTop)+'px');
  }else{
    session.style.removeProperty('--keyboard-vh');session.style.removeProperty('--keyboard-offset');
  }
  syncKeyboardDock(open);return open;
}
function syncKeyboardDock(nativeVisible=false){
  const dock=$('#keyboardSheet'),session=$('#sessionView');
  if(!dock||!session)return;
  const open=virtualKeyboardDevice()&&state.connected&&inputAllowed()&&!state.filePicker&&!state.suppressRemoteKeyboard&&state.keyboardMode!=='closed';
  dock.classList.toggle('hidden',!open);
  dock.classList.toggle('native-visible',open&&nativeVisible&&state.keyboardMode!=='special');
  $('#specialKeyboard').classList.toggle('hidden',state.keyboardMode!=='special');
  for(const button of $$('[data-keyboard-mode]'))button.setAttribute('aria-pressed',String(open&&button.dataset.keyboardMode===state.keyboardMode));
  const quick=$('#quickKeyboardBtn');quick.classList.toggle('active',open);
  quick.setAttribute('aria-expanded',String(open));quick.setAttribute('aria-label',open?'Recolher teclado':'Abrir teclado');
  if(open){
    const vv=window.visualViewport;
    const bottom=vv?Math.max(0,window.innerHeight-vv.height-vv.offsetTop):0;
    dock.style.setProperty('--keyboard-dock-bottom',bottom+'px');
    dock.style.setProperty('--keyboard-available-height',Math.max(140,vv?.height||window.innerHeight)+'px');
    session.style.setProperty('--keyboard-dock-height',dock.getBoundingClientRect().height+'px');
  }else{
    dock.style.removeProperty('--keyboard-dock-bottom');dock.style.removeProperty('--keyboard-available-height');
    session.style.removeProperty('--keyboard-dock-height');
  }
  session.classList.toggle('keyboard-docked',open);
}
function updateKeyboardModifiers(){
  const labels={ctrl:'Ctrl',shift:'Shift',alt:'Alt',cmd:'Win',altgr:'Alt Gr'};
  const status=$('#keyboardModifiersStatus');
  status.textContent=[...state.modifiers].map(key=>labels[key]||key).join(' + ');
  status.classList.toggle('hidden',!state.modifiers.size);
  for(const button of $$('[data-modifier]'))button.setAttribute('aria-pressed',String(state.modifiers.has(button.dataset.modifier)));
}
function closeRemoteKeyboard(refresh=true){
  state.keyboardMode='closed';state.keyboardManual=false;
  state.keyboardProbeArmed=false;clearTimeout(state.focusProbeTimer);clearTimeout(state.keyboardBlurTimer);
  clearTimeout(state.ctrlHoldTimer);state.ctrlLong=false;clearKeyboardReframeTimers();
  $('#ctrlShortcutMenu')?.classList.add('hidden');releaseModifiers();
  const input=currentKeyboardInput();
  if(document.activeElement===input)try{input.blur()}catch{}
  for(const field of nativeKeyboardInputs())field.value='';state.keyboardComposing=false;
  syncKeyboardViewport();
  if(refresh&&state.connected)requestAnimationFrame(()=>{if(state.connected){clampPan();applyTransform();requestImmediateFrame('keyboard_closed')}});
}
function openSpecialKeyboard(){
  if(!virtualKeyboardDevice()||!state.connected||!inputAllowed()||state.filePicker||state.localExport)return false;
  cancelPointerSequence();closeDesktopClipboardMenu();hideSideControls();closeAllSheets(true);
  state.suppressRemoteKeyboard=false;state.keyboardMode='special';state.keyboardManual=true;
  state.keyboardProbeArmed=false;clearTimeout(state.focusProbeTimer);clearTimeout(state.keyboardBlurTimer);clearKeyboardReframeTimers();
  const input=currentKeyboardInput();try{input.blur()}catch{}
  syncKeyboardViewport();clampPan();applyTransform();return true;
}
function nativeKeyboardFocused(){
  const input=currentKeyboardInput(),mode=input.getAttribute?.('inputmode')||input.inputMode;
  if(!virtualKeyboardDevice()||mode==='none'||!state.connected||!inputAllowed()||state.filePicker||state.suppressRemoteKeyboard)return;
  clearTimeout(state.keyboardBlurTimer);state.keyboardMode=mode==='numeric'?'numeric':'text';
  syncKeyboardViewport();
}
function nativeKeyboardBlurred(){
  clearTimeout(state.keyboardBlurTimer);
  if(state.keyboardMode==='closed'||state.keyboardMode==='special')return;
  const socket=state.ws;
  state.keyboardBlurTimer=setTimeout(()=>{
    if(state.ws===socket&&(state.keyboardMode==='text'||state.keyboardMode==='numeric')&&document.activeElement!==currentKeyboardInput())closeRemoteKeyboard();
  },100);
}
function clearKeyboardReframeTimers(){for(const t of state.keyboardReframeTimers)clearTimeout(t);state.keyboardReframeTimers=[]}
function focusRemoteFieldView(){
  if(!virtualKeyboardDevice()||!state.connected||state.filePicker||state.suppressRemoteKeyboard)return;
  syncKeyboardViewport();
  const wr=$('#screenWrap').getBoundingClientRect();
  if(wr.height<100)return;
  const vv=window.visualViewport;
  const compact=vv&&vv.height<window.innerHeight*.72;
  const minZoom=compact?2.05:1.72;
  if(state.zoom<minZoom)state.zoom=minZoom;
  const f=fitImageBase(),scaledW=f.width*state.zoom,scaledH=f.height*state.zoom;
  // Track the actual remote point that was tapped. Cursor probing can arrive one
  // or two frames later on a busy host, which used to pan to the old cursor and
  // leave the real password/text field hidden behind the phone keyboard.
  const kp=state.keyboardTarget||state.cursor;
  const targetY=Math.max(48,Math.min(wr.height*.25,142));
  const cursorY=wr.height/2+state.panY+(kp.y-.5)*scaledH;
  state.panY+=targetY-cursorY;
  const leftGuard=Math.max(48,wr.width*.16),rightGuard=wr.width-leftGuard;
  const cursorX=wr.width/2+state.panX+(kp.x-.5)*scaledW;
  if(cursorX<leftGuard)state.panX+=leftGuard-cursorX;
  else if(cursorX>rightGuard)state.panX-=cursorX-rightGuard;
  clampPan();applyTransform();requestSharpFrame();
}
function scheduleKeyboardReframe(){
  clearKeyboardReframeTimers();
  if(!virtualKeyboardDevice())return;
  for(const ms of [0,60,150,280,460,700])state.keyboardReframeTimers.push(setTimeout(()=>{
    if(state.connected&&!state.pointers.size&&!state.dragging&&document.activeElement===currentKeyboardInput())focusRemoteFieldView();
  },ms));
}
function openKeyboardForCursor(numeric=false,force=false){
  if(!virtualKeyboardDevice()||!state.connected||state.portableBlocked||state.filePicker||state.suppressRemoteKeyboard||state.remoteSelection||state.remoteMenuPending||state.keyboardMode==='special')return false;
  const likely=force||state.cursorEditable||state.cursorShape==='ibeam';
  if(!likely)return false;
  clearTimeout(state.focusProbeTimer);state.keyboardProbeArmed=true;
  const input=keyboardInputFor(numeric?'numeric':'text');
  input.value='';input.setAttribute('inputmode',numeric?'numeric':'text');
  // Must run in pointerdown/up from the physical touch. This is what makes the
  // native iPhone/Android keyboard appear reliably instead of waiting on the host.
  try{input.focus({preventScroll:true});input.setSelectionRange(0,0)}catch{}
  focusRemoteFieldView();scheduleKeyboardReframe();
  state.focusProbeTimer=setTimeout(()=>{
    if(!state.keyboardProbeArmed)return;
    state.keyboardProbeArmed=false;try{input.blur()}catch{}
  },850);
  return document.activeElement===input;
}
function probeTextFocus(p,alreadyOpened=false){
  if(!state.connected||state.portableBlocked||state.filePicker)return;
  state.suppressRemoteKeyboard=false;
  state.keyboardTarget={x:Math.max(0,Math.min(1,p.x)),y:Math.max(0,Math.min(1,p.y))};
  state.lastFocusProbeAt=Date.now();
  // If the cursor already says I-beam, keep the trusted-gesture focus alive. For
  // an unknown target, wait for the host instead of flashing a keyboard on buttons.
  if(!alreadyOpened&&(state.cursorEditable||state.cursorShape==='ibeam'))armKeyboardProbe(state.cursorNumeric);
  wsSend({type:'text_focus_probe',x:p.x,y:p.y});
}
function resolveTextFocus(editable,numeric=false){
  if(videoPaused||state.filePicker||state.suppressRemoteKeyboard||state.remoteSelection||state.remoteMenuPending||state.pointers.size||state.dragging||state.pinchActive)return;
  clearTimeout(state.focusProbeTimer);
  if(!editable){state.keyboardProbeArmed=false;state.keyboardTarget=null;state.nativePasteAnchor=null;if(state.cursorShape==='ibeam'&&!state.cursorNative&&!state.cursorNativePending)applyCursorState({shape:'arrow',editable:false});if(!state.keyboardManual)try{currentKeyboardInput().blur()}catch{};return}
  if(state.keyboardMode==='special')return;
  const numericMode=state.keyboardManual?state.keyboardMode==='numeric':!!numeric;
  const input=keyboardInputFor(numericMode?'numeric':'text');
  state.keyboardProbeArmed=false;state.cursorEditable=true;state.cursorNumeric=!!numeric;
  if(!state.cursorNative&&!state.cursorNativePending)applyCursorState({shape:'ibeam',editable:true,numeric:!!numeric});
  focusRemoteFieldView();scheduleKeyboardReframe();
  input.setAttribute('inputmode',numericMode?'numeric':'text');
  // Do not destroy the native paste menu on repeated host focus reports.
  if(document.activeElement!==input){input.value='';try{input.focus({preventScroll:true});input.setSelectionRange(0,0)}catch{}}
  syncNativePasteTarget();
}

function sendKey(key,down){if(state.connected&&inputAllowed()){noteInteraction();wsSend({type:'input',kind:'key',key,down});if(!down)postInputRefresh('key')}}
function tapKey(k){sendKey(k,true);sendKey(k,false)}
function typeText(t){for(const ch of t)tapKey(ch)}
function sendCtrlAltDel(){
  if(!state.connected||state.ws?.readyState!==1)return;
  checkVideo();
  if(state.cadPending)return;
  if(!inputAllowed())return toast('Aguarde a imagem e a autorização do computador.');
  if(!state.canAdmin||!state.remotePermissions.full_control)return toast('Autorize Acesso completo no CHV Remote instalado no Windows.');
  cancelPointerSequence();releaseModifiers();suspendRemoteKeyboardForFiles();closeAllSheets();closeEdgeMenu();
  beforeChange=lastDisplayed;lastPacketAt=performance.now();
  state.cadPending=true;state.cadDenied=false;
  // Same secure-attention request as the native Windows controller.
  wsSend({type:'secure_attention_request'});
  state.cadTimer=setTimeout(()=>{beforeChange=null;state.cadPending=false;toast('Windows não confirmou Ctrl + Alt + Del. Verifique o serviço CHV.')},25000);
  toast('Solicitando Ctrl + Alt + Del ao computador remoto…');
}
function setFeature(feature,enabled,silent=false){
  if(!state.canAdmin){if(!silent)toast('Esse recurso foi bloqueado pelo computador remoto');return false}
  if(enabled&&feature==='system_audio'&&!state.remotePermissions.audio){if(!silent)toast('O áudio não foi liberado nas configurações do computador remoto');return false}
  if(enabled&&feature==='microphone'&&!state.remotePermissions.microphone){if(!silent)toast('O microfone não foi liberado nas configurações do computador remoto');return false}
  wsSend({type:'feature',feature,enabled});
  if(feature==='system_audio')wsSend({type:enabled?'audio_start':'audio_stop'});
  if(feature==='microphone'){
    wsSend({type:enabled?'microphone_start':'microphone_stop'});
    wsSend({type:enabled?'__disabled_microphone_start':'__disabled_microphone_stop'});
  }
  return true;
}
function decodeAudioPacket(u){
 if(u.length<8||![65,77].includes(u[0]))return null;
 const v=new DataView(u.buffer,u.byteOffset,u.byteLength),rate=v.getUint32(1),channels=v.getUint16(5);
 if(rate<8000||rate>192000||channels<1||channels>8)return null;
 let offset=7,bytes=4,frames=0;
 if(u.length>=19){
  const n=v.getUint32(7),ms=v.getUint32(11)*4294967296+v.getUint32(15);
  if(n>0&&n<=rate&&ms>=946684800000&&ms<4102444800000&&u.length===19+n*channels*4){offset=19;frames=n}
 }
 if(!frames&&u.length>=9){
  const n=v.getUint16(7);
  if(n>0&&n<=rate&&u.length===9+n*channels*2){offset=9;bytes=2;frames=n}
 }
 if(!frames){if((u.length-7)%(channels*4)!==0)return null;frames=(u.length-7)/(channels*4)}
 if(frames<1||frames>rate)return null;
 const samples=new Float32Array(frames*channels);
 for(let i=0;i<samples.length;i++){const x=bytes===2?v.getInt16(offset+i*2,true)/32768:v.getFloat32(offset+i*4,true);samples[i]=Number.isFinite(x)?Math.max(-1,Math.min(1,x)):0}
 return {marker:u[0],rate,channels,frames,samples};
}
async function ensureAudio(){
 const Ctx=window.AudioContext||window.webkitAudioContext;
 if(!Ctx)return;
 if(!state.audioCtx||state.audioCtx.state==='closed'){stopAudioSources();state.audioCtx=new Ctx()}
 if(state.audioCtx.state!=='running')await state.audioCtx.resume();
}
function stopAudioSources(marker){
 for(const [src,m] of state.audioSources)if(marker==null||m===marker){try{src.stop();src.disconnect()}catch{}state.audioSources.delete(src)}
 if(marker==null)state.audioNext={65:0,77:0};else state.audioNext[marker]=0;
}
function audioAllowed(marker){
 return state.connected&&state.canAdmin&&(marker===65?state.audioEnabled&&state.remotePermissions.audio:state.micEnabled&&state.remotePermissions.microphone);
}
function renderAudioButtons(){
 const ab=$('#actionAudioBtn'),mb=$('#actionMicBtn');
 if(ab){ab.disabled=!state.canAdmin||!state.remotePermissions.audio;ab.classList.toggle('active',audioAllowed(65))}
 if(mb){mb.disabled=!state.canAdmin||!state.remotePermissions.microphone;mb.classList.toggle('active',audioAllowed(77))}
}
function requestSystemAudio(){
 if(!audioAllowed(65))return;
 state.audioRequestAt=performance.now();setFeature('system_audio',true,true);
}
function syncAudioFeatures(){
 renderAudioButtons();
 if(audioAllowed(65))requestSystemAudio();else stopAudioSources(65);
 if(audioAllowed(77))setFeature('microphone',true,true);else stopAudioSources(77);
 if(audioAllowed(65)||audioAllowed(77))ensureAudio().catch(()=>{});
}
function resumeSessionAudio(){if(audioAllowed(65)||audioAllowed(77))ensureAudio().catch(()=>{})}
function toggleSessionAudio(marker,on){
 if(!state.connected||!state.canAdmin)return;
 const system=marker===65,feature=system?'system_audio':'microphone';
 if(on&&!(system?state.remotePermissions.audio:state.remotePermissions.microphone)){toast('Recurso não liberado no computador remoto');return}
 if(system)state.audioEnabled=on;else state.micEnabled=on;
 if(on){ensureAudio().catch(()=>{});if(system)requestSystemAudio();else setFeature(feature,true)}
 else{setFeature(feature,false,true);stopAudioSources(marker)}
 renderAudioButtons();
}
function audioPacket(u){
 const marker=u[0];if(!audioAllowed(marker))return;
 const p=decodeAudioPacket(u);if(!p)return;
 if(marker===65)state.audioPacketAt=performance.now();
 const ctx=state.audioCtx;
 if(!ctx||ctx.state!=='running')return;
 try{
  const buf=ctx.createBuffer(p.channels,p.frames,p.rate);
  for(let c=0;c<p.channels;c++){const d=buf.getChannelData(c);for(let f=0;f<p.frames;f++)d[f]=p.samples[f*p.channels+c]}
  if((state.audioNext[marker]||0)>ctx.currentTime+.35)stopAudioSources(marker);
  const src=ctx.createBufferSource();src.buffer=buf;src.connect(ctx.destination);
  const t=Math.max(ctx.currentTime+.035,state.audioNext[marker]||0);
  state.audioSources.set(src,marker);src.onended=()=>{state.audioSources.delete(src);try{src.disconnect()}catch{}};
  src.start(t);state.audioNext[marker]=t+buf.duration;
 }catch{stopAudioSources(marker)}
}

function saveThumbnail(force=false){
  if(videoPaused||state.secureDesktop||state.cadPending)return;
  const code=state.currentCode,img=$('#remoteScreen');
  if(!code||!img?.src||!img.naturalWidth)return;
  const now=Date.now();
  if(!force&&now-state.lastThumbAt<6000)return;
  state.lastThumbAt=now;
  try{
    const cw=320,ch=180,canvas=document.createElement('canvas');canvas.width=cw;canvas.height=ch;
    const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#071019';ctx.fillRect(0,0,cw,ch);
    const scale=Math.min(cw/img.naturalWidth,ch/img.naturalHeight),w=img.naturalWidth*scale,h=img.naturalHeight*scale;
    ctx.drawImage(img,(cw-w)/2,(ch-h)/2,w,h);
    thumbnails[code]=canvas.toDataURL('image/jpeg',.62);
    store.set('thumbnails',thumbnails);renderLists();
  }catch{}
}
function saveConnection(id,password){
  const now=new Date().toISOString();
  const old=history.find(x=>x.id===id),fav=favorites.find(x=>x.id===id);
  history=[{id,name:old?.name||fav?.name||'',date:now,password:settings.savePasswords?password:''},...history.filter(x=>x.id!==id)].slice(0,30);
  store.set('history',history);
  const existing=favorites.find(x=>x.id===id);
  if(existing&&settings.savePasswords){existing.password=password;store.set('favorites',favorites)}
  renderLists();
}

function isFavorite(id){return favorites.some(x=>x.id===id)}
function toggleFavorite(id,password=''){
  const idx=favorites.findIndex(x=>x.id===id);
  if(idx>=0){
    favorites.splice(idx,1);toast('Removido dos favoritos');
  }else{
    const h=history.find(x=>x.id===id);
    favorites.unshift({id,name:h?.name||'',password:settings.savePasswords?(password||h?.password||''):''});
    toast('Adicionado aos favoritos');
  }
  store.set('favorites',favorites);renderLists();refreshPresence();
}
function renameConnection(id){
  const h=history.find(x=>x.id===id),f=favorites.find(x=>x.id===id),old=(h?.name||f?.name||'');
  const value=window.prompt('Nome desta conexão',old||'Meu computador');
  if(value===null)return;
  const name=value.trim().slice(0,40);
  history=history.map(x=>x.id===id?{...x,name}:x);
  favorites=favorites.map(x=>x.id===id?{...x,name}:x);
  store.set('history',history);store.set('favorites',favorites);renderLists();
}

function rowStatus(id){
  if(!state.relayOnline)return 'offline';
  if(!state.presenceKnown.has(id))return 'unknown';
  return state.onlineCodes.has(id)?'online':'offline';
}
function openPasswordSheet(id){
  state.quickPasswordTarget=id;
  $('#passwordSheetId').textContent='ID '+id;
  $('#quickPassword').value='';
  $('#passwordSheet').classList.remove('hidden');
  setTimeout(()=>$('#quickPassword').focus(),120);
}
function closePasswordSheet(){
  $('#passwordSheet').classList.add('hidden');state.quickPasswordTarget=null;$('#quickPassword').value='';
}
function prepareConnection(id,password=''){
  $('#remoteId').value=id;$('#remotePassword').value=password||'';
  renderCurrentPcStatus();updateConnectButton();
}
async function connectSavedItem(item){
  const id=cleanId(item.id),saved=(settings.savePasswords?(item.password||''):'');
  if(id.length!==6)return;
  if(state.presenceKnown.has(id)&&!state.onlineCodes.has(id))return toast('Computador offline');
  if(saved.length>=4){
    prepareConnection(id,saved);showView('sessionView');await connect();return;
  }
  prepareConnection(id,'');openPasswordSheet(id);
}
function quickPasswordConnect(){
  const id=state.quickPasswordTarget,secret=$('#quickPassword').value;
  if(!id||secret.length<4)return toast('Informe a senha do computador.');
  prepareConnection(id,secret);closePasswordSheet();connect();
}
function listItem(item,kind){
  const id=item.id,password=item.password||'',date=item.date||'',name=item.name||'',fav=isFavorite(id),online=rowStatus(id);
  const el=document.createElement('div');el.className='list-item';
  el.innerHTML='<div class="pc cover"><span>▣</span><i class="status-dot '+online+'"></i></div><div class="info"><strong></strong><small></small></div><div class="list-actions"><button class="rename" aria-label="Renomear">✎</button><button class="star '+(fav?'active':'')+'" aria-label="'+(fav?'Remover dos favoritos':'Adicionar aos favoritos')+'">'+(fav?'★':'☆')+'</button><button class="go">Conectar</button></div>';
  const cover=el.querySelector('.cover'),thumb=thumbnails[id];
  if(thumb){cover.classList.add('has-thumb');cover.style.backgroundImage='url("'+thumb+'")'}
  el.querySelector('strong').textContent=name||('ID '+id);
  el.querySelector('small').textContent=(name?'ID '+id+' • ':'')+(online==='online'?'Online':online==='offline'?'Offline':'Verificando…')+(date?' • '+new Date(date).toLocaleString('pt-BR'):'');
  el.querySelector('.rename').onclick=e=>{e.stopPropagation();renameConnection(id)};
  el.querySelector('.star').onclick=e=>{e.stopPropagation();toggleFavorite(id,password)};
  el.querySelector('.go').onclick=e=>{e.stopPropagation();connectSavedItem({id,password,date,name})};
  el.querySelector('.info').onclick=()=>connectSavedItem({id,password,date,name});
  if(kind==='favorite'&&!password)el.querySelector('.go').title='Informe a senha antes de conectar';
  return el;
}

function renderLists(){
  const quick=$('#quickAccess');quick.innerHTML='';
  if(!history.length){quick.className='list empty';quick.innerHTML='<span>Nenhuma conexão recente.</span>'}
  else{quick.className='list';for(const h of history)quick.appendChild(listItem(h,'history'))}
  const fav=$('#favorites');fav.innerHTML='';
  if(!favorites.length){fav.className='list empty';fav.innerHTML='<span>Nenhum favorito ainda.</span>'}
  else{fav.className='list';for(const f of favorites)fav.appendChild(listItem(f,'favorite'))}
}
function disconnect(){
  clearHostHandoff();
  clearTimeout(state.cadTimer);state.cadPending=false;clearTimeout(state.localExportTimer);state.localExport=false;clearCapture();
  state.connecting=false;state.fileSending=false;state.fileSelectionSocket=null;state.fileSelectionClipboard=false;
  state.filePicker=null;clearFileReturnTimers();state.suppressRemoteKeyboard=false;clearKeyboardViewport();
  cancelPointerSequence();releaseModifiers();
  saveThumbnail(true);
  try{state.ws?.close(1000)}catch{}
  state.ws=null;state.connected=false;state.currentCode=null;state.secureDesktop=false;state.portableBlocked=false;clearSecureProbeTimers();
  resetMonitorSelection();
  resetVideo();
  closeEdgeMenu();closeAllSheets();releaseModifiers();
  showView('homeView');setStatus('Pronto para conectar');resetViewTransform();setImmersive(false);updateConnectButton();refreshPresence();
}

function applyPointerMode(mode){
  if(settings.pointerMode!==(mode==='touch'?'touch':'mouse'))cancelPointerSequence();
  settings.pointerMode=mode==='touch'?'touch':'mouse';store.set('settings',settings);
  const mouse=settings.pointerMode==='mouse',wrap=$('#screenWrap'),btn=$('#menuModeBtn');
  wrap.classList.toggle('mouse-mode',mouse);
  $('#controlBadge').textContent=mouse?'Mouse':'Touch Screen';
  if(btn){btn.innerHTML=mouse?'➤<small>Mouse</small>':'☝<small>Touch</small>';btn.classList.toggle('active',!mouse)}
  $('#pointerMode').value=settings.pointerMode;
  $('#sessionMouseBtn')?.classList.toggle('active',mouse);$('#sessionTouchBtn')?.classList.toggle('active',!mouse);
  updateCursorVisual();
}
// Windows-style vector cursors; hotspots are in the same 32px coordinate space.
const CURSOR_ART={"arrow":{"hot":[2,2],"body":"<path d=\"M2 2L2 26L8.2 19.8L12.9 29.1L16.1 27.5L11.6 18.4L20.2 18.4Z\" fill=\"#fff\" stroke=\"#343434\" stroke-width=\"1.05\" stroke-linejoin=\"miter\" stroke-miterlimit=\"2\"/>"},"ibeam":{"hot":[16,16],"body":"<path d=\"M10.6 3.2Q12.3 4 16 4Q19.7 4 21.4 3.2M16 4V28M10.6 28.8Q12.3 28 16 28Q19.7 28 21.4 28.8\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.7\" stroke-linecap=\"round\"/><path d=\"M10.6 3.2Q12.3 4 16 4Q19.7 4 21.4 3.2M16 4V28M10.6 28.8Q12.3 28 16 28Q19.7 28 21.4 28.8\" fill=\"none\" stroke=\"#242424\" stroke-width=\"1.15\" stroke-linecap=\"round\"/>"},"hand":{"hot":[11.5,2],"body":"<path d=\"M11.5 2C10.1 1.9 9.4 3 9.4 4.5V17.3L5.9 14.5C4.5 13.5 2.9 13.7 2.4 15.1C1.9 16.3 2.7 17.5 3.8 18.8L9.7 25.6C11.5 28.1 14.7 30 18.1 30C23.9 29.8 26.7 26 27.1 21.3L27.1 13.3C27 11.2 25.6 10.1 23.6 10.7L23.6 9.8C23.5 7.9 21.5 7 19.5 7.9L19.5 7C19.4 5 16.6 4.5 14.3 5.5V4.6C14.3 2.6 13.1 1.9 11.5 2Z\" fill=\"#fff\" stroke=\"#343434\" stroke-width=\"1.1\" stroke-linejoin=\"round\"/><path d=\"M14.3 5.5V13.9M19.5 7.9V14.3M23.6 10.7V15.2\" fill=\"none\" stroke=\"#343434\" stroke-width=\".95\" stroke-linecap=\"round\"/>"},"size_we":{"hot":[16,16],"body":"<path d=\"M2 16L8 10.1V13.6H24V10.1L30 16L24 21.9V18.4H8V21.9Z\" fill=\"#fff\" stroke=\"#343434\" stroke-width=\"1.05\" stroke-linejoin=\"miter\" stroke-miterlimit=\"2\"/>"},"size_ns":{"hot":[16,16],"body":"<path d=\"M2 16L8 10.1V13.6H24V10.1L30 16L24 21.9V18.4H8V21.9Z\" transform=\"rotate(90 16 16)\" fill=\"#fff\" stroke=\"#343434\" stroke-width=\"1.05\" stroke-linejoin=\"miter\" stroke-miterlimit=\"2\"/>"},"size_nwse":{"hot":[16,16],"body":"<path d=\"M2 16L8 10.1V13.6H24V10.1L30 16L24 21.9V18.4H8V21.9Z\" transform=\"rotate(45 16 16)\" fill=\"#fff\" stroke=\"#343434\" stroke-width=\"1.05\" stroke-linejoin=\"miter\" stroke-miterlimit=\"2\"/>"},"size_nesw":{"hot":[16,16],"body":"<path d=\"M2 16L8 10.1V13.6H24V10.1L30 16L24 21.9V18.4H8V21.9Z\" transform=\"rotate(-45 16 16)\" fill=\"#fff\" stroke=\"#343434\" stroke-width=\"1.05\" stroke-linejoin=\"miter\" stroke-miterlimit=\"2\"/>"},"size_all":{"hot":[16,16],"body":"<path d=\"M16 1L23 8H19V13H24V9L31 16L24 23V19H19V24H23L16 31L9 24H13V19H8V23L1 16L8 9V13H13V8H9Z\" fill=\"#fff\" stroke=\"#171717\" stroke-width=\"1.15\" stroke-linejoin=\"round\"/>"},"cross":{"hot":[16,16],"body":"<path d=\"M16 2V30M2 16H30\" stroke=\"#fff\" stroke-width=\"3\" fill=\"none\"/><path d=\"M16 2V30M2 16H30\" stroke=\"#171717\" stroke-width=\"1.4\" fill=\"none\"/>"},"wait":{"hot":[16,16],"body":"<circle cx=\"16\" cy=\"16\" r=\"11\" fill=\"none\" stroke=\"#fff\" stroke-width=\"5\"/><circle cx=\"16\" cy=\"16\" r=\"11\" fill=\"none\" stroke=\"#b2deff\" stroke-width=\"3.2\"/><path d=\"M16 5A11 11 0 0 1 27 16\" fill=\"none\" stroke=\"#087bd0\" stroke-width=\"3.2\" stroke-linecap=\"round\"/>"},"appstarting":{"hot":[2,2],"body":"<path d=\"M2 2L2 26L8.2 19.8L12.9 29.1L16.1 27.5L11.6 18.4L20.2 18.4Z\" fill=\"#fff\" stroke=\"#343434\" stroke-width=\"1.05\" stroke-linejoin=\"miter\" stroke-miterlimit=\"2\"/><circle cx=\"24\" cy=\"24\" r=\"5.5\" fill=\"#fff\" stroke=\"#a7d8fa\" stroke-width=\"2.2\"/><path d=\"M24 18.5A5.5 5.5 0 0 1 29.5 24\" fill=\"none\" stroke=\"#087bd0\" stroke-width=\"2.2\" stroke-linecap=\"round\"/>"}};
function cursorArt(shape){return Object.prototype.hasOwnProperty.call(CURSOR_ART,shape)?CURSOR_ART[shape]:CURSOR_ART.arrow}
CURSOR_ART.up={hot:[16,2],body:'<path d="M16 2L7 13H12V30H20V13H25Z" fill="#fff" stroke="#242424" stroke-width="1.2"/>'};
CURSOR_ART.forbidden={hot:[16,16],body:'<circle cx="16" cy="16" r="12" fill="#fff" stroke="#242424" stroke-width="2.5"/><path d="M8 8L24 24" stroke="#242424" stroke-width="3"/>'};
CURSOR_ART.help={hot:[2,2],body:CURSOR_ART.arrow.body+'<circle cx="24" cy="9" r="7" fill="#fff" stroke="#242424"/><path d="M21.5 7Q21.5 3.8 24 4Q28 4.5 25 8L24 9V10M24 12V13" fill="none" stroke="#242424" stroke-width="1.6"/>'};
function cursorMarkup(shape){return '<svg viewBox="0 0 32 32" aria-hidden="true">'+cursorArt(shape).body+'</svg>'}
function cursorMetrics(shape,zoom,native=null){
  const z=Math.max(1,Math.min(4,Number(zoom)||1)),size=Math.round(30/(1+.16*(z-1))*10)/10;
  if(native){
    const scale=size/Math.max(native.w,native.h);
    return {size,width:native.w*scale,height:native.h*scale,hotX:native.hot_x*scale,hotY:native.hot_y*scale};
  }
  const hot=cursorArt(shape).hot;
  return {size,width:size,height:size,hotX:hot[0]*size/32,hotY:hot[1]*size/32};
}
function readNativeCursor(value){
  // The Windows host sends a small PNG and its original click hotspot, not a URL.
  if(!value||typeof value!=='object')return null;
  const {png,w,h,hot_x,hot_y}=value;
  if(![w,h,hot_x,hot_y].every(Number.isInteger)||w<1||h<1||w>96||h>96||hot_x<0||hot_y<0||hot_x>=w||hot_y>=h)return null;
  if(typeof png!=='string'||png.length>53336||png.length%4||!/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(png))return null;
  try{
    const bytes=atob(png),u32=offset=>bytes.charCodeAt(offset)*16777216+bytes.charCodeAt(offset+1)*65536+bytes.charCodeAt(offset+2)*256+bytes.charCodeAt(offset+3);
    if(bytes.length<33||bytes.length>40000||bytes.slice(0,8)!=='\x89PNG\r\n\x1a\n'||u32(8)!==13||bytes.slice(12,16)!=='IHDR'||u32(16)!==w||u32(20)!==h)return null;
  }catch{return null}
  return {src:'data:image/png;base64,'+png,w,h,hot_x,hot_y};
}
function sameNativeCursor(a,b){return !!a&&!!b&&a.src===b.src&&a.w===b.w&&a.h===b.h&&a.hot_x===b.hot_x&&a.hot_y===b.hot_y}
function renderCursorArt(){
  const c=$('#mouseCursor'),native=state.cursorNative;
  if(native){
    if(c.firstElementChild!==native.image)c.replaceChildren(native.image);
    c.dataset.source='windows';
  }else if(c.dataset.source!=='vector'||c.dataset.shape!==state.cursorShape){
    c.innerHTML=cursorMarkup(state.cursorShape);c.dataset.source='vector';
  }
  c.dataset.shape=state.cursorShape;
}
function clearNativeCursor(){
  const pending=state.cursorNativePending;
  if(pending)pending.image.onload=pending.image.onerror=null;
  state.cursorNativePending=null;state.cursorNative=null;renderCursorArt();updateCursorVisual();
}
function receiveNativeCursor(value){
  const native=readNativeCursor(value);
  if(!native){clearNativeCursor();return}
  if((state.cursorNative?.socket===state.ws&&sameNativeCursor(native,state.cursorNative))||
     (state.cursorNativePending?.socket===state.ws&&sameNativeCursor(native,state.cursorNativePending)))return;
  clearNativeCursor();
  const image=document.createElement('img'),pending={...native,image,socket:state.ws};
  image.alt='';image.draggable=false;image.setAttribute('aria-hidden','true');
  state.cursorNativePending=pending;
  const current=()=>state.cursorNativePending===pending&&state.connected&&state.ws===pending.socket&&!state.secureDesktop&&!state.portableBlocked&&!hostHandoff.active;
  image.onload=()=>{
    if(!current())return;
    if(image.naturalWidth!==native.w||image.naturalHeight!==native.h){clearNativeCursor();updateCursorVisual();return}
    image.onload=image.onerror=null;state.cursorNativePending=null;state.cursorNative=pending;
    renderCursorArt();updateCursorVisual();
  };
  image.onerror=()=>{if(current()){clearNativeCursor();updateCursorVisual()}};
  image.src=native.src;
}
function normalizeCursorShape(value){
  const raw=String(value||'arrow').toLowerCase().replace(/[\s-]+/g,'_').replace(/^idc_/,'');
  const aliases={default:'arrow',normal:'arrow',pointer:'hand',link:'hand',hand2:'hand',text:'ibeam',i_beam:'ibeam',beam:'ibeam',busy:'wait',loading:'wait',progress:'appstarting',working:'appstarting',crosshair:'cross',sizewe:'size_we',ew_resize:'size_we',e_resize:'size_we',w_resize:'size_we',col_resize:'size_we',sizens:'size_ns',ns_resize:'size_ns',n_resize:'size_ns',s_resize:'size_ns',row_resize:'size_ns',sizeall:'size_all',move:'size_all',sizenwse:'size_nwse',nwse_resize:'size_nwse',nw_resize:'size_nwse',se_resize:'size_nwse',sizenesw:'size_nesw',nesw_resize:'size_nesw',ne_resize:'size_nesw',sw_resize:'size_nesw',32512:'arrow',32513:'ibeam',32514:'wait',32515:'cross',32642:'size_nwse',32643:'size_nesw',32644:'size_we',32645:'size_ns',32646:'size_all',32649:'hand',32650:'appstarting'};
  const shape=Object.prototype.hasOwnProperty.call(aliases,raw)?aliases[raw]:raw;
  const additional={32516:'up',32648:'forbidden',32651:'help',up_arrow:'up',not_allowed:'forbidden',no:'forbidden'};
  if(Object.prototype.hasOwnProperty.call(additional,shape))return additional[shape];
  return Object.prototype.hasOwnProperty.call(CURSOR_ART,shape)?shape:'arrow';
}
function resetRemoteInputStateForDesktopTransition(){
  closeRemoteKeyboard(false);
  discardMouseMove();
  if(document.activeElement===$('#screenWrap'))$('#screenWrap').blur();
  state.keyboardComposing=false;
  cancelPointerSequence();
  state.keyboardProbeArmed=false;state.keyboardTarget=null;clearTimeout(state.focusProbeTimer);
  const input=currentKeyboardInput();try{input?.blur()}catch{}
  // Modifier state must not survive a switch from the user's desktop to Winlogon.
  // The Windows host also performs a LocalSystem RESETINPUT, so both ends agree.
  if(state.modifiers.size)releaseModifiers();
}
function clearSecureProbeTimers(){for(const t of state.secureProbeTimers)clearTimeout(t);state.secureProbeTimers=[]}
function scheduleSecureCursorProbe(){
  clearSecureProbeTimers();
  for(const ms of [70,160,300,520,850,1250])state.secureProbeTimers.push(setTimeout(()=>{
    if(state.connected){probeCursorState(true);wsSend({type:'request_frame',reason:'secure_desktop_transition'})}
  },ms));
}
function applyCursorState(o){
  const shape=normalizeCursorShape(o?.shape||o?.cursor_shape||o?.cursor||(o?.editable?'ibeam':'arrow'));
  const nextSecure=o?.secure_desktop==null?state.secureDesktop:!!o.secure_desktop,nextPortable=o?.portable_blocked==null?state.portableBlocked:!!o.portable_blocked;
  const changed=nextSecure!==state.secureDesktop||nextPortable!==state.portableBlocked;
  if(changed&&!nextSecure&&!nextPortable)beforeChange=null;
  state.secureDesktop=nextSecure;state.portableBlocked=nextPortable;
  const shapeChanged=shape!==state.cursorShape;
  state.cursorShape=shape;state.cursorEditable=!nextPortable&&!!(o?.editable||shape==='ibeam');state.cursorNumeric=!!o?.numeric;
  if(nextPortable){state.cursorShape='arrow';state.cursorEditable=false}
  if(nextSecure||nextPortable||hostHandoff.active||o?.interactive_desktop===false)clearNativeCursor();
  else if(Object.prototype.hasOwnProperty.call(o||{},'native_cursor'))receiveNativeCursor(o.interactive_desktop===true?o.native_cursor:null);
  else if(shapeChanged)clearNativeCursor();
  renderCursorArt();updateCursorVisual();
  if(changed&&state.connected)waitForVideo(nextSecure?'Tela de segurança do Windows • Aguardando imagem…':'Retomando a imagem…');
  if(changed&&nextSecure&&!nextPortable)scheduleSecureCursorProbe();
}
function probeCursorState(force=false){
  if(!state.connected||(!force&&settings.pointerMode!=='mouse'))return;
  const now=performance.now();if(!force&&now-state.cursorProbeAt<55)return;state.cursorProbeAt=now;
  wsSend({type:'cursor_probe',x:state.cursor.x,y:state.cursor.y});
}
function scheduleCursorProbeAfterMove(){
  if(!state.connected||settings.pointerMode!=='mouse'||!inputAllowed())return;
  probeCursorState();
  // WM_SETCURSOR can arrive after input injection. Probe again at the final position.
  clearTimeout(state.cursorSettleTimer);const socket=state.ws;
  state.cursorSettleTimer=setTimeout(()=>{
    state.cursorSettleTimer=null;
    if(socket===state.ws&&state.connected&&settings.pointerMode==='mouse'&&inputAllowed()&&document.visibilityState==='visible')probeCursorState(true);
  },110);
}
function updateCursorVisual(){
  const live=settings.pointerMode==='mouse'&&state.connected&&!videoPaused;
  $('#screenWrap').classList.toggle('cursor-live',live);
  if(settings.pointerMode!=='mouse')return;
  const g=remoteImageGeometry(fitImageBase(),state.zoom,state.panX,state.panY),c=$('#mouseCursor');
  const m=cursorMetrics(state.cursorShape,state.zoom,state.cursorNative);
  const left=(g.left+state.cursor.x*g.width-m.hotX)+'px',top=(g.top+state.cursor.y*g.height-m.hotY)+'px',width=m.width+'px',height=m.height+'px';
  if(c.style.width!==width)c.style.width=width;
  if(c.style.height!==height)c.style.height=height;
  if(c.style.left!==left)c.style.left=left;
  if(c.style.top!==top)c.style.top=top;
}

const CONTEXT_HOLD_MS=350;
function clearMouseDragArm(){clearTimeout(state.mouseDragArmTimer);state.mouseDragArmTimer=null;state.mouseDragArmed=false}
function disarmNativePaste(){
  clearTimeout(state.nativePasteTimer);state.nativePasteTimer=null;
  state.nativePasteArmed=false;state.nativePasteAnchor=null;
  syncNativePasteTarget();
}
function armNativePaste(anchor){
  clearTimeout(state.nativePasteTimer);
  state.nativePasteAnchor={...anchor};state.nativePasteArmed=true;
  const socket=state.ws;
  state.nativePasteTimer=setTimeout(()=>{if(state.ws===socket)disarmNativePaste()},15000);
}
function clearContextHold(){
  clearTimeout(state.contextHoldTimer);state.contextHoldTimer=null;
}
function singleFingerContext(e,ptr,elapsed){
  return e.isTrusted&&(e.pointerType==='touch'||e.pointerType==='pen')&&!ptr.physical&&!ptr.contextOpened&&
    !state.pinchActive&&!state.moved&&!state.dragging&&!state.doubleTapDrag&&
    Math.hypot(ptr.x-ptr.startX,ptr.y-ptr.startY)<=8&&elapsed>=CONTEXT_HOLD_MS;
}
function openSingleFingerContext(e,ptr,elapsed){
  if(!singleFingerContext(e,ptr,elapsed)||!ordinaryViewerReady())return false;
  const point=settings.pointerMode==='mouse'?{...state.cursor}:ptr.remoteStart;
  clearContextHold();clearMouseDragArm();
  state.lastTapAt=0;state.lastTapPos=null;
  ptr.contextOpened=true;
  if(!openDesktopClipboardMenu(e,point,{x:ptr.x,y:ptr.y})){ptr.contextOpened=false;return false}
  return true;
}
function scheduleContextHold(e,ptr){
  clearContextHold();
  if(!e.isTrusted||ptr.physical||!(e.pointerType==='touch'||e.pointerType==='pen'))return;
  const socket=state.ws;
  state.contextHoldTimer=setTimeout(()=>{
    state.contextHoldTimer=null;
    if(socket!==state.ws||state.pointers.size!==1||state.pointers.get(e.pointerId)!==ptr)return;
    openSingleFingerContext(e,ptr,Math.max(CONTEXT_HOLD_MS,performance.now()-ptr.time));
  },CONTEXT_HOLD_MS);
}
function suppressNativeForSelection(){
  state.suppressRemoteKeyboard=true;disarmNativePaste();
  clearTimeout(state.focusProbeTimer);state.keyboardProbeArmed=false;
  clearKeyboardReframeTimers();
  const input=currentKeyboardInput();try{input.blur()}catch{}
  syncNativePasteTarget();
}
function rememberRemoteSelection(ptr,end){
  if(!touchClipboardDevice()||!ptr.textCandidate)return;
  const start=ptr.remoteStart||end;
  state.remoteSelection={x:(start.x+end.x)/2,y:(start.y+end.y)/2};
  suppressNativeForSelection();
}
function showWindowsContext(target){
  if(!ordinaryViewerReady())return;
  state.remoteMenuPending=true;state.remoteSelection=null;
  suppressNativeForSelection();
  clickAt(target,'right');

}
function releasePressedMouse(){
  flushMouseMove();
  for(const [button,p] of [...state.pressedMouse])sendMouse('up',p,{button,buttons:0});
  state.pressedMouse.clear();
}
function resetGestureFlags(){
  releasePressedMouse();
  state.moved=false;state.dragging=false;state.doubleTapDrag=false;state.lastPointer=null;state.panGesture=null;clearContextHold();clearMouseDragArm();
}
function cancelPointerSequence(){
  const ids=[...state.pointers.keys()],edgeId=state.edgeGesture?.id;
  state.pointers.clear();state.gesture=null;state.pinchActive=false;state.edgeGesture=null;
  state.lastTapAt=0;state.lastTapPos=null;resetGestureFlags();
  const wrap=$('#screenWrap');
  for(const id of [...ids,edgeId])if(id!=null)try{if(wrap.hasPointerCapture?.(id))wrap.releasePointerCapture(id)}catch{}
}
function leaveViewer(){
  hideSideControls();
  closeRemoteKeyboard(false);
  closeDesktopClipboardMenu();disarmNativePaste();
  cancelLocalPaste();discardMouseMove();state.nativePasteAnchor=null;state.remoteSelection=null;state.remoteMenuPending=false;
  if(document.visibilityState==='hidden')clearRemoteCopy();
  const focused=document.activeElement;
  if(focused===$('#screenWrap')||focused===currentKeyboardInput())focused.blur();
  cancelPointerSequence();releaseModifiers();syncNativePasteTarget();
}
function fitImageBase(){
  const wr=$('#screenWrap').getBoundingClientRect();
  const iw=Math.max(1,state.remoteW||wr.width),ih=Math.max(1,state.remoteH||wr.height);
  const scale=Math.min(wr.width/iw,wr.height/ih);
  return {wrapW:wr.width,wrapH:wr.height,width:iw*scale,height:ih*scale};
}
function clampPan(){
  if(state.zoom<=1){state.panX=0;state.panY=0;return}
  const f=fitImageBase();
  const maxX=Math.max(0,(f.width*state.zoom-f.wrapW)/2);
  const maxY=Math.max(0,(f.height*state.zoom-f.wrapH)/2);
  state.panX=Math.max(-maxX,Math.min(maxX,state.panX));
  state.panY=Math.max(-maxY,Math.min(maxY,state.panY));
}
function relativeCursorDelta(dx,dy,f,zoom){
  const baseX=Math.max(150,f.wrapW*.78),baseY=Math.max(150,f.wrapH*.78);
  // At high zoom, measure motion against the rendered remote image, not the phone viewport.
  // Blend continuously from the original 100% speed; never accelerate either axis.
  const blend=Math.max(0,Math.min(1,zoom-1)),gain=.85;
  const sx=baseX+(Math.max(baseX,f.width*zoom/gain)-baseX)*blend;
  const sy=baseY+(Math.max(baseY,f.height*zoom/gain)-baseY)*blend;
  return {x:dx/sx,y:dy/sy};
}
function followCursorPan(){
  if(state.zoom<=1)return;
  const f=fitImageBase(),sw=f.width*state.zoom,sh=f.height*state.zoom;
  const mx=Math.max(38,Math.min(82,f.wrapW*.15)),my=Math.max(38,Math.min(82,f.wrapH*.15));
  const sx=f.wrapW/2+state.panX+(state.cursor.x-.5)*sw;
  const sy=f.wrapH/2+state.panY+(state.cursor.y-.5)*sh;
  if(sx<mx)state.panX+=mx-sx;else if(sx>f.wrapW-mx)state.panX-=sx-(f.wrapW-mx);
  if(sy<my)state.panY+=my-sy;else if(sy>f.wrapH-my)state.panY-=sy-(f.wrapH-my);
  clampPan();applyTransform();
}
// One context menu on PC, iOS and Android. Clipboard access is only requested on explicit Copy or Paste.
// The original Windows menu is still available through its own item.
let pendingContext=null,contextSerial=0;
function closeDesktopClipboardMenu(){
  clearTimeout(pendingContext?.timer);
  pendingContext=null;
  state.desktopClipboardTarget=null;
  $('#desktopClipboardMenu')?.classList.add('hidden');
}
function openDesktopClipboardMenu(e,point=null,anchor=null){
  if(!e.isTrusted||!ordinaryViewerReady())return false;
  closeDesktopClipboardMenu();
  const target=point||normalizedPoint(e.clientX,e.clientY);
  if(!directPasteReady()){showWindowsContext(target);return true}
  const id=++contextSerial;
  pendingContext={id,socket:state.ws,target:{...target},mobile:touchClipboardDevice(),
    at:anchor||{x:e.clientX,y:e.clientY},
    timer:setTimeout(()=>resolveClipboardMenu({menu_id:id}),700)};
  flushMouseMove();
  wsSend({type:'cursor_probe',menu_id:id,x:target.x,y:target.y});
  return true;
}
function resolveClipboardMenu(reply){
  const req=pendingContext;
  if(!req||req.id!==reply.menu_id)return;
  clearTimeout(req.timer);pendingContext=null;
  if(req.socket!==state.ws||!ordinaryViewerReady())return;
  const {target,mobile,at}=req;
  const menu=$('#desktopClipboardMenu'),paste=reply.paste===true;
  // Editable controls may report paste support but miss the current selection.
  // Offer an explicit copy attempt there; the host still enforces clipboard permissions.
  const copy=reply.copy===true||paste;
  const selected=reply.copy===true||!!state.remoteSelection;
  if(!menu||!directPasteReady()||(!copy&&!paste)){showWindowsContext(target);return}
  if(mobile)suppressNativeForSelection();
  state.desktopClipboardTarget={socket:state.ws,point:target,anchor:at,mobile,selected,copy,paste};
  for(const button of menu.querySelectorAll('[data-desktop-clipboard]')){
    const name=button.dataset.desktopClipboard;
    const visible=name==='windows'||(name==='copy'&&copy)||(name==='paste'&&paste);
    button.hidden=!visible;button.disabled=!visible;
    button.style.display=visible?'':'none';
  }
  menu.classList.toggle('touch-menu',mobile);
  menu.classList.remove('hidden');
  const vv=window.visualViewport,left=vv?.offsetLeft||0,top=vv?.offsetTop||0;
  const width=vv?.width||window.innerWidth,height=vv?.height||window.innerHeight;
  const x=Math.max(left+4,Math.min(left+width-menu.offsetWidth-4,at.x));
  const y=Math.max(top+4,Math.min(top+height-menu.offsetHeight-4,at.y));
  menu.style.left=x+'px';menu.style.top=y+'px';
  // No clipboard read until the command. Do not raise the mobile keyboard merely by opening a menu.
  if(!mobile)menu.querySelector('button:not([hidden])')?.focus({preventScroll:true});
  return true;
}
function prepareMobileMenuPaste(target){
  // Keep an existing Windows text selection for replacement. Otherwise focus
  // the requested destination. The browser's native paste event remains the fallback.
  if(!target.selected)clickAt(target.point,'left');
  state.remoteSelection=null;state.remoteMenuPending=false;
  state.keyboardTarget={...target.point};armNativePaste(target.anchor);
  state.suppressRemoteKeyboard=false;
  clearTimeout(state.focusProbeTimer);state.keyboardProbeArmed=false;
  const input=currentKeyboardInput();
  input.value='';input.setAttribute('inputmode','text');
  try{input.focus({preventScroll:true});input.setSelectionRange(0,0)}catch{}
  syncNativePasteTarget();
}
function restoreNativePastePrompt(){
  // Keep the native editable field available when the browser refuses readText.
  // Do not substitute the Windows clipboard or simulate a second paste.
  if(!directPasteReady())return;
  const input=currentKeyboardInput();
  try{input.focus({preventScroll:true})}catch{}
  syncNativePasteTarget();
  toast('Toque e segure no mesmo campo e escolha Colar do dispositivo.');
}
function desktopClipboardCommand(e,action){
  const target=state.desktopClipboardTarget;
  if(!e.isTrusted||!target||target.socket!==state.ws||!directPasteReady()){closeDesktopClipboardMenu();return}
  closeDesktopClipboardMenu();
  if(action==='windows'){showWindowsContext(target.point);return}
  if(!['copy','paste'].includes(action)||!target[action])return;
  if(action==='copy'){
    // Restore desktop keyboard focus without clicking the remote selection.
    if(!target.mobile){const input=currentKeyboardInput();input.value='';input.setAttribute('inputmode','none');try{input.focus({preventScroll:true})}catch{}}
    requestRemoteCopy(e);return;
  }
  if(action==='paste'){
    if(target.mobile){
      prepareMobileMenuPaste(target);
      readLocalClipboard(restoreNativePastePrompt);
    }else{
      if(!target.selected)clickAt(target.point,'left');
      const input=currentKeyboardInput();input.value='';input.setAttribute('inputmode','none');
      try{input.focus({preventScroll:true})}catch{}
      readLocalClipboard();
    }
  }
}
function pointerDown(e,skipEdge=false){
  if(!state.connected)return;
  if(e.target.closest?.('button,.edge-menu,.edge-submenu,#desktopClipboardMenu'))return;
  const wrap=$('#screenWrap'),wr=wrap.getBoundingClientRect();
  // Reserve the edge gesture even when the image fills the whole viewport.
  // Its pointer sequence is never delivered to the remote computer.
  if(!skipEdge&&!state.pointers.size&&!state.filePicker&&!state.localExport&&(e.pointerType==='touch'||e.pointerType==='pen')&&
    e.clientX>=wr.left&&e.clientX-wr.left<=24&&e.clientY>=wr.top&&e.clientY<=wr.top+wr.height){
    e.preventDefault();cancelPointerSequence();
    state.edgeGesture={id:e.pointerId,startX:e.clientX,startY:e.clientY,time:performance.now(),socket:state.ws,allowRemoteTap:inputAllowed(),revealed:false};
    try{wrap.setPointerCapture?.(e.pointerId)}catch{};return;
  }
  if(!inputAllowed())return;
  if(e.target.closest?.('#desktopClipboardMenu'))return;
  closeDesktopClipboardMenu();
  if(e.isTrusted&&e.pointerType==='mouse'&&e.button===2&&!e.shiftKey&&directPasteReady()&&insideScreen(e)){
    e.preventDefault();openDesktopClipboardMenu(e);return;
  }
  cancelLocalPaste();disarmNativePaste();
  if(e.target.closest?.('button,.edge-menu,.edge-submenu'))return;
  hideSideControls();
  if(touchClipboardDevice()&&document.activeElement===currentKeyboardInput())currentKeyboardInput().blur();
  if(state.filePicker)finishFilePicker(state.filePicker.id);
  state.suppressRemoteKeyboard=false;
  if(e.pointerType==='mouse'&&e.button!==0&&e.button!==2)return;
  if(e.pointerType==='mouse'&&!insideScreen(e))return;
  e.preventDefault();
  try{wrap.setPointerCapture?.(e.pointerId)}catch{}
  if(state.edgeGesture){state.edgeGesture=null}
  if(!state.pointers.size){resetGestureFlags();state.pinchActive=false;state.gesture=null}
  clearKeyboardReframeTimers();
  const now=performance.now(),physical=e.pointerType==='mouse';
  state.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,time:now,physical,button:e.button===2?'right':'left',textCandidate:state.cursorEditable||state.cursorShape==='ibeam',remoteStart:settings.pointerMode==='mouse'?{...state.cursor}:normalizedPoint(e.clientX,e.clientY)});
  if(state.pointers.size>=2){
    // If another finger arrives after a menu is already open, do not turn the old gesture into a click.
    resetGestureFlags();state.lastTapAt=0;state.lastTapPos=null;state.pinchActive=true;
    if(state.pointers.size===2)state.gesture=pinchSnapshot();
    return;
  }
  if(physical){
    if(ordinaryViewerReady()){
      state.suppressRemoteKeyboard=true;
      clearTimeout(state.focusProbeTimer);state.keyboardProbeArmed=false;
      // Desktop browsers reliably deliver their native paste event to an editable field.
      // Keep mobile hardware mice on the existing viewer path to avoid a keyboard popup.
      if(!touchClipboardDevice()){
        const input=currentKeyboardInput();input.value='';input.setAttribute('inputmode','none');
        try{input.focus({preventScroll:true})}catch{}
      }else wrap.focus({preventScroll:true});
    }
    const p=normalizedPoint(e.clientX,e.clientY);state.cursor={...p};
    sendMouse('down',p,{button:e.button===2?'right':'left',buttons:e.button===2?2:1});state.dragging=true;updateCursorVisual();return;
  }
  state.lastPointer={x:e.clientX,y:e.clientY,time:now};
  const ptr=state.pointers.get(e.pointerId);scheduleContextHold(e,ptr);
  if(settings.pointerMode==='mouse'){
    const lp=state.lastTapPos;
    const doubleTap=!!lp&&now-state.lastTapAt<=420&&Math.hypot(e.clientX-lp.x,e.clientY-lp.y)<=38;
    if(doubleTap){
      // A second tap held still must open the menu; only movement starts the drag.
      ptr.doubleTapCandidate=true;state.lastTapAt=0;state.lastTapPos=null;
    }else{
      const pid=e.pointerId;
      state.mouseDragArmTimer=setTimeout(()=>{if(state.pointers.size===1&&state.pointers.has(pid)&&!state.moved&&!state.pinchActive)state.mouseDragArmed=true},190);
    }
  }
}
function pointerMove(e){
  if(state.edgeGesture&&state.edgeGesture.id===e.pointerId){
    e.preventDefault();const g=state.edgeGesture,dx=e.clientX-g.startX,dy=e.clientY-g.startY;
    if(!g.revealed&&(dx>=24||(Math.abs(dy)>=32&&dx>=-8&&dx<=30))){g.revealed=true;revealSideControls()}
    return;
  }
  if(state.connected&&e.pointerType==='mouse'&&!e.buttons&&!state.pointers.size&&!state.filePicker){
    const wr=$('#screenWrap').getBoundingClientRect();
    if(e.clientX>=wr.left&&e.clientX-wr.left<=12&&e.clientY>=wr.top&&e.clientY<=wr.top+wr.height)revealSideControls();
  }
  const ptr=state.pointers.get(e.pointerId);
  if(!ptr){
    if(e.pointerType!=='mouse'||e.buttons!==0||state.pointers.size||!ordinaryViewerReady()||
      e.target.closest?.('button,.edge-menu,.edge-submenu')||!insideScreen(e))return;
    state.cursor=normalizedPoint(e.clientX,e.clientY);
    sendMouse('move',state.cursor,{buttons:0});updateCursorVisual();
    return;
  }
  e.preventDefault();if(ptr.contextOpened)return;
  const prev={x:ptr.x,y:ptr.y};ptr.x=e.clientX;ptr.y=e.clientY;
  if(state.pinchActive){
    if(state.pointers.size>=2)handlePinch();
    return;
  }
  const dx=e.clientX-prev.x,dy=e.clientY-prev.y;
  if(Math.hypot(e.clientX-ptr.startX,e.clientY-ptr.startY)>6){state.moved=true;clearContextHold();if(!state.mouseDragArmed)clearMouseDragArm()}
  if(ptr.physical){
    if((e.buttons& (ptr.button==='right'?2:1))===0){cancelPointerSequence();return}
    const point=normalizedPoint(e.clientX,e.clientY);state.cursor={...point};sendMouse('move',point,{button:ptr.button,buttons:e.buttons});updateCursorVisual();return;
  }
  if(settings.pointerMode==='mouse'){
    if(!state.moved)return;
    const before={x:state.cursor.x,y:state.cursor.y};
    if((state.mouseDragArmed||ptr.doubleTapCandidate)&&!state.dragging){state.doubleTapDrag=!!ptr.doubleTapCandidate;state.dragging=true;sendMouse('down',before,{button:'left',buttons:1});clearMouseDragArm()}
    const delta=relativeCursorDelta(dx,dy,fitImageBase(),state.zoom);
    state.cursor.x=Math.max(0,Math.min(1,state.cursor.x+delta.x));
    state.cursor.y=Math.max(0,Math.min(1,state.cursor.y+delta.y));
    sendMouse('move',state.cursor,state.dragging?{button:'left',buttons:1}:{});
    if(state.zoom>1)followCursorPan();else updateCursorVisual();
  }else if(state.moved){
    const point=normalizedPoint(e.clientX,e.clientY);
    if(!state.dragging){state.dragging=true;const start=normalizedPoint(ptr.startX,ptr.startY);sendMouse('down',start,{button:'left',buttons:1})}
    sendMouse('move',point,{button:'left',buttons:1});
  }
}
function pointerUp(e){
  if(state.edgeGesture&&state.edgeGesture.id===e.pointerId){
    e.preventDefault();const gesture=state.edgeGesture;state.edgeGesture=null;
    const wrap=$('#screenWrap');try{if(wrap.hasPointerCapture?.(e.pointerId))wrap.releasePointerCapture(e.pointerId)}catch{}
    if(gesture.revealed)scheduleSideControlsHide();
    else if(gesture.allowRemoteTap&&gesture.socket===state.ws&&inputAllowed()&&Math.hypot(e.clientX-gesture.startX,e.clientY-gesture.startY)<=8){
      // A tap in the edge still reaches Windows (for example, the Start button).
      pointerDown(e,true);const pointer=state.pointers.get(e.pointerId);if(pointer){pointer.time=gesture.time;pointerUp(e)}
    }
    return;
  }
  const ptr=state.pointers.get(e.pointerId);if(!ptr)return;
  e.preventDefault();clearContextHold();clearMouseDragArm();
  state.pointers.delete(e.pointerId);
  if(ptr.contextOpened){resetGestureFlags();return}
  if(state.pinchActive){
    if(state.pointers.size===0){
      state.pinchActive=false;state.gesture=null;resetGestureFlags();
    }else if(state.pointers.size===2)state.gesture=pinchSnapshot();
    return;
  }
  ptr.x=e.clientX;ptr.y=e.clientY;
  if(openSingleFingerContext(e,ptr,performance.now()-ptr.time)){resetGestureFlags();return}
  if(ptr.physical){
    const point=normalizedPoint(e.clientX,e.clientY);state.cursor={...point};sendMouse('move',point,{button:ptr.button,buttons:ptr.button==='right'?2:1});sendMouse('up',point,{button:ptr.button,buttons:0});postInputRefresh('mouse_release');if(!state.moved&&ptr.button==='left'&&!state.suppressRemoteKeyboard)probeTextFocus(point);resetGestureFlags();return;
  }
  if(settings.pointerMode==='mouse'){
    if(state.dragging){
      sendMouse('up',state.cursor,{button:'left',buttons:0});postInputRefresh(state.doubleTapDrag?'double_drag':'drag');
      if(ptr.textCandidate&&(state.moved||state.doubleTapDrag))rememberRemoteSelection(ptr,state.cursor);
      else if(!state.moved&&state.doubleTapDrag)probeTextFocus(state.cursor);
      state.lastTapAt=0;state.lastTapPos=null;
    }else if(!state.moved){
      const choosingMenu=state.remoteMenuPending;state.remoteSelection=null;state.remoteMenuPending=false;
      clickAt(state.cursor,'left');state.keyboardTarget={...state.cursor};
      if(choosingMenu){suppressNativeForSelection();resetGestureFlags();state.lastTapAt=0;state.lastTapPos=null;return}
      
      const keyboardOpened=(document.activeElement===currentKeyboardInput())||openKeyboardForCursor(state.cursorNumeric);
      probeTextFocus(state.cursor,keyboardOpened);
      state.lastTapAt=performance.now();state.lastTapPos={x:e.clientX,y:e.clientY};
    }else{state.lastTapAt=0;state.lastTapPos=null}
  }else{
    const point=normalizedPoint(e.clientX,e.clientY);
    if(state.dragging){sendMouse('move',point,{button:'left',buttons:1});sendMouse('up',point,{button:'left',buttons:0});postInputRefresh('touch_drag');if(state.moved)rememberRemoteSelection(ptr,point)}
    else if(!state.moved){const choosingMenu=state.remoteMenuPending;state.remoteSelection=null;state.remoteMenuPending=false;clickAt(point,'left');state.keyboardTarget={...point};if(choosingMenu){suppressNativeForSelection();resetGestureFlags();return}const keyboardOpened=openKeyboardForCursor(state.cursorNumeric);probeTextFocus(point,keyboardOpened)}
  }
  resetGestureFlags();
}
function pointerCancel(e){
  if(state.pointers.has(e.pointerId)||state.edgeGesture?.id===e.pointerId)cancelPointerSequence();
}

function pinchSnapshot(){
  const pts=[...state.pointers.values()].slice(0,2);
  const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
  const cx=(pts[0].x+pts[1].x)/2,cy=(pts[0].y+pts[1].y)/2;
  return {distance:d,cx,cy,zoom:state.zoom,panX:state.panX,panY:state.panY};
}
function handlePinch(){
  const pts=[...state.pointers.values()].slice(0,2);if(pts.length<2||!state.gesture)return;
  const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
  const cx=(pts[0].x+pts[1].x)/2,cy=(pts[0].y+pts[1].y)/2;
  state.zoom=Math.max(1,Math.min(4,state.gesture.zoom*(d/Math.max(1,state.gesture.distance))));
  state.panX=state.gesture.panX+(cx-state.gesture.cx);
  state.panY=state.gesture.panY+(cy-state.gesture.cy);
  applyTransform();requestSharpFrame();
}
function applyTransform(){
  clampPan();
  layoutRemoteImage();
  const zb=$('#zoomBadge');zb.textContent=Math.round(state.zoom*100)+'%';zb.classList.toggle('hidden',state.zoom===1);
  requestAnimationFrame(()=>{updateCursorVisual();syncNativePasteTarget()});
}
function resetViewTransform(){
  cancelPointerSequence();state.zoom=1;state.panX=0;state.panY=0;applyTransform();
  state.cursor={x:.5,y:.5};resetGestureFlags();
}
function wheel(e){
  if(!state.connected)return;e.preventDefault();
  const p=settings.pointerMode==='mouse'?state.cursor:normalizedPoint(e.clientX,e.clientY);
  sendMouse('scroll',p,{dx:Math.trunc(e.deltaX),dy:Math.trunc(e.deltaY)});
}

function requestSharpFrame(){
  clearTimeout(state.sharpTimer);
  state.sharpTimer=setTimeout(()=>{
    if(!state.connected)return;
    sendAdaptiveStreamProfile(state.zoom>1?'zoom':'interaction');
    wsSend({type:'request_frame',reason:'sharp_view'});
  },120);
}

function openNativeKeyboard(mode='text',automatic=false){
  if(!virtualKeyboardDevice()||!inputAllowed()||!state.connected||state.filePicker||state.localExport)return false;
  cancelPointerSequence();closeDesktopClipboardMenu();hideSideControls();closeAllSheets(true);
  state.suppressRemoteKeyboard=false;state.keyboardMode=mode==='numeric'?'numeric':'text';state.keyboardManual=!automatic;
  state.keyboardProbeArmed=false;clearTimeout(state.focusProbeTimer);clearTimeout(state.keyboardBlurTimer);
  const input=keyboardInputFor(state.keyboardMode);
  // Different, permanently typed fields force a real ABC/123 input transition.
  // Focus stays synchronous in the user's click, without a timer or an FN detour.
  if(document.activeElement===input)input.blur();
  input.value='';
  input.setAttribute('inputmode',state.keyboardMode);
  input.focus({preventScroll:true});try{input.setSelectionRange(0,0)}catch{}
  for(const field of nativeKeyboardInputs())if(field!==input)field.value='';
  clearTimeout(state.keyboardBlurTimer);syncKeyboardViewport();clampPan();applyTransform();
  if(state.cursorEditable||state.cursorShape==='ibeam')scheduleKeyboardReframe();
  return document.activeElement===input;
}
// Native editing surface: no custom paste menu and no clipboard polling.
function touchClipboardDevice(){
  const n=navigator;
  return /Android|iPhone|iPad|iPod/i.test(n.userAgent||'')||
    (n.platform==='MacIntel'&&n.maxTouchPoints>1);
}
function syncNativePasteTarget(){
  const input=currentKeyboardInput();
  if(!input)return;
  for(const field of nativeKeyboardInputs())if(field!==input){field.classList.remove('native-paste-ready');field.style.removeProperty('left');field.style.removeProperty('top')}
  const ready=state.nativePasteArmed&&touchClipboardDevice()&&document.activeElement===input&&
    !state.suppressRemoteKeyboard&&!state.remoteSelection&&!state.remoteMenuPending&&directPasteReady();
  input.classList.toggle('native-paste-ready',ready);
  if(!ready){input.style.removeProperty('left');input.style.removeProperty('top');return}
  const wrap=$('#screenWrap'),r=wrap.getBoundingClientRect(),f=fitImageBase(),p=state.keyboardTarget||state.cursor;
  const anchor=state.nativePasteAnchor;
  const x=anchor?.x??(r.left+r.width/2+state.panX+(p.x-.5)*f.width*state.zoom);
  const y=anchor?.y??(r.top+r.height/2+state.panY+(p.y-.5)*f.height*state.zoom);
  const left=Math.max(r.left,Math.min(r.right-96,x-48));
  const top=Math.max(r.top,Math.min(r.bottom-48,y-24));
  input.style.left=left+'px';input.style.top=top+'px';
}
// Clipboard access is explicit, scoped to the remote desktop and never polled.
function clipboardAllowed(files=false){
  return state.connected&&state.ws?.readyState===1&&state.canAdmin&&state.remotePermissions.clipboard===true&&
    (!files||state.remotePermissions.files===true)&&inputAllowed()&&!state.secureDesktop&&!state.cadPending&&!state.filePicker&&!state.localExport&&document.visibilityState!=='hidden';
}
// Explicit user-triggered copy using the host's existing clipboard protocol.
function remoteCopyActive(p){
  return state.remoteCopy===p&&p.socket===state.ws&&clipboardAllowed();
}
function clearRemoteCopy(){
  const p=state.remoteCopy;if(!p)return;
  state.remoteCopy=null;clearTimeout(p.timer);
  if(p.reject&&!p.received)p.reject(Error('copy cancelled'));
  p.text='';
  if(p.retryButton)p.retryButton.remove();
  $('#toast').classList.add('hidden');
}
function copyRetry(p){
  if(!remoteCopyActive(p)||!p.received||!p.text||p.retryButton)return;
  const box=$('#toast');toast('Texto recebido do Windows. Toque para concluir a cópia neste dispositivo.');
  const b=document.createElement('button');b.type='button';b.textContent='Copiar no dispositivo';
  b.style.cssText='display:block;margin:8px auto 0;padding:12px 18px;border-radius:8px;background:#fff;color:#132436;font-weight:600;min-height:44px;pointer-events:auto';
  box.appendChild(b);p.retryButton=b;
  clearTimeout(toast._t);clearTimeout(p.timer);
  p.timer=setTimeout(()=>{if(state.remoteCopy===p){clearRemoteCopy();toast('Cópia não confirmada no dispositivo. Tente novamente.')}},30000);
  b.onclick=e=>{
    if(!e.isTrusted||!remoteCopyActive(p))return;
    if(!navigator.clipboard?.writeText){b.textContent='Cópia local indisponível neste navegador';return}
    try{
      Promise.resolve(navigator.clipboard.writeText(p.text)).then(()=>{
        if(remoteCopyActive(p)){clearRemoteCopy();toast('Texto copiado no Windows e neste dispositivo.')}
      },()=>{if(remoteCopyActive(p)){b.textContent='Tentar copiar novamente'}})
    }catch{if(remoteCopyActive(p))b.textContent='Tentar copiar novamente'}
  };
}
function finishRemoteCopy(p){
  if(!remoteCopyActive(p)||!p.received)return;
  clearRemoteCopy();toast('Texto copiado no dispositivo.');
}
function writeReceivedText(p){
  if(!remoteCopyActive(p)||!p.received||p.writing)return;
  p.writing=true;
  // Chromium may allow an asynchronous write while focused. WebKit may still
  // require an explicit tap. Never substitute a previous clipboard value.
  if(!navigator.clipboard?.writeText){p.writing=false;copyRetry(p);return}
  try{
    Promise.resolve(navigator.clipboard.writeText(p.text)).then(()=>finishRemoteCopy(p),()=>{
      if(remoteCopyActive(p)){p.writing=false;copyRetry(p)}
    });
  }catch{p.writing=false;copyRetry(p)}
}
function requestRemoteCopy(e){
  if(!e?.isTrusted||!ordinaryViewerReady())return false;
  if(!clipboardAllowed()){
    chord('c');toast('Comando Copiar enviado ao Windows; transferência não autorizada.');return false;
  }
  if(state.remoteCopy){toast('Uma cópia já está em andamento. Conclua a cópia antes de repetir.');return false}
  cancelLocalPaste();
  const p={socket:state.ws,received:false,text:'',failed:false,writing:false,resolve:null,reject:null,timer:null};
  state.remoteCopy=p;
  p.timer=setTimeout(()=>{
    if(state.remoteCopy===p){
      if(p.received){copyRetry(p);return}
      clearRemoteCopy();toast('O Windows não retornou texto. Verifique se o aplicativo remoto está atualizado (WEB35).');
    }
  },8000);
  try{
    if(navigator.clipboard?.write&&typeof ClipboardItem==='function'){
      const data=new Promise((resolve,reject)=>{p.resolve=resolve;p.reject=reject});
      data.catch(()=>{});
      Promise.resolve(navigator.clipboard.write([new ClipboardItem({'text/plain':data})])).then(()=>{
        finishRemoteCopy(p);
      },()=>{if(remoteCopyActive(p)){p.failed=true;if(p.received)writeReceivedText(p)}});
    }else p.failed=true;
  }catch{p.failed=true}
  wsSend({type:'clipboard_copy_request'});
  toast('Copiando texto do Windows…');
  return true;
}
function receiveRemoteCopy(o){
  const p=state.remoteCopy;
  if(!p||p.received||!remoteCopyActive(p))return;
  const text=o.text;
  if(typeof text!=='string'||!text.length||text.length>262144){
    clearRemoteCopy();toast('O Windows não retornou um texto válido.');return;
  }
  p.received=true;p.text=text;
  clearTimeout(p.timer);
  // A received text is not yet a local clipboard write. Keep the session visible
  // until the browser confirms it, or offer the explicit confirmation.
  p.timer=setTimeout(()=>{if(remoteCopyActive(p))copyRetry(p)},1800);
  toast('Texto recebido do Windows. Gravando no dispositivo…');
  if(p.resolve)p.resolve(new Blob([text],{type:'text/plain'}));
  if(p.failed)writeReceivedText(p);
}
function remotePasteAction(){
  closeAllSheets();closeEdgeMenu();
  if(!ordinaryViewerReady())return;
  suppressNativeForSelection();
  state.remoteSelection=null;state.remoteMenuPending=false;
  chord('v');
}
function sendClipboardText(text,socket=state.ws){
  if(!clipboardAllowed()||socket!==state.ws||state.remoteCopy)return false;
  if(typeof text!=='string'||!text.length)return false;
  if(text.length>262144){toast('Texto muito grande. Copie até 256 mil caracteres por vez.');return false}
  wsSend({type:'clipboard_text_push',text});
  disarmNativePaste();
  toast('Texto enviado para a sessão remota.');
  return true;
}
function cancelLocalPaste(){
  clearTimeout(state.clipboardKeyTimer);state.clipboardKeyTimer=null;state.clipboardRequest++;
}
function directPasteReady(){
  return clipboardAllowed()&&ordinaryViewerReady()&&!state.fileSending;
}
function pasteData(data){
  if(!data)return false;
  const files=Array.from(data.files||[]);
  if(!files.length)for(const item of Array.from(data.items||[])){if(item.kind==='file'){const f=item.getAsFile();if(f)files.push(f)}}
  if(files.length){
    if(!clipboardAllowed(true))toast('Transferência de arquivos não liberada.');
    else sendFiles(files,true);
    return true;
  }
  const value=data.getData('text/plain'),uris=data.getData('text/uri-list');
  if(/(^|\n)file:\/\//i.test(uris||'')||/^(?:file:\/\/|[A-Za-z]:\\|\\\\)/i.test(value||'')&&Array.from(data.types||[]).some(t=>/file/i.test(t))){
    toast('O navegador não disponibilizou os arquivos. Arraste-os para a sessão ou use Arquivos.');return true;
  }
  if(value){sendClipboardText(value);return true}
  return false;
}
function pasteLocalEvent(e){
  const wrap=$('#screenWrap'),native=currentKeyboardInput();
  if(!e.isTrusted||!sessionActive()||!(e.target===wrap||e.target===native||(e.target===document.body&&document.activeElement===wrap)))return;
  if(!directPasteReady()){e.preventDefault();cancelLocalPaste();toast('Colagem indisponível nesta sessão.');return}
  if(state.remoteCopy){e.preventDefault();toast('Conclua a cópia do Windows antes de colar.');return}
  cancelLocalPaste();
  if(pasteData(e.clipboardData)){e.preventDefault();return}
  // A native editable field may receive its data in beforeinput/input instead.
  if(e.target===native&&touchClipboardDevice())return;
  e.preventDefault();readLocalClipboard();
}
async function readLocalClipboard(onBlocked=null){
  if(!directPasteReady())return toast('Área de transferência não liberada ou sessão indisponível.');
  if(state.remoteCopy){toast('Conclua a cópia do Windows antes de colar.');return}
  cancelLocalPaste();const socket=state.ws,request=state.clipboardRequest;
  const active=()=>socket===state.ws&&request===state.clipboardRequest&&directPasteReady();
  try{
    if(!navigator.clipboard?.readText)throw Error('unavailable');
    const value=await navigator.clipboard.readText();
    if(!active())return;
    if(!value||/^file:\/\//i.test(value)){toast('Sem texto disponível. Para arquivos, arraste ou use Arquivos.');return}
    sendClipboardText(value,socket);
  }catch{
    if(active()){
      if(typeof onBlocked==='function')onBlocked();
      else toast('O navegador bloqueou a leitura. Use a opção nativa Colar no campo remoto.');
    }
  }
}
function directPasteAction(){
  closeAllSheets();closeEdgeMenu();
  if(!directPasteReady())return toast('Área de transferência não liberada ou sessão indisponível.');
  readLocalClipboard();
}
function nativeBeforeInput(e){
  if(state.keyboardComposing)return;
  if(e.inputType==='insertFromPaste'||e.inputType==='insertFromPasteAsQuotation'){
    cancelLocalPaste();
    if(!e.isTrusted||!directPasteReady()||state.remoteCopy){e.preventDefault();return}
    if(e.dataTransfer&&pasteData(e.dataTransfer)){e.preventDefault();return}
    if(e.data){e.preventDefault();sendClipboardText(e.data)}
    return;
  }
  if(e.inputType==='insertText'&&e.data){e.preventDefault();typeText(e.data)}
  else if(e.inputType==='deleteContentBackward'){e.preventDefault();tapKey('backspace')}
  else if(e.inputType==='deleteContentForward'){e.preventDefault();tapKey('delete')}
}
function nativePasteInput(e){
  if(e.inputType!=='insertFromPaste'&&e.inputType!=='insertFromPasteAsQuotation')return;
  const value=e.target.value;e.target.value='';
  if(e.isTrusted&&value&&directPasteReady()){cancelLocalPaste();sendClipboardText(value)}
}
function schedulePasteFallback(e){
  if(!e.isTrusted||e.repeat||e.defaultPrevented||e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey)||String(e.key).toLowerCase()!=='v'||!directPasteReady())return;
  cancelLocalPaste();const socket=state.ws,request=state.clipboardRequest;
  state.clipboardKeyTimer=setTimeout(()=>{
    if(socket===state.ws&&request===state.clipboardRequest&&directPasteReady()&&document.activeElement===e.target)readLocalClipboard();
  },120);
}
function nativeKeyDown(e){
  if(e.isTrusted&&!e.repeat&&!e.altKey&&!e.isComposing&&(e.ctrlKey||e.metaKey)&&String(e.key).toLowerCase()==='c'&&ordinaryViewerReady()){
    e.preventDefault();requestRemoteCopy(e);return;
  }
  schedulePasteFallback(e);
  const map={Enter:'enter',Backspace:'backspace',Delete:'delete',Escape:'escape',Tab:'tab',ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'};
  if(map[e.key]){e.preventDefault();tapKey(map[e.key])}
}
// Only the focused remote image owns plain physical keys. Browser shortcuts,
// form fields, the mobile keyboard and IME events keep their native handlers.
function screenKeyDown(e){
  const wrap=$('#screenWrap');
  if(e.target===wrap&&document.activeElement===wrap&&ordinaryViewerReady()){
    schedulePasteFallback(e);
    if(e.isTrusted&&!e.repeat&&!e.altKey&&(e.ctrlKey||e.metaKey)&&String(e.key).toLowerCase()==='c'){
      e.preventDefault();requestRemoteCopy(e);return;
    }
  }
  if(e.target!==wrap||document.activeElement!==wrap||e.defaultPrevented||e.isComposing||
     e.ctrlKey||e.altKey||e.metaKey||!ordinaryViewerReady())return;
  if(e.key?.length===1){e.preventDefault();tapKey(e.key);return}
  if(['Enter','Backspace','Delete','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))nativeKeyDown(e);
}
function resetViewerInput(){
  if(!state.connected||state.ws?.readyState!==1)return toast('O computador está desconectado.');
  if(!inputAllowed()||state.secureDesktop||state.cadPending)return toast('Aguarde o retorno à área de trabalho.');
  discardMouseMove();cancelPointerSequence();releaseModifiers();
  clearTimeout(state.ctrlHoldTimer);state.ctrlLong=false;
  $('#ctrlShortcutMenu').classList.add('hidden');
  suspendRemoteKeyboardForFiles();closeAllSheets();closeEdgeMenu();
  currentKeyboardInput().value='';
  probeCursorState(true);
  toast('Controles do navegador reiniciados. Clique ou toque na janela.');
}
function nativeCompositionEnd(e){state.keyboardComposing=false;if(e.data)typeText(e.data);e.target.value=''}
function setImmersive(on){
  state.fullscreenFallback=!!on;
  $('#sessionView').classList.toggle('immersive',!!on);document.body.classList.toggle('session-immersive',!!on);document.documentElement.classList.toggle('session-immersive',!!on);
  $('#menuFullscreenBtn')?.classList.toggle('active',!!on);
  setTimeout(()=>{resetViewTransform();requestSharpFrame()},80);
}
async function toggleFullscreen(){
  const on=!!(document.fullscreenElement||document.webkitFullscreenElement||state.fullscreenFallback);
  if(on){
    try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.webkitFullscreenElement)await document.webkitExitFullscreen?.()}catch{}
    setImmersive(false);return;
  }
  setImmersive(true);
  const target=document.documentElement,req=target.requestFullscreen||target.webkitRequestFullscreen;
  if(req){
    try{await req.call(target,{navigationUI:'hide'})}catch{}
  }
  try{await screen.orientation?.lock?.('landscape')}catch{}
}
function clearCapture(){
  if(state.captureUrl)URL.revokeObjectURL(state.captureUrl);
  state.captureBlob=null;state.captureUrl=null;$('#capturePreview').removeAttribute('src');
  $('#captureSheet').classList.add('hidden');
}
function captureRemoteScreen(){
  if(videoPaused||state.secureDesktop||state.cadPending)return toast('Captura indisponível durante a pausa ou na tela de segurança.');
  const img=$('#remoteScreen');if(!state.connected||!img.naturalWidth||!img.naturalHeight)return toast('Ainda não há imagem para capturar.');
  try{
    const socket=state.ws,canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    canvas.getContext('2d').drawImage(img,0,0);
    canvas.toBlob(blob=>{
      if(!blob||!state.connected||state.ws!==socket||videoPaused||state.secureDesktop||state.cadPending)return;
      clearCapture();cancelPointerSequence();releaseModifiers();suspendRemoteKeyboardForFiles();
      state.captureBlob=blob;state.captureUrl=URL.createObjectURL(blob);
      $('#capturePreview').src=state.captureUrl;openSheet('captureSheet');
    },'image/jpeg',0.94);
  }catch{toast('Não foi possível capturar a tela')}
}
function endLocalExport(){
  clearTimeout(state.localExportTimer);state.localExport=false;
  if(state.connected){clearKeyboardViewport();clampPan();applyTransform();requestImmediateFrame('local_export_return')}
}
async function saveCapture(){
  if(!state.captureBlob||!state.captureUrl)return;
  const file=new File([state.captureBlob],'CHV-Remote-'+Date.now()+'.jpg',{type:'image/jpeg'});
  state.localExport=true;clearTimeout(state.localExportTimer);
  try{
    if(navigator.share&&navigator.canShare?.({files:[file]})){
      await navigator.share({files:[file],title:'Captura CHV Remote'});endLocalExport();return;
    }
    // Never navigate the remote session itself to an image.
    const link=document.createElement('a');link.href=state.captureUrl;link.download=file.name;
    link.target='_blank';link.rel='noopener';document.body.appendChild(link);link.click();link.remove();
    state.localExportTimer=setTimeout(endLocalExport,300000);
  }catch(err){endLocalExport();if(err?.name!=='AbortError')toast('Não foi possível salvar a captura.')}
}
function closeCapture(){clearCapture();restoreAfterFiles()}

function scheduleSideControlsHide(){
  clearTimeout(state.sideControlsTimer);state.sideControlsTimer=null;
  if(!state.sideControlsVisible)return;
  state.sideControlsTimer=setTimeout(()=>{
    if(state.edgeGesture||state.pointers.size){scheduleSideControlsHide();return}
    hideSideControls();
  },8000);
}
function revealSideControls(){
  if(!state.connected||state.filePicker||state.localExport)return false;
  state.sideControlsVisible=true;$('#sessionView').classList.add('side-controls-visible');scheduleSideControlsHide();return true;
}
function hideSideControls(){
  clearTimeout(state.sideControlsTimer);state.sideControlsTimer=null;state.sideControlsVisible=false;
  $('#sessionView')?.classList.remove('side-controls-visible');closeEdgeMenu();
}
function openEdgeMenu(){
  if(!state.connected)return;
  cancelPointerSequence();revealSideControls();state.menuOpen=true;$('#sessionView').classList.add('session-menu-open');
  $('#edgeMenu').classList.remove('hidden');$('#edgeHandle').classList.add('hidden');$('#quickKeyboardBtn').classList.add('hidden');$('#edgeHandle').setAttribute('aria-expanded','true');
}
function closeEdgeMenu(){
  state.menuOpen=false;$('#sessionView')?.classList.remove('session-menu-open');$('#edgeHandle')?.setAttribute('aria-expanded','false');
  $('#edgeMenu')?.classList.add('hidden');$('#quickActionsMenu')?.classList.add('hidden');$('#edgeHandle')?.classList.remove('hidden');$('#quickKeyboardBtn')?.classList.remove('hidden');scheduleSideControlsHide();
}
function toggleEdgeMenu(){state.menuOpen?closeEdgeMenu():openEdgeMenu()}
function closeAllSheets(keepKeyboard=false){cancelLocalPaste();if(!keepKeyboard)closeRemoteKeyboard(false);$$('.sheet').forEach(x=>{if(!keepKeyboard||x.id!=='keyboardSheet')x.classList.add('hidden')})}
function openSheet(id){if(id==='keyboardSheet'){openSpecialKeyboard();return}closeEdgeMenu();closeAllSheets();$('#'+id).classList.remove('hidden')}
function releaseModifiers(){
  for(const key of state.modifiers){if(key==='altgr'){sendKey('alt',false);sendKey('ctrl',false)}else sendKey(key,false)}state.modifiers.clear();
  $$('[data-modifier]').forEach(b=>b.classList.remove('active'));
  updateKeyboardModifiers();
}
function toggleModifier(key,button){
  if(!inputAllowed())return;
  if(key==='altgr'){
    if(state.modifiers.has(key)){sendKey('alt',false);sendKey('ctrl',false);state.modifiers.delete(key);button.classList.remove('active')}
    else{sendKey('ctrl',true);sendKey('alt',true);state.modifiers.add(key);button.classList.add('active')}
    updateKeyboardModifiers();return;
  }
  if(state.modifiers.has(key)){sendKey(key,false);state.modifiers.delete(key);button.classList.remove('active')}
  else{sendKey(key,true);state.modifiers.add(key);button.classList.add('active')}
  updateKeyboardModifiers();
}
function chord(key){
  const ctrlWas=state.modifiers.has('ctrl');if(!ctrlWas)sendKey('ctrl',true);tapKey(key);if(!ctrlWas)sendKey('ctrl',false);
}
function formatBytes(n){
  n=Number(n||0);if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';if(n<1073741824)return (n/1048576).toFixed(1)+' MB';return (n/1073741824).toFixed(1)+' GB';
}
function clearFileReturnTimers(){
  for(const t of state.fileReturnTimers)clearTimeout(t);state.fileReturnTimers=[];
}
function suspendRemoteKeyboardForFiles(){
  closeRemoteKeyboard(false);
  state.suppressRemoteKeyboard=true;
  clearKeyboardReframeTimers();clearTimeout(state.focusProbeTimer);
  state.keyboardProbeArmed=false;state.keyboardTarget=null;state.keyboardComposing=false;
  const input=currentKeyboardInput();try{input?.blur()}catch{}
  clearKeyboardViewport();
}
function restoreAfterFiles(){
  clearFileReturnTimers();cancelPointerSequence();releaseModifiers();
  suspendRemoteKeyboardForFiles();closeAllSheets();closeEdgeMenu();
  if(!state.connected)return;
  showView('sessionView');
  const socket=state.ws;
  // Safari may report the old picker viewport for several animation frames.
  // Recompute layout without stealing focus or resetting the user's zoom.
  const refresh=()=>{
    if(!state.connected||state.ws!==socket||state.filePicker||document.activeElement===currentKeyboardInput())return;
    clearKeyboardViewport();clampPan();applyTransform();updateCursorVisual();
  };
  refresh();for(const ms of [80,220,500,900])state.fileReturnTimers.push(setTimeout(refresh,ms));
  requestImmediateFrame('file_picker_return');requestSharpFrame();
}
function finishFilePicker(id){
  if(!state.filePicker||state.filePicker.id!==id)return false;
  state.filePicker=null;restoreAfterFiles();return true;
}
function localFileSourceLabel(device){
  const ua=String(device.userAgent||''),platform=String(device.userAgentData?.platform||device.platform||''),identity=ua+' '+platform;
  if(/iPhone/i.test(identity))return '📲 Enviar do meu iPhone';
  if(/iPod|Windows Phone|IEMobile/i.test(identity))return '📲 Enviar do meu Celular';
  if(/iPad|Tablet|PlayBook|Silk/i.test(identity)||(/Macintosh|MacIntel|Mac OS X/i.test(identity)&&Number(device.maxTouchPoints)>1))return '📲 Enviar do seu tablet';
  if(/Android/i.test(identity))return /Mobile/i.test(ua)||device.userAgentData?.mobile===true?'📲 Enviar do meu Celular':'📲 Enviar do seu tablet';
  if(device.userAgentData?.mobile===true||/Mobile/i.test(ua))return '📲 Enviar do meu Celular';
  if(/Windows|Win32|Win64|Macintosh|MacIntel|Mac OS X|Linux|X11|CrOS/i.test(identity))return '📲 Enviar do seu PC';
  return '📲 Enviar deste dispositivo';
}
function openPhoneFilePicker(clipboard=false){
  if(!state.connected||!state.canAdmin||state.remotePermissions.files===false)return toast('Transferência de arquivos não liberada.');
  if(clipboard&&!clipboardAllowed(true))return toast('Área de transferência não liberada.');
  if(state.fileSending)return toast('Aguarde o envio atual.');
  const input=$('#fileInput');if(!input)return;
  clearFileReturnTimers();cancelPointerSequence();releaseModifiers();suspendRemoteKeyboardForFiles();
  closeAllSheets();closeEdgeMenu();input.value='';
  const id=++state.filePickerSerial;state.fileSelectionSocket=state.ws;state.fileSelectionClipboard=clipboard===true;state.filePicker={id,socket:state.ws};
  // Keep this call synchronous with the user's tap (required by iOS).
  try{input.click()}catch{state.fileSelectionSocket=null;finishFilePicker(id);toast('Não foi possível abrir os arquivos.')}
}
function scheduleFilePickerReturn(){
  const p=state.filePicker;
  if(!p||document.visibilityState==='hidden')return;
  setTimeout(()=>{if(document.visibilityState!=='hidden'&&state.filePicker?.id===p.id)finishFilePicker(p.id)},250);
}
function openRemoteFiles(){
  if(!state.connected)return toast('Conecte primeiro ao computador.');
  if(!state.canAdmin)return toast('Gerenciador de arquivos bloqueado pelo computador remoto');
  cancelPointerSequence();releaseModifiers();suspendRemoteKeyboardForFiles();
  state.remoteSelected.clear();openSheet('fileBrowserSheet');requestRemotePath('');
}
function requestRemotePath(path=''){state.remoteSelected.clear();wsSend({type:'file_list_request',path:String(path||''),scope:path?'explicit':'default'});$('#remoteFileList').innerHTML='<div class="file-loading">Carregando…</div>'}
function renderRemoteFileList(o){
  state.remotePath=String(o.path||'');state.remoteParent=String(o.parent||'');state.remoteEntries=Array.isArray(o.entries)?o.entries:[];state.remoteSelected.clear();
  $('#remotePath').textContent=state.remotePath||'Este PC';$('#remoteUpBtn').disabled=!state.remotePath;
  const box=$('#remoteFileList');box.innerHTML='';
  if(!state.remoteEntries.length){box.innerHTML='<div class="file-loading">Pasta vazia.</div>';updateReceiveButton();return}
  for(const entry of state.remoteEntries){
    const row=document.createElement('div');row.className='remote-file-row '+(entry.is_dir?'dir':'file');
    const select=entry.is_dir?'':'<input class="remote-file-check" type="checkbox" aria-label="Selecionar arquivo">';
    row.innerHTML=select+'<button class="remote-file-open"><span class="remote-file-icon">'+(entry.is_dir?'📁':'📄')+'</span><span class="remote-file-name"></span><small></small></button>';
    row.querySelector('.remote-file-name').textContent=entry.name||entry.path||'Arquivo';
    row.querySelector('small').textContent=entry.is_dir?'Pasta':formatBytes(entry.size||0);
    row.querySelector('.remote-file-open').onclick=()=>{if(entry.is_dir)requestRemotePath(entry.path);else{const cb=row.querySelector('.remote-file-check');cb.checked=!cb.checked;toggleRemoteSelection(entry.path,cb.checked)}};
    const cb=row.querySelector('.remote-file-check');if(cb)cb.onchange=()=>toggleRemoteSelection(entry.path,cb.checked);
    box.appendChild(row);
  }
  updateReceiveButton();
}
function toggleRemoteSelection(path,on){if(on)state.remoteSelected.add(path);else state.remoteSelected.delete(path);updateReceiveButton()}
function updateReceiveButton(){const b=$('#receiveSelectedBtn');if(b){b.disabled=!state.remoteSelected.size;b.textContent=state.remoteSelected.size?'Receber ('+state.remoteSelected.size+')':'Receber selecionado'}}
function receiveSelectedFiles(){
  const paths=[...state.remoteSelected];if(!paths.length)return toast('Selecione um arquivo do computador.');
  wsSend({type:'file_download_request',paths});toast('Recebendo '+paths.length+' arquivo(s)…');
}
function showReceivedFiles(){
  const names=state.receivedReady.map(x=>x.name);$('#receivedFileName').textContent=names.length===1?names[0]:names.length+' arquivos recebidos';
  $('#receivedFileSheet').classList.remove('hidden');
}
async function saveReceivedFiles(){
  if(!state.receivedReady.length)return;
  const files=state.receivedReady.map(x=>new File([x.blob],x.name,{type:x.blob.type||'application/octet-stream'}));
  try{
    if(navigator.share&&navigator.canShare?.({files})){
      await navigator.share({files,title:'CHV Remote'});
      toast('No iPhone, escolha “Salvar em Arquivos” e a pasta desejada.');
      return;
    }
  }catch(err){if(err?.name==='AbortError')return}
  for(const item of state.receivedReady){const url=URL.createObjectURL(item.blob),a=document.createElement('a');a.href=url;a.download=item.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
  toast('Download iniciado.');
}

function acceptFile(o){
  if(!state.canAdmin||!o.id)return;
  state.incoming.set(o.id,{name:(o.name||'arquivo').split(/[\\/]/).pop(),chunks:[],clipboard:!!o.clipboard});
}
function fileChunk(u){
  if(u.length<5)return;const ml=be32(u,1);if(!ml||u.length<5+ml)return;
  let meta;try{meta=JSON.parse(new TextDecoder().decode(u.slice(5,5+ml)))}catch{return}
  const t=state.incoming.get(meta.id);if(!t)return;
  if(meta.final){
    const blob=new Blob(t.chunks,{type:'application/octet-stream'});
    state.incoming.delete(meta.id);state.receivedReady.push({name:t.name,blob});
    showReceivedFiles();toast('Arquivo recebido: '+t.name);
  }else t.chunks.push(u.slice(5+ml));
}

async function sendFiles(files,clipboard=false){
  if(!state.canAdmin||state.remotePermissions.files===false||(clipboard&&!clipboardAllowed(true)))return toast('Envio de arquivos bloqueado pelo computador remoto');
  files=[...files].filter(Boolean);if(!files.length||state.fileSending)return;
  const socket=state.ws;if(!state.connected||socket?.readyState!==1)return toast('Sessão desconectada.');
  const active=()=>state.connected&&state.ws===socket&&socket.readyState===1&&state.canAdmin&&state.remotePermissions.files!==false&&!hostHandoff.active&&(!clipboard||(state.remotePermissions.clipboard===true&&state.remotePermissions.files===true&&!state.secureDesktop&&!state.portableBlocked&&!state.cadPending));
  const waitBuffer=async()=>{
    const deadline=Date.now()+30000;
    while(active()&&socket.bufferedAmount>524288){
      if(Date.now()>deadline)throw new Error('Envio sem progresso');
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    if(!active())throw new Error('Sessão desconectada');
  };
  state.fileSending=true;toast('Enviando '+files.length+' arquivo(s)…');
  try{
    const batchId=globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(16).slice(2);
    for(let pos=0;pos<files.length;pos++){
      const file=files[pos],id=batchId+'-'+pos;
      await waitBuffer();if(!active())throw Error('Sessão desconectada');
      wsSend({type:'file_offer',id,name:file.name,size:file.size,clipboard:!!clipboard,batch_id:batchId,batch_final:pos===files.length-1});
      let index=0;
      for(let o=0;o<file.size;o+=262144){
        const chunk=new Uint8Array(await file.slice(o,o+262144).arrayBuffer());
        await waitBuffer();if(!active())throw Error('Sessão desconectada');sendFilePacket(id,index++,false,chunk);
        // Yield to pointer events and video while reading large files.
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      await waitBuffer();if(!active())throw Error('Sessão desconectada');sendFilePacket(id,index,true,new Uint8Array());
    }
    if(active())toast(clipboard?'Arquivos enviados para colar na sessão remota.':'Envio concluído. Confira Downloads / CHV Remote.');
  }catch(err){
    if(active())toast('Não foi possível concluir o envio. Tente novamente.');
  }finally{
    if(state.ws===socket)state.fileSending=false;
    if(active()){syncKeyboardViewport();requestImmediateFrame('file_send_finished')}
  }
}
function sendFilePacket(id,index,final,chunk){
  const meta=new TextEncoder().encode(JSON.stringify({id,index,final})),out=new Uint8Array(5+meta.length+chunk.length);
  out[0]=68;const n=meta.length;out[1]=(n>>>24)&255;out[2]=(n>>>16)&255;out[3]=(n>>>8)&255;out[4]=n&255;
  out.set(meta,5);out.set(chunk,5+meta.length);state.ws?.send(out);
}

// UI
$('#remoteId').addEventListener('input',()=>{updateConnectButton();renderCurrentPcStatus();schedulePresence()});
$('#remotePassword').addEventListener('input',updateConnectButton);
$('#connectBtn').onclick=connect;
$('#showPassword').onclick=()=>{$('#remotePassword').type=$('#remotePassword').type==='password'?'text':'password'};
$$('#bottomNav button').forEach(b=>b.onclick=()=>showView(b.dataset.view));
$('#backSession').onclick=disconnect;$('#disconnectBtn').onclick=disconnect;
$('#hideInstall').onclick=()=>{$('#installCard').style.display='none';store.set('hideInstall',true)};
$('#clearQuick').onclick=()=>{history=[];store.set('history',history);renderLists();refreshPresence()};
$('#clearFavorites').onclick=()=>{favorites=[];store.set('favorites',favorites);renderLists();refreshPresence()};

for(const id of ['theme','sessionTheme']){
  $('#'+id).value=settings.theme;
  $('#'+id).addEventListener('change',e=>{settings.theme=applyTheme(e.target.value);store.set('settings',settings)});
}
$('#quality').value=settings.quality;$('#savePasswords').checked=settings.savePasswords;
$('#autoAudio').checked=settings.autoAudio;$('#autoMic').checked=settings.autoMic;$('#pointerMode').value=settings.pointerMode;
$('#sessionQuality').value=settings.quality;
['quality','autoAudio','autoMic'].forEach(id=>$('#'+id).onchange=e=>{
  settings[id]=e.target.type==='checkbox'?e.target.checked:e.target.value;store.set('settings',settings);
  if(id==='quality'){$('#sessionQuality').value=settings.quality;state.videoTier=state.slowWindows=state.goodWindows=0;requestSharpFrame()}
  if(state.connected&&id==='autoAudio')toggleSessionAudio(65,!!settings.autoAudio);
  if(state.connected&&id==='autoMic')toggleSessionAudio(77,!!settings.autoMic);
});
$('#savePasswords').onchange=e=>{
  settings.savePasswords=e.target.checked;store.set('settings',settings);
  if(!settings.savePasswords){
    history=history.map(x=>({...x,password:''}));favorites=favorites.map(x=>({...x,password:''}));
    store.set('history',history);store.set('favorites',favorites);renderLists();
  }
};
$('#pointerMode').onchange=e=>applyPointerMode(e.target.value);
$('#sessionQuality').onchange=e=>{settings.quality=e.target.value;$('#quality').value=settings.quality;store.set('settings',settings);state.videoTier=state.slowWindows=state.goodWindows=0;requestSharpFrame()};
$('#sessionMouseBtn').onclick=()=>applyPointerMode('mouse');$('#sessionTouchBtn').onclick=()=>applyPointerMode('touch');

// Acesso rápido: conecta direto com senha salva; sem senha, pede somente a senha.
$('#closePasswordSheet').onclick=closePasswordSheet;
$('#showQuickPassword').onclick=()=>{$('#quickPassword').type=$('#quickPassword').type==='password'?'text':'password'};
$('#quickConnectBtn').onclick=quickPasswordConnect;$('#quickPassword').addEventListener('keydown',e=>{if(e.key==='Enter')quickPasswordConnect()});

// Menu lateral estilo CHV: toque na alça ou arraste da borda esquerda para dentro.
$('#edgeHandle').onclick=e=>{e.stopPropagation();toggleEdgeMenu()};$('#menuCloseBtn').onclick=closeEdgeMenu;
const keyboardShortcut=$('#quickKeyboardBtn');
for(const id of ['sideControls','edgeMenu','quickActionsMenu'])$('#'+id).addEventListener('pointerdown',scheduleSideControlsHide,{capture:true});
for(const type of ['pointerdown','pointermove','pointerup','pointercancel','wheel'])keyboardShortcut.addEventListener(type,e=>e.stopPropagation());
keyboardShortcut.onclick=e=>{e.stopPropagation();if(state.keyboardMode==='closed')openNativeKeyboard('text');else closeRemoteKeyboard()};
const monitorButton=$('#monitorSwitchBtn');
for(const type of ['pointerdown','pointermove','pointerup','pointercancel','wheel'])monitorButton.addEventListener(type,e=>e.stopPropagation());
monitorButton.onclick=e=>{e.stopPropagation();cycleMonitor()};
$('#sessionSettingsBtn').onclick=()=>openSheet('sessionSettingsSheet');
$('#menuModeBtn').onclick=()=>applyPointerMode(settings.pointerMode==='mouse'?'touch':'mouse');
$('#menuKeyboardBtn').onclick=openSpecialKeyboard;
$('#menuFilesBtn').onclick=openRemoteFiles;
$('#quickActionsBtn').onclick=e=>{e.stopPropagation();$('#quickActionsMenu').classList.toggle('hidden')};
$('#menuFullscreenBtn').onclick=()=>{closeEdgeMenu();toggleFullscreen()};
$('#menuDisconnectBtn').onclick=disconnect;
$('#actionCadBtn').onclick=sendCtrlAltDel;$('#actionScreenshotBtn').onclick=captureRemoteScreen;
$('#captureSaveBtn').onclick=saveCapture;$('#captureCloseBtn').onclick=closeCapture;
$('#actionAudioBtn').onclick=()=>toggleSessionAudio(65,!state.audioEnabled);
$('#actionMicBtn').onclick=()=>toggleSessionAudio(77,!state.micEnabled);
document.addEventListener('pointerup',resumeSessionAudio,{capture:true,passive:true});
document.addEventListener('click',resumeSessionAudio,{capture:true,passive:true});
document.addEventListener('touchend',resumeSessionAudio,{capture:true,passive:true});
const fileSheetIds=new Set(['fileBrowserSheet','sentFileSheet','receivedFileSheet']);
function dismissSheet(id){
  if(id==='keyboardSheet'){closeRemoteKeyboard();return}
  if(id==='captureSheet'){closeCapture();return}
  if(fileSheetIds.has(id)){if(state.filePicker)finishFilePicker(state.filePicker.id);else restoreAfterFiles()}
  else $('#'+id)?.classList.add('hidden');
}
$$('[data-close-sheet]').forEach(b=>b.onclick=()=>dismissSheet(b.dataset.closeSheet));
$$('.sheet').forEach(sh=>sh.addEventListener('pointerdown',e=>{if(e.target===sh)dismissSheet(sh.id)}));

// Teclado nativo + teclado especial completo.
$('#nativeKeyboardBtn').onclick=()=>openNativeKeyboard('text');$('#numericKeyboardBtn').onclick=()=>openNativeKeyboard('numeric');$('#keyboardCadBtn').onclick=sendCtrlAltDel;
$('#specialKeyboardBtn').onclick=openSpecialKeyboard;$('#keyboardHideBtn').onclick=()=>closeRemoteKeyboard();
$('#keyboardSheet').addEventListener('pointerdown',e=>{if(e.target.closest?.('button')&&e.cancelable)e.preventDefault()});
$$('#specialKeyboard [data-key]').forEach(b=>b.onclick=()=>tapKey(b.dataset.key));
$$('#specialKeyboard [data-modifier]').forEach(b=>b.onclick=()=>{if(b===ctrlKeyBtn&&state.ctrlLong){state.ctrlLong=false;return}toggleModifier(b.dataset.modifier,b)});
const ctrlKeyBtn=$('#ctrlKeyBtn');
ctrlKeyBtn.addEventListener('pointerdown',()=>{state.ctrlLong=false;clearTimeout(state.ctrlHoldTimer);state.ctrlHoldTimer=setTimeout(()=>{state.ctrlLong=true;$('#ctrlShortcutMenu').classList.remove('hidden');try{navigator.vibrate?.(15)}catch{}},520)});
ctrlKeyBtn.addEventListener('pointerup',()=>clearTimeout(state.ctrlHoldTimer));ctrlKeyBtn.addEventListener('pointercancel',()=>clearTimeout(state.ctrlHoldTimer));
$$('[data-chord]').forEach(b=>b.onclick=e=>{if(b.dataset.chord==='v'){remotePasteAction()}else if(b.dataset.chord==='c'){closeAllSheets();closeEdgeMenu();requestRemoteCopy(e)}else chord(b.dataset.chord);$('#ctrlShortcutMenu').classList.add('hidden')});

$('#fileInput').onchange=e=>{
  const files=[...e.target.files];e.target.value='';
  const selectionSocket=state.fileSelectionSocket,clipboard=state.fileSelectionClipboard;state.fileSelectionSocket=null;state.fileSelectionClipboard=false;
  if(state.filePicker)finishFilePicker(state.filePicker.id);
  if(files.length&&selectionSocket&&selectionSocket===state.ws&&state.connected){
    if(clipboard&&document.visibilityState==='hidden'){
      let tries=0;const resume=()=>{if(selectionSocket!==state.ws||!state.connected)return;if(document.visibilityState!=='hidden'){sendFiles(files,true);return}if(++tries<40)setTimeout(resume,250);else toast('Volte à sessão e selecione os arquivos novamente.')};resume();
    }else sendFiles(files,clipboard);
  }
};
$('#fileInput').addEventListener('cancel',()=>{state.fileSelectionSocket=null;state.fileSelectionClipboard=false;if(state.filePicker)finishFilePicker(state.filePicker.id)});
$('#sendFromPhoneBtn').textContent=localFileSourceLabel(navigator);
$('#sendFromPhoneBtn').onclick=()=>openPhoneFilePicker(false);
$('#closeSentFileBtn').onclick=()=>dismissSheet('sentFileSheet');
$('#receiveSelectedBtn').onclick=receiveSelectedFiles;
$('#remoteUpBtn').onclick=()=>requestRemotePath(state.remoteParent||'');
$('#refreshRemoteFilesBtn').onclick=()=>requestRemotePath(state.remotePath||'');
$('#saveReceivedBtn').onclick=saveReceivedFiles;
$('#clearReceivedBtn').onclick=()=>{state.receivedReady=[];dismissSheet('receivedFileSheet')};
const sw=$('#screenWrap');
sw.addEventListener('keydown',screenKeyDown);
document.addEventListener('paste',pasteLocalEvent);
$$('[data-desktop-clipboard]').forEach(b=>b.addEventListener('click',e=>desktopClipboardCommand(e,b.dataset.desktopClipboard)));
document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('#desktopClipboardMenu'))closeDesktopClipboardMenu()},{capture:true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&(state.desktopClipboardTarget||pendingContext)){e.preventDefault();closeDesktopClipboardMenu();try{(touchClipboardDevice()?$('#screenWrap'):currentKeyboardInput()).focus({preventScroll:true})}catch{}}},{capture:true});
sw.addEventListener('dragover',e=>{if(e.isTrusted&&ordinaryViewerReady()&&clipboardAllowed(true)&&Array.from(e.dataTransfer?.types||[]).includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy'}});
sw.addEventListener('drop',e=>{if(!e.isTrusted||!ordinaryViewerReady()||!clipboardAllowed(true))return;const files=Array.from(e.dataTransfer?.files||[]);if(files.length){e.preventDefault();sendFiles(files,true)}});
sw.addEventListener('pointerdown',pointerDown,{passive:false});sw.addEventListener('pointermove',pointerMove,{passive:false});sw.addEventListener('pointerup',pointerUp,{passive:false});sw.addEventListener('pointercancel',pointerCancel,{passive:false});sw.addEventListener('lostpointercapture',pointerCancel);window.addEventListener('pointerup',e=>{if(state.pointers.has(e.pointerId)||state.edgeGesture?.id===e.pointerId)pointerUp(e)});window.addEventListener('pointercancel',pointerCancel);sw.addEventListener('wheel',wheel,{passive:false});sw.addEventListener('contextmenu',e=>e.preventDefault());sw.addEventListener('selectstart',e=>e.preventDefault());sw.addEventListener('dragstart',e=>e.preventDefault());
const sessionActive=()=>$('#sessionView').classList.contains('active');
const blockIOSNativeGesture=e=>{if(!sessionActive()||state.filePicker)return;if(e.target.closest?.('button,input,textarea,select,.sheet-card'))return;if(e.cancelable)e.preventDefault()};
['touchstart','touchmove','touchend','touchcancel','gesturestart','gesturechange','gestureend'].forEach(t=>{
  sw.addEventListener(t,blockIOSNativeGesture,{passive:false});
  document.addEventListener(t,blockIOSNativeGesture,{passive:false,capture:true});
});
document.addEventListener('selectstart',e=>{if(sessionActive()&&!e.target.closest?.('input,textarea'))e.preventDefault()},{capture:true});
document.addEventListener('contextmenu',e=>{if(sessionActive()&&!e.target.closest?.('input,textarea'))e.preventDefault()},{capture:true});
document.addEventListener('dragstart',e=>{if(sessionActive())e.preventDefault()},{capture:true});
document.addEventListener('selectionchange',()=>{if(sessionActive()){const sel=window.getSelection?.();if(sel&&!currentKeyboardInput().matches(':focus'))try{sel.removeAllRanges()}catch{}}});
for(const nki of nativeKeyboardInputs()){
nki.addEventListener('focus',syncNativePasteTarget);nki.addEventListener('blur',disarmNativePaste);nki.addEventListener('beforeinput',nativeBeforeInput);nki.addEventListener('input',nativePasteInput);nki.addEventListener('keydown',nativeKeyDown);nki.addEventListener('compositionstart',()=>state.keyboardComposing=true);nki.addEventListener('compositionend',nativeCompositionEnd);
nki.addEventListener('focus',nativeKeyboardFocused);nki.addEventListener('blur',nativeKeyboardBlurred);
}

function fullscreenChanged(){
  const native=!!(document.fullscreenElement||document.webkitFullscreenElement);
  if(!native&&state.fullscreenFallback&&document.visibilityState==='visible'){
    // iOS/PWA usa nosso modo imersivo mesmo sem Fullscreen API.
    setImmersive(true);
  }
}
document.addEventListener('fullscreenchange',fullscreenChanged);document.addEventListener('webkitfullscreenchange',fullscreenChanged);
window.addEventListener('resize',()=>requestAnimationFrame(()=>{syncKeyboardViewport();clampPan();applyTransform();requestSharpFrame()}));
window.addEventListener('orientationchange',()=>setTimeout(()=>{resetViewTransform();requestSharpFrame()},160));
window.addEventListener('focus',scheduleFilePickerReturn);
window.addEventListener('pageshow',scheduleFilePickerReturn);
window.addEventListener('blur',()=>{
  // Native system menus can temporarily take focus without hiding the document.
  if(touchClipboardDevice()&&document.visibilityState==='visible'&&document.activeElement===currentKeyboardInput()){cancelPointerSequence();releaseModifiers();return}
  leaveViewer();
});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')leaveViewer();else {resumeSessionAudio();checkVideo();scheduleFilePickerReturn()}});
window.addEventListener('pagehide',e=>{cancelPointerSequence();releaseModifiers();if(e.persisted||state.filePicker||state.localExport)return;try{state.ws?.close()}catch{}});
window.addEventListener('pageshow',()=>{checkVideo();if(state.localExport)endLocalExport()});
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js?v=48.16',{updateViaCache:'none'}).then(reg=>reg.update()).catch(()=>{}));
if(store.get('hideInstall',false))$('#installCard').style.display='none';

syncVirtualKeyboardAvailability();renderLists();applyPointerMode(settings.pointerMode);renderCurrentPcStatus();updateConnectButton();
const retryRelay=()=>{if(!state.connected&&!state.connecting&&document.visibilityState!=='hidden')refreshRelayHealth().then(updateConnectButton)};
$('#relayBadge').addEventListener('click',()=>refreshRelayHealth());
window.addEventListener('online',retryRelay);window.addEventListener('pageshow',retryRelay);window.addEventListener('focus',retryRelay);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')retryRelay()});
refreshRelayHealth().then(()=>{refreshPresence();updateConnectButton()});
setInterval(retryRelay,15000);
setInterval(refreshPresence,8000);
setInterval(()=>{if(document.visibilityState==='visible')requestDisplayInfo()},20000);


// CHV Remote Web 3.0: resize the remote viewport to the real visible area
// above the iOS/Android software keyboard, then keep the active remote field in it.
if(window.visualViewport){
  let vvTimer=0;
  const updateVV=()=>{
    clearTimeout(vvTimer);vvTimer=setTimeout(()=>{
      syncKeyboardViewport();
      if(state.connected&&!state.filePicker&&!state.suppressRemoteKeyboard&&!state.pointers.size&&!state.dragging&&document.activeElement===currentKeyboardInput()&&(state.cursorEditable||state.cursorShape==='ibeam'))scheduleKeyboardReframe();
    },20);
  };
  window.visualViewport.addEventListener('resize',updateVV);
  window.visualViewport.addEventListener('scroll',updateVV);
  for(const input of nativeKeyboardInputs())input.addEventListener('blur',()=>setTimeout(()=>{syncKeyboardViewport();clampPan();applyTransform()},80));
}





