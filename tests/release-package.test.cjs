const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const hash=buffer=>crypto.createHash('sha256').update(buffer).digest('hex');
const release=JSON.parse(read('prepared-backend/release-package.json'));
assert.equal(release.preparedOnly,true);
assert.equal(release.publicationAuthorized,false);
assert.equal(read('worktime.js'),read('supabase/functions/_shared/worktime.js'));
for(const file of release.files){
  assert.match(file.path,/^(index\.html|service-worker\.js|manifest\.webmanifest|(?:worktime|offline-store|pwa)\.[0-9a-f]{12}\.js|icons\/icon-(192|512|maskable-512)\.png)$/);
  assert.equal(hash(fs.readFileSync(path.join(root,'dist',file.path))),file.sha256);
}
const html=read('dist/index.html');
assert.match(html,new RegExp(`data-build="${release.releaseId}"`));
const script=release.files.find(file=>/^worktime\./.test(file.path));
assert.ok(html.includes(`<script src="${script.path}"></script>`));
assert.ok(!html.includes('<script src="worktime.js">'));
assert.equal(hash(read(release.backend.entry)),release.backend.sha256);
const worker=read('dist/service-worker.js');
assert.ok(worker.includes(release.releaseId));
assert.ok(worker.includes(script.path));
const events={}, stores=new Map(), origin='https://preview.invalid', base=origin+'/zee/';
let online=true, claimed=false;
const keyOf=request=>new URL(typeof request==='string'?request:request.url,base).href;
const fetchAsset=async request=>{
  if(!online)throw new Error('Offline test');
  const url=keyOf(request);assert.ok(url.startsWith(base),'No external request allowed');
  const file=url.slice(base.length).split('?')[0]||'index.html';
  if(!release.files.some(asset=>asset.path===file))return new Response('Not found',{status:404});
  return new Response(fs.readFileSync(path.join(root,'dist',file)));
};
const caches={
  async keys(){return [...stores.keys()];},
  async delete(key){return stores.delete(key);},
  async open(name){if(!stores.has(name))stores.set(name,new Map());const store=stores.get(name);return {
    async addAll(assets){for(const asset of assets)store.set(keyOf(asset),await fetchAsset(asset));},
    async match(request){return store.get(keyOf(request))?.clone();}
  };}
};
vm.runInNewContext(worker,{URL,Promise,Error,caches,fetch:fetchAsset,self:{location:{origin,href:base+'service-worker.js'},clients:{async claim(){claimed=true;}},async skipWaiting(){},addEventListener(name,fn){events[name]=fn;}}});
async function dispatch(name,event){let completion;events[name]({...event,waitUntil(p){completion=p;},respondWith(p){completion=p;}});return completion;}
(async()=>{
  stores.set('zeiterfassung-pwa-old',new Map());stores.set('unrelated-app',new Map());
  await dispatch('install',{});await dispatch('activate',{});
  assert.equal(stores.has('zeiterfassung-pwa-old'),false);
  assert.equal(stores.has('unrelated-app'),true);
  assert.equal(claimed,true);
  const navigation={method:'GET',mode:'navigate',url:base+'index.html',headers:new Headers({accept:'text/html'})};
  assert.equal(await(await dispatch('fetch',{request:navigation})).text(),html);
  online=false;
  assert.equal(await(await dispatch('fetch',{request:navigation})).text(),html);
  const moduleRequest={method:'GET',mode:'cors',url:base+script.path,headers:new Headers()};
  assert.equal(hash(await(await dispatch('fetch',{request:moduleRequest})).text()),release.backend.sharedCalculationSha256);
  assert.equal(await dispatch('fetch',{request:{...moduleRequest,method:'POST'}}),undefined);
  assert.equal(await dispatch('fetch',{request:{...moduleRequest,url:'https://external.invalid/data'}}),undefined);
  assert.equal(await dispatch('fetch',{request:{...navigation,url:origin+'/other-app/'}}),undefined,'Other apps on the same origin are not intercepted');
  console.log('Release hashes, shared code and service-worker online/offline cache checks passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
