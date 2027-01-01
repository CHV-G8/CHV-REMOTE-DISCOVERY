/* Isolated tests for the actual theme initialization and event handler. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const base=path.join(__dirname,'..','docs');
const html=fs.readFileSync(path.join(base,'index.html'),'utf8');
const js=fs.readFileSync(path.join(base,'app.js'),'utf8');
const css=fs.readFileSync(path.join(base,'app.css'),'utf8');
const sw=fs.readFileSync(path.join(base,'sw.js'),'utf8');

function headTheme(value,throws=false){
  const document={documentElement:{dataset:{}}};
  const localStorage={getItem(){if(throws)throw Error('blocked');return value}};
  const script=html.match(/<script>\s*([\s\S]*?)\s*<\/script>/)[1];
  vm.runInNewContext(script,{document,localStorage});
  return document.documentElement.dataset.theme;
}
assert.equal(headTheme(JSON.stringify({theme:'dark'})),'dark');
assert.equal(headTheme(JSON.stringify({theme:'light'})),'light');
assert.equal(headTheme(JSON.stringify({theme:'other'})),'light');
assert.equal(headTheme('{invalid'),'light');
assert.equal(headTheme(null,true),'light');

const fn=js.match(/function applyTheme\(theme\)\{[\s\S]*?\n\}/)[0];
const wiring=js.match(/for\(const id of \['theme','sessionTheme'\]\)\{\n  \$\('#'\+id\)\.value=settings\.theme;[\s\S]*?\n\}/)[0];
let saved;
const changes={},selects={};
for(const id of ['theme','sessionTheme'])selects[id]={value:'',addEventListener(name,callback){assert.equal(name,'change');changes[id]=callback}};
const meta={color:'',setAttribute(name,value){assert.equal(name,'content');this.color=value}};
const document={documentElement:{dataset:{}},querySelector(selector){assert.equal(selector,'meta[name="theme-color"]');return meta}};
const settings={theme:'dark',quality:'quality',autoMic:false,pointerMode:'touch',other:'preserved'};
const store={set(name,value){saved={name,value:{...value}}}};
const scope={document,settings,store,$(selector){assert.ok(selects[selector.slice(1)],selector);return selects[selector.slice(1)]}};
vm.runInNewContext(fn+'\nsettings.theme=applyTheme(settings.theme);\n'+wiring,scope);
assert.equal(document.documentElement.dataset.theme,'dark');assert.equal(meta.color,'#111216');
for(const select of Object.values(selects))assert.equal(select.value,'dark');
changes.sessionTheme({target:{value:'light'}});
assert.equal(document.documentElement.dataset.theme,'light');assert.equal(meta.color,'#f3f6f9');
for(const select of Object.values(selects))assert.equal(select.value,'light');
assert.deepEqual(saved,{name:'settings',value:{theme:'light',quality:'quality',autoMic:false,pointerMode:'touch',other:'preserved'}});
changes.theme({target:{value:'dark'}});
for(const select of Object.values(selects))assert.equal(select.value,'dark');
assert.equal(headTheme(JSON.stringify(saved.value)),'dark','saved session theme must survive reload');
changes.sessionTheme({target:{value:'bogus'}});assert.equal(document.documentElement.dataset.theme,'light');
for(const select of Object.values(selects))assert.equal(select.value,'light');

assert.match(html,/<h2>Últimas conexões<\/h2>/);
assert.match(html,/<label for="theme">Aparência<\/label>/);
assert.match(html,/<label for="sessionTheme">Tema<\/label>/);
assert.match(html,/class="connection-logo logo-light" src="chv-logo-preto\.png\?v=48\.2"/);
assert.match(html,/class="connection-logo logo-dark" src="chv-logo-branco\.png\?v=48\.2"/);
assert.match(css,/:root\[data-theme="dark"\] \.card-title \.connection-icon \.logo-light\{display:none\}/);
assert.match(css,/:root\[data-theme="dark"\] \.card-title \.connection-icon \.logo-dark\{display:block\}/);
assert.match(css,/:root\[data-theme="dark"\] \.primary\{background:#146fe2;color:#fff\}/);
const version=html.match(/app\.js\?v=([\d.]+)/)[1];
assert.ok(sw.includes('chv-remote-pwa-original-r'+version));
assert.ok(js.includes('sw.js?v='+version));
for(const asset of ['chv-logo-preto.png','chv-logo-branco.png']){
  assert.ok(fs.statSync(path.join(base,asset)).size>0);
  assert.ok(sw.includes('./'+asset+'?v=48.2'));
}
for(const resource of ['app.css?v='+version,'app.js?v='+version])assert.ok(html.includes(resource)&&sw.includes('./'+resource));
console.log('OK: tema global/sessão sincronizado e salvo, recarga, preferências existentes, ícones e recursos PWA.');

