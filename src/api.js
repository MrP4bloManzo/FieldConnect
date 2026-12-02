function registerApi(app, { pool, bcrypt, analytics, randomUUID, storage, auth, defer=task=>task.catch(()=>{}), jsonParam=JSON.stringify }) {
const ADMIN = "admin";
const DIRECTOR = "director";
const PERMISSIONS={personnel_accounts:[DIRECTOR],personnel_edit:[DIRECTOR],personnel_state:[DIRECTOR],personnel_create:[ADMIN,DIRECTOR],personnel_coverage:[ADMIN,DIRECTOR],personnel_audit:[DIRECTOR],evidence_write:[ADMIN,DIRECTOR]};
const permissionsFor=role=>Object.keys(PERMISSIONS).filter(key=>PERMISSIONS[key].includes(role));
const permit=key=>(req,res,next)=>PERMISSIONS[key].includes(req.user.role)?next():res.status(403).json({error:'No tienes permisos para esta operación.'});
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const required = (v) => typeof v === "string" && v.trim().length > 0;
const roles = (...allowed) => (req, res, next) => allowed.includes(req.user.role)
  ? next()
  : res.status(403).json({ error: "No tienes permisos para esta operación." });

async function authenticate(req, res, next) {
  try {
    const current=await auth.authenticate(req);
    if(!current)return res.status(401).json({error:'Inicia sesión nuevamente para continuar.'});
    req.user=current;req.sessionId=current.session_id;return next();
  }catch(err){return next(err);}
}

async function event(client, ticketId, actorId, eventType, details) {
  const result=await client.query(
    "INSERT INTO ticket_events(ticket_id,actor_id,event_type,details) VALUES($1,$2,$3,$4) RETURNING id",
    [ticketId, actorId, eventType, jsonParam(details || {})]
  );
  if(['ticket_created','status_changed'].includes(eventType)){
    const labels={available:'Disponible',assigned:'Asignado',in_progress:'En progreso',on_hold:'En espera',completed:'Completado',cancelled:'Cancelado'};
    const title=eventType==='ticket_created'?'Ticket creado':'Estado del ticket actualizado';
    const change=eventType==='status_changed'?' · '+(labels[details.from]||'Estado anterior')+' → '+(labels[details.to]||'Estado actualizado'):'';
    await client.query("INSERT INTO notifications(user_id,ticket_id,kind,source_key,title,message) SELECT u.id,t.id,$2,$3,$4,t.folio||' · '||left(t.client,160)||' · '||left(t.project,160)||$5 FROM users u CROSS JOIN tickets t WHERE t.id=$1 AND u.active AND u.role IN ('admin','director') ON CONFLICT DO NOTHING",[ticketId,eventType,'event:'+result.rows[0].id,title,change]);
  }
  return result;
}

const validNotificationId=value=>typeof value==='string'&&/^[1-9]\d{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
app.get('/api/notifications',authenticate,asyncRoute(async(req,res)=>{
  if(req.query.before!==undefined&&!validNotificationId(req.query.before))throw inputError('Identificador de página inválido.');
  if(req.query.unread!==undefined&&!['true','false'].includes(req.query.unread))throw inputError('Filtro inválido.');
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    // Generated on panel refresh, so no cron, email, or duplicate reminder per schedule.
    await c.query("INSERT INTO notifications(user_id,ticket_id,kind,source_key,scheduled_for,title,message) SELECT $1,t.id,'due_soon',EXTRACT(EPOCH FROM t.scheduled_at)::text,t.scheduled_at,'Ticket por vencer',t.folio||' · '||left(t.client,160)||' · '||left(t.project,160) FROM tickets t WHERE t.status NOT IN ('completed','cancelled') AND t.scheduled_at<=NOW()+INTERVAL '24 hours' ON CONFLICT DO NOTHING",[req.user.id]);
    const r=await c.query(`WITH visible AS (
      SELECT n.*,t.folio,t.status AS ticket_status,
        (n.kind='due_soon' AND n.scheduled_for<NOW()) AS overdue
      FROM notifications n JOIN tickets t ON t.id=n.ticket_id WHERE n.user_id=$1
        AND (n.kind<>'due_soon' OR (t.status NOT IN ('completed','cancelled') AND t.scheduled_at=n.scheduled_for AND t.scheduled_at<=NOW()+INTERVAL '24 hours'))
    ), page AS (SELECT * FROM visible WHERE ($2::bigint IS NULL OR id<$2) AND (NOT $3::boolean OR read_at IS NULL) ORDER BY id DESC LIMIT 51)
    SELECT (SELECT COUNT(*)::int FROM visible WHERE read_at IS NULL) AS unread_count,
      (SELECT MAX(id)::text FROM visible) AS latest_id,
      NOW() AS server_time,
      (SELECT MIN(boundary) FROM tickets t CROSS JOIN LATERAL (VALUES (t.scheduled_at-INTERVAL '24 hours'),(t.scheduled_at)) AS deadlines(boundary)
        WHERE t.status NOT IN ('completed','cancelled') AND boundary>NOW()) AS next_refresh_at,
      COALESCE((SELECT json_agg(to_jsonb(p)||jsonb_build_object('id',p.id::text,'ticket_id',p.ticket_id::text) ORDER BY p.id DESC) FROM page p),'[]'::json) AS notifications`,[req.user.id,req.query.before||null,req.query.unread==='true']);
    await c.query('COMMIT');
    const data=r.rows[0],items=data.notifications.slice(0,50);
    res.json({...data,notifications:items,next_before:data.notifications.length>50?String(items[49].id):null});
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
}));
app.patch('/api/notifications/:id/read',authenticate,asyncRoute(async(req,res)=>{
  if(!validNotificationId(req.params.id))throw inputError('Identificador inválido.');
  const r=await pool.query('UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND user_id=$2 RETURNING id,read_at',[req.params.id,req.user.id]);
  if(!r.rows[0])return res.status(404).json({error:'Notificación no encontrada.'});
  res.json({notification:r.rows[0]});
}));
app.post('/api/notifications/read-all',authenticate,asyncRoute(async(req,res)=>{
  if(!validNotificationId(req.body?.through_id))throw inputError('Actualiza las notificaciones antes de marcarlas como leídas.');
  const r=await pool.query('UPDATE notifications SET read_at=NOW() WHERE user_id=$1 AND id<=$2 AND read_at IS NULL RETURNING id',[req.user.id,req.body.through_id]);
  res.json({updated:r.rowCount});
}));
const accountFields='id,name,email,role,active';
const employeeFields="e.id,e.name,e.kind,e.email,e.phone,e.active,ARRAY(SELECT state_name FROM employee_coverage WHERE employee_id=e.id ORDER BY state_name) AS coverage_states";
async function personnelSnapshot(c,type,id){
  return (await c.query(type==='users'?'SELECT '+accountFields+' FROM users WHERE id=$1':'SELECT '+employeeFields+' FROM employees e WHERE e.id=$1',[id])).rows[0]||null;
}
async function personnelEvent(c,actor,type,id,before,after,credentialChanged=false,action){
  // Whitelist at the boundary even if a caller accidentally passes a complete row.
  const clean=value=>value==null?null:Object.fromEntries((type==='users'?['id','name','email','role','active']:['id','name','kind','email','phone','active','coverage_states']).filter(k=>value[k]!==undefined).map(k=>[k,value[k]]));
  before=clean(before);after=clean(after);
  if(!action)action=!before?'created':before.active!==after.active?(after.active?'reactivated':'deactivated'):'updated';
  if(JSON.stringify(before)===JSON.stringify(after)&&!credentialChanged)return;
  await c.query('INSERT INTO personnel_events(actor_id,actor_name,actor_role,target_type,target_id,action,before_data,after_data,credential_changed) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[actor.id,actor.name,actor.role,type,id,action,jsonParam(before),jsonParam(after),credentialChanged]);
}
const ticketSelect = "SELECT t.*, t.xmin::text AS edit_version, creator.name AS creator_name, logistics.name AS logistics_owner_name, idc.name AS idc_owner_name, " +
  "ARRAY(SELECT state_name FROM employee_coverage WHERE employee_id=t.idc_owner ORDER BY state_name) AS idc_coverage_states " +
  "FROM tickets t LEFT JOIN users creator ON creator.id=t.created_by " +
  "LEFT JOIN employees logistics ON logistics.id=t.logistics_owner LEFT JOIN employees idc ON idc.id=t.idc_owner";

let reconciliationRunning=false;
async function reconcileEvidence(){
  if(!storage||reconciliationRunning)return;
  reconciliationRunning=true;
  try{
    // Claim short leases in PostgreSQL, release all locks, then contact Storage.
    const r=await pool.query("UPDATE evidence_uploads SET state='cleanup',expires_at=NOW()+INTERVAL '5 minutes' WHERE storage_path IN (SELECT j.storage_path FROM evidence_uploads j WHERE state IN ('pending','cleanup') AND expires_at<NOW() AND NOT EXISTS(SELECT 1 FROM ticket_evidence e WHERE e.storage_path=j.storage_path) ORDER BY expires_at LIMIT 5 FOR UPDATE SKIP LOCKED) RETURNING storage_path");
    for(const row of r.rows){
      try{await storage.remove(row.storage_path);await pool.query('DELETE FROM evidence_uploads WHERE storage_path=$1',[row.storage_path]);}
      catch{console.error('Evidence cleanup will retry');}
    }
    await pool.query("DELETE FROM evidence_uploads WHERE storage_path IN (SELECT storage_path FROM evidence_uploads WHERE state='finalized' LIMIT 100)");
  }finally{reconciliationRunning=false;}
}
app.get("/api/health", (_req, res) => res.json({ ok: true, service: "FieldConnect Group", version:'security-12' }));

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  const body=req.body||{},browser=req.headers['x-fc-client']==='browser';
  if(browser&&!auth.browserRequestAllowed(req))return res.status(403).json({error:'Solicitud de acceso no permitida.'});
  if(!required(body.email)||!required(body.password)||body.email.length>254||body.password.length>128)return res.status(400).json({error:'Revisa tu correo y contraseña.'});
  const email=body.email.trim().toLowerCase(),ip=String(req.clientIp||req.ip||'unknown');
  const source='ip:'+await auth.digest(ip),pair='pair:'+await auth.digest(ip+'|'+email);
  const blocked=await pool.query("SELECT GREATEST(1,CEIL(EXTRACT(EPOCH FROM (blocked_until-NOW()))))::int AS seconds FROM auth_rate_limits WHERE bucket IN ($1,$2) AND blocked_until>NOW() ORDER BY blocked_until DESC LIMIT 1",[source,pair]);
  if(blocked.rows[0]){res.setHeader('Retry-After',String(blocked.rows[0].seconds));return res.status(429).json({error:'Espera un momento antes de volver a intentar.',retry_after:blocked.rows[0].seconds});}
  const attempts=await pool.query("INSERT INTO auth_rate_limits(bucket) VALUES($1),($2) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.reset_at<NOW() THEN 1 ELSE auth_rate_limits.attempts+1 END,reset_at=CASE WHEN auth_rate_limits.reset_at<NOW() THEN NOW()+INTERVAL '15 minutes' ELSE auth_rate_limits.reset_at END,blocked_until=CASE WHEN auth_rate_limits.reset_at<NOW() THEN NULL ELSE auth_rate_limits.blocked_until END RETURNING bucket,attempts",[source,pair]);
  if(attempts.rows.some(a=>a.attempts>(a.bucket===source?100:10))){res.setHeader('Retry-After','900');return res.status(429).json({error:'Demasiados intentos desde esta conexión. Intenta más tarde.',retry_after:900});}
  const result=await pool.query("SELECT id,name,email,password_hash,role,active,session_version FROM users WHERE email=LOWER($1)",[email]);
  const user=result.rows[0];
  if(!user||!user.active||![ADMIN,DIRECTOR].includes(user.role)||!await bcrypt.compare(body.password,user.password_hash)){
    const n=attempts.rows.find(a=>a.bucket===pair).attempts;
    if(n>=5)await pool.query("UPDATE auth_rate_limits SET blocked_until=NOW()+($2::int*INTERVAL '1 second') WHERE bucket=$1",[pair,Math.min(30,2**(n-5))]);
    return res.status(401).json({error:'Credenciales incorrectas.'});
  }
  const token=await auth.issue(user);
  await pool.query('DELETE FROM auth_rate_limits WHERE bucket=$1',[pair]);
  if(browser)res.setHeader('Set-Cookie',auth.cookie(token));
  defer(auth.cleanup());
  res.json({...(browser?{authenticated:true}:{token}),user:{id:user.id,name:user.name,email:user.email,role:user.role,permissions:permissionsFor(user.role)}});
}));
app.post('/api/auth/logout',authenticate,asyncRoute(async(req,res)=>{
  await auth.revoke(req.sessionId);res.setHeader('Set-Cookie',auth.cookie('',true));res.json({message:'Sesión cerrada en el servidor.'});
}));
app.post('/api/auth/socket-token',authenticate,asyncRoute(async(req,res)=>{
  res.json({token:await auth.issueSocket(req.sessionId)});
}));

