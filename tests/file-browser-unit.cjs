/* Classificação de dispositivo e estrutura do gerenciador de arquivos. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const docs=path.join(__dirname,'..','docs');
const js=fs.readFileSync(path.join(docs,'app.js'),'utf8');
const html=fs.readFileSync(path.join(docs,'index.html'),'utf8');
const css=fs.readFileSync(path.join(docs,'app.css'),'utf8');
const sw=fs.readFileSync(path.join(docs,'sw.js'),'utf8');
const functionText=js.match(/function localFileSourceLabel\(device\)\{[\s\S]*?\n\}/)[0];
const context={};vm.runInNewContext(functionText,context);const label=context.localFileSourceLabel;
const cases=[
  [{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',platform:'iPhone',maxTouchPoints:5},'📲 Enviar do meu iPhone'],
  [{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) CriOS/120.0 Mobile Safari/604.1',platform:'iPhone'},'📲 Enviar do meu iPhone'],
  [{userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Mobile Safari/537.36',platform:'Linux aarch64'},'📲 Enviar do meu Celular'],
  [{userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel 7)',userAgentData:{platform:'Android',mobile:true}},'📲 Enviar do meu Celular'],
  [{userAgent:'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)',platform:'iPad',maxTouchPoints:5},'📲 Enviar do seu tablet'],
  [{userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',platform:'MacIntel',maxTouchPoints:5},'📲 Enviar do seu tablet'],
  [{userAgent:'Mozilla/5.0 (Linux; Android 14; SM-X700) AppleWebKit/537.36 Safari/537.36',platform:'Linux aarch64'},'📲 Enviar do seu tablet'],
  [{userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',platform:'Win32',maxTouchPoints:10},'📲 Enviar do seu PC'],
  [{userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',platform:'MacIntel',maxTouchPoints:0},'📲 Enviar do seu PC'],
  [{userAgent:'Mozilla/5.0 (X11; Linux x86_64)',platform:'Linux x86_64'},'📲 Enviar do seu PC'],
  [{userAgent:'Mozilla/5.0 (X11; CrOS x86_64 12345.0.0)'},'📲 Enviar do seu PC'],
  [{userAgent:'Unknown browser'},'📲 Enviar deste dispositivo'],
  [{},'📲 Enviar deste dispositivo']
];
for(const [device,expected] of cases)assert.equal(label(device),expected,JSON.stringify(device));
assert.match(html,/<button id="sendFromPhoneBtn"[^>]*>📲 Enviar deste dispositivo<\/button>/);
assert.match(js,/\$\('#sendFromPhoneBtn'\)\.textContent=localFileSourceLabel\(navigator\)/);
assert.match(js,/\$\('#sendFromPhoneBtn'\)\.onclick=\(\)=>openPhoneFilePicker\(false\)/);
assert.match(css,/#fileBrowserSheet \.remote-file-list\{[\s\S]*?min-height:0;[\s\S]*?overflow-y:auto;[\s\S]*?touch-action:pan-y;/);
assert.match(css,/#fileBrowserSheet \.file-browser-actions\{[\s\S]*?position:sticky;[\s\S]*?bottom:0;/);
assert.match(css,/@media\(orientation:landscape\) and \(max-height:520px\)/);
assert.ok(html.includes('app.css?v=48.8')&&html.includes('app.js?v=48.8'));
assert.ok(sw.includes('app.css?v=48.8')&&sw.includes('app.js?v=48.8'));
console.log('OK: iPhone, Android, tablet, PC, emoji e gerenciador adaptável.');
