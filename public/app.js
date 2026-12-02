"use strict";

const app = document.getElementById("app");
try{localStorage.removeItem("fc_token");}catch{} // Remove credentials left by older releases.
const state = { token: "cookie-session", user: null, tickets: [], summary:null, pagination:{page:1,page_size:25,total:0,total_pages:1}, page:1, pageSize:25, ticketsRequest:0, filter: "", query: "", view:"services", catalogs:null, analyticsQuery:{period:"month"}, analyticsData:null, analyticsRequest:0, notifications:null, notificationsLoading:false, notificationsRequest:0, notificationsFilter:false, notificationsError:'', notificationsTimer:null, notificationsQueued:false };
const CHECKLIST = [
  "Se verificó el alcance solicitado",
  "Se realizaron las actividades técnicas",
  "Se validó el funcionamiento del servicio",
  "Se documentaron incidencias o se indicó que no hubo",
  "Se registraron las evidencias correspondientes",
  "Se informó el resultado al responsable correspondiente"
];
const STATUS = { available:"Disponible", assigned:"Asignado", in_progress:"En progreso", on_hold:"En espera", completed:"Completado", cancelled:"Cancelado" };
const LOGISTICS = { pending:"Pendiente de coordinación", in_coordination:"En coordinación", ready:"Coordinación completada" };
const ROLE = { admin:"Administrador", director:"Directivo" };
const canManage = () => ["admin","director"].includes(state.user?.role);
const hasPermission = key => state.user?.permissions?.includes(key)===true;
const PRIORITY = { low:"Baja", normal:"Normal", high:"Alta", urgent:"Urgente" };
const SATISFACTION = { satisfied:"Satisfecho", neutral:"Neutral", unsatisfied:"Insatisfecho" };
const TICKET_EVENTS = {ticket_updated:'Ticket editado / reprogramado / reasignado',ticket_created:'Ticket creado',ticket_released:'Coordinación completada',status_changed:'Estado actualizado',checklist_updated:'Lista de verificación actualizada',note_added:'Nota agregada',evidence_added:'Evidencia agregada',evidence_uploaded:'Archivo de evidencia cargado',satisfaction_updated:'Evaluación de satisfacción actualizada'};
const ticketEventLabel = type => Object.hasOwn(TICKET_EVENTS,type)?TICKET_EVENTS[type]:'Movimiento registrado';
const coverageText = x => Array.isArray(x)&&x.length ? x.join(" · ") : "Cobertura por definir";
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const SERVICE_TIMEZONE='America/Mexico_City';
const fmtDate = (v) => v ? new Date(v).toLocaleString("es-MX", { dateStyle:"medium", timeStyle:"short",timeZone:SERVICE_TIMEZONE })+' (CDMX)' : "Sin programar";
function mexicoInput(value){
  if(!value)return '';
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:SERVICE_TIMEZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)).map(p=>[p.type,p.value]));
  return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;
}
function mexicoInstant(value){
  if(!value)return null;
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw new Error('Indica una fecha y hora válida en Ciudad de México.');
  const wall=Date.parse(value+'Z');let instant=wall;
  for(let i=0;i<4;i++)instant+=wall-Date.parse(mexicoInput(instant)+'Z');
  if(!Number.isFinite(instant)||mexicoInput(instant)!==value)throw new Error('La fecha y hora no existe en Ciudad de México.');
  return new Date(instant).toISOString();
}
const formBaselines=new WeakMap();
function formSnapshot(form){return JSON.stringify(Array.from(form.elements).filter(x=>x.name).map(x=>[x.name,x.type==='file'?Array.from(x.files).map(f=>[f.name,f.size,f.lastModified]):['checkbox','radio'].includes(x.type)?x.checked:x.value]));}
function rememberForms(modal){modal.querySelectorAll('form').forEach(f=>formBaselines.set(f,formSnapshot(f)));}
function dirtyForms(except){const m=document.getElementById('modal-backdrop');return m?Array.from(m.querySelectorAll('form')).filter(f=>f!==except&&formBaselines.has(f)&&formBaselines.get(f)!==formSnapshot(f)):[];}
let activeAppDialog=null,appDialogQueue=Promise.resolve(),dialogGeneration=0;
function appDialog({kind='confirm',title='FieldConnect Group',message='',confirmText='Aceptar',cancelText='Cancelar',fieldLabel='Motivo',maxLength=2000,danger=false}={}){
  const generation=dialogGeneration;
  const pending=appDialogQueue.then(()=>{
    if(generation!==dialogGeneration)return kind==='prompt'?null:false;
    return new Promise(resolve=>{
      const previousFocus=document.activeElement,dialog=document.createElement('dialog');
      dialog.id='fc-dialog';dialog.className='fc-dialog';
      dialog.setAttribute('role',kind==='prompt'?'dialog':'alertdialog');dialog.setAttribute('aria-modal','true');
      dialog.setAttribute('aria-labelledby','fc-dialog-title');dialog.setAttribute('aria-describedby','fc-dialog-message');
      dialog.innerHTML='<form id="fc-dialog-form" class="fc-dialog-content"><div class="fc-dialog-symbol'+(danger?' is-danger':'')+'" aria-hidden="true">'+(kind==='prompt'?'✎':kind==='alert'?'i':'!')+'</div><p class="eyebrow">FieldConnect Group</p><h2 id="fc-dialog-title">'+esc(title)+'</h2><p id="fc-dialog-message">'+esc(message)+'</p>'+(kind==='prompt'?'<label>'+esc(fieldLabel)+'<textarea name="dialog_value" required maxlength="'+Number(maxLength)+'" rows="4" placeholder="Escribe el motivo para continuar"></textarea></label>':'')+'<div class="fc-dialog-actions">'+(kind!=='alert'?'<button type="button" class="secondary" data-dialog-cancel>'+esc(cancelText)+'</button>':'')+'<button type="submit" class="primary'+(danger?' fc-dialog-danger':'')+'">'+esc(confirmText)+'</button></div></form>';
      let settled=false;
      const finish=value=>{
        if(settled)return;settled=true;
        dialog.close();dialog.remove();activeAppDialog=null;
        if(previousFocus?.isConnected)previousFocus.focus();
        resolve(value);
      };
      const cancel=()=>finish(kind==='prompt'?null:false);
      activeAppDialog={element:dialog,cancel};
      dialog.addEventListener('cancel',e=>{e.preventDefault();cancel();});
      dialog.addEventListener('keydown',e=>{
        if(e.key!=='Tab')return;
        const fields=Array.from(dialog.querySelectorAll('button,textarea,input,select,a[href]')).filter(x=>!x.disabled&&x.getClientRects().length);
        const first=fields[0],last=fields[fields.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
      });
      dialog.addEventListener('click',e=>{if(e.target.closest('[data-dialog-cancel]'))cancel();});
      dialog.addEventListener('submit',e=>{
        e.preventDefault();e.stopPropagation();
        if(kind==='prompt'){
          const input=dialog.querySelector('textarea'),value=input.value.trim();
          if(!value){input.setCustomValidity('Escribe el motivo para continuar.');input.reportValidity();return;}
          finish(value);
        }else finish(true);
      });
      dialog.addEventListener('input',()=>dialog.querySelector('textarea')?.setCustomValidity(''));
      document.body.appendChild(dialog);dialog.showModal();
      dialog.querySelector(kind==='prompt'?'textarea':kind==='alert'?'[type="submit"]':'[data-dialog-cancel]')?.focus();
    });
  });
  appDialogQueue=pending.catch(()=>false);return pending;
}
async function allowDiscard(except){return !dirtyForms(except).length||await appDialog({title:'¿Descartar los cambios?',message:'Hay cambios sin guardar. Si continúas, se perderá lo que has escrito.',confirmText:'Descartar cambios',cancelText:'Seguir editando',danger:true});}
async function closeModal(){const m=document.getElementById('modal-backdrop');if(!m)return;if(m.querySelector('[aria-busy="true"]'))return toast('Espera a que termine el guardado.',true);if(await allowDiscard()){if(!m.isConnected)return;m.remove();modalReturnFocus?.focus();}}
let modalReturnFocus=null;
if(window.addEventListener)window.addEventListener('beforeunload',e=>{if(dirtyForms().length){e.preventDefault();e.returnValue='';}});
// Guard actions before any delegated handler can replace the current dialog.
const replayedClicks=new WeakSet(),replayedSubmits=new WeakSet();
document.addEventListener('click',e=>{
  if(activeAppDialog){if(!activeAppDialog.element.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();}return;}
  const button=e.target.closest('button');if(!button||!document.getElementById('modal-backdrop'))return;
  if(replayedClicks.delete(button))return;
  const act=button.dataset.act;
  if(act==='close-modal')return;
  if((act||['logout','new-ticket','refresh'].includes(button.id))&&!['clear-evidence-file','preview-evidence','notifications-read-all','notification-read','notifications-more','notifications-refresh'].includes(act)){
    if(document.getElementById('modal-backdrop').querySelector('[aria-busy="true"]')){e.preventDefault();e.stopImmediatePropagation();return;}
    if(dirtyForms().length){
      e.preventDefault();e.stopImmediatePropagation();
      void allowDiscard().then(ok=>{if(ok&&button.isConnected){replayedClicks.add(button);button.click();}});
    }
  }
},true);
document.addEventListener('submit',e=>{
  const form=e.target;if(!form.closest('#modal-backdrop')||replayedSubmits.delete(form)||!dirtyForms(form).length)return;
  e.preventDefault();e.stopImmediatePropagation();const submitter=e.submitter;
  void allowDiscard(form).then(ok=>{if(ok&&form.isConnected){replayedSubmits.add(form);form.requestSubmit(submitter?.isConnected?submitter:undefined);}});
},true);
document.addEventListener('keydown',e=>{
  if(activeAppDialog)return;
  const m=document.getElementById('modal-backdrop');if(!m)return;
  if(e.key==='Escape'){e.preventDefault();closeModal();}
  if(e.key==='Tab'){
    const items=Array.from(m.querySelectorAll('button,input,select,textarea,a[href]')).filter(x=>!x.disabled&&x.getClientRects().length);
    const first=items[0],last=items[items.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }
});
const money = (v) => new Intl.NumberFormat("es-MX", { style:"currency", currency:"MXN" }).format(Number(v || 0));
function loadingMarkup(message,skeleton=false){
  return '<div class="loading-state" role="status" aria-live="polite"><span class="loading-ring" aria-hidden="true"></span><strong>'+esc(message)+'</strong><span>Un momento, por favor.</span></div>'+(skeleton?'<div class="loading-skeletons" aria-hidden="true">'+Array.from({length:3},()=>'<div class="skeleton-card"><i></i><i></i><i></i></div>').join('')+'</div>':'');
}
function errorPanel(err,{retry='retry-boot',id='',session=false}={}){
  const missing=err.status===404,forbidden=err.status===403;
  const title=missing?'No encontramos lo que buscas':forbidden?'No tienes acceso a esta sección':'No pudimos cargar la información';
  const message=missing?'El enlace no existe o el registro ya no está disponible.':forbidden?'Tu cuenta no tiene permiso para consultar este contenido.':(err.message||'El servicio no está disponible en este momento.');
  return '<section class="feedback-panel" role="alert"><div class="feedback-code" aria-hidden="true">'+(missing?'404':forbidden?'403':'!')+'</div><div class="eyebrow">FieldConnect Group</div><h1>'+title+'</h1><p>'+esc(message)+'</p>'+(session?'<p>Tu sesión se conserva. Puedes volver a intentar.</p>':'')+'<div class="feedback-actions">'+(!missing&&!forbidden?'<button class="primary" data-act="'+esc(retry)+'" data-id="'+esc(id)+'">Reintentar</button>':'')+'<button class="'+(missing||forbidden?'primary':'secondary')+'" data-act="return-panel">Volver al panel</button></div></section>';
}
let activeRequests=0,detailRequest=0,lastTicketOptions={};
function networkActivity(delta){
  activeRequests=Math.max(0,activeRequests+delta);
  if(typeof document.createElement!=='function')return;
  let indicator=document.getElementById('network-activity');
  if(!indicator){indicator=document.createElement('div');indicator.id='network-activity';indicator.className='network-activity';indicator.setAttribute('role','status');indicator.setAttribute('aria-live','polite');indicator.innerHTML='<span class="loading-ring" aria-hidden="true"></span>Procesando solicitud…';document.body.appendChild(indicator);}
  indicator.hidden=activeRequests===0;
}
function busyButton(button){
  if(!button)return ()=>{};
  const form=button.form,wasInert=form?.inert;if(form)form.inert=true;
  const disabled=button.disabled;button.disabled=true;button.classList.add('is-loading');button.setAttribute('aria-busy','true');
  return ()=>{button.classList.remove('is-loading');button.removeAttribute('aria-busy');button.disabled=disabled;if(form)form.inert=wasInert;};
}

function toast(message, bad) {
  const el = document.createElement("div");
  el.className = "toast" + (bad ? " bad" : "");
  el.textContent = message;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 3500);
}
async function api(url, options) {
  const background=options?.background===true;
  if(!background)networkActivity(1);
  try{
  options = options || {};
  const {background:unused,...requestOptions}=options;options=requestOptions;
  const headers = Object.assign({ "Content-Type":"application/json", "X-FC-Client":"browser", "X-FC-CSRF":"1" }, options.headers || {});
  const token=state.token;
  let response;
  try{response=await fetch((window.FIELDCONNECT_CONFIG?.apiBase || "") + url, Object.assign({signal:AbortSignal.timeout(45000)}, options, { headers:headers, credentials:"include" }));}
  catch{throw Object.assign(new Error('No se pudo conectar. Revisa tu conexión e intenta nuevamente.'),{status:0});}
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && url !== "/api/auth/login") {
    if(state.token===token)logout(false);
    throw Object.assign(new Error(data.error || "La sesión expiró."),{status:401});
  }
  if (!response.ok) throw Object.assign(new Error(data.error || "No se pudo completar la operación."),{status:response.status});
  if(options.method==='POST'&&/^\/api\/tickets(?:\/\d+\/status)?$/.test(url)&&typeof window.setTimeout==='function')window.setTimeout(()=>refreshNotifications({silent:true}),0);
  return data;
  }finally{if(!background)networkActivity(-1);}
}
function loginView(error) {
 app.innerHTML=`<main class="login-page"><section class="login-story"><div class="login-brand"><img class="official-logo" src="./assets/fieldconnect-logo-clean.png" alt="FieldConnect Group"><span>FieldConnect<br><small>GROUP</small></span></div><div class="story-copy"><div class="eyebrow">Operaciones de ingeniería de campo</div><h1>Tu operación.<br><span>En conexión.</span></h1><p>Personas, servicios y resultados en un solo centro de control.</p><div class="story-flow"><span>Coordina</span><span>Supervisa</span><span>Resuelve</span></div></div><p class="story-footer">Conectando tecnología en todas partes.</p></section><section class="login-side"><form id="login-form" class="panel login-panel"><div class="eyebrow">Bienvenido a FieldConnect</div><h2>Centro de operaciones</h2><p class="login-description">Inicia sesión con tu cuenta de Administrador o Directivo.</p><label>Correo electrónico<input type="email" name="email" autocomplete="username" required placeholder="usuario@empresa.com"></label><label>Contraseña<input type="password" name="password" autocomplete="current-password" required></label><button class="primary" type="submit">Entrar a la plataforma <span aria-hidden="true">→</span></button><p id="login-error" class="error" role="alert">${esc(error||'')}</p><p class="login-note">Acceso autorizado · FieldConnect Group</p><nav class="login-legal" aria-label="Información legal" aria-describedby="login-legal-help"><a href="./aviso-de-privacidad.html" target="_blank" rel="noopener noreferrer">Aviso de privacidad</a><a href="./politica-de-cookies.html" target="_blank" rel="noopener noreferrer">Política de cookies</a><a href="./terminos-de-uso.html" target="_blank" rel="noopener noreferrer">Términos de uso</a></nav><p class="login-legal-help" id="login-legal-help">Los documentos se abren en otra pestaña.</p></form></section></main>`;
}
function logout(showMessage) {
  dialogGeneration++;activeAppDialog?.cancel();
  stopNotifications();
  document.getElementById('modal-backdrop')?.remove();
  state.view="services";state.analyticsData=null;state.analyticsRequest++;
  state.token = "";
  state.user = null;
  if(state.notificationsTimer)window.clearTimeout(state.notificationsTimer);
  state.notificationsTimer=null;state.notifications=null;state.notificationsRequest++;state.notificationsLoading=false;state.notificationsError='';state.notificationsFilter=false;state.notificationsQueued=false;
  state.ticketsRequest++;state.tickets=[];state.summary=null;state.page=1;state.pageSize=25;state.filter='';state.query='';state.pagination={page:1,page_size:25,total:0,total_pages:1};
  try{localStorage.removeItem("fc_token");}catch{}
  loginView();
  if (showMessage) toast("Sesión cerrada.");
}
async function endSession(button){
 const done=busyButton(button);
 try{await api('/api/auth/logout',{method:'POST',body:'{}'});logout(true);authChannel?.postMessage('logout');}
 catch(err){if(err.status!==401)toast('No se pudo cerrar la sesión en el servidor. Revisa tu conexión y vuelve a intentar.',true);}
 finally{done();}
}
const authChannel=typeof window.BroadcastChannel==='function'?new window.BroadcastChannel('fieldconnect-auth'):null;
if(authChannel)authChannel.onmessage=event=>{if(event.data==='logout')logout(false);};
async function loadTickets({page=state.page,pageSize=state.pageSize}={}) {
  const request=++state.ticketsRequest,token=state.token;
  const params = new URLSearchParams();
  params.set('page',page);params.set('page_size',pageSize);
  if (state.filter) params.set("status", state.filter);
  if (state.query) params.set("q", state.query);
  const data = await api("/api/tickets?" + params.toString());
  if(request!==state.ticketsRequest||token!==state.token)return false;
  state.tickets = data.tickets;
  state.summary=data.summary;state.pagination=data.pagination;
  state.page=data.pagination.page;state.pageSize=data.pagination.page_size;
  return true;
}
async function boot() {
  if (!state.token) return loginView();
  app.innerHTML='<main class="login-shell">'+loadingMarkup('Conectando con tu operación',true)+'</main>';
  try {
    const me = await api("/api/auth/me");
    state.user = me.user;
    if(await loadTickets()){renderDashboard();startNotifications();}
  } catch (err) {
    if(err.status===401||!state.token)return;
    app.innerHTML='<main class="login-shell">'+errorPanel(err,{session:true})+'</main>';
  }
}
function pill(value, isLogistics) {
  const label = isLogistics ? (LOGISTICS[value] || value) : (STATUS[value] || PRIORITY[value] || value);
  const color = ["completed","ready"].includes(value) ? "green" :
    ["assigned","in_progress"].includes(value) ? "blue" :
    ["in_coordination","on_hold"].includes(value) ? "amber" :
    ["cancelled","urgent"].includes(value) ? "red" : "";
  return '<span class="pill ' + color + '">' + esc(label) + '</span>';
}
function card(t) {
  let actions = '<button class="secondary" data-act="detail" data-id="' + esc(t.id) + '">Ver detalle</button>';
  if (canManage() && !["completed","cancelled"].includes(t.status) && t.logistics_status === "in_coordination")
    actions += '<button class="primary" data-act="release" data-id="'+esc(t.id)+'">Completar coordinación</button>';
  return '<article class="ticket-card"><div><div class="folio">' + esc(t.folio) + ' · ' + esc(PRIORITY[t.priority] || t.priority) + '</div>' +
    '<h3>' + esc(t.client) + ' — ' + esc(t.service_type) + '</h3><p><strong>' + esc(t.project) + '</strong> · SITE ID: ' + esc(t.site_id) + '</p>' +
    '<p>Folio de entrada: '+esc(t.access_folio||'No indicado')+'</p><p>' + esc(t.site_name) + ' · ' + esc(t.region) + '</p><p>Programado: ' + esc(fmtDate(t.scheduled_at)) + '</p><p>' +
    pill(t.status, false) + ' ' + pill(t.logistics_status, true) + '</p><p>Apoyo: ' + esc(t.logistics_owner_name || "Sin asignar") +
    ' · IDC: ' + esc(t.idc_owner_name || "Sin asignar") + '</p><p class="coverage-note">Cobertura IDC: '+esc(coverageText(t.idc_coverage_states))+'</p>'+(t.status==='completed'?'<p class="satisfaction-tag">Satisfacción: '+esc(SATISFACTION[t.satisfaction]||'Sin evaluar')+'</p>':'')+'</div><div class="ticket-actions">' + actions + '</div></article>';
}
function renderDashboard() {
  const u = state.user;
  const list = state.tickets;
  const counts = state.summary || {total:0,open:0,ready:0,active:0,done:0};
  const title = u.role === "admin" ? "Panel administrativo" : "Centro de control ejecutivo";
  app.innerHTML = '<div class="app-shell"><header class="topbar"><div class="brand"><img class="official-logo nav-logo" src="./assets/fieldconnect-logo-clean.png" alt="Logo oficial">FieldConnect <span>Group</span></div>' +
    '<div class="user-box"><div class="avatar">' + esc((u.name || "U").slice(0,1).toUpperCase()) + '</div><div><div class="user-name">' + esc(u.name) +
    '</div><div class="role-tag">' + esc(ROLE[u.role]) + '</div></div>'+notificationButton()+'<button class="quiet" data-act="password">Contraseña</button><button class="quiet" id="logout">Salir</button></div></header><main class="layout">' +
    '<nav class="workspace-tabs" aria-label="Secciones"><button data-act="services" aria-pressed="'+(state.view==='services')+'">Tickets y operación</button><button data-act="analytics" aria-pressed="'+(state.view==='analytics')+'">Analítica y reportes</button></nav><div id="workspace-main">'+
    '<div class="heading-row"><div><div class="eyebrow">Centro de operaciones</div><h1>' + title + '</h1><p>' +
    (u.role === "admin" ? "Supervisa tickets, responsables y avance de los servicios." :
      "Supervisa responsables, avance y resultados de los servicios.") + '</p></div>' +
    (canManage() ? '<div class="toolbar"><button class="secondary" data-act="catalogs">Directorio y cobertura</button><button class="primary" id="new-ticket">＋ Crear ticket</button></div>' : '') + '</div>' +
    '<section class="stats"><div class="stat"><div class="stat-label">Servicios activos</div><div class="stat-value">' + counts.open +
    '</div><div class="stat-note">Pendientes o en ejecución</div></div><div class="stat"><div class="stat-label">Listos para iniciar</div><div class="stat-value">' + counts.ready +
    '</div><div class="stat-note">Coordinación completada</div></div><div class="stat"><div class="stat-label">En ejecución / espera</div><div class="stat-value">' + counts.active +
    '</div><div class="stat-note">Requieren seguimiento</div></div><div class="stat"><div class="stat-label">Completados</div><div class="stat-value">' + counts.done +
    '</div><div class="stat-note">Total de la operación</div></div></section><p class="muted dashboard-totals">Totales de toda la operación: '+counts.total+' tickets registrados. Los filtros se aplican a la lista.</p><section><h2 class="section-title">Servicios y tickets</h2>' +
    '<div class="toolbar"><input id="search" type="search" placeholder="Buscar folio, cliente, proyecto o SITE ID…" value="' + esc(state.query) + '">' +
    '<select id="status-filter"><option value="">Todos los estados</option>' + Object.keys(STATUS).map((k) =>
      '<option value="' + k + '"' + (state.filter === k ? ' selected' : '') + '>' + STATUS[k] + '</option>').join("") +
    '</select><button class="secondary" id="refresh">Actualizar</button></div><div class="ticket-list">' +
    (list.length ? list.map(card).join("") : '<div class="empty"><strong>No hay tickets para mostrar</strong><p>Cambia los filtros o actualiza la lista.</p></div>') +
    '</div>'+ticketPagination()+'</section></div></main><footer class="site-footer">FieldConnect Group · Conectando tecnología en todas partes</footer></div>';
  if(u.role==='director')document.querySelector('.workspace-tabs').insertAdjacentHTML('beforeend','<button data-act="personnel" aria-pressed="'+(state.view==='personnel')+'">Empleados y accesos</button>');
  if(state.view==='personnel')showPersonnel();
  if(state.view==='analytics')showAnalytics();
}
function ticketPagination(){
  const p=state.pagination,first=p.total?(p.page-1)*p.page_size+1:0,last=p.total?first+state.tickets.length-1:0;
  const button=(page,label,disabled)=>'<button class="secondary" data-act="ticket-page" data-page="'+page+'"'+(disabled?' disabled':'')+'>'+label+'</button>';
  return '<nav class="ticket-pagination" aria-label="Paginación de tickets"><p role="status" aria-live="polite">Mostrando '+first+'–'+last+' de '+p.total+' tickets · Página '+p.page+' de '+p.total_pages+'</p><div class="pagination-actions">'+button(1,'Primera',p.page===1)+button(p.page-1,'Anterior',p.page===1)+button(p.page+1,'Siguiente',p.page===p.total_pages)+button(p.total_pages,'Última',p.page===p.total_pages)+'</div><label>Tickets por página<select id="ticket-page-size">'+[10,25,50,100].map(n=>'<option value="'+n+'"'+(n===state.pageSize?' selected':'')+'>'+n+'</option>').join('')+'</select></label></nav>';
}
async function refresh(options={}) {
  lastTicketOptions=options;
  const request=state.ticketsRequest+1,list=document.querySelector('.ticket-list');
  if(list){list.setAttribute('aria-busy','true');list.innerHTML=loadingMarkup('Actualizando tickets',true);}
  try { if(await loadTickets(options))renderDashboard(); }
  catch (err) {if(err.status===401||request!==state.ticketsRequest)return;if(list?.isConnected)list.innerHTML=errorPanel(err,{retry:'retry-tickets'})+state.tickets.map(card).join('');else toast(err.message,true);}
  finally{if(request===state.ticketsRequest&&list?.isConnected)list.removeAttribute('aria-busy');}
}
function showModal(title, html) {
  const old = document.getElementById("modal-backdrop");
  if(!old)modalReturnFocus=document.activeElement;
  if (old) old.remove();
  const el = document.createElement("div");
  el.id = "modal-backdrop";
  el.className = "modal-backdrop";
  el.innerHTML = '<section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h2 id="modal-title">' + esc(title) +
    '</h2><button class="quiet" data-act="close-modal" aria-label="Cerrar">✕</button></div>' + html + '</section>';
  document.body.appendChild(el);
  rememberForms(el);
  el.addEventListener("click", (e) => { if (e.target === el) closeModal(); });
  el.querySelector('input:not([readonly]),select,textarea,button')?.focus();
  return el;
}
async function createTicketModal(ticket=null) {
  let catalogs;
  try { catalogs=await api("/api/catalogs");state.catalogs=catalogs; } catch(err) { return toast(err.message,true); }
  const select=(name,label,rows)=>'<label>'+label+' *<select name="'+name+'" required><option value="">Selecciona del catálogo</option>'+rows.filter(x=>x.active||String(x.id)===String(ticket?.[name])).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name+(!x.active?' (baja; asignación actual)':'')+(x.kind==='idc'?' — '+coverageText(x.coverage_states):''))+'</option>').join('')+'</select></label>';

  const modal=showModal(ticket?'Editar / reprogramar / reasignar ticket':"Crear servicio / ticket", '<form id="ticket-form"><div class="form-grid">' +
    '<label>Empresa *<input name="client" required maxlength="200" placeholder="Escribe el nombre de la empresa" autocomplete="organization"></label><label>ID de acceso / folio de entrada *<input name="access_folio" required></label><label>Proyecto *<input name="project" required></label>' +
    '<label>SITE ID<input value="Se genera al guardar" readonly><small>Consecutivo automático por empresa</small></label>'+select("logistics_owner","Ing. de base de proyecto / apoyo",catalogs.employees.filter(x=>x.kind==="logistics"))+select("idc_owner","IDC asignado y cobertura",catalogs.employees.filter(x=>x.kind==="idc"))+'<p class="span-2 coverage-hint" id="ticket-coverage">Selecciona un IDC para consultar sus estados de cobertura.</p><label>Estado del servicio *<select name="service_state" required><option value="">Selecciona un estado de México</option>'+catalogs.states.map(x=>'<option>'+esc(x.name)+'</option>').join('')+'</select></label><label>Tipo de servicio *<input name="service_type" required></label>' +
    '<label>Nombre del sitio *<input name="site_name" required></label><label>Ciudad o región *<input name="region" required></label>' +
    '<label class="span-2">Domicilio operativo *<input name="address" required></label><label>Contacto<input name="contact_name"></label>' +
    '<label>Teléfono<input name="contact_phone"></label><label>Fecha y hora programada (CDMX)<input type="datetime-local" name="scheduled_at"><small>Hora del Centro de México · America/Mexico_City. Deja vacío para quitar la programación.</small></label>' +
    '<label>Prioridad<select name="priority"><option value="normal">Normal</option><option value="low">Baja</option><option value="high">Alta</option><option value="urgent">Urgente</option></select></label>' +
    '<label class="span-2">Instrucciones de acceso<textarea name="access_instructions"></textarea></label>' +
    '<label class="span-2">Alcance del servicio *<textarea name="scope" required></textarea></label>' +
    '<label>Actividades solicitadas<textarea name="activities"></textarea></label><label>Herramientas necesarias<textarea name="tools"></textarea></label>' +
    '<label>Materiales requeridos<textarea name="materials"></textarea></label><label>Condiciones previas<textarea name="prerequisites"></textarea></label>' +
    '<label class="span-2">Observaciones técnicas<textarea name="technical_notes"></textarea></label><div class="span-2 divider"></div>' +
    '<label>Importe acordado (MXN)<input type="number" min="0" step="0.01" name="agreed_amount" value="0"></label>' +
    '<label>Viáticos (MXN)<input type="number" min="0" step="0.01" name="travel_expenses" value="0"></label>' +
    '<label>Otros gastos (MXN)<input type="number" min="0" step="0.01" name="other_expenses" value="0"></label>' +
    '<label>Estado de pago<select name="payment_status"><option value="pending">Pendiente</option><option value="partial">Parcial</option><option value="paid">Pagado</option><option value="not_applicable">No aplica</option></select></label>' +
    '<label class="span-2">Observaciones económicas<textarea name="financial_notes"></textarea></label></div><p class="error" id="form-error"></p>' +
    '<div class="form-actions"><button type="button" class="quiet" data-act="close-modal">Cancelar</button><button class="primary" type="submit">Crear ticket</button></div></form>');
  const form=modal.querySelector('form');
  if(ticket){
    form.id='ticket-edit-form';modal.dataset.ticketId=ticket.id;form.dataset.editVersion=ticket.edit_version;
    for(const input of form.elements)if(input.name&&Object.hasOwn(ticket,input.name))input.value=input.name==='scheduled_at'?mexicoInput(ticket.scheduled_at):(ticket[input.name]??'');
    form.elements.client.readOnly=true;
    if(!ticket.service_state)form.elements.service_state.required=false;
    form.querySelector('input[readonly]:not([name])').value=ticket.site_id;
    form.querySelector('[type="submit"]').textContent='Guardar cambios';
    form.querySelector('.form-actions').insertAdjacentHTML('beforebegin','<label>Motivo del cambio *<textarea name="reason" required maxlength="2000" placeholder="Explica la corrección, reprogramación o reasignación"></textarea></label><p class="tiny">Empresa, folio y SITE ID se conservan. Los cambios quedan en el historial con autor, fecha y valores anteriores/nuevos.</p>');
  }
  const selectedIDC=catalogs.employees.find(x=>String(x.id)===form.elements.idc_owner.value);
  modal.querySelector('#ticket-coverage').textContent=selectedIDC?'Estados de cobertura: '+coverageText(selectedIDC.coverage_states):'Selecciona un IDC para consultar sus estados de cobertura.';
  form.ticketInitial=formObject(form);
  rememberForms(modal);
}
async function openDetail(id) {
  const request=++detailRequest,modal=showModal('Detalle del ticket',loadingMarkup('Cargando ticket'));
  try {
    const d = await api("/api/tickets/" + encodeURIComponent(id));
    if(request!==detailRequest||!modal.isConnected)return;
    renderDetail(d);
  } catch (err) {if(err.status!==401&&request===detailRequest&&modal.isConnected)showModal(err.status===404?'Ticket no encontrado':'No se pudo abrir el ticket',errorPanel(err,{retry:'retry-detail',id}));}
}
function renderDetail(d) {
  const t = d.ticket;
  const canIDC = canManage() && !["completed","cancelled"].includes(t.status);
  const canNote = canManage();
  const checks = Array.isArray(t.close_checklist) ? t.close_checklist : [false,false,false,false,false,false];
  let html = '<div class="heading-row"><div><h2>' + esc(t.client) + ' — ' + esc(t.service_type) + '</h2><p>' + esc(t.project) + ' · SITE ID ' + esc(t.site_id) + '</p></div><div>' +
    pill(t.status, false) + ' ' + pill(t.logistics_status, true) + '</div></div><div class="detail-grid">' +
    detailItem("Sitio / región", t.site_name + " · " + t.region) + detailItem("Domicilio", t.address) +
    detailItem("Estado del servicio",t.service_state||"Sin estado registrado")+detailItem("Estados de cobertura del IDC",coverageText(t.idc_coverage_states))+
    detailItem("Programación", fmtDate(t.scheduled_at)) + detailItem("Prioridad", PRIORITY[t.priority] || t.priority) +
    detailItem("ID de acceso / folio de entrada",t.access_folio || "No indicado")+detailItem("Ing. de base de proyecto / apoyo", t.logistics_owner_name || "Sin asignar") + detailItem("IDC asignado", t.idc_owner_name || "Sin asignar") +
    detailItem("Contacto", (t.contact_name || "No indicado") + " · " + (t.contact_phone || "")) +
    detailItem("Progreso", Number(t.progress || 0) + "%") + '</div><div class="detail-section"><h3 class="section-title">Alcance y preparación</h3><div class="detail-grid">' +
    detailItem("Alcance", t.scope) + detailItem("Actividades", t.activities || "No indicadas") + detailItem("Herramientas", t.tools || "No indicadas") +
    detailItem("Materiales", t.materials || "No indicados") + detailItem("Condiciones previas", t.prerequisites || "No indicadas") +
    detailItem("Acceso / observaciones", (t.access_instructions || "") + " " + (t.technical_notes || "")) + '</div></div>';
  if (canManage()) html += '<div class="detail-section"><h3 class="section-title">Información económica · restringida</h3><div class="detail-grid">' +
    detailItem("Importe acordado", money(t.agreed_amount)) + detailItem("Viáticos", money(t.travel_expenses)) +
    detailItem("Otros gastos", money(t.other_expenses)) + detailItem("Estado de pago", t.payment_status) +
    detailItem("Observaciones económicas", t.financial_notes || "Sin observaciones") + '</div></div>';

  if(canIDC)html+='<div class="form-actions"><button class="secondary" data-act="edit-ticket" data-id="'+esc(t.id)+'">Editar / reprogramar / reasignar</button></div>';
  html += '<div class="detail-section"><h3 class="section-title">Checklist de cierre</h3><form id="checklist-form">';
  for (let i = 0; i < CHECKLIST.length; i++) {
    html += '<label class="check-row"><input type="checkbox" name="check-' + i + '"' + (checks[i] ? " checked" : "") + (canIDC ? "" : " disabled") + '>' + esc(CHECKLIST[i]) + '</label>';
  }
  if (canIDC) html += '<button class="secondary" type="submit">Guardar checklist</button>';
  html += '</form></div>';

  if (canIDC) {
    html += '<div class="detail-section"><h3 class="section-title">Acciones de ejecución</h3><div class="toolbar">';
    if (t.status === "assigned") html += '<button class="primary" data-act="start" data-id="' + t.id + '">Iniciar ejecución</button>';
    if (["assigned","in_progress"].includes(t.status)) html += '<button class="secondary" data-act="hold" data-id="' + t.id + '">Reportar bloqueo / espera</button>';
    if (t.status === "on_hold") html += '<button class="primary" data-act="resume" data-id="' + t.id + '">Reanudar ejecución</button>';
    html += '</div>'+evidenceUploadForm()+
      '<div class="divider"></div><form id="result-form"><label>Resultado del servicio<textarea name="result" required>' + esc(t.result || "") +
      '</textarea></label>'+satisfactionFields(t.satisfaction,t.satisfaction_notes,'satisfaction_notes')+'<button class="primary" type="submit">Finalizar servicio</button><p class="tiny">El cierre exige los seis puntos del checklist, resultado escrito y al menos una evidencia. Puedes registrar la satisfacción después.</p><p class="error" id="close-error"></p></form></div>';
  }
  if(t.status==='completed')html+='<section class="detail-section"><h3 class="section-title">Resultado y satisfacción del cliente</h3>'+detailItem("Resultado del servicio",t.result||"Sin resultado registrado")+'<form id="satisfaction-form">'+satisfactionFields(t.satisfaction,t.satisfaction_notes,'notes')+'<button class="secondary">Guardar evaluación</button><p class="error" id="satisfaction-error" role="alert"></p></form></section>';
  if (canNote) html += '<div class="detail-section"><h3 class="section-title">Agregar nota o incidencia</h3><form id="note-form" class="form-grid">' +
    '<label>Tipo<select name="note_type"><option value="note">Nota técnica</option><option value="incident">Incidencia</option><option value="blocker">Bloqueo</option></select></label>' +
    '<label class="span-2">Descripción<textarea name="body" maxlength="5000" required></textarea></label><div class="span-2"><button class="secondary" type="submit">Guardar registro</button></div></form></div>';
  html += '<div class="detail-section"><h3 class="section-title">Evidencias</h3><div class="timeline">' +
    (d.evidence.length ? d.evidence.map((x) => '<div class="timeline-item"><strong>' + esc(x.label) + '</strong><p>'+(x.storage_path?'<button class="secondary" data-act="preview-evidence" data-id="'+esc(t.id)+'" data-evidence-id="'+esc(x.id)+'">Vista previa</button> '+esc(x.original_name)+' · '+Math.ceil(x.file_size/1024)+' KB':'<a class="link" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">Abrir evidencia</a>')+'</p><div id="evidence-preview-'+esc(x.id)+'"></div><p>' + esc(x.added_by_name || "Usuario") + ' · ' + esc(fmtDate(x.created_at)) + '</p></div>').join("") : '<p class="muted">Todavía no hay evidencias.</p>') +
    '</div></div><div class="detail-section"><h3 class="section-title">Notas e incidencias</h3><div class="timeline">' +
    (d.notes.length ? d.notes.map((x) => '<div class="timeline-item"><strong>' + esc(x.author_name || "Usuario") + ' · ' + esc(x.note_type) + '</strong><p>' + esc(x.body) + '</p><p>' + esc(fmtDate(x.created_at)) + '</p></div>').join("") : '<p class="muted">Sin notas ni incidencias.</p>') +
    '</div></div><div class="detail-section"><h3 class="section-title">Historial de auditoría</h3><div class="timeline">' +
    (d.events.length ? d.events.map((x) => '<div class="timeline-item"><strong>' + esc(ticketEventLabel(x.event_type)) + '</strong><p>' + esc(x.actor_name || "Sistema") + ' · ' + esc(fmtDate(x.created_at)) + '</p>'+ticketChangeDetails(x)+'</div>').join("") : '<p class="muted">Sin movimientos registrados.</p>') +
    '</div></div>';
  const modal = showModal(t.folio, html);
  modal.dataset.ticketId = t.id;
}
function detailItem(label, value) {
  return '<div class="detail-item"><small>' + esc(label) + '</small><strong>' + esc(value == null ? "" : value) + '</strong></div>';
}
function ticketChangeDetails(event){
  if(event.event_type!=='ticket_updated')return '';
  const d=event.details||{},labels={scheduled_at:'Programación (CDMX)',logistics_owner:'Ingeniero de apoyo (ID)',idc_owner:'IDC (ID)',project:'Proyecto',priority:'Prioridad',service_state:'Estado del servicio',site_name:'Sitio',address:'Domicilio',scope:'Alcance',service_type:'Tipo de servicio',region:'Ciudad o región',contact_name:'Contacto',contact_phone:'Teléfono',access_folio:'Folio de entrada',activities:'Actividades',tools:'Herramientas',materials:'Materiales',prerequisites:'Condiciones previas',technical_notes:'Observaciones técnicas',access_instructions:'Instrucciones de acceso',financial_notes:'Observaciones económicas',agreed_amount:'Importe acordado',travel_expenses:'Viáticos',other_expenses:'Otros gastos',payment_status:'Estado de pago'};
  const value=(key,v)=>key==='scheduled_at'?fmtDate(v):key==='priority'?(PRIORITY[v]||v):v??'Sin dato';
  return '<p><strong>Motivo:</strong> '+esc(d.reason)+'</p>'+Object.keys(d.after||{}).map(key=>'<p>'+esc(labels[key]||key)+': '+esc(value(key,d.before?.[key]))+' → '+esc(value(key,d.after[key]))+'</p>').join('');
}
function evidenceUploadForm(){
  return '<form id="evidence-upload-form" class="evidence-upload-panel"><div class="evidence-upload-heading"><div><h3>Adjuntar evidencia</h3><p>Agrega una foto o un documento del servicio.</p></div><span class="pill green">Archivo privado</span></div><label>Nombre de la evidencia<input name="label" required maxlength="200" placeholder="Ej. Validación del equipo instalado"></label><label class="evidence-picker"><input class="evidence-file-input" type="file" name="file" aria-label="Seleccionar foto o PDF" aria-describedby="evidence-file-help" accept="image/jpeg,image/png,image/webp,application/pdf" required><span class="evidence-picker-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg></span><span><strong id="evidence-picker-title">Seleccionar foto o PDF</strong><small>Busca el archivo en tu dispositivo</small></span></label><p class="evidence-file-help" id="evidence-file-help">JPG, PNG, WebP o PDF · Hasta 5 MB · Almacenamiento privado</p><div class="evidence-file-card" id="evidence-selected-file" hidden><div><strong id="evidence-selected-name"></strong><span id="evidence-selected-info"></span></div><button type="button" class="quiet" data-act="clear-evidence-file">Quitar archivo</button></div><div id="upload-local-preview"></div><p class="error" id="upload-error" role="alert"></p><div class="evidence-upload-actions"><span id="upload-status" role="status" aria-live="polite"></span><button class="primary" type="submit" disabled>Subir evidencia</button></div></form>';
}
function stateCheckboxes(states,selected=[]) {
 return '<div class="state-checkboxes">'+states.map(x=>'<label><input type="checkbox" name="coverage_states" value="'+esc(x.name)+'"'+(selected.includes(x.name)?' checked':'')+'>'+esc(x.name)+'</label>').join('')+'</div>';
}
function satisfactionFields(value,notes,notesName) {
 return '<label>Satisfacción del cliente<select name="satisfaction"><option value="">Sin evaluar</option>'+Object.entries(SATISFACTION).map(([k,v])=>'<option value="'+k+'"'+(k===value?' selected':'')+'>'+v+'</option>').join('')+'</select></label><label>Observaciones de la evaluación<textarea name="'+notesName+'" maxlength="2000" placeholder="Registra la opinión recibida del cliente">'+esc(notes||'')+'</textarea></label>';
}
async function showCatalogs() {
 try {
  const d=await api('/api/catalogs');state.catalogs=d;
  showModal('Directorio y cobertura',
   '<p class="muted">Los ingenieros de apoyo e IDC se asignan a los tickets sin cuenta de acceso. La empresa se escribe directamente al crear el servicio.</p><div class="catalog-heading"><h3>Personal interno</h3><span class="pill">'+d.employees.length+' personas</span></div>'+d.employees.map(x=>'<div class="catalog-row"><div><strong>'+esc(x.name)+'</strong><p>'+ (x.kind==='logistics'?'Ingeniería de apoyo':'Ingeniería de campo · IDC')+' · '+esc(x.email||'Sin correo')+'</p>'+(x.kind==='idc'?'<p class="coverage-note">Cobertura: '+esc(coverageText(x.coverage_states))+'</p>':'')+'</div><div class="row-actions">'+(x.kind==='idc'?'<button class="secondary" data-act="edit-coverage" data-id="'+esc(x.id)+'">Editar cobertura</button>':'')+(hasPermission('personnel_state')?'<button class="quiet" data-act="toggle-employee" data-id="'+esc(x.id)+'" data-active="'+x.active+'">'+(x.active?'Desactivar':'Activar')+'</button>':'')+'</div></div>').join('')+
   '<section class="detail-section"><h3>Agregar persona</h3><form id="employee-form" class="form-grid"><label>Nombre<input name="name" required maxlength="200"></label><label>Tipo<select name="kind"><option value="logistics">Ingeniero de apoyo</option><option value="idc">IDC</option></select></label><label>Correo de contacto<input name="email" type="email"></label><label>Teléfono<input name="phone"></label><fieldset class="span-2 coverage-fieldset" id="employee-coverage" hidden><legend>Estados de cobertura del IDC</legend><p class="tiny">Selecciona al menos un estado. Puedes elegir varios.</p>'+stateCheckboxes(d.states)+'</fieldset><div class="span-2"><button class="primary">Agregar persona</button></div></form><p class="error" id="catalog-error" role="alert"></p></section>');
 }catch(err){toast(err.message,true);}
}
function editCoverage(id){
 const d=state.catalogs,e=d?.employees.find(e=>String(e.id)===String(id));if(!e)return;
 const dialog=showModal('Cobertura de '+e.name,'<form id="coverage-form"><p>Selecciona los estados de México que cubre este IDC.</p>'+stateCheckboxes(d.states,e.coverage_states)+'<p class="error" id="coverage-error" role="alert"></p><div class="form-actions"><button type="button" class="quiet" data-act="catalogs">Volver al directorio</button><button class="primary">Guardar cobertura</button></div></form>');dialog.dataset.employeeId=e.id;
}
async function sendAction(id, action, body) {
  const endpoints = { release:"/release" };
  try {
    const result = await api("/api/tickets/" + encodeURIComponent(id) + endpoints[action], { method:"POST", body:"{}" });
    toast(result.message);
    await refresh();
  } catch (err) { toast(err.message, true); }
}
async function changeStatus(id, status, extra) {
  try {
    const result = await api("/api/tickets/" + encodeURIComponent(id) + "/status", {
      method:"POST", body:JSON.stringify(Object.assign({ status:status }, extra || {}))
    });
    toast(result.message);
    const modal = document.getElementById("modal-backdrop");
    if (modal) modal.remove();
    await refresh();
  } catch (err) { toast(err.message, true); }
}
function formObject(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  return data;
}

