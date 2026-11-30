(function(root){
'use strict';
const SECTIONS={summary:'Resumen e indicadores',trend:'Tendencia de altas y cierres',statuses:'Estados de los tickets',satisfaction:'Satisfacción del cliente',types:'Tipos de servicio',priorities:'Prioridades',companies:'Empresas',states:'Cobertura por estado',team:'Asignaciones IDC'};
const STATUS={available:'Disponible',assigned:'Asignado',in_progress:'En progreso',on_hold:'En espera',completed:'Completado',cancelled:'Cancelado'};
const PRIORITY={low:'Baja',normal:'Normal',high:'Alta',urgent:'Urgente'};
const clean=v=>String(v??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').replace(/\r\n?/g,'\n');
const date=v=>new Date(v+'T12:00:00Z').toLocaleDateString('es-MX',{day:'numeric',month:'long',year:'numeric',timeZone:'America/Mexico_City'});
function normalizeOptions(options={}){
  const title=clean(options.title||'Reporte ejecutivo de operaciones').trim(),recipient=clean(options.recipient||'').trim(),notes=clean(options.notes||'').trim();
  const sections=options.sections===undefined?Object.keys(SECTIONS):options.sections;
  if(!title||title.length>120||recipient.length>160||notes.length>2000)throw new Error('Revisa el título (120 caracteres), destinatario (160) y observaciones (2000).');
  if(!Array.isArray(sections)||!sections.length||sections.some(k=>!Object.hasOwn(SECTIONS,k)))throw new Error('Selecciona al menos una sección válida para el PDF.');
  return {title,recipient,notes,sections:[...new Set(sections)]};
}
function buildReport({jsPDF,autoTable,data,options={},assets,generatedBy,generatedAt=new Date()}){
  options=normalizeOptions(options);
  if(!data?.period||!data.summary||!assets?.logo||!assets?.regular||!assets?.bold)throw new Error('Faltan los datos o recursos de la empresa para generar el PDF.');
  const doc=new jsPDF({unit:'mm',format:'a4',compress:true});
  doc.addFileToVFS('NotoSans-Regular.ttf',assets.regular);doc.addFont('NotoSans-Regular.ttf','NotoSans','normal');
  doc.addFileToVFS('NotoSans-Bold.ttf',assets.bold);doc.addFont('NotoSans-Bold.ttf','NotoSans','bold');
  doc.setFont('NotoSans');
  const navy=[22,58,95],blue=[51,102,153],muted=[99,115,133],ink=[30,41,59],teal=[17,115,108];
  const left=18,width=174,bottom=274;
  let y=46;
  doc.setProperties({title:options.title,subject:'FieldConnect Group - '+data.period.from+' a '+data.period.to,author:clean(generatedBy||'FieldConnect Group'),creator:'FieldConnect Group'});
  doc.setCreationDate(generatedAt);
  function ensure(height){if(y+height>bottom){doc.addPage();y=46;}}
  function paragraph(text,size=9,color=ink,bold=false){
    doc.setFont('NotoSans',bold?'bold':'normal');doc.setFontSize(size);doc.setTextColor(...color);
    const lines=doc.splitTextToSize(clean(text),width),lineHeight=size*.48;
    for(const line of lines){ensure(lineHeight);doc.text(line,left,y);y+=lineHeight;}
    y+=3;
  }
  function heading(title,subtitle,space=45){ensure(space);y+=4;paragraph(title,13,navy,true);if(subtitle)paragraph(subtitle,8,muted);}
  function table(head,body,columnStyles={},compact=false){
    ensure(20);
    autoTable(doc,{startY:y,head:[head],body,margin:{top:44,bottom:23,left,right:18},theme:'striped',
      styles:{font:'NotoSans',fontSize:compact?8:8.5,cellPadding:compact?1.5:3,overflow:'linebreak',textColor:ink,lineColor:[224,232,239],lineWidth:.1},
      headStyles:{fillColor:navy,textColor:[255,255,255],fontStyle:'bold',fontSize:8.5},
      alternateRowStyles:{fillColor:[245,248,251]},columnStyles,rowPageBreak:'avoid',pageBreak:body.length<=12?'avoid':'auto',showHead:'everyPage'});
    y=doc.lastAutoTable.finalY+7;
  }
  paragraph('ANALÍTICA DE SERVICIOS',8,teal,true);
  paragraph(options.title,22,navy,true);
  paragraph(date(data.period.from)+' al '+date(data.period.to),11,blue,true);
  const groups={day:'Por día',week:'Por semana',month:'Por mes'};
  const emitted=generatedAt.toLocaleString('es-MX',{dateStyle:'long',timeStyle:'short',timeZone:'America/Mexico_City'});
  table(['Datos del reporte','Información'],[
    ['Preparado para',options.recipient||'Dirección y Administración'],['Elaborado por',clean(generatedBy||'FieldConnect Group')],
    ['Fecha de emisión',emitted],['Zona horaria','America/Mexico_City'],['Agrupación de tendencia',groups[data.period.group]||data.period.group],
    ['Alcance',options.sections.map(k=>SECTIONS[k]).join(' · ')]
  ],{0:{cellWidth:40,fontStyle:'bold'}});
  if(options.notes){heading('Observaciones del reporte');paragraph(options.notes);}
  const s=data.summary;
  if(options.sections.includes('summary')){
    heading('Resumen ejecutivo','Indicadores calculados con todos los registros del periodo seleccionado.');
    const cards=[['Tickets creados',s.created],['Servicios completados',s.closed],['Abiertos del periodo',s.open],['Cierre de cohorte',s.completion_rate+'%']];
    ensure(49);
    cards.forEach(([name,value],i)=>{const x=left+(i%2)*89,cy=y+Math.floor(i/2)*22;doc.setFillColor(245,248,251);doc.roundedRect(x,cy,85,19,2,2,'F');doc.setTextColor(...muted);doc.setFont('NotoSans','normal');doc.setFontSize(7.5);doc.text(name,x+4,cy+6);doc.setFont('NotoSans','bold');doc.setFontSize(15);doc.setTextColor(...navy);doc.text(String(value),x+4,cy+15);});y+=49;
    table(['Indicador','Valor','Criterio'],[
      ['Creados en el periodo',s.created,'Por fecha de creación'],['Completados de la cohorte',s.completed_in_cohort,'Creados y actualmente completados'],
      ['Cancelados de la cohorte',s.cancelled_in_cohort,'Creados y actualmente cancelados'],['Completados por fecha de cierre',s.closed,'Puede incluir altas de periodos anteriores'],
      ['Cierres con evaluación',s.evaluated,'Evaluaciones registradas'],['Clientes satisfechos',s.satisfaction_rate===null?'Sin evaluación':s.satisfaction_rate+'%','Sobre los cierres evaluados'],
      ['Tiempo medio de cierre',s.avg_resolution_hours===null?'Sin cierres':s.avg_resolution_hours+' h','Desde la creación hasta el cierre']
    ],{0:{cellWidth:64},1:{cellWidth:32}});
  }
  if(options.sections.includes('trend')){
    heading('Tendencia de la operación','Altas por fecha de creación y servicios completados por fecha real de cierre.');
    const rows=data.trend||[];
    if(rows.length){
      // Aggregate only the visual overview; the following table retains every interval.
      const stride=Math.max(1,Math.ceil(rows.length/24)),bars=[];
      for(let i=0;i<rows.length;i+=stride){const part=rows.slice(i,i+stride);bars.push({date:part[0].date,created:part.reduce((n,r)=>n+Number(r.created),0),closed:part.reduce((n,r)=>n+Number(r.closed),0)});}
      ensure(61);const top=y+4,height=33,step=width/bars.length,max=Math.max(1,...bars.flatMap(r=>[r.created,r.closed]));
      doc.setDrawColor(211,222,232);doc.line(left,top+height,left+width,top+height);
      bars.forEach((bar,i)=>{const x=left+i*step;doc.setFillColor(...blue);if(bar.created)doc.rect(x+step*.12,top+height-bar.created/max*height,step*.31,bar.created/max*height,'F');doc.setFillColor(...teal);if(bar.closed)doc.rect(x+step*.48,top+height-bar.closed/max*height,step*.31,bar.closed/max*height,'F');});
      doc.setFont('NotoSans','normal');doc.setFontSize(7);doc.setTextColor(...muted);doc.text(data.period.from,left,top+height+5);doc.text(data.period.to,left+width,top+height+5,{align:'right'});y=top+height+12;
      paragraph('Azul: creados | Verde: completados. '+(stride>1?'Vista agrupada; la tabla conserva todos los intervalos.':'Cada grupo corresponde a un intervalo.'),7.5,muted);
      if(rows.length>15){doc.addPage();y=46;heading('Detalle de tendencia','Todos los intervalos del periodo solicitado.');}
      table(['Inicio del intervalo','Tickets creados','Completados'],rows.map(r=>[date(r.date),r.created,r.closed]),{1:{halign:'right'},2:{halign:'right'}},true);
    }else paragraph('No hay intervalos disponibles para el periodo.');
  }
  for(const [key,map] of [['statuses',STATUS],['types',{}],['priorities',PRIORITY],['companies',{}],['states',{}],['team',{}]]){
    if(!options.sections.includes(key))continue;
    const rows=data[key]||[];
    heading(SECTIONS[key],'Distribución de los tickets creados dentro del periodo.',Math.min(220,Math.max(55,rows.length*12+30)));
    table([key==='team'?'Ingeniero de campo / IDC':key==='states'?'Estado de México':'Categoría','Tickets creados'],rows.length?rows.map(r=>[clean(map[r.label]||r.label),r.total]):[['Sin registros',0]],{1:{cellWidth:33,halign:'right'}});
  }
  if(options.sections.includes('satisfaction')){
    heading('Satisfacción del cliente','Evaluaciones de servicios completados por fecha de cierre.',95);
    table(['Evaluación','Servicios'],[['Satisfechos',s.satisfied],['Neutrales',s.neutral],['Insatisfechos',s.unsatisfied],['Sin evaluar',s.unrated]],{1:{cellWidth:33,halign:'right'}});
    paragraph('Satisfacción: '+(s.satisfaction_rate===null?'Sin evaluaciones registradas':s.satisfaction_rate+'% de los servicios evaluados')+'. Los cierres sin evaluación no se consideran satisfechos ni insatisfechos.',8,muted);
  }
  heading('Criterios de lectura');
  paragraph('Las distribuciones corresponden a tickets creados en el periodo. Los completados, satisfacción y tiempos se calculan por la fecha real de cierre. La tasa de cierre de cohorte compara los completados con los tickets creados en el periodo. El estado y las evaluaciones reflejan la información registrada al consultar el reporte.',8,muted);
  if(!s.created&&!s.closed)paragraph('Sin altas ni cierres en el periodo seleccionado. No se infieren resultados ni satisfacción.',9,muted,true);
  const count=doc.getNumberOfPages();
  for(let page=1;page<=count;page++){
    doc.setPage(page);doc.addImage(assets.logo,'PNG',left,8,36,24.74,undefined,'FAST');
    doc.setFont('NotoSans','bold');doc.setFontSize(11);doc.setTextColor(...navy);doc.text('FieldConnect Group',61,17);
    doc.setFont('NotoSans','normal');doc.setFontSize(8);doc.setTextColor(...muted);doc.text('OPERACIONES DE INGENIERÍA DE CAMPO',61,23);
    doc.setDrawColor(...blue);doc.setLineWidth(.5);doc.line(left,36,192,36);
    doc.setDrawColor(219,227,235);doc.setLineWidth(.2);doc.line(left,281,192,281);
    doc.setFontSize(7);doc.setTextColor(...muted);doc.text('FieldConnect Group | '+data.period.from+' al '+data.period.to,left,286);doc.text('Página '+page+' de '+count,192,286,{align:'right'});
  }
  return doc;
}
const exported={SECTIONS,normalizeOptions,buildReport};
if(typeof module==='object'&&module.exports)module.exports=exported;else root.FieldConnectPDF=exported;
})(typeof window!=='undefined'?window:globalThis);