app.post("/api/auth/password", authenticate, asyncRoute(async(req,res)=>{
  const b=req.body || {};
  if(!required(b.current_password)||!required(b.new_password)||b.new_password.length<12||b.new_password.length>72||new TextEncoder().encode(b.new_password).length>72)return res.status(400).json({error:"La contraseña nueva debe tener entre 12 y 72 caracteres."});
  const r=await pool.query("SELECT password_hash FROM users WHERE id=$1",[req.user.id]);
  if(!await bcrypt.compare(b.current_password,r.rows[0].password_hash))return res.status(400).json({error:"La contraseña actual no es correcta."});
  const hash=await bcrypt.hash(b.new_password,12);
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const changed=await c.query("UPDATE users SET password_hash=$1,session_version=session_version+1 WHERE id=$2 AND password_hash=$3 RETURNING id",[hash,req.user.id,r.rows[0].password_hash]);
    if(!changed.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:"La contraseña cambió. Inicia sesión nuevamente."});}
    const snapshot=await personnelSnapshot(c,'users',req.user.id);
    await personnelEvent(c,req.user,'users',req.user.id,snapshot,snapshot,true,'password_changed');
    await c.query('COMMIT');
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
  res.json({message:"Contraseña actualizada. Inicia sesión nuevamente."});
}));

