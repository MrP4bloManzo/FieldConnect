const fs=require('fs');
const path=require('path');
const root=path.join(__dirname,'..');
const vendor=path.join(root,'public','vendor');
fs.mkdirSync(vendor,{recursive:true});
for(const [source,target] of [['jspdf/dist/jspdf.umd.min.js','jspdf.umd.min.js'],['jspdf-autotable/dist/jspdf.plugin.autotable.min.js','jspdf.plugin.autotable.min.js'],['jspdf/LICENSE','jspdf-LICENSE.txt'],['jspdf-autotable/LICENSE.txt','jspdf-autotable-LICENSE.txt']]){
  fs.copyFileSync(path.join(root,'node_modules',source),path.join(vendor,target));
}
fs.mkdirSync(path.join(root,'dist'),{recursive:true});
fs.cpSync(path.join(root,'public'),path.join(root,'dist'),{recursive:true});
// Keep the existing branch-based Pages entrypoint functional as well.
for(const name of ['index.html','404.html','favicon.ico','aviso-de-privacidad.html','politica-de-cookies.html','terminos-de-uso.html','legal.css','not-found.js','app.js','notification-stream.js','styles.css','config.js','analytics.js','report-pdf.js','fieldconnect-redesign.css']) {
  fs.copyFileSync(path.join(root,'public',name),path.join(root,name));
}
fs.cpSync(vendor,path.join(root,'vendor'),{recursive:true});
fs.cpSync(path.join(root,'public','assets','fonts'),path.join(root,'assets','fonts'),{recursive:true});
fs.cpSync(path.join(root,'public','assets','icons'),path.join(root,'assets','icons'),{recursive:true});
fs.cpSync(path.join(root,'public','assets','social'),path.join(root,'assets','social'),{recursive:true});
fs.copyFileSync(path.join(root,'public','assets','report-logo.png'),path.join(root,'assets','report-logo.png'));
console.log('GitHub Pages application built in dist/.');
