const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../public/app.js'),'utf8').replace(/^boot\(\);$/m,'');
function browser(fetch){
  const app={innerHTML:''},store=new Map([['fc_token','saved-session']]);
  const handlers=[];
  const document={getElementById:id=>id==='app'?app:null,addEventListener(type,callback,capture){handlers.push({type,callback,capture});}};
  const ctx=vm.createContext({document,localStorage:{getItem:k=>store.get(k),removeItem:k=>store.delete(k)},fetch,window:{},AbortSignal,URLSearchParams,console});
  vm.runInContext(source,ctx);return {ctx,app,store,handlers};
}

test('edit submission sends only changed fields and keeps the form on a conflict',async()=>{
  const {ctx,handlers}=browser(async()=>{});let removed=false,submitted;
  const initial={client:'Empresa',project:'Original',scheduled_at:'2026-12-15T12:30',agreed_amount:'100.00'};
  const form={id:'ticket-edit-form',dataset:{editVersion:'42'},ticketInitial:initial,querySelector:()=>null};
  const modal={dataset:{ticketId:'7'},remove(){removed=true;}},error={textContent:''};
  ctx.document.getElementById=id=>id==='modal-backdrop'?modal:id==='form-error'?error:null;
  ctx.raw={...initial,project:'Corregido',reason:'Corrección de proyecto'};
  ctx.capture=async(url,options)=>{submitted={url,options};const err=new Error('Otra persona modificó el ticket');err.status=409;throw err;};
  vm.runInContext('formObject=()=>({...raw});api=capture;',ctx);
  const handler=handlers.find(x=>x.type==='submit'&&x.callback.toString().includes('const managed')).callback;
  await handler({target:form,preventDefault(){}});
  assert.equal(submitted.url,'/api/tickets/7');assert.equal(submitted.options.method,'PATCH');
  assert.deepEqual(JSON.parse(submitted.options.body),{project:'Corregido',reason:'Corrección de proyecto',edit_version:'42'});
  assert.equal(removed,false);assert.match(error.textContent,/Otra persona/);
  ctx.raw={...initial,scheduled_at:'',reason:'Quitar programación'};
  await handler({target:form,preventDefault(){}});
  assert.deepEqual(JSON.parse(submitted.options.body),{scheduled_at:null,reason:'Quitar programación',edit_version:'42'});
});