app.get("/api/auth/me", authenticate, asyncRoute(async (req, res) => {
  const result = await pool.query(
    "SELECT id,name,email,role,active FROM users WHERE id=$1",
    [req.user.id]
  );
  if (!result.rows[0] || !result.rows[0].active) return res.status(401).json({ error: "Usuario inactivo." });
  if(req.user.role===DIRECTOR)defer(reconcileEvidence());
  res.json({ user: {...result.rows[0],permissions:permissionsFor(result.rows[0].role)} });
}));

app.get("/api/users", authenticate, roles(ADMIN,DIRECTOR), asyncRoute(async (_req, res) => {
  const result = await pool.query("SELECT id,name,email,role,active FROM users WHERE active=TRUE AND role IN ('admin','director') ORDER BY name");
  res.json({ users: result.rows });
}));

app.get('/api/personnel', authenticate, roles(DIRECTOR), asyncRoute(async (_req,res)=>{
  const users=await pool.query("SELECT id,name,email,role,active FROM users WHERE role IN ('admin','director') ORDER BY name");
  res.json({users:users.rows});
}));
app.get('/api/personnel/events',authenticate,permit('personnel_audit'),asyncRoute(async(req,res)=>{
  const params=[],where=[];
  if(req.query.type){if(!['users','employees'].includes(req.query.type))throw inputError('Tipo de personal inválido.');params.push(req.query.type);where.push('target_type=$'+params.length);}
  for(const [key,column] of [['target_id','target_id'],['before','id']])if(req.query[key]){
    if(!/^[1-9]\d*$/.test(req.query[key]))throw inputError('Identificador inválido.');params.push(req.query[key]);where.push(column+(key==='before'?'<':'=')+'$'+params.length);
  }
  const r=await pool.query('SELECT * FROM personnel_events'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY id DESC LIMIT 51',params);
  const events=r.rows.slice(0,50);res.json({events,next_before:r.rows.length>50?events[49].id:null});
}));

function validatePerson(b,account=false) {
  if(!required(b.name)||b.name.trim().length>200)throw inputError('Escribe un nombre de hasta 200 caracteres.');
  if(typeof b.email!=='string'||b.email.length>254||(account||b.email.trim())&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email.trim()))throw inputError('Escribe un correo válido.');
  if(b.active!==undefined&&typeof b.active!=='boolean')throw inputError('El estado debe ser activo o inactivo.');
  if(account){
    if(![ADMIN,DIRECTOR].includes(b.role))throw inputError('Selecciona un rol válido.');
    if(b.password!==undefined&&(typeof b.password!=='string'||b.password.length<12||b.password.length>72||new TextEncoder().encode(b.password).length>72))throw inputError('La contraseña debe tener entre 12 y 72 caracteres y hasta 72 bytes.');
  }else if(typeof b.phone!=='string'||b.phone.length>40)throw inputError('Escribe un teléfono de hasta 40 caracteres.');
}

async function updateAccount(req,res,deleting=false){
  const b=req.body||{};
  if(!/^[1-9]\d*$/.test(req.params.id))return res.status(400).json({error:'Identificador inválido.'});
  if(!deleting)validatePerson(b,true);
  const hash=!deleting&&b.password?await bcrypt.hash(b.password,12):null;
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    await c.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const actor=(await c.query("SELECT id FROM users WHERE id=$1 AND active AND role='director' AND session_version=$2",[req.user.id,req.user.session_version])).rows[0];
    if(!actor){await c.query('ROLLBACK');return res.status(403).json({error:'Tu cuenta ya no tiene permisos para gestionar accesos.'});}
    const old=(await c.query("SELECT id,name,email,role,active FROM users WHERE id=$1 AND role IN ('admin','director')",[req.params.id])).rows[0];
    if(!old){await c.query('ROLLBACK');return res.status(404).json({error:'Cuenta no encontrada.'});}
    if(String(old.id)===String(req.user.id)&&(deleting||b.role!==DIRECTOR||b.active===false||hash)){
      await c.query('ROLLBACK');return res.status(409).json({error:'No puedes eliminar ni quitarte tu propio acceso directivo. Para cambiar tu contraseña usa el botón Contraseña.'});
    }
    const active=deleting?false:(b.active??old.active);
    if(old.role===DIRECTOR&&old.active&&(deleting||b.role!==DIRECTOR||!active)){
      const n=(await c.query("SELECT COUNT(*)::int AS n FROM users WHERE active AND role='director'")).rows[0].n;
      if(n<=1){await c.query('ROLLBACK');return res.status(409).json({error:'Debe quedar al menos un directivo activo.'});}
    }
    const r=deleting
      ?await c.query('UPDATE users SET active=FALSE,session_version=session_version+1 WHERE id=$1 RETURNING id,name,email,role,active',[old.id])
      :await c.query('UPDATE users SET name=$1,email=LOWER($2),role=$3,active=$4,password_hash=COALESCE($5,password_hash),session_version=session_version+1 WHERE id=$6 RETURNING id,name,email,role,active',[b.name.trim(),b.email.trim(),b.role,active,hash,old.id]);
    await personnelEvent(c,req.user,'users',old.id,old,r.rows[0],!!hash);
    await c.query('COMMIT');res.json({user:r.rows[0],message:deleting?'Cuenta dada de baja. Se conserva su historial.':'Cuenta actualizada. Sus sesiones anteriores se cerraron.'});
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
}
app.patch('/api/users/:id',authenticate,permit('personnel_accounts'),asyncRoute((req,res)=>updateAccount(req,res)));
app.delete('/api/users/:id',authenticate,permit('personnel_accounts'),asyncRoute((req,res)=>updateAccount(req,res,true)));

app.post("/api/users", authenticate, permit('personnel_accounts'), asyncRoute(async (req, res) => {
  const b = req.body || {};
  validatePerson(b,true);
  if (!required(b.name) || !required(b.email) || !required(b.password) || b.password.length < 12 ||
      ![ADMIN, DIRECTOR].includes(b.role)) {
    return res.status(400).json({ error: "Nombre, correo, contraseña de al menos 12 caracteres y rol válido son obligatorios." });
  }
  const hash = await bcrypt.hash(b.password, 12);
  const c=await pool.connect();
  try {
    await c.query('BEGIN');
    const result = await c.query(
      "INSERT INTO users(name,email,password_hash,role) VALUES($1,LOWER($2),$3,$4) RETURNING id,name,email,role,active,created_at",
      [b.name.trim(), b.email.trim(), hash, b.role]
    );
    await personnelEvent(c,req.user,'users',result.rows[0].id,null,result.rows[0],true);
    await c.query('COMMIT');res.status(201).json({ user: result.rows[0] });
  } catch (err) {
    await c.query('ROLLBACK');
    if (err.code === "23505") return res.status(409).json({ error: "Ya existe un usuario con ese correo." });
    throw err;
  }finally{c.release();}
}));

