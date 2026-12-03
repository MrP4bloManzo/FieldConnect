const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {jsPDF}=require('jspdf'),{autoTable}=require('jspdf-autotable');
const {buildReport,normalizeOptions}=require('../public/report-pdf');
const vm=require('node:vm');
function lazyRuntime(){
  const scripts=[],window={setTimeout,clearTimeout};
  const document={addEventListener(){},head:{appendChild(script){scripts.push(script);}},createElement(){return {remove(){this.removed=true;}};}};
  const ctx=vm.createContext({window,document});vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/analytics.js'),'utf8'),ctx);
  const start=()=>vm.runInContext('ensureReportRuntime()',ctx);
  const loaded=async(index)=>{
    if(index===0){window.jspdf={jsPDF:function(){}};window.jspdf.jsPDF.API={};}
    if(index===1)window.jspdf.jsPDF.API.autoTable=function(){};
    if(index===2)window.FieldConnectPDF={buildReport:function(){}};
    scripts[index].onload();await new Promise(setImmediate);
  };
  return {scripts,window,start,loaded};
}
test('PDF scripts stay lazy, load in dependency order and share one successful runtime',async()=>{
  const r=lazyRuntime();assert.equal(r.scripts.length,0);
  const first=r.start(),second=r.start();assert.equal(first,second);assert.equal(r.scripts.length,1);assert.match(r.scripts[0].src,/jspdf\.umd/);
  await r.loaded(0);assert.equal(r.scripts.length,2);assert.match(r.scripts[1].src,/autotable/);
  await r.loaded(1);assert.equal(r.scripts.length,3);assert.match(r.scripts[2].src,/report-pdf\.js/);
  await r.loaded(2);assert.equal(await first,r.window.FieldConnectPDF);assert.equal(await r.start(),r.window.FieldConnectPDF);assert.equal(r.scripts.length,3);
});
test('a failed PDF script can retry without downloading successful dependencies again',async()=>{
  const r=lazyRuntime(),first=r.start();await r.loaded(0);
  const rejected=assert.rejects(first,/conexión/);r.scripts[1].onerror();await rejected;assert.equal(r.scripts[1].removed,true);
  const retry=r.start();await new Promise(setImmediate);assert.equal(r.scripts.length,3);assert.equal(r.scripts[2].src,r.scripts[1].src);
  r.window.jspdf.jsPDF.API.autoTable=function(){};r.scripts[2].onload();await new Promise(setImmediate);
  assert.match(r.scripts[3].src,/report-pdf/);r.window.FieldConnectPDF={buildReport:function(){}};r.scripts[3].onload();assert.equal(await retry,r.window.FieldConnectPDF);
});
const read=name=>fs.readFileSync(path.join(__dirname,'../public/assets',name)).toString('base64');
const assets={logo:read('report-logo.png'),regular:read('fonts/NotoSans-Regular.ttf'),bold:read('fonts/NotoSans-Bold.ttf')};
const data={period:{from:'2026-11-01',to:'2026-11-30',group:'day'},summary:{created:120,closed:10,open:110,completion_rate:8.3,completed_in_cohort:10,cancelled_in_cohort:0,evaluated:0,satisfied:0,neutral:0,unsatisfied:0,unrated:10,satisfaction_rate:null,avg_resolution_hours:2.5},trend:[],statuses:[{label:'assigned',total:120}],types:[{label:'UNSELECTED-PRIVATE-SERVICE',total:120}],priorities:[],companies:Array.from({length:120},(_,i)=>({label:'EMPRESA-'+i+' · Ingeniería y comunicación en México con un nombre extenso para comprobar el salto de línea',total:1})),states:[],team:[]};
function generate(options,input=data){
  const painted=[];
  function InstrumentedPDF(args){const doc=new jsPDF(args),text=doc.text;doc.text=function(value,...rest){painted.push(Array.isArray(value)?value.join(' '):String(value));return text.call(this,value,...rest);};return doc;}
  const doc=buildReport({jsPDF:InstrumentedPDF,autoTable,data:input,options,assets,generatedBy:'Dirección · María Pérez',generatedAt:new Date('2026-11-29T18:00:00Z')});
  return {doc,text:painted.join('\n')};
}
test('report rejects empty or invalid section selections and oversized metadata',()=>{
  assert.throws(()=>normalizeOptions({sections:[]}));assert.throws(()=>normalizeOptions({sections:['not-valid']}));assert.throws(()=>normalizeOptions({title:'x'.repeat(121)}));assert.throws(()=>normalizeOptions({notes:'x'.repeat(2001)}));
  assert.deepEqual(normalizeOptions({sections:['summary','summary']}).sections,['summary']);
});
test('PDF retains every requested row across pages, company logo, metadata and numbering',()=>{
  const {doc,text}=generate({title:'Reporte técnico de ingeniería',recipient:'Dirección de México',notes:'Revisión de operación y seguimiento.',sections:['companies']});
  assert.ok(doc.getNumberOfPages()>2);assert.ok(Buffer.from(doc.output('arraybuffer')).subarray(0,4).equals(Buffer.from('%PDF')));
  assert.match(text,/Reporte técnico de ingeniería/);assert.match(text,/Dirección de México/);assert.match(text,/María Pérez/);assert.match(text,/EMPRESA-119/);assert.ok(!text.includes('UNSELECTED-PRIVATE-SERVICE'));
  assert.match(text,new RegExp('Página '+doc.getNumberOfPages()+' de '+doc.getNumberOfPages()));
  assert.equal(Object.keys(doc.internal.collections.addImage_images).length,1);
});
test('PDF distinguishes missing evaluations and preserves long user observations',()=>{
  const notes='Observaciones de operación. '.repeat(60)+'FIN-DE-OBSERVACIONES';
  const {text}=generate({notes,sections:['summary','satisfaction']});
  assert.match(text,/Sin evaluación/);assert.match(text,/Sin evaluaciones registradas/);assert.match(text,/FIN-DE-OBSERVACIONES/);assert.ok(!text.includes('EMPRESA-119'));
});
