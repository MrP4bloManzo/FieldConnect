const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {jsPDF}=require('jspdf'),{autoTable}=require('jspdf-autotable');
const {buildReport,normalizeOptions}=require('../public/report-pdf');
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