document.addEventListener("submit", async (e) => {
  const form = e.target;
  if (!form || !form.id) return;
  e.preventDefault();
  const managed=['login-form','ticket-form','ticket-edit-form','coverage-form','satisfaction-form','password-form','employee-form','company-form','checklist-form','note-form','result-form'].includes(form.id);
  const done=managed?busyButton(form.querySelector('button[type="submit"],button:not([type])')):()=>{};
  try{
  if (form.id === "login-form") {
    const data = formObject(form);
    try {
      const response = await api("/api/auth/login", { method:"POST", body:JSON.stringify(data) });
      state.token = "cookie-session:"+window.crypto.randomUUID();
      state.user = response.user;
      await boot();
    } catch (err) {
      const error = document.getElementById("login-error");
      if (error) error.textContent = err.message;
    }
  } else if (form.id === "analytics-form") {
    const q=formObject(form);if(q.period!=='custom'){delete q.from;delete q.to;}if(!q.group)delete q.group;
    await loadAnalytics(q);
  } else if (form.id === "coverage-form") {
    const id=document.getElementById('modal-backdrop').dataset.employeeId;
    const coverage_states=new FormData(form).getAll('coverage_states');
    try{await api('/api/employees/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({coverage_states})});await loadTickets();renderDashboard();await showCatalogs();toast('Cobertura actualizada.');}
    catch(err){document.getElementById('coverage-error').textContent=err.message;}
  } else if (form.id === "satisfaction-form") {
    const id=document.getElementById('modal-backdrop').dataset.ticketId,body=formObject(form);body.satisfaction=body.satisfaction||null;
    try{const r=await api('/api/tickets/'+encodeURIComponent(id)+'/satisfaction',{method:'PUT',body:JSON.stringify(body)});await loadTickets();renderDashboard();await openDetail(id);toast(r.message);}
    catch(err){document.getElementById('satisfaction-error').textContent=err.message;}
  } else if (form.id === "password-form") {
    const data=formObject(form);
    if(data.new_password!==data.confirm_password) { document.getElementById("password-error").textContent="Las contraseñas no coinciden.";return; }
    try { const r=await api("/api/auth/password",{method:"POST",body:JSON.stringify(data)});document.getElementById("modal-backdrop")?.remove();logout(false);toast(r.message); }
    catch(err){document.getElementById("password-error").textContent=err.message;}
  } else if (["employee-form","company-form"].includes(form.id)) {
    const body=formObject(form);if(form.id==='employee-form')body.coverage_states=body.kind==='idc'?new FormData(form).getAll('coverage_states'):[];
    try { await api(form.id==="company-form"?"/api/companies":"/api/employees",{method:"POST",body:JSON.stringify(body)}); await showCatalogs(); toast("Catálogo actualizado."); }
    catch(err) { const error=document.getElementById("catalog-error"); if(error)error.textContent=err.message; }
  } else if (["ticket-form","ticket-edit-form"].includes(form.id)) {
    const data = formObject(form);
    if(form.id==='ticket-edit-form')for(const key of Object.keys(data))if(key!=='reason'&&data[key]===form.ticketInitial[key])delete data[key];
    ["agreed_amount","travel_expenses","other_expenses"].forEach((k) => { if(Object.hasOwn(data,k))data[k] = Number(data[k] || 0); });
    try {
      if(Object.hasOwn(data,'scheduled_at'))data.scheduled_at=mexicoInstant(data.scheduled_at);
      if(form.id==='ticket-edit-form'){
        delete data.client;data.edit_version=form.dataset.editVersion;
        const id=document.getElementById('modal-backdrop').dataset.ticketId;
        const result=await api('/api/tickets/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(data)});
        document.getElementById('modal-backdrop')?.remove();toast(result.message);await refresh();await refreshNotifications({silent:true});await openDetail(id);return;
      }
      const requestKey=form.dataset.requestKey||(form.dataset.requestKey=window.crypto.randomUUID());
      const result = await api("/api/tickets", { method:"POST", headers:{'Idempotency-Key':requestKey}, body:JSON.stringify(data) });
      document.getElementById("modal-backdrop").remove();
      toast("Ticket creado: " + result.ticket.folio);
      await refresh();
    } catch (err) {
      const error = document.getElementById("form-error");
      if (error) error.textContent = err.message;
    }
  } else if (form.id === "checklist-form") {
    const modal = document.getElementById("modal-backdrop");
    const id = modal && modal.dataset.ticketId;
    const checklist = CHECKLIST.map((_, i) => !!form.querySelector('[name="check-' + i + '"]').checked);
    try {
      const result = await api("/api/tickets/" + encodeURIComponent(id) + "/checklist", { method:"PUT", body:JSON.stringify({ checklist:checklist }) });
      toast(result.message);
      await openDetail(id);
    } catch (err) { toast(err.message, true); }
  } else if (form.id === "note-form") {
    const modal = document.getElementById("modal-backdrop");
    const id = modal && modal.dataset.ticketId;
    try {
      const result = await api("/api/tickets/" + encodeURIComponent(id) + "/notes", { method:"POST", body:JSON.stringify(formObject(form)) });
      toast(result.message);
      await openDetail(id);
    } catch (err) { toast(err.message, true); }
  } else if (form.id === "result-form") {
    const modal = document.getElementById("modal-backdrop");
    const id = modal && modal.dataset.ticketId;
    const resultText = new FormData(form).get("result");
    try {
      const result = await api("/api/tickets/" + encodeURIComponent(id) + "/status", {
        method:"POST", body:JSON.stringify({ status:"completed", result:resultText,satisfaction:new FormData(form).get('satisfaction')||null,satisfaction_notes:new FormData(form).get('satisfaction_notes')||'' })
      });
      toast(result.message);
      if (modal) modal.remove();
      await refresh();
    } catch (err) {
      const error = document.getElementById("close-error");
      if (error) error.textContent = err.message;
    }
  }
  }finally{done();}
});

document.addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act],button#logout,button#new-ticket,button#refresh");
  if (!button) return;
  if (button.id === "logout") return endSession(button);
  if (button.id === "new-ticket") return createTicketModal();
  if (button.id === "refresh") return refresh();
  const act = button.dataset.act;
  const id = button.dataset.id;
  if(act==='notifications')return openNotifications();
  if(act==='notifications-refresh')return refreshNotifications();
  if(act==='notifications-more')return refreshNotifications({append:true});
  if(act==='notification-read'||act==='notification-ticket'||act==='notifications-read-all')return handleNotificationAction(button);
  if(act==='return-panel'){document.getElementById('modal-backdrop')?.remove();state.view='services';return boot();}
  if(act==='retry-detail')return openDetail(id);
  if(act==='edit-ticket'){
    try{const d=await api('/api/tickets/'+encodeURIComponent(id));await createTicketModal(d.ticket);}catch(err){toast(err.message,true);}return;
  }
  if(act==='retry-tickets')return refresh(lastTicketOptions);
  if(act==='retry-analytics')return document.getElementById('analytics-form')?.requestSubmit();
  if(act==='ticket-page')return refresh({page:Number(button.dataset.page)});
  if(act==='retry-boot')return boot();
  if(act==='services'||act==='analytics'||(act==='personnel'&&state.user?.role==='director')){state.view=act;state.analyticsRequest++;renderDashboard();return;}
  if(act==='analytics-csv')return exportAnalyticsCsv();
  if(act==='edit-coverage')return editCoverage(id);
  if (act === "catalogs") return showCatalogs();
  if (act === "password") return showModal("Cambiar contraseña",'<form id="password-form"><label>Contraseña actual<input type="password" name="current_password" autocomplete="current-password" required></label><label>Contraseña nueva<input type="password" name="new_password" minlength="12" maxlength="72" autocomplete="new-password" required></label><label>Confirmar contraseña nueva<input type="password" name="confirm_password" minlength="12" maxlength="72" autocomplete="new-password" required></label><p class="tiny">Usa al menos 12 caracteres. Se cerrarán las sesiones anteriores.</p><p class="error" id="password-error" role="alert"></p><button class="primary">Guardar contraseña</button></form>');
  if (act === "toggle-employee") { try { await api("/api/employees/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({active:button.dataset.active!=="true"})}); await showCatalogs(); } catch(err) { toast(err.message,true); } return; }
  if (act === "close-modal") {
    closeModal();
  } else if (act === "detail") {
    await openDetail(id);
  } else if (act === "release") {
    await sendAction(id, act);
  } else if (act === "start") {
    await changeStatus(id, "in_progress", { progress:1 });
  } else if (act === "resume") {
    await changeStatus(id, "in_progress");
  } else if (act === "hold") {
    const reason = await appDialog({kind:'prompt',title:'Reportar bloqueo / espera',message:'Describe qué impide continuar con el servicio. El motivo quedará registrado en el ticket.',fieldLabel:'Motivo del bloqueo',confirmText:'Registrar bloqueo'});
    if (reason && reason.trim()) {
      const modal = document.getElementById("modal-backdrop");
      try {
        await api("/api/tickets/" + encodeURIComponent(id) + "/notes", {
          method:"POST", body:JSON.stringify({ note_type:"blocker", body:reason.trim() })
        });
        await changeStatus(id, "on_hold");
      } catch (err) { toast(err.message, true); }
    }
  }
});

document.addEventListener("change", async (e) => {
  if(e.target.id==='ticket-page-size')return refresh({page:1,pageSize:Number(e.target.value)});
  if(e.target.id==='analytics-period'){
    const custom=e.target.value==='custom';document.querySelectorAll('.custom-date').forEach(label=>{label.hidden=!custom;label.querySelector('input').required=custom;});return;
  }
  if(e.target.name==='kind'&&e.target.form?.id==='employee-form'){document.getElementById('employee-coverage').hidden=e.target.value!=='idc';return;}
  if(e.target.name==='idc_owner'&&['ticket-form','ticket-edit-form'].includes(e.target.form?.id)){
    const x=state.catalogs?.employees.find(x=>String(x.id)===e.target.value);document.getElementById('ticket-coverage').textContent=x?'Estados de cobertura: '+coverageText(x.coverage_states):'Selecciona un IDC para consultar sus estados de cobertura.';return;
  }
  if (e.target && e.target.id === "status-filter") {
    state.filter = e.target.value;
    await refresh({page:1});
  }
});
document.addEventListener("keydown", async (e) => {
  if (e.target && e.target.id === "search" && e.key === "Enter") {
    state.query = e.target.value;
    await refresh({page:1});
  }
});
document.addEventListener("change", async (e) => {
  if (e.target && e.target.id === "search") {
    state.query = e.target.value;
    await refresh({page:1});
  }
});

boot();

// Executive personnel management: accounts and operational directory share one view.
let personnelRows=[], personnelQuery='', personnelKind='', personnelStatus='';
async function showPersonnel(){
  if(state.user?.role!=='director')return;
  const main=document.getElementById('workspace-main');
  main.innerHTML=loadingMarkup('Cargando empleados y accesos',true);
  try{
    const [accounts,catalogs]=await Promise.all([api('/api/personnel'),api('/api/catalogs')]);
    if(state.view!=='personnel'||state.user?.role!=='director')return;
    state.catalogs=catalogs;
    personnelRows=[...accounts.users.map(x=>({...x,source:'users',type:x.role})),...catalogs.employees.map(x=>({...x,source:'employees',type:x.kind}))];
    main.innerHTML='<div class="heading-row"><div><div class="eyebrow">Control directivo</div><h1>Empleados y accesos</h1><p>Administra cuentas, ingenieros de apoyo y personal IDC.</p></div><button class="primary" data-act="person-new">＋ Agregar persona</button></div><p class="coverage-hint">Las cuentas de administrador y directivo tienen acceso a la plataforma. Los ingenieros e IDC forman parte del directorio operativo. Eliminar realiza una baja y conserva los tickets.</p><div class="toolbar"><label>Buscar<input type="search" id="person-search" placeholder="Nombre, correo o teléfono" value="'+esc(personnelQuery)+'"></label><label>Perfil<select id="person-kind"><option value="">Todos los perfiles</option>'+Object.entries({...ROLE,logistics:'Ingeniero de apoyo',idc:'IDC'}).map(([k,v])=>'<option value="'+k+'"'+(personnelKind===k?' selected':'')+'>'+v+'</option>').join('')+'</select></label><label>Estado<select id="person-status"><option value="">Todos</option><option value="active"'+(personnelStatus==='active'?' selected':'')+'>Activos</option><option value="inactive"'+(personnelStatus==='inactive'?' selected':'')+'>Dados de baja</option></select></label><button class="secondary" data-act="person-refresh">Actualizar</button></div><p id="person-count" role="status"></p><div id="person-list"></div>';
    document.querySelector('#workspace-main .heading-row').insertAdjacentHTML('beforeend','<button class="secondary" data-act="person-audit">Bitácora de personal</button>');
    renderPersonnelRows();
  }catch(err){if(state.view==='personnel'&&state.user){main.innerHTML=errorPanel(err,{retry:'person-refresh'});}}
}
function renderPersonnelRows(){
  const rows=personnelRows.filter(x=>(!personnelKind||x.type===personnelKind)&&(!personnelStatus||x.active===(personnelStatus==='active'))&&[x.name,x.email,x.phone].join(' ').toLocaleLowerCase('es').includes(personnelQuery.toLocaleLowerCase('es')));
  document.getElementById('person-count').textContent=rows.length+' de '+personnelRows.length+' personas';
  document.getElementById('person-list').innerHTML=rows.length?rows.map(x=>'<article class="catalog-row"><div><strong>'+esc(x.name)+'</strong> <span class="pill '+(x.active?'green':'')+'">'+(x.active?'Activo':'Baja')+'</span><p>'+esc(ROLE[x.type]||{logistics:'Ingeniero de apoyo',idc:'IDC'}[x.type])+' · '+esc(x.email||'Sin correo')+'</p>'+(x.phone?'<p>'+esc(x.phone)+'</p>':'')+(x.type==='idc'?'<p class="coverage-note">'+esc(coverageText(x.coverage_states))+'</p>':'')+'</div><div class="row-actions"><button class="secondary" data-act="person-edit" data-source="'+x.source+'" data-id="'+esc(x.id)+'">Editar</button>'+(x.active&&!(x.source==='users'&&String(x.id)===String(state.user.id))?'<button class="quiet" data-act="person-delete" data-source="'+x.source+'" data-id="'+esc(x.id)+'">Eliminar / dar de baja</button>':'')+'<button class="quiet" data-act="person-history" data-source="'+x.source+'" data-id="'+esc(x.id)+'">Historial</button></div></article>').join(''):'<div class="empty">No hay personas con esos filtros.</div>';
}
function personModal(source,id){
  const x=id?personnelRows.find(x=>x.source===source&&String(x.id)===String(id)):null;
  if(id&&!x)return;
  const type=x?.type||'admin';
  showModal(x?'Editar a '+x.name:'Agregar persona','<form id="person-form" data-source="'+(x?.source||'')+'" data-id="'+esc(x?.id||'')+'"><div class="form-grid"><label>Nombre *<input name="name" required maxlength="200" value="'+esc(x?.name||'')+'"></label><label>Perfil *<select name="type" id="person-type"'+(x?.source==='employees'?' disabled':'')+'>'+Object.entries({...ROLE,logistics:'Ingeniero de apoyo',idc:'IDC'}).filter(([k])=>!x||(x.source==='users'?!!ROLE[k]:k===x.type)).map(([k,v])=>'<option value="'+k+'"'+(k===type?' selected':'')+'>'+v+'</option>').join('')+'</select></label><label>Correo<input name="email" type="email" maxlength="254" value="'+esc(x?.email||'')+'"></label><label id="person-phone">Teléfono<input name="phone" maxlength="40" value="'+esc(x?.phone||'')+'"></label><label id="person-password">'+(x?'Nueva contraseña (opcional)':'Contraseña *')+'<input name="password" type="password" minlength="12" maxlength="72" autocomplete="new-password"><small>12 caracteres como mínimo. '+(x?'Al cambiar datos se cierran las sesiones anteriores.':'')+'</small></label>'+(x?'<label>Estado<select name="active"><option value="true"'+(x.active?' selected':'')+'>Activo</option><option value="false"'+(!x.active?' selected':'')+'>Baja</option></select></label>':'')+'<fieldset id="person-coverage" class="span-2 coverage-fieldset"><legend>Estados de cobertura IDC</legend>'+stateCheckboxes(state.catalogs.states,x?.coverage_states||[])+'</fieldset></div><p class="error" id="person-error" role="alert"></p><div class="form-actions"><button type="button" class="quiet" data-act="close-modal">Cancelar</button><button class="primary" type="submit">Guardar persona</button></div></form>');
  updatePersonFields();
}
function updatePersonFields(){
  const form=document.getElementById('person-form'),type=form.elements.type.value,account=!!ROLE[type];
  document.getElementById('person-phone').hidden=account;
  document.getElementById('person-password').hidden=!account;
  document.getElementById('person-coverage').hidden=type!=='idc';
  form.elements.email.required=account;
  form.elements.password.disabled=!account;
  form.elements.password.required=account&&!form.dataset.id;
}
document.addEventListener('input',e=>{if(e.target.id==='person-search'){personnelQuery=e.target.value;renderPersonnelRows();}});
document.addEventListener('change',e=>{
  if(e.target.id==='person-type')updatePersonFields();
  if(e.target.id==='person-kind'){personnelKind=e.target.value;renderPersonnelRows();}
  if(e.target.id==='person-status'){personnelStatus=e.target.value;renderPersonnelRows();}
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('button[data-act^="person-"]');if(!b||state.user?.role!=='director')return;
  if(b.dataset.act==='person-audit')return showPersonnelAudit();
  if(b.dataset.act==='person-new')return personModal();
  if(b.dataset.act==='person-refresh')return showPersonnel();
  if(b.dataset.act==='person-history')return showPersonnelAudit(b.dataset.source,b.dataset.id);
  if(b.dataset.act==='person-edit')return personModal(b.dataset.source,b.dataset.id);
  if(b.dataset.act==='person-delete'){
    const x=personnelRows.find(x=>x.source===b.dataset.source&&String(x.id)===b.dataset.id);
    if(!x||!await appDialog({title:'¿Dar de baja a esta persona?',message:'Vas a dar de baja a '+x.name+'. Se conservará su historial y podrás reactivar su registro desde Editar.',confirmText:'Dar de baja',cancelText:'Conservar persona',danger:true}))return;
    b.disabled=true;
    try{const r=await api('/api/'+x.source+'/'+encodeURIComponent(x.id),{method:'DELETE'});await showPersonnel();toast(r.message);}catch(err){toast(err.message,true);b.disabled=false;}
  }
});
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='person-form')return;e.preventDefault();
  const data=formObject(form),type=form.elements.type.value,source=ROLE[type]?'users':'employees',id=form.dataset.id;
  const body={name:data.name,email:data.email, ...(id?{active:data.active==='true'}:{})};
  if(source==='users'){body.role=type;if(data.password)body.password=data.password;}
  else{body.kind=type;body.phone=data.phone||'';body.coverage_states=type==='idc'?new FormData(form).getAll('coverage_states'):[];}
  const submit=form.querySelector('[type="submit"]');submit.disabled=true;
  try{
    await api('/api/'+source+(id?'/'+encodeURIComponent(id):''),{method:id?'PATCH':'POST',body:JSON.stringify(body)});
    document.getElementById('modal-backdrop')?.remove();
    if(source==='users'&&String(id)===String(state.user.id)){logout(false);toast('Cuenta actualizada. Inicia sesión nuevamente.');return;}
    await showPersonnel();toast('Persona guardada.');
  }catch(err){const error=document.getElementById('person-error');if(error)error.textContent=err.message;}
  finally{submit.disabled=false;}
});

