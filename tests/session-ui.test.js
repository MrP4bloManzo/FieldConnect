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
test('not-found and service failures get different recovery screens without clearing sessions',async()=>{
  for(const status of [404,403,503]){
    const {ctx,app,store}=browser(async()=>({status,ok:false,json:async()=>({error:'Servicio temporalmente no disponible'})}));
    await vm.runInContext('boot()',ctx);assert.equal(store.get('fc_token'),'saved-session');
    if(status===404){assert.match(app.innerHTML,/404/);assert.match(app.innerHTML,/No encontramos/);assert.ok(!app.innerHTML.includes('Reintentar'));}
    else if(status===403){assert.match(app.innerHTML,/No tienes acceso/);assert.ok(!app.innerHTML.includes('Reintentar'));}
    else{assert.match(app.innerHTML,/Reintentar/);assert.ok(!app.innerHTML.includes('feedback-code" aria-hidden="true">404'));}
    assert.match(app.innerHTML,/Volver al panel/);
  }
});
test('a pending boot shows an accessible loading state until the request settles',async()=>{
  let resolve;
  const {ctx,app}=browser(()=>new Promise(r=>{resolve=r;}));
  const pending=vm.runInContext('boot()',ctx);assert.match(app.innerHTML,/role="status"/);assert.match(app.innerHTML,/Conectando con tu operación/);
  resolve({status:503,ok:false,json:async()=>({error:'Temporal'})});await pending;assert.match(app.innerHTML,/Reintentar/);
});
test('ticket loading failure after valid authentication keeps the session',async()=>{
  let calls=0;
  const {ctx,app,store}=browser(async()=>++calls===1?{status:200,ok:true,json:async()=>({user:{name:'Directivo',role:'director'}})}:{status:500,ok:false,json:async()=>({error:'Error temporal'})});
  await vm.runInContext('boot()',ctx);assert.equal(store.get('fc_token'),'saved-session');assert.match(app.innerHTML,/Reintentar/);
});
test('ticket pages preserve filters and expose server totals instead of counting loaded cards',async()=>{
  const calls=[];
  const payload={tickets:[],summary:{total:350,open:320,ready:17,active:20,done:25},pagination:{page:2,page_size:25,total:70,total_pages:3}};
  const {ctx,app}=browser(async(url)=>{calls.push(url);return {status:200,ok:true,json:async()=>payload};});
  vm.runInContext("state.filter='completed';state.query='Empresa';state.user={role:'admin',name:'Admin'}",ctx);
  await vm.runInContext('loadTickets({page:2})',ctx);
  assert.match(calls[0],/page=2/);assert.match(calls[0],/page_size=25/);assert.match(calls[0],/status=completed/);assert.match(calls[0],/q=Empresa/);
  vm.runInContext('renderDashboard()',ctx);assert.match(app.innerHTML,/350 tickets registrados/);assert.match(app.innerHTML,/class="stat-value">320</);assert.match(app.innerHTML,/class="stat-value">25</);assert.match(app.innerHTML,/Página 2 de 3/);
  const nav=vm.runInContext('ticketPagination()',ctx);assert.match(nav,/data-page="3"/);assert.match(nav,/Tickets por página/);
});
test('a slow page response cannot overwrite the latest requested page or a signed-out session',async()=>{
  const pending=[];
  const {ctx}=browser(()=>new Promise(resolve=>pending.push(resolve)));
  const payload=page=>({status:200,ok:true,json:async()=>({tickets:[],summary:{total:70},pagination:{page,page_size:25,total:70,total_pages:3}})});
  const first=vm.runInContext('loadTickets({page:1})',ctx),second=vm.runInContext('loadTickets({page:2})',ctx);
  pending[1](payload(2));await second;pending[0](payload(1));await first;
  assert.equal(vm.runInContext('state.page',ctx),2);
  const third=vm.runInContext('loadTickets({page:3})',ctx);vm.runInContext('logout(false)',ctx);pending[2](payload(3));await third;
  assert.equal(vm.runInContext('state.summary',ctx),null);assert.equal(vm.runInContext('state.tickets.length',ctx),0);
});
