require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const path = require("path");
const { pool } = require("./db");
const {WebSocketServer}=require('ws');
const {createClient}=require('@supabase/supabase-js');
const {attachNotificationSocket,createNotificationSubscription}=require('./notification-live');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error("JWT_SECRET debe tener al menos 32 caracteres.");
  process.exit(1);
}

const app = express();
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "8mb" }));
app.use(express.static(path.join(__dirname, "..", "public")));

require("./api")(app, { pool, jwt, bcrypt, analytics:require("./analytics"), jwtSecret:process.env.JWT_SECRET, randomUUID:require("crypto").randomUUID, storage:require('./evidence-storage')({baseUrl:process.env.SUPABASE_URL,apiKey:process.env.SUPABASE_SERVICE_ROLE_KEY}) });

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
    sockets.handleUpgrade(request,socket,head,ws=>attachNotificationSocket(ws,{subscribe,authenticate:async token=>{
      let claims;try{claims=jwt.verify(token,process.env.JWT_SECRET);}catch{return null;}
      const r=await pool.query("SELECT id,session_version FROM users WHERE id=$1 AND active AND role IN ('admin','director')",[claims.id]);
      return r.rows[0]&&Number(claims.ver||0)===r.rows[0].session_version?r.rows[0]:null;
    }}));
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
