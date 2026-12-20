/* CHV Remote Web R7: HTTPS GitHub discovery. */
'use strict';
const CHVDiscovery=(()=>{
  const endpoint='https://raw.githubusercontent.com/CHV-G8/CHV-REMOTE-DISCOVERY/main/relay.json';
  function verify(j,now=Math.floor(Date.now()/1000)){
    if(!j||typeof j!=='object'||![2,3].includes(j.schema)||j.service!=='chv-relay'||!['online','offline'].includes(j.status))throw Error('Manifesto inválido');
    if(!Number.isSafeInteger(j.updated_at)||!Number.isSafeInteger(j.expires_at)||j.updated_at>now+120||j.expires_at<=now||j.expires_at<=j.updated_at||j.expires_at-j.updated_at>3600)throw Error('Manifesto expirado ou relógio incorreto');
    if(j.status==='online'?typeof j.url!=='string'||!/^wss:\/\/[a-z0-9-]{1,63}\.trycloudflare\.com$/.test(j.url):j.url!==null)throw Error('Endereço inválido');
    return j;
  }
  async function fetchManifest(){
    const abort=new AbortController(), timeout=setTimeout(()=>abort.abort(),10000);
    try{
      const r=await fetch(endpoint+'?ts='+Date.now(),{cache:'no-store',credentials:'omit',redirect:'error',signal:abort.signal});
      if(!r.ok)throw Error('GitHub indisponível ('+r.status+')');
      const t=await r.text();if(t.length>8192)throw Error('Manifesto excessivo');
      return await verify(JSON.parse(t));
    }finally{clearTimeout(timeout)}
  }
  function probe(url){return new Promise((resolve,reject)=>{
    let ws,done=false;const timer=setTimeout(()=>finish(false),8000);
    function finish(ok){if(done)return;done=true;clearTimeout(timer);try{ws?.close()}catch{};ok?resolve():reject(Error('Servidor não respondeu ao teste de conexão'))}
    try{ws=new WebSocket(url);ws.onopen=()=>ws.send(JSON.stringify({type:'hello',role:'probe',client:'chv-remote-pwa',version:25,nonce:String(Date.now())}));ws.onmessage=e=>{try{const j=JSON.parse(e.data);finish(j.type==='health'&&j.status==='ok'&&j.service==='chv-relay')}catch{finish(false)}};ws.onerror=()=>finish(false);ws.onclose=()=>finish(false)}catch{finish(false)}
  })}
  return {verify,fetchManifest,probe};
})();
