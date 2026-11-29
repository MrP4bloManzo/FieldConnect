const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../public/app.js'),'utf8').replace(/^boot\(\);$/m,'');
function browser(fetch){
  const app={innerHTML:''},store=new Map([['fc_token','saved-session']]);
  const document={getElementById:id=>id==='app'?app:null,addEventListener(){}};
  const ctx=vm.createContext({document,localStorage:{getItem:k=>store.get(k),removeItem:k=>store.delete(k)},fetch,window:{},AbortSignal,URLSearchParams,console});
  vm.runInContext(source,ctx);return {ctx,app,store};
}
test('network and server failures preserve saved sessions and provide retry',async()=>{
  for(const fetch of [async()=>{throw new TypeError('offline');},async()=>({status:503,ok:false,json:async()=>({error:'Temporal'})})]){
    const {ctx,app,store}=browser(fetch);await vm.runInContext('boot()',ctx);
    assert.equal(store.get('fc_token'),'saved-session');assert.match(app.innerHTML,/Reintentar/);assert.match(app.innerHTML,/Tu sesión se conserva/);
    await vm.runInContext('boot()',ctx);assert.equal(store.get('fc_token'),'saved-session');
  }
});
test('only an authentication failure clears a saved session',async()=>{
  const {ctx,app,store}=browser(async()=>({status:401,ok:false,json:async()=>({error:'Expirada'})}));
  await vm.runInContext('boot()',ctx);assert.equal(store.has('fc_token'),false);assert.match(app.innerHTML,/login-form/);
});
test('ticket loading failure after valid authentication keeps the session',async()=>{
  let calls=0;
  const {ctx,app,store}=browser(async()=>++calls===1?{status:200,ok:true,json:async()=>({user:{name:'Directivo',role:'director'}})}:{status:500,ok:false,json:async()=>({error:'Error temporal'})});
  await vm.runInContext('boot()',ctx);assert.equal(store.get('fc_token'),'saved-session');assert.match(app.innerHTML,/Reintentar/);
});