const AUDIT_FIELDS={name:'Nombre',email:'Correo',phone:'Teléfono',role:'Rol',kind:'Tipo de personal',active:'Estado',coverage_states:'Cobertura'};
const AUDIT_ACTIONS={created:'Alta',updated:'Modificación',deactivated:'Baja',reactivated:'Reactivación',password_changed:'Cambio de contraseña'};
async function showPersonnelAudit(type,id){
  const query=new URLSearchParams();if(type)query.set('type',type);if(id)query.set('target_id',id);
  const modal=showModal('Bitácora de personal','<p>Autor, fecha y cambios registrados desde la activación de la bitácora.</p><div id="person-audit-list" class="timeline"></div><p id="audit-error" class="error" role="alert"></p><button class="secondary" id="audit-more">Cargar movimientos</button>');
  const list=modal.querySelector('#person-audit-list'),more=modal.querySelector('#audit-more'),error=modal.querySelector('#audit-error');
  const format=(key,value)=>value==null?'—':key==='active'?(value?'Activo':'Baja'):key==='role'?(ROLE[value]||value):key==='kind'?({logistics:'Ingeniero de apoyo',idc:'IDC'}[value]||value):Array.isArray(value)?value.join(', '):String(value);
  async function load(){
    more.disabled=true;error.textContent='';
    try{
      const data=await api('/api/personnel/events?'+query.toString());if(!modal.isConnected)return;
      list.insertAdjacentHTML('beforeend',data.events.map(event=>{
        const before=event.before_data||{},after=event.after_data||{};
        const rows=Object.keys(AUDIT_FIELDS).filter(key=>JSON.stringify(before[key])!==JSON.stringify(after[key])).map(key=>'<tr><th scope="row">'+AUDIT_FIELDS[key]+'</th><td>'+esc(format(key,before[key]))+'</td><td>'+esc(format(key,after[key]))+'</td></tr>').join('');
        return '<article class="timeline-item"><strong>'+esc(AUDIT_ACTIONS[event.action]||event.action)+' · '+esc(after.name||before.name||'Persona')+'</strong><p>'+esc(event.actor_name)+' ('+esc(ROLE[event.actor_role]||event.actor_role)+') · '+esc(fmtDate(event.created_at))+'</p>'+(rows?'<div class="audit-table-wrap"><table class="audit-table"><thead><tr><th>Campo</th><th>Antes</th><th>Después</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'')+(event.credential_changed?'<p>Se estableció o cambió la contraseña. Su contenido no se registra.</p>':'')+'</article>';
      }).join(''));
      if(!data.events.length&&!list.children.length)list.innerHTML='<p>No hay movimientos registrados.</p>';
      if(data.next_before){query.set('before',data.next_before);more.textContent='Cargar más';more.hidden=false;}else more.hidden=true;
    }catch(err){error.textContent=err.message;more.textContent='Reintentar';}
    finally{more.disabled=false;}
  }
  more.addEventListener('click',load);await load();
}
function readEvidenceFile(file){
  if(!file||file.size===0||file.size>5*1024*1024||!['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type))return Promise.reject(new Error('Selecciona una foto JPG, PNG, WebP o PDF de hasta 5 MB.'));
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('No se pudo leer el archivo.'));reader.readAsDataURL(file);});
}
function clearEvidenceSelection(form){
  form.elements.file.value='';
  form.querySelector('#upload-local-preview').replaceChildren();
  form.querySelector('#evidence-selected-file').hidden=true;
  form.querySelector('#evidence-picker-title').textContent='Seleccionar foto o PDF';
  form.querySelector('[type="submit"]').disabled=true;
}
document.addEventListener('click',e=>{
  const button=e.target.closest('button[data-act="clear-evidence-file"]');if(!button)return;
  clearEvidenceSelection(button.form);button.form.querySelector('#upload-error').textContent='';button.form.elements.file.focus();
});
document.addEventListener('change',async e=>{
  if(e.target.name!=='file'||e.target.form?.id!=='evidence-upload-form')return;
  const file=e.target.files[0],preview=document.getElementById('upload-local-preview'),error=document.getElementById('upload-error');
  const form=e.target.form;
  preview.replaceChildren();error.textContent='';form.querySelector('#evidence-selected-file').hidden=true;form.querySelector('[type="submit"]').disabled=true;
  if(!file){clearEvidenceSelection(form);return;}
  try{
    const data=await readEvidenceFile(file);if(!preview.isConnected||e.target.files[0]!==file)return;
    form.querySelector('#evidence-selected-file').hidden=false;
    form.querySelector('#evidence-selected-name').textContent=file.name;
    form.querySelector('#evidence-selected-info').textContent=(file.type==='application/pdf'?'Documento PDF':'Fotografía')+' · '+(file.size>=1048576?(file.size/1048576).toFixed(1)+' MB':Math.max(1,Math.ceil(file.size/1024))+' KB');
    form.querySelector('#evidence-picker-title').textContent='Cambiar foto o PDF';
    form.querySelector('[type="submit"]').disabled=false;
    if(file.type.startsWith('image/')){const img=document.createElement('img');img.src=data;img.alt='Vista previa de '+file.name;img.className='evidence-image';preview.appendChild(img);}
    else preview.textContent='PDF seleccionado: '+file.name+' · '+Math.ceil(file.size/1024)+' KB. Podrás abrir la vista previa después de subirlo.';
  }catch(err){if(e.target.files[0]!==file)return;clearEvidenceSelection(form);error.textContent=err.message;}
});
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='evidence-upload-form')return;e.preventDefault();
  const file=form.elements.file.files[0],error=form.querySelector('#upload-error'),status=form.querySelector('#upload-status'),button=form.querySelector('[type="submit"]');
  const ticketId=document.getElementById('modal-backdrop').dataset.ticketId;
  button.disabled=true;button.classList.add('is-loading');button.setAttribute('aria-busy','true');status.textContent=' Subiendo archivo…';error.textContent='';
  try{
    const data=await readEvidenceFile(file);
    const result=await api('/api/tickets/'+encodeURIComponent(ticketId)+'/evidence/upload',{method:'POST',body:JSON.stringify({label:form.elements.label.value,filename:file.name,mime_type:file.type,data:data.split(',')[1]})});
    toast(result.message);await openDetail(ticketId);
  }catch(err){error.textContent=err.message;}
  finally{button.disabled=!form.elements.file.files.length;button.classList.remove('is-loading');button.removeAttribute('aria-busy');status.textContent='';}
});
document.addEventListener('click',async e=>{
  const button=e.target.closest('button[data-act="preview-evidence"]');if(!button)return;
  const container=document.getElementById('evidence-preview-'+button.dataset.evidenceId);button.disabled=true;
  try{
    const file=await api('/api/tickets/'+encodeURIComponent(button.dataset.id)+'/evidence/'+encodeURIComponent(button.dataset.evidenceId)+'/access');
    if(!container.isConnected)return;
    container.innerHTML=(file.mime_type.startsWith('image/')?'<img class="evidence-image" src="'+esc(file.url)+'" alt="'+esc(file.filename)+'" referrerpolicy="no-referrer">':'<iframe class="evidence-document" src="'+esc(file.url)+'" title="'+esc(file.filename)+'" referrerpolicy="no-referrer"></iframe>')+'<p><a class="link" target="_blank" rel="noopener noreferrer" href="'+esc(file.url)+'">Abrir archivo</a> · Acceso temporal de 60 segundos.</p>';
    window.setTimeout(()=>{if(container.isConnected)container.innerHTML='<p>La vista previa caducó. Pulsa Vista previa para volver a abrirla.</p>';},60000);
  }catch(err){toast(err.message,true);}
  finally{button.disabled=false;}
});

