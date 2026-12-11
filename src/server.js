require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const bcrypt = require("bcryptjs");
const path = require("path");
const { pool } = require("./db");
const {WebSocketServer}=require('ws');
const {createClient}=require('@supabase/supabase-js');
const {attachNotificationSocket,createNotificationSubscription}=require('./notification-live');

const auth=require('./session-auth')({pool,randomUUID:require('crypto').randomUUID,digest:async value=>require('crypto').createHash('sha256').update(value).digest('hex'),secureCookies:process.env.NODE_ENV==='production',allowedOrigins:[process.env.WEB_ORIGIN||'https://mrp4blomanzo.github.io','http://localhost:3000','http://127.0.0.1:4173']});

const app = express();
app.disable("x-powered-by");
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'none'"],scriptSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'",'https://fonts.googleapis.com'],imgSrc:["'self'",'data:','blob:','https://yyueagefcfoqesmegvtd.supabase.co'],fontSrc:["'self'",'https://fonts.gstatic.com'],connectSrc:["'self'",'https://yyueagefcfoqesmegvtd.supabase.co','wss://yyueagefcfoqesmegvtd.supabase.co'],frameSrc:['https://yyueagefcfoqesmegvtd.supabase.co'],objectSrc:["'none'"],baseUri:["'none'"],formAction:["'self'"],upgradeInsecureRequests:null}}}));
app.use('/api',(req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
app.use(express.json({ limit: "8mb" }));
app.use(express.static(path.join(__dirname, "..", "public")));
// The shared Pages 404 loads this script from a fixed path, even on nested URLs.
app.get('/FieldConnect/not-found.js', (req,res) => res.sendFile(path.join(__dirname, '..', 'public', 'not-found.js')));

require("./api")(app, { pool, auth, bcrypt, analytics:require("./analytics"), randomUUID:require("crypto").randomUUID, storage:require('./evidence-storage')({baseUrl:process.env.SUPABASE_URL,apiKey:process.env.SUPABASE_SERVICE_ROLE_KEY}) });

app.use((req,res)=>{
  if(req.path.startsWith('/api/'))return res.status(404).json({error:'Ruta no encontrada.'});
  res.status(404).sendFile(path.join(__dirname,'..','public','404.html'));
});

function enableNotificationSockets(server){
  const sockets=new WebSocketServer({noServer:true,maxPayload:4096});
  const subscribe=createNotificationSubscription(createClient,process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY);
  server.on('upgrade',(request,socket,head)=>{
    if(new URL(request.url,'http://localhost').pathname!=='/api/notifications/live'){socket.destroy();return;}
    const allowed=new Set(['http://localhost:'+(server.address()?.port||3000),'http://127.0.0.1:'+(server.address()?.port||3000),'https://mrp4blomanzo.github.io']);
    if(request.headers.origin&&!allowed.has(request.headers.origin)){socket.destroy();return;}
    sockets.handleUpgrade(request,socket,head,ws=>attachNotificationSocket(ws,{subscribe,authenticate:auth.socketAuthenticator()}));
  });
  server.on('close',()=>sockets.close());
}
app.enableNotificationSockets=enableNotificationSockets;
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const server=app.listen(port, () => console.log("FieldConnect Group escuchando en el puerto " + port));
  enableNotificationSockets(server);
}
module.exports = app;
