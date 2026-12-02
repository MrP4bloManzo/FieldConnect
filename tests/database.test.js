const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const sql=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
const {schemaBundle}=require('../src/database-schema');
const {resolvePeriod}=require('../src/analytics');

test('report dates use Mexico City calendar weeks and validate custom ranges',()=>{
  assert.deepEqual(resolvePeriod({period:'week'},new Date('2026-11-30T05:30:00Z')),{period:'week',from:'2026-11-23',to:'2026-11-29',group:'day',timezone:'America/Mexico_City'});
  assert.equal(resolvePeriod({period:'month'},new Date('2024-02-29T18:00:00Z')).to,'2024-02-29');
  assert.throws(()=>resolvePeriod({period:'custom',from:'2026-02-29',to:'2026-03-01'}));
  assert.throws(()=>resolvePeriod({period:'custom',from:'2026-11-30',to:'2026-11-01'}));
});

test('isolated schema preserves existing public tables and generates tracking',async()=>{
  const db=new PGlite();
  try {
    await db.exec('CREATE TABLE public.tickets(id uuid PRIMARY KEY, marker text);');
    await db.exec(schemaBundle('fieldconnect'));
    await db.exec("SET search_path TO fieldconnect;"+sql('seed-demo.sql'));
    assert.equal((await db.query("SELECT site_id FROM fieldconnect.tickets WHERE folio='FC-EJEMPLO-001'")).rows[0].site_id,'000001');
    assert.equal((await db.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='tickets' AND column_name='marker'")).rows.length,1);
  } finally { await db.close(); }
});

test('fresh database initializes and remains compatible with repeated initialization',async()=>{
  const db=new PGlite();
  try {
    await db.exec('BEGIN;'+sql('schema.sql')+sql('migration-v2.sql')+'COMMIT;');
    await db.exec(sql('seed-demo.sql'));
    await db.exec('BEGIN;'+sql('schema.sql')+sql('migration-v2.sql')+'COMMIT;');
    assert.equal((await db.query('SELECT count(*)::int n FROM tickets')).rows[0].n,1);
    await assert.rejects(db.query("INSERT INTO users(name,email,password_hash,role) VALUES('IDC','invalid@example.com','unused','idc')"));
  } finally { await db.close(); }
});

test('migration, catalogs, tracking and the two authorized logins',async t=>{
  const db=new PGlite();
  // Start with the previous schema and existing assignments, not an empty-only migration.
  await db.exec(sql('schema.sql').replace("('admin','director')","('admin','logistics','idc')"));
  await db.exec(`INSERT INTO users(id,name,email,password_hash,role) VALUES
    (10,'Admin','admin@example.com','unused','admin'),
    (20,'Apoyo anterior','support@example.com','unused','logistics'),
    (30,'IDC anterior','field@example.com','unused','idc');
    INSERT INTO tickets(folio,client,project,site_id,service_type,site_name,region,address,scope,logistics_owner,idc_owner)
    VALUES('OLD-001','Empresa anterior','Proyecto','000041','Servicio','Sitio','Colima','Domicilio','Alcance',20,30);`);
  await db.exec(sql('migration-v2.sql')); await db.exec(sql('migration-web.sql')); await db.exec(sql('migration-analytics.sql'));
  await db.exec(sql('migration-v2.sql')); await db.exec(sql('migration-web.sql')); await db.exec(sql('migration-analytics.sql'));
  await t.test('migration preserves history, maps personnel and disables legacy accounts',async()=>{
    const old=(await db.query('SELECT t.site_id,a.name support,i.name field FROM tickets t JOIN employees a ON a.id=t.logistics_owner JOIN employees i ON i.id=t.idc_owner')).rows[0];
    assert.deepEqual(old,{site_id:'000041',support:'Apoyo anterior',field:'IDC anterior'});
    assert.equal((await db.query("SELECT count(*)::int n FROM users WHERE active AND role IN ('logistics','idc')")).rows[0].n,0);
    assert.equal((await db.query('SELECT count(*)::int n FROM employees')).rows[0].n,2);
  });
  await db.exec(sql('seed-demo.sql')); await db.exec(sql('seed-demo.sql'));
  await t.test('sample data is idempotent and tables have RLS',async()=>{
    assert.equal((await db.query("SELECT count(*)::int n FROM tickets WHERE folio='FC-EJEMPLO-001'")).rows[0].n,1);
    assert.equal((await db.query("SELECT count(*)::int n FROM pg_class WHERE relname IN ('users','companies','employees','tickets','ticket_events','ticket_notes','ticket_evidence') AND relrowsecurity")).rows[0].n,7);
  });
  const bcrypt=require('bcryptjs'); const jwt=require('jsonwebtoken');
  const password='Test-password-2026!';const hash=await bcrypt.hash(password,4);
  await db.query("UPDATE users SET password_hash=$1",[hash]);
  await db.query("INSERT INTO users(name,email,password_hash,role) VALUES('Director','director@example.com',$1,'director')",[hash]);
  // Connect the real HTTP handlers to an isolated PostgreSQL engine.
  process.env.JWT_SECRET='test-secret-for-fieldconnect-at-least-32-characters';
  const {pool}=require('../src/db');
  pool.query=(...args)=>db.query(...args).then(r=>({...r,rowCount:r.affectedRows ?? r.rows.length}));
  pool.connect=async()=>({query:pool.query,release(){}});
  const networkFetch=global.fetch,objects=new Map();let storageFails=false,onStorageUpload=null,reserved=0;
  pool.connect=async()=>{reserved++;return {query:pool.query,release(){reserved--;}};};
  process.env.SUPABASE_URL='https://storage.test';process.env.SUPABASE_SERVICE_ROLE_KEY='test-server-key';
  global.fetch=async(url,options)=>{
    assert.ok(String(url).startsWith('https://storage.test/storage/v1/'));
    if(storageFails)return new Response('{}',{status:503});
    if(String(url).includes('/bucket/'))return Response.json({public:false});
    const key=String(url).split('/object/')[1];
    if(key.startsWith('sign/'))return Response.json({signedURL:'/object/sign/'+key.slice(5)+'?token=test'});
    if(options.method==='DELETE'){for(const path of JSON.parse(options.body).prefixes)objects.delete('fieldconnect-evidence/'+path);return Response.json({});}
    if(onStorageUpload)await onStorageUpload();
    objects.set(key,{bytes:options.body,mime:options.headers['Content-Type']});return Response.json({});
  };
  const app=require('../src/server');
  global.fetch=networkFetch;
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const api=async(url,method='GET',body,token,extraHeaders={})=>{
    const r=await fetch(origin+url,{method,headers:{'Content-Type':'application/json',...(url==='/api/tickets'&&method==='POST'?{'Idempotency-Key':require('node:crypto').randomUUID()}:{}),...(token?{Authorization:`Bearer ${token}`} : {}),...extraHeaders},body:body?JSON.stringify(body):undefined});
    return {status:r.status,...await r.json()};
  };
  try {
    let admin,director;
    await t.test('unknown web paths serve the branded 404 while unknown API paths return JSON',async()=>{
      const page=await fetch(origin+'/ruta-que-no-existe/prueba');assert.equal(page.status,404);assert.match(await page.text(),/Esta página no existe/);
      const missing=await api('/api/no-existe');assert.equal(missing.status,404);assert.equal(missing.error,'Ruta no encontrada.');
    });
    await t.test('only admin/director can log in; stale legacy tokens are rejected',async()=>{
      admin=await api('/api/auth/login','POST',{email:'admin@example.com',password});assert.equal(admin.status,200);
      director=await api('/api/auth/login','POST',{email:'director@example.com',password});assert.equal(director.status,200);
      for(const email of ['support@example.com','field@example.com']) assert.equal((await api('/api/auth/login','POST',{email,password})).status,401);
      const stale=jwt.sign({id:20,role:'logistics'},process.env.JWT_SECRET);
      assert.equal((await api('/api/tickets','GET',null,stale)).status,401);
      assert.equal((await api('/api/tickets')).status,401);
      assert.equal((await api('/api/users','POST',{name:'Invalid',email:'new@example.com',password,role:'idc'},admin.token)).status,403);
    });
    await t.test('director manages accounts, revokes sessions and protects own access',async()=>{
      assert.equal((await api('/api/personnel','GET',null,admin.token)).status,403);
      assert.equal((await api('/api/personnel','GET',null,director.token)).status,200);
      const body={name:'Nueva administradora',email:'new@example.com',password,role:'admin'};
      const made=await api('/api/users','POST',body,director.token);assert.equal(made.status,201,made.error);
      const url='/api/users/'+made.user.id;
      const login=await api('/api/auth/login','POST',{email:body.email,password});assert.equal(login.status,200);
      assert.equal((await api(url,'PATCH',body,admin.token)).status,403);
      assert.equal((await api(url,'PATCH',{...body,name:'Nombre editado',password:'short'},director.token)).status,400);
      assert.equal((await api(url,'PATCH',{...body,name:'Nombre editado',active:true},director.token)).status,200);
      assert.equal((await api('/api/auth/me','GET',null,login.token)).status,401);
      const updated=await api('/api/auth/login','POST',{email:body.email,password});assert.equal(updated.status,200);
      assert.equal((await api(url,'DELETE',null,admin.token)).status,403);
      assert.equal((await api(url,'PATCH',{active:false},admin.token)).status,403);
      assert.equal((await api(url,'PATCH',{active:true},admin.token)).status,403);
      assert.equal((await api(url,'DELETE',null,director.token)).status,200);
      assert.equal((await api('/api/auth/me','GET',null,updated.token)).status,401);
      assert.equal((await api('/api/auth/login','POST',{email:body.email,password})).status,401);
      const people=await api('/api/personnel','GET',null,director.token);assert.equal(people.users.find(x=>x.id===made.user.id).active,false);
      assert.equal((await api(url,'PATCH',{...body,active:true},director.token)).status,200);
      assert.equal((await api('/api/users/'+director.user.id,'DELETE',null,director.token)).status,409);
      assert.equal((await api('/api/users/'+director.user.id,'PATCH',{...body,email:'director@example.com'},director.token)).status,409);
      assert.equal((await api('/api/users/99999','DELETE',null,director.token)).status,404);
      assert.equal((await api('/api/users','POST',{...body,email:'bad'},director.token)).status,400);
    });
    await t.test('director edits and archives operational staff without losing assignments',async()=>{
      const body={name:'Ingeniero CRUD',kind:'logistics',email:'engineer@example.com',phone:'3121234567'};
      const made=await api('/api/employees','POST',body,director.token);assert.equal(made.status,201,made.error);
      const url='/api/employees/'+made.employee.id;
      assert.equal((await api(url,'PATCH',{...body,name:'Editado'},admin.token)).status,403);
      assert.equal((await api(url,'PATCH',{active:false},admin.token)).status,403);
      assert.equal((await api(url,'PATCH',{active:true},admin.token)).status,403);
      assert.equal((await api(url,'PATCH',{...body,name:'Editado'},director.token)).status,200);
      assert.equal((await api(url,'PATCH',{...body,kind:'idc',coverage_states:['Colima']},director.token)).status,400);
      assert.equal((await api(url,'DELETE',null,admin.token)).status,403);
      assert.equal((await api(url,'DELETE',null,director.token)).status,200);
      let d=await api('/api/catalogs','GET',null,director.token);const person=d.employees.find(x=>x.id===made.employee.id);assert.equal(person.name,'Editado');assert.equal(person.active,false);
      assert.equal((await api(url,'PATCH',{active:true},director.token)).status,200);
      assert.equal((await api('/api/employees/99999','DELETE',null,director.token)).status,404);
    });
    const catalogs=await api('/api/catalogs','GET',null,admin.token);
    const company=catalogs.companies.find(x=>x.name==='Empresa anterior');
    const support=catalogs.employees.find(x=>x.kind==='logistics');const field=catalogs.employees.find(x=>x.kind==='idc');
    const body={company_id:company.id,logistics_owner:support.id,idc_owner:field.id,project:'Proyecto',service_type:'Inspección',site_name:'Sitio',region:'Colima',address:'Domicilio',scope:'Pruebas',access_folio:'ENT-123',site_id:'INJECTED'};
    let ticket;
    await t.test('personnel audit records before and after values without secrets and is director-only',async()=>{
      assert.equal((await api('/api/personnel/events')).status,401);
      assert.equal((await api('/api/personnel/events','GET',null,admin.token)).status,403);
      const audit=await api('/api/personnel/events','GET',null,director.token);assert.equal(audit.status,200,audit.error);
      assert.ok(audit.events.some(x=>x.action==='created'));assert.ok(audit.events.some(x=>x.action==='deactivated'));assert.ok(audit.events.some(x=>x.action==='reactivated'));
      const renamed=audit.events.find(x=>x.target_type==='users'&&x.before_data?.name==='Nueva administradora'&&x.after_data?.name==='Nombre editado');
      assert.ok(renamed);assert.equal(renamed.actor_id,director.user.id);assert.equal(renamed.actor_name,'Director');assert.ok(renamed.created_at);
      const raw=JSON.stringify(audit.events);assert.ok(!raw.includes(password));assert.ok(!raw.includes('password_hash'));assert.ok(!raw.includes('session_version'));assert.ok(!raw.includes(hash));
      const count=(await db.query('SELECT count(*)::int n FROM personnel_events')).rows[0].n;
      const url='/api/employees/'+field.id;
      const snapshot=(await api('/api/catalogs','GET',null,director.token)).employees.find(x=>x.id===field.id);
      assert.equal((await api(url,'PATCH',{coverage_states:['Inventado']},director.token)).status,400);
      assert.equal((await db.query('SELECT count(*)::int n FROM personnel_events')).rows[0].n,count);
      assert.equal((await api(url,'PATCH',{coverage_states:['Colima','Jalisco']},admin.token)).status,200);
      const coverage=(await api('/api/personnel/events?type=employees&target_id='+field.id,'GET',null,director.token)).events[0];
      assert.deepEqual(coverage.before_data.coverage_states,snapshot.coverage_states);assert.deepEqual(coverage.after_data.coverage_states,['Colima','Jalisco']);assert.equal(coverage.actor_id,admin.user.id);
      assert.equal((await api('/api/personnel/events?before=bad','GET',null,director.token)).status,400);
      await db.query("INSERT INTO personnel_events(actor_id,actor_name,actor_role,target_type,target_id,action,after_data) SELECT $1,'Director','director','employees',99999,'updated','{}'::jsonb FROM generate_series(1,51)",[director.user.id]);
      const page=await api('/api/personnel/events?type=employees&target_id=99999','GET',null,director.token);assert.equal(page.events.length,50);assert.ok(page.next_before);
      const next=await api('/api/personnel/events?type=employees&target_id=99999&before='+page.next_before,'GET',null,director.token);assert.equal(next.events.length,1);assert.equal(next.next_before,null);assert.ok(!page.events.some(x=>x.id===next.events[0].id));
    });
    await t.test('tracking ignores manual SITE ID and advances per company with assignments',async()=>{
      const first=await api('/api/tickets','POST',body,admin.token);assert.equal(first.status,201);ticket=first.ticket;
      assert.equal(ticket.site_id,'000042');assert.equal(ticket.client,'Empresa anterior');assert.equal(ticket.access_folio,'ENT-123');assert.equal(ticket.status,'assigned');
      const second=await api('/api/tickets','POST',body,director.token);assert.equal(second.ticket.site_id,'000043');
      const other=await api('/api/companies','POST',{name:'Otra empresa'},admin.token);assert.equal(other.status,201);
      const third=await api('/api/tickets','POST',{...body,company_id:other.company.id},admin.token);assert.equal(third.ticket.site_id,'000001');
      const detail=await api('/api/tickets/'+ticket.id,'GET',null,director.token);assert.equal(detail.ticket.logistics_owner_name,support.name);assert.equal(detail.ticket.idc_owner_name,field.name);
      await assert.rejects(db.query("UPDATE tickets SET site_id='999999' WHERE id=$1",[ticket.id]));
    });
    await t.test('ticket editing preserves identity, audits changes and rejects stale or invalid edits',async()=>{
      const route='/api/tickets/'+ticket.id;
      const load=async()=>(await api(route,'GET',null,admin.token)).ticket;
      const initial=await load();assert.ok(initial.edit_version);
      const replacement=await api('/api/employees','POST',{name:'IDC de reemplazo',kind:'idc',coverage_states:['Colima']},admin.token);
      assert.equal(replacement.status,201,replacement.error);
      const change={edit_version:initial.edit_version,reason:'Cambio de agenda y cobertura',project:'Proyecto actualizado',scheduled_at:'2026-12-15T18:30:00.000Z',idc_owner:String(replacement.employee.id)};
      assert.equal((await api(route,'PATCH',change)).status,401);
      assert.equal((await api(route,'PATCH',{...change,reason:''},admin.token)).status,400);
      assert.equal((await api(route,'PATCH',{...change,site_id:'changed'},admin.token)).status,400);
      assert.equal((await api(route,'PATCH',{...change,idc_owner:String(support.id)},admin.token)).status,400);
      assert.equal((await api(route,'PATCH',{...change,scheduled_at:'2026-12-15T12:30'},admin.token)).status,400);
      assert.equal((await api(route,'PATCH',change,admin.token)).status,200);
      let current=await load();assert.equal(current.site_id,initial.site_id);assert.equal(current.client,initial.client);assert.equal(current.folio,initial.folio);
      assert.equal(current.project,change.project);assert.equal(String(current.idc_owner),change.idc_owner);assert.equal(new Date(current.scheduled_at).toISOString(),change.scheduled_at);
      assert.equal((await api(route,'PATCH',{...change,project:'Sobrescritura'},director.token)).status,409);
      const detail=await api(route,'GET',null,director.token),audit=detail.events.find(x=>x.event_type==='ticket_updated');
      assert.equal(audit.actor_id,admin.user.id);assert.equal(audit.details.reason,change.reason);assert.equal(audit.details.before.project,initial.project);assert.equal(audit.details.after.project,change.project);
      await api('/api/employees/'+replacement.employee.id,'DELETE',{},director.token);
      assert.equal((await api(route,'PATCH',{edit_version:current.edit_version,reason:'Retirar agenda',scheduled_at:null,idc_owner:String(current.idc_owner)},director.token)).status,200);
      current=await load();assert.equal(current.scheduled_at,null);
      assert.equal((await api(route,'PATCH',{edit_version:current.edit_version,reason:'Restaurar asignación original',idc_owner:String(field.id)},director.token)).status,200);
      current=await load();
      await api(route+'/release','POST',{},admin.token);
      assert.equal((await api(route,'PATCH',{edit_version:current.edit_version,reason:'Versión anterior',project:'Viejo'},admin.token)).status,409);
      await api(route+'/status','POST',{status:'cancelled',reason:'Fin de prueba'},admin.token);
      assert.equal((await api(route,'PATCH',{edit_version:(await load()).edit_version,reason:'Cerrado',project:'Cerrado'},admin.token)).status,409);
      // Restore this shared fixture for the existing execution tests only.
      await db.query("UPDATE tickets SET status='assigned',logistics_status='in_coordination' WHERE id=$1",[ticket.id]);
    });
    await t.test('private file evidence validates content, enforces auth and cleans storage on rollback',async()=>{
      const url='/api/tickets/'+ticket.id+'/evidence/upload';
      const body={label:'Reporte privado',filename:'reporte.pdf',mime_type:'application/pdf',data:Buffer.from('%PDF-1.4\n%%EOF').toString('base64')};
      assert.equal((await api(url,'POST',body)).status,401);
      assert.equal((await api(url,'POST',{...body,data:Buffer.from('<script>bad</script>').toString('base64')},admin.token)).status,400);
      assert.equal((await api(url,'POST',{...body,filename:'file.png'},admin.token)).status,400);
      assert.equal((await api(url,'POST',{...body,data:Buffer.alloc(5*1024*1024+1).toString('base64')},admin.token)).status,400);
      storageFails=true;assert.equal((await api(url,'POST',body,admin.token)).status,503);storageFails=false;
      const made=await api(url,'POST',body,admin.token);assert.equal(made.status,201,made.error);assert.equal(objects.size,1);
      const access='/api/tickets/'+ticket.id+'/evidence/'+made.evidence.id+'/access';
      assert.equal((await api(access)).status,401);
      const signed=await api(access,'GET',null,director.token);assert.equal(signed.status,200,signed.error);assert.equal(signed.expires_in,60);assert.match(signed.url,/storage\.test\/storage\/v1\/object\/sign\//);
      assert.equal((await api('/api/tickets/999999999/evidence/'+made.evidence.id+'/access','GET',null,director.token)).status,404);
      assert.equal((await api('/api/tickets/bad/evidence/'+made.evidence.id+'/access','GET',null,director.token)).status,400);
      const details=await api('/api/tickets/'+ticket.id,'GET',null,director.token);assert.ok(details.evidence.find(x=>x.id===made.evidence.id).storage_path);assert.ok(details.events.some(x=>x.event_type==='evidence_uploaded'));
      await db.exec("CREATE FUNCTION reject_test_upload() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.label='Fallo controlado' THEN RAISE EXCEPTION 'rollback test' USING ERRCODE='23514'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_test_upload BEFORE INSERT ON ticket_evidence FOR EACH ROW EXECUTE FUNCTION reject_test_upload();");
      assert.equal((await api(url,'POST',{...body,label:'Fallo controlado'},admin.token)).status,400);assert.equal(objects.size,1);
      await db.exec('DROP TRIGGER reject_test_upload ON ticket_evidence; DROP FUNCTION reject_test_upload();');
    });
    await t.test('invalid/inactive personnel and missing folio do not consume tracking numbers',async()=>{
      assert.equal((await api('/api/tickets','POST',{...body,access_folio:''},admin.token)).status,400);
      assert.equal((await api('/api/tickets','POST',{...body,logistics_owner:field.id},admin.token)).status,400);
      await api('/api/employees/'+support.id,'PATCH',{active:false},director.token);
      assert.equal((await api('/api/tickets','POST',body,admin.token)).status,400);
      await api('/api/employees/'+support.id,'PATCH',{active:true},director.token);
      assert.equal((await api('/api/tickets','POST',body,admin.token)).ticket.site_id,'000044');
    });
    await t.test('authorized profiles complete coordination, execution, checklist and evidence',async()=>{
      const route='/api/tickets/'+ticket.id;
      assert.equal((await api(route+'/status','POST',{status:'in_progress'},admin.token)).status,409);
      assert.equal((await api(route+'/release','POST',{},admin.token)).status,200);
      assert.equal((await api(route+'/status','POST',{status:'in_progress'},admin.token)).status,200);
      assert.equal((await api(route+'/status','POST',{status:'completed',result:'Listo'},director.token)).status,400);
      assert.equal((await api(route+'/checklist','PUT',{checklist:Array(6).fill(true)},admin.token)).status,200);
      assert.equal((await api(route+'/evidence','POST',{label:'Reporte',url:'https://example.com/report'},admin.token)).status,201);
      assert.equal((await api(route+'/status','POST',{status:'completed',result:'Conectividad validada'},director.token)).status,200);
      assert.equal((await api(route+'/evidence/upload','POST',{label:'cerrado',filename:'x.pdf',mime_type:'application/pdf',data:Buffer.from('%PDF-1.4').toString('base64')},director.token)).status,409);
      assert.equal((await api(route+'/status','POST',{status:'in_progress'},admin.token)).status,409);
      const detail=await api(route,'GET',null,admin.token);assert.equal(detail.ticket.progress,100);assert.ok(detail.events.length>=5);
    });
    await t.test('free-text company names share tracking across case/spacing and failed tickets leave no orphan',async()=>{
      const a=await api('/api/tickets','POST',{...body,client:'  Empresa   Nueva  ',service_state:'Colima'},admin.token);assert.equal(a.status,201,a.error);assert.equal(a.ticket.client,'Empresa Nueva');assert.equal(a.ticket.site_id,'000001');
      const b=await api('/api/tickets','POST',{...body,client:'empresa nueva',service_state:'Jalisco'},admin.token);assert.equal(b.status,201,b.error);assert.equal(b.ticket.company_id,a.ticket.company_id);assert.equal(b.ticket.site_id,'000002');
      const failed=await api('/api/tickets','POST',{...body,client:'No debe persistir',logistics_owner:field.id},admin.token);assert.equal(failed.status,400);
      assert.equal((await db.query("SELECT count(*)::int n FROM companies WHERE name='No debe persistir'")).rows[0].n,0);
    });
    await t.test('IDC coverage accepts only Mexican states and edits preserve prior coverage on failure',async()=>{
      assert.equal(catalogs.states.length,32);
      assert.equal((await api('/api/employees','POST',{name:'IDC sin zona',kind:'idc'},admin.token)).status,400);
      const person=await api('/api/employees','POST',{name:'IDC de prueba',kind:'idc',coverage_states:['Colima','Jalisco']},admin.token);assert.equal(person.status,201,person.error);
      const url='/api/employees/'+person.employee.id;
      assert.equal((await api(url,'PATCH',{coverage_states:['Michoacán']},admin.token)).status,200);
      assert.equal((await api(url,'PATCH',{coverage_states:['Estado inventado']},admin.token)).status,400);
      const updated=await api('/api/catalogs','GET',null,director.token);
      assert.deepEqual(updated.employees.find(e=>e.id===person.employee.id).coverage_states,['Michoacán']);
      assert.equal((await api(url,'PATCH',{coverage_states:[]},admin.token)).status,400);
    });
    await t.test('analytics uses all matching tickets, inclusive Mexico dates and distinct closure/evaluation cohorts',async()=>{
      assert.equal((await api('/api/analytics')).status,401);
      const fixture=[
        ['2001-01-02T06:00:00Z','2001-01-03T18:00:00Z','satisfied'],
        ['2000-12-31T06:00:00Z','2001-01-03T06:00:00Z','unsatisfied'],
        ['2001-01-03T05:59:59Z',null,null],
        ['2001-01-04T06:00:00Z',null,null],
        ['2001-01-02T05:59:59Z',null,null],
        ['2001-01-03T06:00:00Z','2001-01-04T05:59:59Z',null]
      ];
      const ids=[];
      for(const [created,closed,satisfaction] of fixture){
        const made=await api('/api/tickets','POST',{...body,client:'Empresa analítica',service_type:'Cableado',service_state:'Colima'},admin.token);assert.equal(made.status,201,made.error);ids.push(made.ticket.id);
        await db.query("UPDATE tickets SET created_at=$1,closed_at=$2,satisfaction=$3,status=$4 WHERE id=$5",[created,closed,satisfaction,closed?'completed':'assigned',made.ticket.id]);
      }
      let d=await api('/api/analytics?period=custom&from=2001-01-02&to=2001-01-03','GET',null,director.token);assert.equal(d.status,200,d.error);
      assert.equal(d.summary.created,3);assert.equal(d.summary.closed,3);assert.equal(d.summary.open,1);assert.equal(d.summary.completion_rate,66.7);
      assert.equal(d.summary.satisfied,1);assert.equal(d.summary.unsatisfied,1);assert.equal(d.summary.unrated,1);assert.equal(d.summary.satisfaction_rate,50);assert.equal(d.summary.avg_resolution_hours,44);
      assert.equal(d.trend.reduce((sum,x)=>sum+x.created,0),3);assert.equal(d.trend.reduce((sum,x)=>sum+x.closed,0),3);
      assert.equal(d.types[0].label,'Cableado');assert.equal(d.states[0].label,'Colima');assert.equal(d.statuses.reduce((sum,x)=>sum+x.total,0),3);
      assert.equal((await api('/api/tickets/'+ids[2]+'/satisfaction','PUT',{satisfaction:'satisfied'},admin.token)).status,409);
      assert.equal((await api('/api/tickets/'+ids[5]+'/satisfaction','PUT',{satisfaction:'neutral',notes:'Atención aceptable'},admin.token)).status,200);
      d=await api('/api/analytics?period=custom&from=2001-01-02&to=2001-01-03','GET',null,admin.token);assert.equal(d.summary.evaluated,3);assert.equal(d.summary.satisfaction_rate,33.3);
      const empty=await api('/api/analytics?period=custom&from=1999-01-01&to=1999-01-02','GET',null,admin.token);assert.equal(empty.summary.created,0);assert.equal(empty.summary.satisfaction_rate,null);assert.equal(empty.summary.avg_resolution_hours,null);
      assert.equal((await api('/api/analytics?period=custom&from=2026-02-29&to=2026-03-01','GET',null,admin.token)).status,400);
      const prior=(await api('/api/tickets?page_size=1','GET',null,admin.token)).summary;
      await db.query("INSERT INTO tickets(folio,client,project,site_id,service_type,site_name,region,address,scope,company_id,access_folio,logistics_owner,idc_owner,created_at) SELECT 'BULK-'||n,'','BULK','','Cableado','Sitio','Colima','Domicilio','Alcance',$1,'ENT-BULK',$2,$3,'2002-01-02T18:00:00Z' FROM generate_series(1,305) n",[company.id,support.id,field.id]);
      const listed=await api('/api/tickets?q=BULK','GET',null,admin.token);assert.equal(listed.tickets.length,25);assert.equal(listed.pagination.total,305);
      assert.deepEqual(listed.summary,{...prior,total:prior.total+305,open:prior.open+305});
      const bulk=await api('/api/analytics?period=custom&from=2002-01-02&to=2002-01-02','GET',null,admin.token);assert.equal(bulk.summary.created,305);
    });
    await t.test('ticket pagination reaches all records, keeps global totals and handles bounds',async()=>{
      // Identical timestamps exercise the unique ID tie-breaker across page boundaries.
      await db.query("UPDATE tickets SET updated_at='2002-01-02T18:00:00Z' WHERE project='BULK'");
      const ids=[],summaries=[];
      for(let page=1;page<=4;page++){
        const d=await api('/api/tickets?q=BULK&page_size=100&page='+page,'GET',null,admin.token);assert.equal(d.status,200,d.error);
        assert.deepEqual(d.pagination,{page,page_size:100,total:305,total_pages:4});assert.equal(d.tickets.length,page===4?5:100);
        ids.push(...d.tickets.map(x=>x.id));summaries.push(d.summary);
      }
      assert.equal(new Set(ids).size,305);
      for(const s of summaries)assert.deepEqual(s,summaries[0]);
      const again=await api('/api/tickets?q=BULK&page_size=100&page=1','GET',null,director.token);assert.deepEqual(again.tickets.map(x=>x.id),ids.slice(0,100));
      const last=await api('/api/tickets?q=BULK&page_size=100&page=2147483647','GET',null,admin.token);assert.equal(last.pagination.page,4);assert.deepEqual(last.tickets.map(x=>x.id),ids.slice(300));
      const empty=await api('/api/tickets?q=NO-MATCH-XYZ-UNIQUE&page=999','GET',null,director.token);assert.equal(empty.status,200,empty.error);assert.deepEqual(empty.pagination,{page:1,page_size:25,total:0,total_pages:1});assert.deepEqual(empty.tickets,[]);assert.deepEqual(empty.summary,summaries[0]);
      const completed=await api('/api/tickets?status=completed&page_size=1','GET',null,admin.token);assert.equal(completed.pagination.total,completed.summary.done);assert.deepEqual(completed.summary,summaries[0]);
      for(const q of ['page=0','page=-1','page=1.5','page=2147483648','page=bad','page_size=0','page_size=101','page_size=1.5','page_size=','status=wrong'])assert.equal((await api('/api/tickets?'+q,'GET',null,admin.token)).status,400,q);
      assert.equal((await api('/api/tickets?page=2&page_size=100')).status,401);
    });
    await t.test('notifications deliver ticket events with private persistent read state and safe pagination',async()=>{
      assert.equal((await api('/api/notifications')).status,401);
      const a=await api('/api/notifications','GET',null,admin.token),d=await api('/api/notifications','GET',null,director.token);
      assert.equal(a.status,200,a.error);assert.equal(d.status,200,d.error);
      const created=a.notifications.find(n=>n.kind==='ticket_created');assert.ok(created);assert.equal(typeof created.id,'string');
      const status=a.notifications.find(n=>n.kind==='status_changed');assert.ok(status);assert.match(status.message,/ → /);
      assert.equal((await api('/api/notifications/'+created.id+'/read','PATCH',{},director.token)).status,404);
      const first=await api('/api/notifications/'+created.id+'/read','PATCH',{},admin.token);assert.equal(first.status,200);
      const second=await api('/api/notifications/'+created.id+'/read','PATCH',{},admin.token);assert.equal(second.notification.read_at,first.notification.read_at);
      const unread=await api('/api/notifications?unread=true','GET',null,admin.token);assert.ok(!unread.notifications.some(n=>n.id===created.id));assert.ok(unread.notifications.every(n=>!n.read_at));
      await api('/api/notifications/read-all','POST',{through_id:a.latest_id},admin.token);
      assert.equal((await api('/api/notifications','GET',null,admin.token)).unread_count,0);
      assert.equal((await api('/api/notifications','GET',null,director.token)).unread_count,d.unread_count);
      await db.query("INSERT INTO notifications(user_id,ticket_id,kind,source_key,title,message) SELECT $1,$2,'ticket_created','pagination-'||n,'Ticket creado','Prueba' FROM generate_series(1,105) n",[admin.user.id,created.ticket_id]);
      const ids=[];let before='';do{const page=await api('/api/notifications?unread=true'+(before?'&before='+before:''),'GET',null,admin.token);assert.equal(page.unread_count,105);assert.ok(page.notifications.length<=50);ids.push(...page.notifications.map(n=>n.id));before=page.next_before;}while(before);
      assert.equal(ids.length,105);assert.equal(new Set(ids).size,105);
      // A notification arriving after the displayed snapshot must stay unread.
      const snapshot=await api('/api/notifications','GET',null,admin.token);
      const newer=(await db.query("INSERT INTO notifications(user_id,ticket_id,kind,source_key,title,message) VALUES($1,$2,'ticket_created','new-arrival','Ticket creado','Prueba') RETURNING id",[admin.user.id,created.ticket_id])).rows[0];
      await api('/api/notifications/read-all','POST',{through_id:snapshot.latest_id},admin.token);
      assert.deepEqual((await api('/api/notifications?unread=true','GET',null,admin.token)).notifications.map(n=>n.id),[String(newer.id)]);
      for(const query of ['before=0','before=9223372036854775808','before=abc','unread=bad'])assert.equal((await api('/api/notifications?'+query,'GET',null,admin.token)).status,400);
      assert.equal((await api('/api/notifications/read-all','POST',{through_id:42},admin.token)).status,400);
      assert.equal((await db.query("SELECT relrowsecurity FROM pg_class WHERE relname='notifications'")).rows[0].relrowsecurity,true);
    });
    await t.test('deadline notifications deduplicate per schedule and disappear after rescheduling or closure',async()=>{
      const made=await api('/api/tickets','POST',{...body,scheduled_at:new Date(Date.now()+3600000).toISOString()},admin.token);assert.equal(made.status,201,made.error);
      const ticketId=String(made.ticket.id);
      const inbox=()=>api('/api/notifications','GET',null,admin.token);
      const reminder=data=>data.notifications.find(n=>n.ticket_id===ticketId&&n.kind==='due_soon');
      const first=reminder(await inbox());assert.ok(first);assert.equal(first.overdue,false);
      const timing=await inbox();assert.ok(Date.parse(timing.next_refresh_at)>Date.parse(timing.server_time));assert.ok(Date.parse(timing.next_refresh_at)<=Date.parse(made.ticket.scheduled_at));
      await api('/api/notifications/'+first.id+'/read','PATCH',{},admin.token);
      assert.ok(reminder(await inbox()).read_at);assert.equal(reminder(await inbox()).id,first.id);
      await db.query("UPDATE tickets SET scheduled_at=NOW()+INTERVAL '48 hours' WHERE id=$1",[ticketId]);assert.equal(reminder(await inbox()),undefined);
      await db.query("UPDATE tickets SET scheduled_at=NOW()-INTERVAL '1 hour' WHERE id=$1",[ticketId]);
      const overdue=reminder(await inbox());assert.ok(overdue.overdue);assert.notEqual(overdue.id,first.id);assert.equal(overdue.read_at,null);
      await db.query("UPDATE tickets SET status='cancelled' WHERE id=$1",[ticketId]);assert.equal(reminder(await inbox()),undefined);
      assert.equal((await db.query("SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND ticket_id=$2 AND kind='due_soon'",[admin.user.id,ticketId])).rows[0].n,2);
    });
    await t.test('idempotent ticket retries return the original record and reject changed payloads',async()=>{
      const key=require('node:crypto').randomUUID(),headers={'Idempotency-Key':key};
      const data={...body,client:'Empresa idempotente'};
      const first=await api('/api/tickets','POST',data,admin.token,headers);assert.equal(first.status,201,first.error);
      const retry=await api('/api/tickets','POST',Object.fromEntries(Object.entries(data).reverse()),admin.token,headers);
      assert.equal(retry.status,201,retry.error);assert.equal(retry.replayed,true);assert.equal(retry.ticket.id,first.ticket.id);
      assert.equal((await api('/api/tickets','POST',{...data,project:'Otro proyecto'},admin.token,headers)).status,409);
      assert.equal((await db.query("SELECT count(*)::int n FROM tickets WHERE client='Empresa idempotente'")).rows[0].n,1);
      assert.equal((await db.query("SELECT count(*)::int n FROM ticket_events WHERE ticket_id=$1 AND event_type='ticket_created'",[first.ticket.id])).rows[0].n,1);
      assert.equal((await api('/api/tickets','POST',data,admin.token,{'Idempotency-Key':''})).status,400);
      assert.equal((await api('/api/tickets','POST',data,director.token,headers)).status,201);
    });
    await t.test('uploads release database connections during storage IO and reject concurrent closure',async()=>{
      const made=await api('/api/tickets','POST',{...body,client:'Empresa carga simultánea'},admin.token);assert.equal(made.status,201,made.error);
      const before=objects.size;
      onStorageUpload=async()=>{assert.equal(reserved,0,'No transaction or reservation during network upload');await db.query("UPDATE tickets SET status='cancelled' WHERE id=$1",[made.ticket.id]);};
      try{
        const result=await api('/api/tickets/'+made.ticket.id+'/evidence/upload','POST',{label:'Carga concurrente',filename:'prueba.pdf',mime_type:'application/pdf',data:Buffer.from('%PDF-1.4').toString('base64')},admin.token);
        assert.equal(result.status,409,result.error);assert.equal(objects.size,before);
        assert.equal((await db.query('SELECT count(*)::int n FROM ticket_evidence WHERE ticket_id=$1',[made.ticket.id])).rows[0].n,0);
      }finally{onStorageUpload=null;}
    });
    await t.test('a lost COMMIT acknowledgement never deletes already registered evidence',async()=>{
      const made=await api('/api/tickets','POST',{...body,client:'Empresa respuesta perdida'},admin.token);
      const originalConnect=pool.connect;let armed=false;
      pool.connect=async()=>{const c=await originalConnect();return {release:()=>c.release(),query:async(...args)=>{const r=await c.query(...args);if(armed&&args[0]==='COMMIT'){armed=false;throw Error('Simulated lost COMMIT acknowledgement');}return r;}};};
      onStorageUpload=async()=>{armed=true;};
      try{
        const result=await api('/api/tickets/'+made.ticket.id+'/evidence/upload','POST',{label:'Confirmación perdida',filename:'prueba.pdf',mime_type:'application/pdf',data:Buffer.from('%PDF-1.4').toString('base64')},admin.token);
        assert.equal(result.status,500);
        const evidence=(await db.query('SELECT storage_path FROM ticket_evidence WHERE ticket_id=$1',[made.ticket.id])).rows[0];assert.ok(evidence);
        assert.ok(objects.has('fieldconnect-evidence/'+evidence.storage_path));
      }finally{onStorageUpload=null;pool.connect=originalConnect;}
    });
    await t.test('reconciliation cleans expired orphan uploads and preserves registered evidence',async()=>{
      const orphan=ticket.id+'/orphan-test.pdf',registered=(await db.query('SELECT storage_path FROM ticket_evidence WHERE storage_path IS NOT NULL LIMIT 1')).rows[0].storage_path;
      objects.set('fieldconnect-evidence/'+orphan,{bytes:new Uint8Array([1]),mime:'application/pdf'});
      for(const path of [orphan,registered])await db.query("INSERT INTO evidence_uploads(storage_path,ticket_id,requested_by,expires_at) VALUES($1,$2,$3,NOW()-INTERVAL '1 hour') ON CONFLICT(storage_path) DO UPDATE SET state='pending',expires_at=NOW()-INTERVAL '1 hour'",[path,ticket.id,admin.user.id]);
      assert.equal((await api('/api/auth/me','GET',null,director.token)).status,200);
      for(let i=0;i<50&&objects.has('fieldconnect-evidence/'+orphan);i++)await new Promise(resolve=>setTimeout(resolve,20));
      assert.equal(objects.has('fieldconnect-evidence/'+orphan),false);assert.equal(objects.has('fieldconnect-evidence/'+registered),true);
      assert.equal((await db.query('SELECT count(*)::int n FROM evidence_uploads WHERE storage_path=$1',[orphan])).rows[0].n,0);
      await db.query("UPDATE evidence_uploads SET state='finalized' WHERE storage_path=$1",[registered]);
    });
    await t.test('browser sessions use HttpOnly cookies and logout revokes only the current session',async()=>{
      const browserHeaders={'Content-Type':'application/json','X-FC-Client':'browser','X-FC-CSRF':'1',Origin:'http://localhost:3000'};
      const response=await fetch(origin+'/api/auth/login',{method:'POST',headers:browserHeaders,body:JSON.stringify({email:'admin@example.com',password})});
      const login=await response.json(),setCookie=response.headers.get('set-cookie');assert.equal(response.status,200);assert.equal(login.token,undefined);assert.equal(login.authenticated,true);assert.match(setCookie,/HttpOnly/);
      const cookie=setCookie.split(';')[0],headers={...browserHeaders,Cookie:cookie};
      assert.equal((await api('/api/auth/me','GET',null,null,headers)).status,200);
      assert.equal((await api('/api/auth/me','GET',null,null,{Cookie:cookie})).status,401);
      assert.equal((await api('/api/auth/logout','POST',{},null,headers)).status,200);
      assert.equal((await api('/api/auth/me','GET',null,null,headers)).status,401);
      assert.equal((await api('/api/auth/me','GET',null,admin.token)).status,200,'Other devices stay signed in');
      const session=(await db.query('SELECT token_hash FROM auth_sessions WHERE id=$1',[admin.token.split('.')[1]])).rows[0];assert.equal(session.token_hash.length,64);assert.ok(!session.token_hash.includes(admin.token));
    });
    await t.test('socket tickets are single-use and revoked sessions cannot reconnect',async()=>{
      const crypto=require('node:crypto');
      const auth=require('../src/session-auth')({pool,randomUUID:crypto.randomUUID,digest:async value=>crypto.createHash('sha256').update(value).digest('hex')});
      const login=await api('/api/auth/login','POST',{email:'admin@example.com',password});
      const ticket=await api('/api/auth/socket-token','POST',{},login.token);assert.equal(ticket.status,200);
      const connection=auth.socketAuthenticator();assert.ok(await connection(ticket.token));
      assert.equal(await auth.socketAuthenticator()(ticket.token),null);
      assert.equal((await api('/api/auth/me','GET',null,ticket.token)).status,401,'Socket tickets cannot call REST');
      assert.equal((await api('/api/auth/logout','POST',{},login.token)).status,200);
      assert.equal(await connection(ticket.token),null);
      assert.equal((await api('/api/auth/me','GET',null,login.token)).status,401);
      assert.match(auth.cookie('test'),/Secure; SameSite=None; Partitioned/);
    });
    await t.test('failed login sources do not lock the same account from a different source',async()=>{
      const createRouter=require('../src/fetch-router'),crypto=require('node:crypto');
      const router=createRouter(),auth=require('../src/session-auth')({pool,randomUUID:crypto.randomUUID,digest:async v=>crypto.createHash('sha256').update(v).digest('hex')});
      require('../src/api')(router,{pool,auth,bcrypt,analytics:require('../src/analytics'),randomUUID:crypto.randomUUID});
      const login=async(ip,pass)=>router.handle(new Request('https://api.test/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':ip},body:JSON.stringify({email:'admin@example.com',password:pass})}),'/api/auth/login');
      for(let i=0;i<5;i++)assert.equal((await login('198.51.100.1','Wrong-password')).status,401);
      const blocked=await login('198.51.100.1',password);assert.equal(blocked.status,429);assert.ok(blocked.headers.get('retry-after'));
      assert.equal((await login('198.51.100.2',password)).status,200);
    });
    await t.test('changing a password invalidates previous sessions',async()=>{
      const changed=await api('/api/auth/password','POST',{current_password:password,new_password:'New-test-password-2026!'},director.token);
      assert.equal(changed.status,200);
      const passwordEvent=(await db.query("SELECT before_data,after_data,credential_changed FROM personnel_events WHERE target_type='users' AND target_id=$1 AND action='password_changed' ORDER BY id DESC LIMIT 1",[director.user.id])).rows[0];
      assert.equal(passwordEvent.credential_changed,true);assert.ok(!JSON.stringify(passwordEvent).includes('New-test-password'));
      assert.equal((await api('/api/tickets','GET',null,director.token)).status,401);
      assert.equal((await api('/api/auth/login','POST',{email:'director@example.com',password:'New-test-password-2026!'})).status,200);
      assert.equal((await api('/api/auth/login','POST',{email:'director@example.com',password})).status,401);
    });
    await t.test('repeated failed logins are rate limited',async()=>{
      for(let i=0;i<5;i++)assert.equal((await api('/api/auth/login','POST',{email:'missing@example.com',password})).status,401);
      assert.equal((await api('/api/auth/login','POST',{email:'missing@example.com',password})).status,429);
    });
  } finally { await new Promise(resolve=>server.close(resolve));await pool.end();await db.close(); }
});