app.get("/api/catalogs", authenticate, asyncRoute(async (_req,res) => {
  const [companies,employees,states]=await Promise.all([
    pool.query("SELECT id,name,active FROM companies ORDER BY name"),
    pool.query("SELECT e.id,e.name,e.kind,e.email,e.phone,e.active,ARRAY(SELECT state_name FROM employee_coverage WHERE employee_id=e.id ORDER BY state_name) AS coverage_states FROM employees e ORDER BY name"),
    pool.query("SELECT name FROM mexico_states ORDER BY name")
  ]);
  res.json({companies:companies.rows,employees:employees.rows,states:states.rows});
}));
function inputError(message) { const err=new Error(message);err.status=400;return err; }
async function resolveCompany(c,value) {
  const name=value.trim().replace(/\s+/g,' ');
  if(!name||name.length>200)throw inputError('Escribe el nombre de la empresa (máximo 200 caracteres).');
  await c.query('SELECT pg_advisory_xact_lock(hashtext(lower($1)))',[name]);
  const found=await c.query("SELECT id,active FROM companies WHERE lower(regexp_replace(btrim(name),'\\s+',' ','g'))=lower($1) ORDER BY id LIMIT 1",[name]);
  if(found.rows[0]){if(!found.rows[0].active)throw inputError('Esta empresa está inactiva.');return found.rows[0].id;}
  const made=await c.query('INSERT INTO companies(name) VALUES($1) RETURNING id',[name]);return made.rows[0].id;
}
async function saveCoverage(c,id,kind,states) {
  if(!Array.isArray(states)||states.length>32||states.some(s=>typeof s!=='string')||new Set(states).size!==states.length)throw inputError('Selecciona estados válidos, sin duplicados.');
  if(kind==='idc'&&!states.length)throw inputError('Selecciona al menos un estado de cobertura para el IDC.');
  if(kind!=='idc'&&states.length)throw inputError('La cobertura corresponde al personal IDC.');
  await c.query('DELETE FROM employee_coverage WHERE employee_id=$1',[id]);
  if(states.length)await c.query('INSERT INTO employee_coverage(employee_id,state_name) VALUES '+states.map((_,i)=>'($1,$'+(i+2)+')').join(','),[id,...states]);
}
app.post('/api/companies',authenticate,roles(ADMIN,DIRECTOR),asyncRoute(async(req,res)=>{
  if(!required(req.body?.name))return res.status(400).json({error:'Escribe el nombre de la empresa.'});
  const c=await pool.connect();
  try{await c.query('BEGIN');const id=await resolveCompany(c,req.body.name);const r=await c.query('SELECT id,name,active FROM companies WHERE id=$1',[id]);await c.query('COMMIT');res.status(201).json({company:r.rows[0]});}
  catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
}));
app.post('/api/employees',authenticate,permit('personnel_create'),asyncRoute(async(req,res)=>{
  const b=req.body||{};
  validatePerson({...b,email:b.email??'',phone:b.phone??''});
  if(!required(b.name)||!['logistics','idc'].includes(b.kind))return res.status(400).json({error:'Nombre y tipo de personal válidos son obligatorios.'});
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const r=await c.query('INSERT INTO employees(name,kind,email,phone) VALUES($1,$2,$3,$4) RETURNING id,name,kind,email,phone,active',[b.name.trim(),b.kind,String(b.email||'').trim(),String(b.phone||'').trim()]);
    await saveCoverage(c,r.rows[0].id,b.kind,b.coverage_states||[]);
    await personnelEvent(c,req.user,'employees',r.rows[0].id,null,await personnelSnapshot(c,'employees',r.rows[0].id));
    await c.query('COMMIT');res.status(201).json({employee:{...r.rows[0],coverage_states:b.coverage_states||[]}});
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
}));
app.patch('/api/employees/:id',authenticate,roles(ADMIN,DIRECTOR),asyncRoute(async(req,res)=>{
  const b=req.body||{};
  if(!/^[1-9]\d*$/.test(req.params.id))return res.status(400).json({error:'Identificador inválido.'});
  const editing=['name','email','phone','kind'].some(k=>b[k]!==undefined);
  if(b.coverage_states!==undefined&&!PERMISSIONS.personnel_coverage.includes(req.user.role))return res.status(403).json({error:'No tienes permiso para editar cobertura.'});
  if((editing&&!PERMISSIONS.personnel_edit.includes(req.user.role))||(b.active!==undefined&&!PERMISSIONS.personnel_state.includes(req.user.role)))return res.status(403).json({error:'Solo el directivo puede editar datos, dar de baja o reactivar personal.'});
  if(editing)validatePerson(b);
  if((!editing&&b.active===undefined&&b.coverage_states===undefined)||(b.active!==undefined&&typeof b.active!=='boolean'))return res.status(400).json({error:'Indica datos, estado o cobertura válidos.'});
  const c=await pool.connect();
  try{
    await c.query('BEGIN');const r=await c.query('SELECT id,kind FROM employees WHERE id=$1 FOR UPDATE',[req.params.id]);
    if(!r.rows[0]){await c.query('ROLLBACK');return res.status(404).json({error:'Persona no encontrada.'});}
    const before=await personnelSnapshot(c,'employees',req.params.id);
    if(b.kind!==undefined&&b.kind!==r.rows[0].kind)throw inputError('El tipo de personal no se puede cambiar. Crea un registro nuevo para conservar sus asignaciones.');
    if(editing)await c.query('UPDATE employees SET name=$1,email=$2,phone=$3 WHERE id=$4',[b.name.trim(),b.email.trim(),b.phone.trim(),req.params.id]);
    if(b.coverage_states!==undefined)await saveCoverage(c,req.params.id,r.rows[0].kind,b.coverage_states);
    if(b.active!==undefined)await c.query('UPDATE employees SET active=$1 WHERE id=$2',[b.active,req.params.id]);
    await personnelEvent(c,req.user,'employees',req.params.id,before,await personnelSnapshot(c,'employees',req.params.id));
    await c.query('COMMIT');res.json({message:'Directorio actualizado.'});
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
}));
app.delete('/api/employees/:id',authenticate,permit('personnel_state'),asyncRoute(async(req,res)=>{
  if(!/^[1-9]\d*$/.test(req.params.id))return res.status(400).json({error:'Identificador inválido.'});
  const c=await pool.connect();
  try{
    await c.query('BEGIN');const found=await c.query('SELECT id FROM employees WHERE id=$1 FOR UPDATE',[req.params.id]);
    if(!found.rows[0]){await c.query('ROLLBACK');return res.status(404).json({error:'Persona no encontrada.'});}
    const before=await personnelSnapshot(c,'employees',req.params.id);
    await c.query('UPDATE employees SET active=FALSE WHERE id=$1',[req.params.id]);
    await personnelEvent(c,req.user,'employees',req.params.id,before,{...before,active:false});
    await c.query('COMMIT');res.json({message:'Persona dada de baja. Se conservan sus tickets y puede reactivarse.'});
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
}));
app.get('/api/analytics',authenticate,asyncRoute(async(req,res)=>{
  let period;
  try{
    let minDate=null;
    if(req.query.period==='all')minDate=(await pool.query("SELECT MIN((created_at AT TIME ZONE 'America/Mexico_City')::date)::text AS min_date FROM tickets")).rows[0].min_date;
    period=analytics.resolvePeriod(req.query,new Date(),minDate);
  }catch(err){return res.status(400).json({error:err.message});}
  const step={day:'1 day',week:'1 week',month:'1 month'}[period.group];
  const result=await pool.query(analytics.analyticsSql,[period.from,period.to,period.group,step]);
  res.json({period,...result.rows[0].analytics});
}));
app.put('/api/tickets/:id/satisfaction',authenticate,asyncRoute(async(req,res)=>{
  const b=req.body||{};
  if(![null,'satisfied','neutral','unsatisfied'].includes(b.satisfaction)||typeof(b.notes||'')!=='string'||(b.notes||'').length>2000)return res.status(400).json({error:'Selecciona una evaluación válida y hasta 2000 caracteres de observaciones.'});
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const r=await c.query("UPDATE tickets SET satisfaction=$1,satisfaction_notes=$2,updated_at=NOW() WHERE id=$3 AND status='completed' RETURNING id",[b.satisfaction,(b.notes||'').trim(),req.params.id]);
    if(!r.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'Solo se evalúan tickets completados.'});}
    await event(c,req.params.id,req.user.id,'satisfaction_updated',{satisfaction:b.satisfaction});await c.query('COMMIT');res.json({message:'Evaluación guardada.'});
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
}));

