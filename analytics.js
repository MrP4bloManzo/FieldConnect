function analyticsDateLabel(value) {
  return new Date(value+'T12:00:00Z').toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric',timeZone:'America/Mexico_City'});
}
async function showAnalytics() {
  const q=state.analyticsQuery;
  document.getElementById('workspace-main').innerHTML=`
    <div class="heading-row report-heading"><div><div class="eyebrow">Inteligencia operativa</div><h1>La operación, en perspectiva.</h1><p>Consulta volumen, avance, tiempos de cierre y satisfacción de tus servicios.</p></div><span class="report-mark">FC / Analítica</span></div>
    <form id="analytics-form" class="report-filters panel">
      <label>Periodo<select name="period" id="analytics-period">${[['week','Semana actual'],['month','Mes actual'],['custom','Rango de fechas'],['all','Todo el historial']].map(([k,v])=>`<option value="${k}"${q.period===k?' selected':''}>${v}</option>`).join('')}</select></label>
      <label class="custom-date"${q.period!=='custom'?' hidden':''}>Desde<input type="date" name="from" value="${esc(q.from||'')}"${q.period==='custom'?' required':''}></label>
      <label class="custom-date"${q.period!=='custom'?' hidden':''}>Hasta<input type="date" name="to" value="${esc(q.to||'')}"${q.period==='custom'?' required':''}></label>
      <label>Agrupar tendencia<select name="group"><option value="">Automático</option>${[['day','Por día'],['week','Por semana'],['month','Por mes']].map(([k,v])=>`<option value="${k}"${q.group===k?' selected':''}>${v}</option>`).join('')}</select></label>
      <button class="primary" type="submit">Aplicar periodo</button><button class="primary" type="button" data-act="analytics-pdf" id="analytics-pdf" disabled>Generar reporte PDF</button><button class="secondary" type="button" data-act="analytics-csv" id="analytics-export" disabled>Descargar CSV</button>
      <p class="error span-full" id="analytics-error" role="alert"></p>
    </form><p class="report-period" id="analytics-period-caption" role="status">Consultando el periodo…</p><div id="analytics-content" aria-live="polite"></div>`;
  await loadAnalytics(q);
}
async function loadAnalytics(query) {
  const request=++state.analyticsRequest;
  const error=document.getElementById('analytics-error');if(error)error.textContent='';
  const exportButtons=['analytics-export','analytics-pdf'].map(id=>document.getElementById(id)).filter(Boolean);exportButtons.forEach(button=>button.disabled=true);
  const submit=document.querySelector('#analytics-form button[type="submit"]');if(submit)submit.disabled=true;
  const content=document.getElementById('analytics-content');if(content){content.setAttribute('aria-busy','true');content.innerHTML=loadingMarkup('Preparando indicadores y reportes',true);}
  try {
    const params=new URLSearchParams(Object.entries(query).filter(([,v])=>v));
    const d=await api('/api/analytics?'+params);
    if(state.view!=='analytics'||request!==state.analyticsRequest)return;
    state.analyticsData=d;state.analyticsQuery={...query,from:d.period.from,to:d.period.to};
    document.getElementById('analytics-period-caption').textContent=analyticsDateLabel(d.period.from)+' — '+analyticsDateLabel(d.period.to)+' · Hora de Ciudad de México';
    document.getElementById('analytics-content').innerHTML=analyticsContent(d);
    exportButtons.forEach(button=>button.disabled=false);
    return d;
  }catch(err){
    if(state.view!=='analytics'||request!==state.analyticsRequest)return;
    state.analyticsData=null;
    if(error)error.textContent=err.message;
    if(content)content.innerHTML=errorPanel(err,{retry:'retry-analytics'});
    const caption=document.getElementById('analytics-period-caption');if(caption)caption.textContent='Reporte sin actualizar';
  }finally{if(request===state.analyticsRequest){if(submit?.isConnected)submit.disabled=false;if(content?.isConnected)content.removeAttribute('aria-busy');}}
}

