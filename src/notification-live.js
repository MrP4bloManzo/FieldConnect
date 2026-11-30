// Transport shared by Express and Supabase Edge. Only invalidations cross the
// socket; notification data is always retrieved through the authenticated API.
function attachNotificationSocket(socket,{authenticate,subscribe,timers=globalThis,lifetime=120000}){
  let closed=false,started=false,token='',unsubscribe=null,lastCheck=0,checking=false;
  const send=type=>{if(!closed&&socket.readyState===1)socket.send(JSON.stringify({type}));};
  const cleanup=()=>{
    if(closed)return;closed=true;
    timers.clearTimeout(authTimeout);timers.clearTimeout(restartTimeout);
    if(unsubscribe)Promise.resolve(unsubscribe()).catch(()=>{});
  };
  const end=(code,reason)=>{cleanup();try{socket.close(code,reason);}catch{}};
  const authTimeout=timers.setTimeout(()=>end(1008,'Authentication required'),8000);
  const restartTimeout=timers.setTimeout(()=>end(1012,'Reconnect'),lifetime);
  socket.addEventListener('close',cleanup);
  socket.addEventListener('error',()=>end(1013,'Reconnect'));
  socket.addEventListener('message',async event=>{
    if(closed)return;
    if(typeof event.data!=='string'||event.data.length>4096)return end(1008,'Invalid message');
    let message;try{message=JSON.parse(event.data);}catch{return end(1008,'Invalid message');}
    if(!message||typeof message!=='object')return end(1008,'Invalid message');
    try{
      if(!started){
        if(message.type!=='authenticate'||typeof message.token!=='string'||!message.token)return end(4401,'Unauthorized');
        started=true;token=message.token;
        const user=await authenticate(token);
        if(closed)return;
        if(!user)return end(4401,'Unauthorized');
        timers.clearTimeout(authTimeout);lastCheck=Date.now();
        const stop=await subscribe(String(user.id),()=>send('changed'),()=>end(1013,'Reconnect'));
        if(closed){await stop();return;}
        unsubscribe=stop;send('ready');
      }else if(message.type==='ping'){
        if(Date.now()-lastCheck>=20000&&!checking){
          checking=true;
          try{const user=await authenticate(token);if(!user)return end(4401,'Unauthorized');lastCheck=Date.now();}
          finally{checking=false;}
        }
        send('pong');
      }else end(1008,'Invalid message');
    }catch(err){console.error('Notification live failed',err?.name,err?.code);end(1013,'Reconnect');}
  });
  return ()=>end(1000,'Closed');
}

function createNotificationSubscription(createClient,baseUrl,serverKey){
  return async(userId,onChange,onError)=>{
    if(!baseUrl||!serverKey)throw new Error('Realtime is not configured');
    const client=createClient(baseUrl,serverKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    let channel,joined=false,settled=false,stopped=false;
    const stop=async()=>{if(stopped)return;stopped=true;clearTimeout(timeout);if(channel)await client.removeChannel(channel);client.realtime.disconnect();};
    let resolveJoin,rejectJoin;
    const ready=new Promise((resolve,reject)=>{resolveJoin=resolve;rejectJoin=reject;});
    const fail=()=>{if(stopped)return;if(!settled){settled=true;rejectJoin(new Error('Realtime unavailable'));}else onError();};
    const timeout=setTimeout(fail,10000);
    try{
      channel=client.channel('fieldconnect:notifications:'+userId,{config:{private:true}})
        .on('broadcast',{event:'changed'},()=>{if(joined&&!stopped)onChange();})
        .subscribe((status,error)=>{
          if(status==='SUBSCRIBED'&&!settled){settled=true;joined=true;clearTimeout(timeout);resolveJoin();}
          else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status)){if(!stopped)console.error('Notification channel failed',status,error?.message?.replace(/(?:eyJ|sb_secret_)[A-Za-z0-9_.-]+/g,'[redacted]'));fail();}
        });
      await ready;return stop;
    }catch(err){await stop();throw err;}
  };
}
module.exports = { attachNotificationSocket, createNotificationSubscription };