app.get("/api/tickets", authenticate, asyncRoute(async (req, res) => {
  const positiveInt=(value,fallback,max)=>{
    if(value===undefined)return fallback;
    if(typeof value!=='string'||! /^[1-9]\d*$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)>max)throw inputError('Página o cantidad por página inválida.');
    return Number(value);
  };
  const page=positiveInt(req.query.page,1,2147483647),pageSize=positiveInt(req.query.page_size,25,100);
  const params = [];
  const conditions = [];
  if (req.query.status) {
    if(!['available','assigned','in_progress','on_hold','completed','cancelled'].includes(req.query.status))throw inputError('Estado de ticket inválido.');
    params.push(String(req.query.status));
    conditions.push("t.status=$" + params.length);
  }
  if (req.query.q) {
    params.push("%" + String(req.query.q).slice(0, 100) + "%");
    const n = params.length;
    conditions.push("(t.folio ILIKE $" + n + " OR t.client ILIKE $" + n + " OR t.site_id ILIKE $" + n + " OR t.project ILIKE $" + n + " OR t.access_folio ILIKE $" + n + ")");
  }
  params.push(pageSize,page);
  const sizeParam='$'+(params.length-1),pageParam='$'+params.length;
  // One statement gives the totals and page the same PostgreSQL snapshot.
  // Global counters deliberately do not depend on the list filters.
  const sql=`WITH summary AS (
    SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status NOT IN ('completed','cancelled'))::int AS open,
      COUNT(*) FILTER (WHERE logistics_status='ready' AND status IN ('available','assigned'))::int AS ready,
      COUNT(*) FILTER (WHERE status IN ('in_progress','on_hold'))::int AS active,
      COUNT(*) FILTER (WHERE status='completed')::int AS done FROM tickets
  ), filtered AS (
    SELECT t.id,t.updated_at FROM tickets t ${conditions.length?'WHERE '+conditions.join(' AND '):''}
  ), bounds AS (
    SELECT COUNT(*)::int AS total,GREATEST(1,CEIL(COUNT(*)::numeric/${sizeParam}::int)::int) AS pages FROM filtered
  ), page_ids AS (
    SELECT id FROM filtered ORDER BY updated_at DESC,id DESC LIMIT ${sizeParam}::int
    OFFSET (SELECT (LEAST(${pageParam}::int,pages)-1)::bigint*${sizeParam}::int FROM bounds)
  ) SELECT row_to_json(summary) AS summary,
    json_build_object('page',LEAST(${pageParam}::int,bounds.pages),'page_size',${sizeParam}::int,'total',bounds.total,'total_pages',bounds.pages) AS pagination,
    COALESCE((SELECT json_agg(row_to_json(d) ORDER BY d.updated_at DESC,d.id DESC)
      FROM (${ticketSelect} JOIN page_ids p ON p.id=t.id) d),'[]'::json) AS tickets
    FROM summary CROSS JOIN bounds`;
  const result = await pool.query(sql, params);
  res.json(result.rows[0]);
}));

app.post("/api/tickets", authenticate, roles(ADMIN,DIRECTOR), asyncRoute(async (req, res) => {
  const b = req.body || {};
  const requestKey=req.headers['idempotency-key'];
  if(!auth.validId(requestKey))return res.status(400).json({error:'Falta una clave de operación válida. Recarga el formulario.'});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const payloadHash=await auth.digest(JSON.stringify(canonical(b)));
  const requiredFields = ["project","service_type","site_name","region","address","scope","access_folio"];
  if (requiredFields.some((k) => !required(b[k]))) {
    return res.status(400).json({ error: "Completa proyecto, tipo de servicio, sitio, región, domicilio, alcance y folio de acceso." });
  }
  if ((!required(b.client) && !/^[1-9]\d*$/.test(String(b.company_id))) ||
      ![b.logistics_owner,b.idc_owner].every(v => /^[1-9]\d*$/.test(String(v)))) {
    return res.status(400).json({ error: "Escribe la empresa y selecciona el ingeniero de apoyo y el IDC." });
  }
  if(b.client!==undefined && (!required(b.client)||b.client.trim().length>200))return res.status(400).json({error:"Escribe el nombre de la empresa (máximo 200 caracteres)."});
  const priority = b.priority || "normal";
  if (!["low","normal","high","urgent"].includes(priority)) return res.status(400).json({ error: "Prioridad inválida." });
  const paymentStatus = b.payment_status || "pending";
  if (!["pending","partial","paid","not_applicable"].includes(paymentStatus)) return res.status(400).json({ error: "Estado de pago inválido." });
  const amounts = ["agreed_amount","travel_expenses","other_expenses"].map((k) => b[k] === undefined ? 0 : Number(b[k]));
  if (amounts.some((n) => !Number.isFinite(n) || n < 0)) return res.status(400).json({ error: "Los importes deben ser números no negativos." });
  let scheduledAt = null;
  if (b.scheduled_at) {
    if(typeof b.scheduled_at!=='string'||!/(Z|[+-]\d{2}:\d{2})$/.test(b.scheduled_at))throw inputError('La programación debe incluir zona horaria.');
    scheduledAt = new Date(b.scheduled_at);
    if (Number.isNaN(scheduledAt.getTime())) return res.status(400).json({ error: "La fecha programada no es válida." });
  }
  const folio = "FC-" + randomUUID().toUpperCase();
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['ticket:'+req.user.id+':'+requestKey]);
    const previous=(await c.query('SELECT payload_hash,response FROM ticket_requests WHERE user_id=$1 AND request_key=$2',[req.user.id,requestKey])).rows[0];
    if(previous){
      await c.query('ROLLBACK');
      if(previous.payload_hash!==payloadHash)return res.status(409).json({error:'Esta operación ya se utilizó con otros datos. Abre un formulario nuevo.'});
      return res.status(201).json({...previous.response,replayed:true});
    }
    const companyId=required(b.client)?await resolveCompany(c,b.client):b.company_id;
    const result = await c.query(
      "INSERT INTO tickets(folio,client,project,site_id,service_type,site_name,region,address,contact_name,contact_phone," +
      "access_instructions,scheduled_at,priority,scope,activities,tools,materials,prerequisites,technical_notes," +
      "agreed_amount,travel_expenses,other_expenses,payment_status,financial_notes,created_by,company_id,access_folio,logistics_owner,idc_owner,service_state,status,logistics_status) " +
      "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,'assigned','in_coordination') RETURNING *",
      [folio,"",b.project.trim(),"",b.service_type.trim(),b.site_name.trim(),b.region.trim(),
       b.address.trim(),b.contact_name || "",b.contact_phone || "",b.access_instructions || "",scheduledAt,
       priority,b.scope.trim(),b.activities || "",b.tools || "",b.materials || "",b.prerequisites || "",
       b.technical_notes || "",amounts[0],amounts[1],amounts[2],paymentStatus,b.financial_notes || "",req.user.id,companyId,b.access_folio.trim(),b.logistics_owner,b.idc_owner,b.service_state||null]
    );
    await event(c, result.rows[0].id, req.user.id, "ticket_created", { folio: folio });
    await c.query('INSERT INTO ticket_requests(user_id,request_key,payload_hash,ticket_id,response) VALUES($1,$2,$3,$4,$5)',[req.user.id,requestKey,payloadHash,result.rows[0].id,jsonParam({ticket:result.rows[0]})]);
    await c.query("COMMIT");
    res.status(201).json({ ticket: result.rows[0] });
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally { c.release(); }
}));