let pdfAssetsPromise=null,pdfSnapshot=null,pdfRuntimePromise=null,pdfConfigurationPending=false;
function loadPdfScript(src,ready){
  if(ready())return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src=src;script.async=true;
    let settled=false;
    const timer=window.setTimeout(()=>finish(new Error('La carga del generador PDF tardó demasiado. Vuelve a pulsar Generar reporte PDF para reintentar.')),20000);
    function finish(error){
      if(settled)return;settled=true;
      window.clearTimeout(timer);script.onload=null;script.onerror=null;
      if(error){script.remove();reject(error);}else resolve();
    }
    script.onload=()=>finish(ready()?null:new Error('No se pudo preparar el generador PDF. Vuelve a intentarlo.'));
    script.onerror=()=>finish(new Error('No se pudo cargar el generador PDF. Revisa tu conexión y vuelve a intentarlo.'));
    document.head.appendChild(script);
  });
}
function ensureReportRuntime(){
  if(!pdfRuntimePromise)pdfRuntimePromise=(async()=>{
    await loadPdfScript('./vendor/jspdf.umd.min.js',()=>typeof window.jspdf?.jsPDF==='function');
    await loadPdfScript('./vendor/jspdf.plugin.autotable.min.js',()=>typeof window.jspdf?.jsPDF?.API?.autoTable==='function');
    await loadPdfScript('./report-pdf.js?v=lazy-pdf-18',()=>typeof window.FieldConnectPDF?.buildReport==='function');
    return window.FieldConnectPDF;
  })().catch(error=>{pdfRuntimePromise=null;throw error;});
  return pdfRuntimePromise;
}
async function reportAssets(){
  if(!pdfAssetsPromise)pdfAssetsPromise=Promise.all(['./assets/report-logo.png','./assets/fonts/NotoSans-Regular.ttf','./assets/fonts/NotoSans-Bold.ttf'].map(async url=>{
    const response=await fetch(url);if(!response.ok)throw new Error('No se pudieron cargar el logo o las fuentes del reporte.');
    const bytes=new Uint8Array(await response.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);
  })).then(([logo,regular,bold])=>({logo,regular,bold})).catch(err=>{pdfAssetsPromise=null;throw err;});
  return pdfAssetsPromise;
}
async function configureAnalyticsPdf(){
  const form=document.getElementById('analytics-form');if(!form||!state.user||pdfConfigurationPending)return;
  if(!form.reportValidity())return;
  const query=formObject(form);if(query.period!=='custom'){delete query.from;delete query.to;}if(!query.group)delete query.group;
  const button=document.getElementById('analytics-pdf'),token=state.token,label=button.textContent;
  pdfConfigurationPending=true;const done=busyButton(button);button.textContent='Preparando reporte…';
  try{
  const data=await loadAnalytics(query);if(!data||state.view!=='analytics'||!state.user)return;
  networkActivity(1);
  try{await ensureReportRuntime();}finally{networkActivity(-1);}
  if(token!==state.token||!state.user||state.view!=='analytics'||!form.isConnected||document.getElementById('modal-backdrop'))return;
  pdfSnapshot={data,token:state.token,generatedBy:state.user.name+' · '+(ROLE[state.user.role]||state.user.role)};
  showModal('Crear reporte profesional',`<form id="pdf-report-form" class="pdf-options"><p class="muted">${esc(analyticsDateLabel(data.period.from))} al ${esc(analyticsDateLabel(data.period.to))}. El PDF incluye todos los registros del periodo para las secciones seleccionadas.</p><div class="form-grid"><label>Título del reporte<input name="title" required maxlength="120" value="Reporte ejecutivo de operaciones"></label><label>Preparado para<input name="recipient" maxlength="160" placeholder="Dirección, cliente o área destinataria"></label><label class="span-2">Observaciones del reporte<textarea name="notes" maxlength="2000" placeholder="Contexto, conclusiones u observaciones para el destinatario"></textarea></label></div><fieldset><legend>Datos que incluirá el PDF</legend><div class="pdf-section-grid">${Object.entries(FieldConnectPDF.SECTIONS).map(([key,label])=>`<label class="check-row"><input type="checkbox" name="sections" value="${key}" checked>${esc(label)}</label>`).join('')}</div></fieldset><p class="tiny">Se incluirán el logo oficial, el periodo, la fecha de emisión, el autor y la numeración de páginas. Las observaciones se muestran como información proporcionada por quien genera el reporte.</p><p class="error" id="pdf-error" role="alert"></p><div class="form-actions"><button type="button" class="quiet" data-act="close-modal">Cancelar</button><button type="submit" class="primary">Descargar PDF</button></div></form>`);
  }finally{
    pdfConfigurationPending=false;done();
    if(button.isConnected){button.textContent=label;button.disabled=!state.analyticsData;}
  }
}

