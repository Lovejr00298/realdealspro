import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const worker=fs.readFileSync('sw.js','utf8');
test('offline shell includes the exact scripts requested by the updated page',async()=>{
 const handlers={};let installed=[];
 const context={self:{addEventListener:(name,fn)=>handlers[name]=fn,skipWaiting:async()=>{}},caches:{open:async()=>({addAll:async urls=>installed=urls})}};
 vm.runInNewContext(worker,context);let done;
 handlers.install({waitUntil:p=>done=p});await done;
 const scripts=[...fs.readFileSync('index.html','utf8').matchAll(/<script[^>]* src="([^"]+)"/g)].map(m=>'/'+m[1]);
 for(const script of scripts)assert(installed.includes(script),'Offline shell misses '+script);
 const dependencies=[...fs.readFileSync('sprint2.js','utf8').matchAll(/from ['"]([^'"]+)['"]/g)].map(m=>m[1].replace(/^\./,''));
 for(const script of dependencies)assert(installed.includes(script),'Offline shell misses module dependency '+script);
});
test('an offline request returns its cached asset without clearing saved data',async()=>{
 const handlers={};const cached={body:'cached script'};let response;
 const context={URL,self:{location:{origin:'https://example.test'},addEventListener:(name,fn)=>handlers[name]=fn},fetch:async()=>{throw Error('offline')},caches:{match:async request=>request.url?.endsWith('outreach.js?v=43')?cached:undefined}};
 vm.runInNewContext(worker,context);
 handlers.fetch({request:{url:'https://example.test/outreach.js?v=43',method:'GET'},respondWith:p=>response=p});
 assert.equal(await response,cached);
 assert(!/localStorage\.clear|indexedDB\.deleteDatabase/.test(worker));
});