// The row version is opaque and changes on every PostgreSQL update, including
// status/checklist changes. No schema migration or timestamp rounding is needed.
app.patch('/api/tickets/:id',authenticate,roles(ADMIN,DIRECTOR),asyncRoute(async(req,res)=>{
  if(!/^[1-9]\d{0,17}$/.test(req.params.id))throw inputError('Ticket inválido.');
  const b=req.body||{};
  const texts=['project','service_type','site_name','region','address','contact_name','contact_phone','access_instructions','scope','activities','tools','materials','prerequisites','technical_notes','financial_notes','access_folio'];
  const amounts=['agreed_amount','travel_expenses','other_expenses'];
  const owners=['logistics_owner','idc_owner'];
  const fields=[...texts,...amounts,...owners,'scheduled_at','priority','payment_status','service_state'];
  if(Object.keys(b).some(k=>!fields.includes(k)&&!['reason','edit_version'].includes(k)))throw inputError('La solicitud contiene campos no editables.');
  if(!required(b.reason)||b.reason.length>2000)throw inputError('Indica el motivo del cambio (máximo 2000 caracteres).');
  if(typeof b.edit_version!=='string'||!/^\d+$/.test(b.edit_version))throw inputError('Vuelve a abrir el ticket para obtener su versión actual.');
  const patch={};
  for(const key of fields){
    if(!Object.hasOwn(b,key))continue;
    const value=b[key];
    if(texts.includes(key)){
      if(typeof value!=='string'||value.length>5000||(['project','service_type','site_name','region','address','scope','access_folio'].includes(key)&&!value.trim()))throw inputError('Revisa el campo '+key+'.');
      patch[key]=value.trim();
    }else if(amounts.includes(key)){
      if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>9999999999.99)throw inputError('Importe inválido.');
      patch[key]=Math.round((value+Number.EPSILON)*100)/100;
    }else if(owners.includes(key)){
      if(!/^[1-9]\d{0,17}$/.test(String(value)))throw inputError('Selecciona personal válido.');patch[key]=String(value);
    }else if(key==='scheduled_at'){
      if(value!==null&&(typeof value!=='string'||!/(Z|[+-]\d{2}:\d{2})$/.test(value)||Number.isNaN(Date.parse(value))))throw inputError('La programación debe incluir zona horaria.');
      patch[key]=value===null?null:new Date(value).toISOString();
    }else{
      const allowed=key==='priority'?['low','normal','high','urgent']:key==='payment_status'?['pending','partial','paid','not_applicable']:null;
      if(allowed?!allowed.includes(value):typeof value!=='string'||!value.trim())throw inputError('Valor inválido para '+key+'.');
      patch[key]=value;
    }
  }
  if(!Object.keys(patch).length)throw inputError('No hay campos para actualizar.');
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const old=(await c.query('SELECT *,xmin::text AS edit_version FROM tickets WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
    if(!old){await c.query('ROLLBACK');return res.status(404).json({error:'Ticket no encontrado.'});}
    if(['completed','cancelled'].includes(old.status)){await c.query('ROLLBACK');return res.status(409).json({error:'Los tickets cerrados no se pueden editar.'});}
    if(old.edit_version!==b.edit_version){await c.query('ROLLBACK');return res.status(409).json({error:'Otra persona modificó el ticket. Conserva tus datos y vuelve a abrir el detalle antes de editar.'});}
    for(const key of owners){
      if(!Object.hasOwn(patch,key)||String(old[key])===patch[key])continue;
      const person=(await c.query('SELECT id FROM employees WHERE id=$1 AND kind=$2 AND active FOR SHARE',[patch[key],key==='idc_owner'?'idc':'logistics'])).rows[0];
      if(!person)throw inputError('El personal reasignado debe estar activo y tener el perfil correcto.');
    }
    if(Object.hasOwn(patch,'service_state')&&!(await c.query('SELECT name FROM mexico_states WHERE name=$1',[patch.service_state])).rows.length)throw inputError('Selecciona un estado de México válido.');
    const normalize=(key,value)=>key==='scheduled_at'?(value?new Date(value).toISOString():null):amounts.includes(key)?Number(value):value==null?null:String(value);
    const before={},after={};
    for(const key of Object.keys(patch))if(normalize(key,old[key])!==normalize(key,patch[key])){before[key]=old[key];after[key]=patch[key];}
    if(!Object.keys(after).length){await c.query('ROLLBACK');return res.json({message:'Sin cambios en el ticket.'});}
    const keys=Object.keys(after);
    await c.query('UPDATE tickets SET '+keys.map((key,i)=>key+'=$'+(i+1)).join(',')+',updated_at=NOW() WHERE id=$'+(keys.length+1),[...keys.map(k=>after[k]),old.id]);
    await event(c,old.id,req.user.id,'ticket_updated',{reason:b.reason.trim(),before,after});
    await c.query('COMMIT');res.json({message:'Ticket actualizado. El cambio quedó registrado en el historial.'});
  }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
}));

app.get("/api/tickets/:id", authenticate, asyncRoute(async (req, res) => {
  const result = await pool.query(ticketSelect + " WHERE t.id=$1", [req.params.id]);
  const ticket = result.rows[0];
  if (!ticket) return res.status(404).json({ error: "Ticket no encontrado." });
  const ticketId = ticket.id;
  const results = await Promise.all([
    pool.query("SELECT n.*,u.name AS author_name FROM ticket_notes n LEFT JOIN users u ON u.id=n.author_id WHERE n.ticket_id=$1 ORDER BY n.created_at DESC", [ticketId]),
    pool.query("SELECT e.*,u.name AS actor_name FROM ticket_events e LEFT JOIN users u ON u.id=e.actor_id WHERE e.ticket_id=$1 ORDER BY e.created_at DESC", [ticketId]),
    pool.query("SELECT ev.*,u.name AS added_by_name FROM ticket_evidence ev LEFT JOIN users u ON u.id=ev.added_by WHERE ev.ticket_id=$1 ORDER BY ev.created_at DESC", [ticketId])
  ]);
  res.json({ ticket: ticket, notes: results[0].rows, events: results[1].rows, evidence: results[2].rows });
}));