document.addEventListener('click',e=>{if(e.target.closest('button[data-act="analytics-pdf"]'))configureAnalyticsPdf().catch(err=>toast(err.message,true));});
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='pdf-report-form')return;e.preventDefault();
  const button=form.querySelector('[type="submit"]'),error=form.querySelector('#pdf-error'),snapshot=pdfSnapshot;error.textContent='';
  try{
    const options=FieldConnectPDF.normalizeOptions({...formObject(form),sections:new FormData(form).getAll('sections')});
    if(!snapshot||snapshot.token!==state.token||!state.user)throw new Error('Inicia sesión nuevamente para generar el reporte.');
    button.disabled=true;button.classList.add('is-loading');button.setAttribute('aria-busy','true');button.textContent='Generando PDF…';
    const assets=await reportAssets();if(snapshot.token!==state.token||!state.user)throw new Error('La sesión cambió. Vuelve a generar el reporte.');
    const doc=FieldConnectPDF.buildReport({jsPDF:window.jspdf.jsPDF,autoTable:(pdf,settings)=>pdf.autoTable(settings),data:snapshot.data,options,assets,generatedBy:snapshot.generatedBy});
    doc.save('FieldConnect-Reporte-'+snapshot.data.period.from+'-'+snapshot.data.period.to+'.pdf');
    toast('Reporte PDF generado.');document.getElementById('modal-backdrop')?.remove();pdfSnapshot=null;
  }catch(err){error.textContent=err.message;}
  finally{button.disabled=false;button.classList.remove('is-loading');button.removeAttribute('aria-busy');button.textContent='Descargar PDF';}
});
function distributionChart(title,subtitle,rows,labelMap={}) {
  const max=Math.max(1,...rows.map(x=>Number(x.total)));
  return `<section class="report-panel"><div class="panel-heading"><h2>${esc(title)}</h2><p>${esc(subtitle)}</p></div>${rows.some(x=>x.total)?`<div class="distribution">${rows.map(x=>`<div class="distribution-row"><div><span>${esc(labelMap[x.label]||x.label)}</span><strong>${x.total}</strong></div><div class="distribution-track"><span style="width:${Number(x.total)/max*100}%"></span></div></div>`).join('')}</div>`:'<div class="report-empty">Sin tickets creados en este periodo.</div>'}</section>`;
}
function trendChart(rows,group) {
  const max=Math.max(1,...rows.map(x=>Math.max(x.created,x.closed)));
  const label=v=>new Date(v+'T12:00:00Z').toLocaleDateString('es-MX',{day:group==='month'?undefined:'numeric',month:'short',timeZone:'America/Mexico_City'});
  return `<section class="report-panel trend-panel"><div class="panel-heading"><div><h2>Ritmo de la operación</h2><p>Altas por fecha de creación y cierres por fecha de finalización.</p></div><div class="chart-legend"><span><i></i>Creados</span><span><i class="closed-key"></i>Completados</span></div></div>
    <div class="trend-scroll"><div class="trend-chart">${rows.map(x=>`<div class="trend-column" tabindex="0" aria-label="${esc(analyticsDateLabel(x.date))}: ${x.created} creados, ${x.closed} completados"><div class="trend-values"><span style="height:${Math.max(x.created?3:0,x.created/max*100)}%"></span><span class="closed-bar" style="height:${Math.max(x.closed?3:0,x.closed/max*100)}%"></span></div><small>${esc(label(x.date))}</small><span class="chart-tooltip">${esc(label(x.date))}<br>${x.created} creados · ${x.closed} completados</span></div>`).join('')}</div></div>
    <details class="trend-data"><summary>Ver datos de la tendencia</summary><div class="table-scroll"><table><thead><tr><th>Inicio del intervalo</th><th>Creados</th><th>Completados</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${esc(analyticsDateLabel(x.date))}</td><td>${x.created}</td><td>${x.closed}</td></tr>`).join('')}</tbody></table></div></details></section>`;
}
function analyticsContent(d) {
  const s=d.summary;
  const metrics=[
    ['Tickets creados',s.created,'Altas dentro del periodo'],
    ['Completados',s.closed,'Por fecha real de cierre'],
    ['Abiertos del periodo',s.open,'Creados aquí, aún sin cerrar'],
    ['Cierre de cohorte',s.completion_rate+'%','Completados de los creados aquí'],
    ['Clientes satisfechos',s.satisfaction_rate===null?'—':s.satisfaction_rate+'%',s.evaluated+' evaluados de '+s.closed+' cierres'],
    ['Tiempo medio de cierre',s.avg_resolution_hours===null?'—':s.avg_resolution_hours+' h','Desde creación hasta cierre']
  ];
  return `<section class="report-kpis">${metrics.map(([name,value,note])=>`<article class="stat"><div class="stat-label">${name}</div><strong class="stat-value">${value}</strong><p class="stat-note">${note}</p></article>`).join('')}</section>
    ${!s.created&&!s.closed?'<div class="report-notice">No hay altas ni cierres en el periodo seleccionado. Prueba otro rango o consulta todo el historial.</div>':''}
    ${trendChart(d.trend,d.period.group)}
    <div class="report-grid">${distributionChart('Estado de los tickets','Estado actual de los tickets creados en el periodo.',d.statuses,STATUS)}
    <section class="report-panel"><div class="panel-heading"><h2>La voz del cliente</h2><p>Evaluaciones de los servicios completados en el periodo.</p></div><div class="satisfaction-score"><strong>${s.satisfaction_rate===null?'—':s.satisfaction_rate+'%'}</strong><span>de las evaluaciones registradas son satisfactorias</span></div><div class="satisfaction-list">${[['satisfied','Satisfechos'],['neutral','Neutrales'],['unsatisfied','Insatisfechos'],['unrated','Sin evaluar']].map(([key,label])=>`<div><span>${label}</span><strong>${s[key]}</strong></div>`).join('')}</div><p class="tiny">Los cierres sin evaluación no se cuentan como satisfechos ni como insatisfechos.</p></section>
    ${distributionChart('Tipos de servicio','Todos los tipos de tickets creados en el periodo.',d.types)}
    ${distributionChart('Prioridades','Distribución de las altas por prioridad.',d.priorities,PRIORITY)}
    ${distributionChart('Empresas','Volumen de tickets por empresa.',d.companies)}
    ${distributionChart('Cobertura de los servicios','Estado de México registrado en cada ticket.',d.states)}
    ${distributionChart('Asignación IDC','Servicios creados por ingeniero de campo.',d.team)}</div>
    <p class="report-footnote">El reporte considera todos los registros del periodo. Las distribuciones se basan en tickets creados; satisfacción y tiempos, en servicios completados según su fecha de cierre. Una evaluación refleja la información registrada por Administración o Dirección.</p>`;
}
function exportAnalyticsCsv() {
  const d=state.analyticsData;if(!d)return;
  const rows=[['FieldConnect Group','Analítica de tickets'],['Desde',d.period.from],['Hasta',d.period.to],['Zona horaria',d.period.timezone],[],['Indicador','Valor']];
  const names={created:'Tickets creados',open:'Abiertos del periodo',completed_in_cohort:'Completados de la cohorte',cancelled_in_cohort:'Cancelados de la cohorte',completion_rate:'Porcentaje de cierre de cohorte',closed:'Completados por fecha de cierre',evaluated:'Cierres evaluados',satisfied:'Satisfechos',neutral:'Neutrales',unsatisfied:'Insatisfechos',unrated:'Sin evaluar',satisfaction_rate:'Porcentaje de satisfacción',avg_resolution_hours:'Tiempo medio de cierre en horas'};
  Object.entries(d.summary).forEach(([key,value])=>rows.push([names[key]||key,value===null?'Sin datos':value]));
  rows.push([],['Inicio del intervalo','Creados','Completados']);d.trend.forEach(x=>rows.push([x.date,x.created,x.closed]));
  for(const [key,title,map] of [['statuses','Estados',STATUS],['types','Tipos de servicio',{}],['priorities','Prioridades',PRIORITY],['companies','Empresas',{}],['states','Estados de México',{}],['team','IDC',{}]]){rows.push([],[title,'Tickets creados']);d[key].forEach(x=>rows.push([map[x.label]||x.label,x.total]));}
  const cell=value=>{let s=String(value??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const blob=new Blob(['\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`fieldconnect-analitica-${d.period.from}-${d.period.to}.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