test('ticket times round trip in Mexico City regardless of the device timezone',()=>{
  const previous=process.env.TZ;
  try{
    for(const zone of ['UTC','America/Tijuana','Asia/Tokyo']){
      process.env.TZ=zone;const {ctx}=browser(async()=>{});
      assert.equal(vm.runInContext("mexicoInstant('2026-12-15T12:30')",ctx),'2026-12-15T18:30:00.000Z');
      assert.equal(vm.runInContext("mexicoInput('2026-12-15T18:30:00.000Z')",ctx),'2026-12-15T12:30');
      assert.equal(vm.runInContext("mexicoInstant('2026-12-31T23:30')",ctx),'2027-01-01T05:30:00.000Z');
      assert.match(vm.runInContext("fmtDate('2026-12-15T18:30:00.000Z')",ctx),/12:30.*CDMX/);
      assert.equal(vm.runInContext("mexicoInstant('')",ctx),null);
      assert.throws(()=>vm.runInContext("mexicoInstant('2026-02-30T12:30')",ctx));
    }
  }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('dirty forms await the custom confirmation and retain input when discarding is declined',async()=>{
  const {ctx}=browser(async()=>{});let removed=false,confirmations=0;
  const form={elements:[{name:'project',type:'text',value:'Original'}]};
  const modal={isConnected:true,querySelectorAll:()=>[form],querySelector:()=>null,remove(){removed=true;}};
  ctx.document.getElementById=id=>id==='modal-backdrop'?modal:null;
  ctx.modal=modal;ctx.form=form;
  ctx.confirmResult=async()=>{confirmations++;return false;};vm.runInContext('appDialog=confirmResult',ctx);
  vm.runInContext('rememberForms(modal)',ctx);
  assert.equal(vm.runInContext('dirtyForms().length',ctx),0);
  form.elements[0].value='Cambio pendiente';await vm.runInContext('closeModal()',ctx);
  assert.equal(removed,false);assert.equal(confirmations,1);assert.equal(form.elements[0].value,'Cambio pendiente');
  form.elements[0].value='Original';assert.equal(vm.runInContext('dirtyForms().length',ctx),0);
  form.elements[0].value='Cambio pendiente';ctx.confirmResult=async()=>true;vm.runInContext('appDialog=confirmResult',ctx);await vm.runInContext('closeModal()',ctx);assert.equal(removed,true);
});
test('navigation waits for confirmation and replays the action only when accepted',async()=>{
  const {ctx,handlers}=browser(async()=>{});let resolve,clicked=0,prevented=0;
  const button={dataset:{act:'detail'},isConnected:true,click(){clicked++;}};
  ctx.document.getElementById=()=>({querySelector:()=>null});
  ctx.pending=()=>new Promise(r=>{resolve=r;});
  vm.runInContext('dirtyForms=()=>[{}];allowDiscard=pending;',ctx);
  const guard=handlers.find(x=>x.type==='click'&&x.capture).callback;
  const event=()=>({target:{closest:()=>button},preventDefault(){prevented++;},stopImmediatePropagation(){}});
  guard(event());assert.equal(clicked,0);assert.equal(prevented,1);
  resolve(false);await new Promise(setImmediate);assert.equal(clicked,0);
  guard(event());assert.equal(clicked,0);resolve(true);await new Promise(setImmediate);assert.equal(clicked,1);
});

test('submitting one form waits before discarding changes in another form',async()=>{
  const {ctx,handlers}=browser(async()=>{});let resolve,submissions=0,lastSubmitter;
  const submitter={isConnected:true},form={isConnected:true,closest:()=>({}),requestSubmit(b){submissions++;lastSubmitter=b;}};
  ctx.pending=()=>new Promise(r=>{resolve=r;});vm.runInContext('dirtyForms=()=>[{}];allowDiscard=pending;',ctx);
  const guard=handlers.find(x=>x.type==='submit'&&x.capture).callback;
  const event=()=>({target:form,submitter,preventDefault(){},stopImmediatePropagation(){}});
  guard(event());assert.equal(submissions,0);resolve(false);await new Promise(setImmediate);assert.equal(submissions,0);
  guard(event());resolve(true);await new Promise(setImmediate);assert.equal(submissions,1);assert.equal(lastSubmitter,submitter);
});

test('network and server failures preserve saved sessions and provide retry',async()=>{
  for(const fetch of [async()=>{throw new TypeError('offline');},async()=>({status:503,ok:false,json:async()=>({error:'Temporal'})})]){
    const {ctx,app,store}=browser(fetch);await vm.runInContext('boot()',ctx);
    assert.equal(store.has('fc_token'),false);assert.equal(vm.runInContext('state.token',ctx),'cookie-session');assert.match(app.innerHTML,/Reintentar/);assert.match(app.innerHTML,/Tu sesión se conserva/);
    await vm.runInContext('boot()',ctx);assert.equal(store.has('fc_token'),false);assert.equal(vm.runInContext('state.token',ctx),'cookie-session');
  }
});
test('only an authentication failure clears a saved session',async()=>{
  const {ctx,app,store}=browser(async()=>({status:401,ok:false,json:async()=>({error:'Expirada'})}));
  await vm.runInContext('boot()',ctx);assert.equal(store.has('fc_token'),false);assert.match(app.innerHTML,/login-form/);
});
test('not-found and service failures get different recovery screens without clearing sessions',async()=>{
  for(const status of [404,403,503]){
    const {ctx,app,store}=browser(async()=>({status,ok:false,json:async()=>({error:'Servicio temporalmente no disponible'})}));
    await vm.runInContext('boot()',ctx);assert.equal(store.has('fc_token'),false);assert.equal(vm.runInContext('state.token',ctx),'cookie-session');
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
  await vm.runInContext('boot()',ctx);assert.equal(store.has('fc_token'),false);assert.equal(vm.runInContext('state.token',ctx),'cookie-session');assert.match(app.innerHTML,/Reintentar/);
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
test('notification badge uses total unread count and notification content is escaped',async()=>{
  const {ctx}=browser(async()=>({status:200,ok:true,json:async()=>({unread_count:125,latest_id:'150',next_before:'101',notifications:[{id:'150',ticket_id:'1',kind:'ticket_created',title:'Ticket creado',message:'<img src=x onerror=alert(1)>',read_at:null,created_at:'2026-11-29T18:00:00Z'}]})}));
  vm.runInContext("state.user={name:'Directivo',role:'director'}",ctx);
  await vm.runInContext('refreshNotifications({silent:true})',ctx);
  const markup=vm.runInContext('notificationButton()',ctx);assert.match(markup,/125 sin leer/);assert.match(markup,/99\+/);
  const center={innerHTML:''};ctx.document.getElementById=id=>id==='notification-center'?center:null;
  vm.runInContext('renderNotifications()',ctx);assert.match(center.innerHTML,/Marcar todas como leídas/);assert.match(center.innerHTML,/Cargar más/);assert.ok(!center.innerHTML.includes('<img'));assert.match(center.innerHTML,/&lt;img/);
});
test('temporary notification errors and late responses preserve session isolation',async()=>{
  const {ctx,store}=browser(async()=>{throw new TypeError('offline');});vm.runInContext("state.user={role:'director'};state.notifications={unread_count:3,notifications:[]}",ctx);
  await vm.runInContext('refreshNotifications({silent:true})',ctx);
  assert.equal(store.has('fc_token'),false);assert.equal(vm.runInContext('state.token',ctx),'cookie-session');assert.equal(vm.runInContext('state.notifications.unread_count',ctx),3);assert.match(vm.runInContext('state.notificationsError',ctx),/No se pudieron actualizar/);
  let resolve;ctx.fetch=()=>new Promise(r=>{resolve=r;});const pending=vm.runInContext('refreshNotifications({silent:true})',ctx);
  vm.runInContext('logout(false)',ctx);resolve({status:200,ok:true,json:async()=>({unread_count:99,notifications:[]})});await pending;
  assert.equal(vm.runInContext('state.notifications',ctx),null);assert.equal(store.has('fc_token'),false);
});
test('browser requests send cookies and CSRF headers without persistent bearer credentials',async()=>{
  let options;
  const {ctx,store}=browser(async(url,opts)=>{options=opts;return {status:200,ok:true,json:async()=>({})};});
  await vm.runInContext("api('/api/auth/me')",ctx);
  assert.equal(store.has('fc_token'),false);assert.equal(options.credentials,'include');assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers['X-FC-CSRF'],'1');assert.equal(options.headers['X-FC-Client'],'browser');
});