app.post("/api/tickets/:id/release", authenticate, roles(ADMIN,DIRECTOR), asyncRoute(async (req,res) => {
  const c=await pool.connect();
  try {
    await c.query("BEGIN");
    const r=await c.query("UPDATE tickets SET logistics_status='ready',updated_at=NOW() WHERE id=$1 AND logistics_status='in_coordination' AND status NOT IN ('completed','cancelled') RETURNING id",[req.params.id]);
    if (!r.rowCount) { await c.query("ROLLBACK"); return res.status(409).json({error:"El ticket no está en coordinación."}); }
    await event(c,req.params.id,req.user.id,"ticket_released",{});
    await c.query("COMMIT"); res.json({message:"Coordinación completada."});
  } catch(err) { await c.query("ROLLBACK"); throw err; } finally { c.release(); }
}));

app.post("/api/tickets/:id/status", authenticate, asyncRoute(async (req, res) => {
  const b = req.body || {};
  if (!["cancelled","in_progress","on_hold","completed"].includes(b.status)) return res.status(400).json({error:"Estado inválido."});
  if(b.satisfaction!=null&&!['satisfied','neutral','unsatisfied'].includes(b.satisfaction))return res.status(400).json({error:"Evaluación de satisfacción inválida."});
  if(b.satisfaction_notes!==undefined&&(typeof b.satisfaction_notes!=='string'||b.satisfaction_notes.length>2000))return res.status(400).json({error:"La evaluación admite hasta 2000 caracteres."});

  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const result = await c.query("SELECT * FROM tickets WHERE id=$1 FOR UPDATE", [req.params.id]);
    const t = result.rows[0];
    if (!t) {
      await c.query("ROLLBACK");
      return res.status(404).json({ error: "Ticket no encontrado." });
    }
    if (["completed","cancelled"].includes(t.status)) {
      await c.query("ROLLBACK"); return res.status(409).json({error:"El ticket ya está cerrado."});
    }
    if (b.status === "in_progress" && t.logistics_status !== "ready") {
      await c.query("ROLLBACK"); return res.status(409).json({error:"Completa la coordinación antes de iniciar."});
    }
    if (b.status === "in_progress" && !["assigned","on_hold"].includes(t.status)) {
      await c.query("ROLLBACK");
      return res.status(409).json({ error: "Solo un ticket asignado o en espera puede iniciar/reanudar ejecución." });
    }
    if (b.status === "on_hold" && !["assigned","in_progress"].includes(t.status)) {
      await c.query("ROLLBACK");
      return res.status(409).json({ error: "El ticket no puede pasar a espera desde su estado actual." });
    }
    if (b.status === "completed") {
      const checks = Array.isArray(t.close_checklist) ? t.close_checklist : [];
      const ev = await c.query("SELECT COUNT(*)::int AS n FROM ticket_evidence WHERE ticket_id=$1", [t.id]);
      if (!["in_progress","on_hold"].includes(t.status)) {
        await c.query("ROLLBACK");
        return res.status(409).json({ error: "El ticket debe estar en ejecución para cerrarse." });
      }
      if (checks.length !== 6 || checks.some((v) => v !== true)) {
        await c.query("ROLLBACK");
        return res.status(400).json({ error: "Debes completar los seis puntos del checklist." });
      }
      if (!required(b.result)) {
        await c.query("ROLLBACK");
        return res.status(400).json({ error: "El resultado del servicio es obligatorio." });
      }
      if (ev.rows[0].n < 1) {
        await c.query("ROLLBACK");
        return res.status(400).json({ error: "Agrega al menos una evidencia antes del cierre." });
      }
    }
    if (b.status === "cancelled" && !required(b.reason)) {
      await c.query("ROLLBACK");
      return res.status(400).json({ error: "Indica el motivo de cancelación." });
    }
    const progress = b.status === "completed" ? 100 :
      (Number.isInteger(b.progress) ? Math.max(0, Math.min(100, b.progress)) : t.progress);
    await c.query(
      "UPDATE tickets SET status=$1,progress=$2,result=COALESCE($3,result), " +
      "closed_by=CASE WHEN $1='completed' THEN $4 ELSE closed_by END, " +
      "closed_at=CASE WHEN $1='completed' THEN NOW() ELSE closed_at END, " +
      "satisfaction=CASE WHEN $1='completed' THEN $6 ELSE satisfaction END, " +
      "satisfaction_notes=CASE WHEN $1='completed' THEN $7 ELSE satisfaction_notes END,updated_at=NOW() WHERE id=$5",
      [b.status, progress, b.result || null, req.user.id, t.id,b.satisfaction||null,b.satisfaction_notes?.trim()||'']
    );
    await event(c, t.id, req.user.id, "status_changed", { from: t.status, to: b.status, reason: b.reason || null });
    await c.query("COMMIT");
    res.json({ message: "Estado actualizado." });
  } catch (err) { await c.query("ROLLBACK"); throw err; }
  finally { c.release(); }
}));

app.put("/api/tickets/:id/checklist", authenticate, roles(ADMIN,DIRECTOR), asyncRoute(async (req, res) => {
  const list = req.body && req.body.checklist;
  if (!Array.isArray(list) || list.length !== 6 || list.some((v) => typeof v !== "boolean")) {
    return res.status(400).json({ error: "El checklist debe contener exactamente seis valores booleanos." });
  }
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const updated = await c.query(
      "UPDATE tickets SET close_checklist=$1::jsonb,updated_at=NOW() " +
      "WHERE id=$2 AND status IN ('assigned','in_progress','on_hold') RETURNING id",
      [jsonParam(list), req.params.id]
    );
    if (!updated.rowCount) {
      await c.query("ROLLBACK");
      return res.status(403).json({ error: "No puedes actualizar el checklist de este ticket." });
    }
    await event(c, req.params.id, req.user.id, "checklist_updated", { checklist: list });
    await c.query("COMMIT");
    res.json({ message: "Checklist guardado." });
  } catch (err) { await c.query("ROLLBACK"); throw err; }
  finally { c.release(); }
}));

app.post("/api/tickets/:id/notes", authenticate, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const type = b.note_type || "note";
  if (!required(b.body) || b.body.trim().length > 5000 || !["note","incident","blocker"].includes(type)) {
    return res.status(400).json({ error: "Escribe una nota válida (máximo 5000 caracteres) y selecciona un tipo permitido." });
  }
  const found = await pool.query("SELECT id,idc_owner,logistics_owner FROM tickets WHERE id=$1", [req.params.id]);
  const t = found.rows[0];
  if (!t) return res.status(404).json({ error: "Ticket no encontrado." });
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("INSERT INTO ticket_notes(ticket_id,author_id,note_type,body) VALUES($1,$2,$3,$4)", [t.id,req.user.id,type,b.body.trim()]);
    await event(c, t.id, req.user.id, "note_added", { note_type: type });
    await c.query("UPDATE tickets SET updated_at=NOW() WHERE id=$1", [t.id]);
    await c.query("COMMIT");
  } catch (err) { await c.query("ROLLBACK"); throw err; }
  finally { c.release(); }
  res.status(201).json({ message: "Registro agregado." });
}));

