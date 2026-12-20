/* CHV Remote Web R7: independently pinned ECDSA P-256 manifest. */
'use strict';
const CHVDiscovery=(()=>{
  const endpoint='https://raw.githubusercontent.com/CHV-G8/CHV-REMOTE-DISCOVERY/main/relay.json';
  const fields=['expires_at','schema','service','status','updated_at','url'];
  function bytes(s){if(typeof s!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(s)||s.length%4!==0)throw Error('Base64 inválido');return Uint8Array.from(atob(s),c=>c.charCodeAt(0))}
  function normalize(s){return s.trim().replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----/g,'').replace(/\s/g,'')}
  async function key(s){if(!globalThis.crypto?.subtle)throw Error('Abra o CHV Remote por HTTPS');return crypto.subtle.importKey('spki',bytes(normalize(s)),{name:'ECDSA',namedCurve:'P-256'},false,['verify'])}
  function derToRaw(d){
    // ECDSA P-256 uses at most 72 DER bytes; only canonical short lengths accepted.
    if(d.length<8||d.length>72||d[0]!==48||d[1]!==d.length-2)throw Error('Assinatura DER inválida');
    let p=2; const out=new Uint8Array(64);
    for(let n=0;n<2;n++){
      if(d[p++]!==2)throw Error('Inteiro DER inválido');let len=d[p++];if(!len||len>33||p+len>d.length)throw Error('Comprimento DER inválido');
      let a=d.slice(p,p+len);p+=len;
      if(a[0]&128)throw Error('Inteiro negativo');
      if(a.length>1&&a[0]===0){if(!(a[1]&128))throw Error('DER não canônico');a=a.slice(1)}
      if(a.length>32||a.every(x=>x===0))throw Error('Inteiro DER inválido');
      out.set(a,n*32+32-a.length);
    }
    if(p!==d.length)throw Error('DER excedente');return out;
  }
  async function verify(j,pin,now=Math.floor(Date.now()/1000)){
    if(!j||typeof j!=='object'||Array.isArray(j)||Object.keys(j).sort().join(',')!==[...fields,'signature'].sort().join(','))throw Error('Manifesto inválido');
    if(j.schema!==2||j.service!=='chv-relay'||!['online','offline'].includes(j.status))throw Error('Manifesto incompatível');
    if(!Number.isSafeInteger(j.updated_at)||!Number.isSafeInteger(j.expires_at)||j.updated_at>now+120||j.expires_at<=now||j.expires_at<=j.updated_at||j.expires_at-j.updated_at>3600)throw Error('Manifesto expirado ou relógio incorreto');
    if(j.status==='online'?typeof j.url!=='string'||!/^wss:\/\/[a-z0-9-]{1,63}\.trycloudflare\.com$/.test(j.url):j.url!==null)throw Error('Endereço inválido');
    const body=Object.fromEntries(fields.map(f=>[f,j[f]]));
    const ok=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},await key(pin),derToRaw(bytes(j.signature)),new TextEncoder().encode(JSON.stringify(body)));
    if(!ok)throw Error('Assinatura do servidor inválida');
    return j;
  }
  async function fetchManifest(pin){
    const abort=new AbortController(), timeout=setTimeout(()=>abort.abort(),10000);
    try{
      const r=await fetch(endpoint+'?ts='+Date.now(),{cache:'no-store',credentials:'omit',redirect:'error',signal:abort.signal});
      if(!r.ok)throw Error('GitHub indisponível ('+r.status+')');
      const t=await r.text();if(t.length>8192)throw Error('Manifesto excessivo');
      return await verify(JSON.parse(t),pin);
    }finally{clearTimeout(timeout)}
  }
  function probe(url){return new Promise((resolve,reject)=>{
    let ws,done=false;const timer=setTimeout(()=>finish(false),8000);
    function finish(ok){if(done)return;done=true;clearTimeout(timer);try{ws?.close()}catch{};ok?resolve():reject(Error('Servidor não respondeu ao teste de conexão'))}
    try{ws=new WebSocket(url);ws.onopen=()=>ws.send(JSON.stringify({type:'hello',role:'probe',client:'chv-remote-pwa',version:25,nonce:String(Date.now())}));ws.onmessage=e=>{try{const j=JSON.parse(e.data);finish(j.type==='health'&&j.status==='ok'&&j.service==='chv-relay')}catch{finish(false)}};ws.onerror=()=>finish(false);ws.onclose=()=>finish(false)}catch{finish(false)}
  })}
  return {normalize,key,verify,fetchManifest,probe,derToRaw};
})();