function notificationButton(){
 const n=state.notifications?.unread_count||0;
 return '<button class="quiet notification-button" id="notification-button" data-act="notifications" aria-haspopup="dialog" aria-label="Notificaciones'+(n?', '+n+' sin leer':'')+'"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg><span>Notificaciones</span><span class="notification-badge" id="notification-count"'+(!n?' hidden':'')+'>'+esc(n>99?'99+':n)+'</span></button>';
}
function updateNotificationBadge(){
 const button=document.getElementById('notification-button'),badge=document.getElementById('notification-count'),n=state.notifications?.unread_count||0;
 if(button)button.setAttribute('aria-label','Notificaciones'+(n?', '+n+' sin leer':'')+(state.notificationsError?', sin actualizar':''));
 if(badge){badge.hidden=!n;badge.textContent=n>99?'99+':n;}
}
function startNotifications(){
 if(typeof window.createNotificationStream!=='function')return;
 stopNotifications();
 refreshNotifications({silent:true});
 const token=state.token,url=new URL((window.FIELDCONNECT_CONFIG?.apiBase||'')+'/api/notifications/live',window.location.href);
 url.protocol=url.protocol==='https:'?'wss:':'ws:';
 const changed=()=>{
   if(token!==state.token||state.notificationChangeTimer)return;
   state.notificationChangeTimer=window.setTimeout(()=>{state.notificationChangeTimer=null;if(token===state.token)refreshNotifications({silent:true});},180);
 };
 state.notificationsStream=window.createNotificationStream({url:url.href,getToken:async()=>{const ticket=await api('/api/auth/socket-token',{method:'POST',body:'{}',background:true});return ticket.token;},
   onReady:()=>{if(token===state.token)refreshNotifications({silent:true});},onChange:changed,
   onStatus:status=>{if(token!==state.token)return;state.notificationsLiveStatus=status;updateNotificationLiveStatus();},
   onUnauthorized:()=>{if(token===state.token)logout(false);}
 });
}
function stopNotifications(){
 state.notificationsStream?.close();state.notificationsStream=null;
 if(state.notificationsTimer)window.clearTimeout(state.notificationsTimer);
 if(state.notificationChangeTimer)window.clearTimeout(state.notificationChangeTimer);
 state.notificationsTimer=null;state.notificationChangeTimer=null;state.notificationsLiveStatus='disconnected';
}
function notificationLiveLabel(){
 return ({connected:'Conectado en tiempo real',connecting:'Conectando avisos en tiempo real…',reconnecting:'Reconectando avisos…',disconnected:'Avisos sin conexión'})[state.notificationsLiveStatus]||'Conectando avisos en tiempo real…';
}
function updateNotificationLiveStatus(){
 const status=document.getElementById('notification-live-status'),button=document.getElementById('notification-button');
 if(status)status.textContent=notificationLiveLabel();
 if(button)button.title=notificationLiveLabel();
}
function scheduleNotificationDeadline(data){
 if(typeof window.setTimeout!=='function')return;
 if(state.notificationsTimer)window.clearTimeout(state.notificationsTimer);state.notificationsTimer=null;
 const next=Date.parse(data.next_refresh_at),now=Date.parse(data.server_time);
 if(!Number.isFinite(next)||!Number.isFinite(now))return;
 const token=state.token;
 state.notificationsTimer=window.setTimeout(()=>{state.notificationsTimer=null;if(token===state.token)refreshNotifications({silent:true});},Math.min(2147483647,Math.max(250,next-now+150)));
}
async function openNotifications(){
 showModal('Notificaciones','<div id="notification-center">'+loadingMarkup('Consultando notificaciones')+'</div>');
 await refreshNotifications();
}
function renderNotifications(){
 const center=document.getElementById('notification-center');if(!center)return;
 const data=state.notifications;
 if(!data){center.innerHTML=state.notificationsError?'<p class="error" role="alert">'+esc(state.notificationsError)+'</p><button class="secondary" data-act="notifications-refresh">Reintentar</button>':loadingMarkup('Consultando notificaciones');return;}
 const items=data.notifications;
 center.innerHTML='<p class="notification-live-status" id="notification-live-status" role="status">'+esc(notificationLiveLabel())+'</p><div class="notification-toolbar"><div><strong>'+data.unread_count+' sin leer</strong><p>Por vencer: próximas 24 horas según la fecha programada. También se muestran programaciones vencidas.</p></div><div class="notification-actions"><button class="secondary" data-act="notifications-refresh">Actualizar</button><button class="secondary" data-act="notifications-read-all"'+(!data.unread_count||!data.latest_id?' disabled':'')+'>Marcar todas como leídas</button></div></div><label class="check-row notification-filter"><input type="checkbox" id="notification-unread-only"'+(state.notificationsFilter?' checked':'')+'>Mostrar solo sin leer</label>'+(state.notificationsError?'<p class="error" role="alert">'+esc(state.notificationsError)+'</p>':'')+'<div class="notification-list">'+(items.length?items.map(n=>'<article class="notification-item '+(!n.read_at?'is-unread ':'')+(n.overdue?'is-overdue':'')+'"><div class="notification-item-heading"><strong>'+esc(n.overdue?'Programación vencida':n.title)+'</strong><span class="pill '+(!n.read_at?'blue':'')+'">'+(n.read_at?'Leída':'Sin leer')+'</span></div><p>'+esc(n.message)+'</p>'+(n.kind==='due_soon'?'<p class="notification-deadline">Programado: '+esc(fmtDate(n.scheduled_for))+'</p>':'')+'<time datetime="'+esc(n.created_at)+'">'+esc(fmtDate(n.created_at))+'</time><div class="notification-actions"><button class="secondary" data-act="notification-ticket" data-id="'+esc(n.id)+'" data-ticket="'+esc(n.ticket_id)+'">Ver ticket</button>'+(!n.read_at?'<button class="quiet" data-act="notification-read" data-id="'+esc(n.id)+'">Marcar como leída</button>':'')+'</div></article>').join(''):'<div class="empty"><strong>'+(state.notificationsFilter?'No tienes notificaciones sin leer':'No hay notificaciones')+'</strong><p>Los nuevos tickets y cambios de estado aparecerán aquí.</p></div>')+'</div>'+(data.next_before?'<button class="secondary notification-more" data-act="notifications-more">Cargar más</button>':'');
}
async function refreshNotifications({silent=false,append=false,preserveList=false}={}){
 if(!state.user||!state.token)return;
 if(state.notificationsLoading){state.notificationsQueued={silent,append,preserveList};return;}
 const token=state.token,request=++state.notificationsRequest,filter=state.notificationsFilter;
 state.notificationsLoading=true;
 const params=new URLSearchParams();if(state.notificationsFilter)params.set('unread','true');if(append&&state.notifications?.next_before)params.set('before',state.notifications.next_before);
 try{
   const data=await api('/api/notifications?'+params,{background:silent});
   if(token!==state.token||request!==state.notificationsRequest||filter!==state.notificationsFilter)return;
   scheduleNotificationDeadline(data);
   if(preserveList&&state.notifications)state.notifications={...state.notifications,unread_count:data.unread_count,latest_id:data.latest_id,server_time:data.server_time,next_refresh_at:data.next_refresh_at};
   else if(append&&state.notifications){const ids=new Set(state.notifications.notifications.map(n=>n.id));state.notifications={...data,notifications:[...state.notifications.notifications,...data.notifications.filter(n=>!ids.has(n.id))]};}
   else state.notifications=data;
   state.notificationsError='';updateNotificationBadge();renderNotifications();
 }catch(err){if(token!==state.token||request!==state.notificationsRequest||err.status===401)return;state.notificationsError='No se pudieron actualizar las notificaciones. Intenta nuevamente.';updateNotificationBadge();if(!silent)renderNotifications();if(typeof window.setTimeout==='function'){if(state.notificationsTimer)window.clearTimeout(state.notificationsTimer);state.notificationsTimer=window.setTimeout(()=>{state.notificationsTimer=null;refreshNotifications({silent:true});},5000);}}
 finally{
   if(request===state.notificationsRequest){state.notificationsLoading=false;if(state.notificationsQueued){const queued=state.notificationsQueued;state.notificationsQueued=false;refreshNotifications(queued);}}
 }
}
async function handleNotificationAction(button){
 const action=button.dataset.act,id=button.dataset.id,done=busyButton(button),token=state.token;
 try{
   if(action==='notifications-read-all'){
     const through_id=state.notifications?.latest_id;if(!through_id)return;
     await api('/api/notifications/read-all',{method:'POST',body:JSON.stringify({through_id})});
     if(token!==state.token)return;
     state.notifications.notifications=state.notifications.notifications.map(n=>BigInt(n.id)<=BigInt(through_id)?{...n,read_at:n.read_at||new Date().toISOString()}:n);
   }else{
     await api('/api/notifications/'+encodeURIComponent(id)+'/read',{method:'PATCH',body:'{}'});
     if(token!==state.token)return;
     state.notifications.notifications=state.notifications.notifications.map(n=>n.id===id?{...n,read_at:n.read_at||new Date().toISOString()}:n);
   }
   if(state.notificationsFilter)state.notifications.notifications=state.notifications.notifications.filter(n=>!n.read_at);
   if(action==='notification-ticket'){await openDetail(button.dataset.ticket);await refreshNotifications({silent:true,preserveList:true});}
   else await refreshNotifications({silent:true,preserveList:true});
 }catch(err){if(err.status!==401)toast(err.message,true);}
 finally{done();}
}
document.addEventListener('change',e=>{if(e.target.id==='notification-unread-only'){state.notificationsFilter=e.target.checked;refreshNotifications();}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&state.user&&!document.getElementById('notification-center'))refreshNotifications({silent:true});});