app.post("/api/tickets/:id/evidence", authenticate, roles(ADMIN,DIRECTOR), asyncRoute(async (req, res) => {
  const b = req.body || {};
  if (!required(b.label) || !required(b.url) || b.label.length > 200 || b.url.length > 2000) {
    return res.status(400).json({ error: "Nombre y URL de evidencia son obligatorios." });
  }
  let parsed;
  try { parsed = new URL(b.url); } catch { return res.status(400).json({ error: "La URL de evidencia no es válida." }); }
  if (!["https:","http:"].includes(parsed.protocol)) return res.status(400).json({ error: "La evidencia debe usar HTTP o HTTPS." });
  const found = await pool.query("SELECT id,idc_owner,status FROM tickets WHERE id=$1", [req.params.id]);
  const t = found.rows[0];
  if (!t) return res.status(404).json({ error: "Ticket no encontrado." });
  if (["completed","cancelled"].includes(t.status)) return res.status(409).json({error:"El ticket ya está cerrado."});
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("INSERT INTO ticket_evidence(ticket_id,added_by,label,url) VALUES($1,$2,$3,$4)", [t.id,req.user.id,b.label.trim(),parsed.toString()]);
    await event(c, t.id, req.user.id, "evidence_added", { label: b.label.trim() });
    await c.query("UPDATE tickets SET updated_at=NOW() WHERE id=$1", [t.id]);
    await c.query("COMMIT");
  } catch (err) { await c.query("ROLLBACK"); throw err; }
  finally { c.release(); }
  res.status(201).json({ message: "Evidencia agregada." });
}));

app.post('/api/tickets/:id/evidence/upload',authenticate,permit('evidence_write'),asyncRoute(async(req,res)=>{
  const b=req.body||{},max=5*1024*1024;
  if(!/^[1-9]\d*$/.test(req.params.id))throw inputError('Identificador inválido.');
  if(!required(b.label)||b.label.length>200||!required(b.filename)||b.filename.length>200||/[\\/\x00-\x1f]/.test(b.filename))throw inputError('Indica un nombre y un archivo válidos (hasta 200 caracteres).');
  if(typeof b.data!=='string'||!b.data.length||b.data.length>Math.ceil(max/3)*4||b.data.length%4!==0||! /^[A-Za-z0-9+/]*={0,2}$/.test(b.data))throw inputError('Archivo inválido o mayor de 5 MB.');
  let bytes;try{bytes=Uint8Array.from(atob(b.data),c=>c.charCodeAt(0));}catch{throw inputError('El contenido del archivo es inválido.');}
  if(bytes.length>max)throw inputError('El archivo no puede superar 5 MB.');
  const starts=values=>values.every((v,i)=>bytes[i]===v);
  const text=(a,n)=>String.fromCharCode(...bytes.slice(a,a+n));
  const mime=starts([137,80,78,71,13,10,26,10])?'image/png':starts([255,216,255])?'image/jpeg':text(0,4)==='RIFF'&&text(8,4)==='WEBP'?'image/webp':text(0,5)==='%PDF-'?'application/pdf':null;
  const extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','application/pdf':'pdf'}[mime];
  if(!mime||b.mime_type!==mime||!(new RegExp('\\.'+(extension==='jpg'?'jpe?g':extension)+'$','i')).test(b.filename))throw inputError('Solo se admiten fotos JPG, PNG, WebP y documentos PDF cuyo contenido corresponda al formato.');
  if(!storage)return res.status(503).json({error:'El almacenamiento de evidencias no está configurado.'});
  const initial=(await pool.query('SELECT id,status FROM tickets WHERE id=$1',[req.params.id])).rows[0];
  if(!initial)return res.status(404).json({error:'Ticket no encontrado.'});
  if(['completed','cancelled'].includes(initial.status))return res.status(409).json({error:'El ticket ya está cerrado.'});
  const path=initial.id+'/'+randomUUID()+'.'+extension;
  await pool.query('INSERT INTO evidence_uploads(storage_path,ticket_id,requested_by) VALUES($1,$2,$3)',[path,initial.id,req.user.id]);
  let c=null,committed=false;
  try{
    // No transaction, reserved connection or ticket lock is held during upload.
    await storage.upload(path,bytes,mime);
    c=await pool.connect();await c.query('BEGIN');
    const t=(await c.query('SELECT id,status FROM tickets WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
    if(!t||['completed','cancelled'].includes(t.status)){const err=new Error('El ticket se cerró durante la carga. El archivo no fue agregado.');err.status=409;throw err;}
    const current=await c.query("SELECT s.id FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.revoked_at IS NULL AND s.expires_at>NOW() AND s.session_version=u.session_version AND u.active AND u.role IN ('admin','director')",[req.sessionId]);
    if(!current.rows[0]){const err=new Error('La sesión dejó de ser válida durante la carga.');err.status=401;throw err;}
    const r=await c.query("INSERT INTO ticket_evidence(ticket_id,added_by,label,url,storage_path,mime_type,file_size,original_name) VALUES($1,$2,$3,'',$4,$5,$6,$7) RETURNING id,label,mime_type,file_size,original_name,created_at",[t.id,req.user.id,b.label.trim(),path,mime,bytes.length,b.filename]);
    await event(c,t.id,req.user.id,'evidence_uploaded',{evidence_id:r.rows[0].id,label:b.label.trim(),mime_type:mime,file_size:bytes.length});
    await c.query('UPDATE tickets SET updated_at=NOW() WHERE id=$1',[t.id]);
    await c.query("UPDATE evidence_uploads SET state='finalized' WHERE storage_path=$1",[path]);
    await c.query('COMMIT');committed=true;c.release();c=null;
    res.status(201).json({evidence:r.rows[0],message:'Archivo guardado de forma privada.'});
  }catch(err){
    if(c){try{await c.query('ROLLBACK');}finally{c.release();c=null;}}
    if(!committed){
      // COMMIT may have succeeded even if its acknowledgement was lost. Never
      // delete an object until the database confirms that it is unreferenced.
      const referenced=(await pool.query('SELECT id FROM ticket_evidence WHERE storage_path=$1 LIMIT 1',[path])).rows[0];
      if(!referenced){
        await pool.query("UPDATE evidence_uploads SET state='cleanup',expires_at=NOW()+INTERVAL '1 minute' WHERE storage_path=$1",[path]);
        try{await storage.remove(path);await pool.query('DELETE FROM evidence_uploads WHERE storage_path=$1',[path]);}catch{console.error('Evidence cleanup recorded for retry');}
      }
    }
    throw err;
  }finally{if(c)c.release();defer(reconcileEvidence());}
}));
app.get('/api/tickets/:id/evidence/:evidenceId/access',authenticate,asyncRoute(async(req,res)=>{
  if(![req.params.id,req.params.evidenceId].every(id=>/^[1-9]\d*$/.test(id)))throw inputError('Identificador inválido.');
  const e=(await pool.query('SELECT storage_path,mime_type,original_name FROM ticket_evidence WHERE id=$1 AND ticket_id=$2',[req.params.evidenceId,req.params.id])).rows[0];
  if(!e?.storage_path)return res.status(404).json({error:'Archivo no encontrado.'});
  if(!storage)return res.status(503).json({error:'El almacenamiento no está configurado.'});
  res.json({url:await storage.sign(e.storage_path),mime_type:e.mime_type,filename:e.original_name,expires_in:60});
}));

app.use((err, _req, res, _next) => {
  if([400,401,409,503].includes(err.status))return res.status(err.status).json({error:err.message});
  if (err.code === "23514" || err.code === "23503") return res.status(400).json({error:"Revisa la empresa, el folio y los responsables activos del catálogo."});
  console.error(err);
  if (err.code === "23505") return res.status(409).json({ error: "El registro ya existe." });
  res.status(500).json({ error: "Ocurrió un error interno. Intenta nuevamente." });
});

}
module.exports = registerApi;
