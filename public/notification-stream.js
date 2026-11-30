/* Authenticated WebSocket invalidations with reconnect and connection watchdog. */
(function(root){
  'use strict';
  root.createNotificationStream=function({url,token,getToken,onReady,onChange,onStatus,onUnauthorized}){
    let socket=null,stopped=false,retry=null,heartbeat=null,watchdog=null,attempt=0,lastMessage=0;
    const status=value=>onStatus?.(value);
    function clearConnection(){root.clearInterval(heartbeat);root.clearTimeout(watchdog);heartbeat=null;watchdog=null;}
    function schedule(){
      if(stopped||retry)return;
      status('reconnecting');
      const delay=Math.min(30000,1000*Math.pow(2,Math.min(attempt++,5)))+Math.floor(Math.random()*300);
      retry=root.setTimeout(()=>{retry=null;connect();},delay);
    }
    function connect(){
      if(stopped||socket)return;
      status('connecting');let ws;
      try{ws=new root.WebSocket(url);}catch{schedule();return;}
      socket=ws;
      watchdog=root.setTimeout(()=>{if(socket===ws)ws.close();},20000);
      ws.onopen=async()=>{if(stopped||socket!==ws)return;lastMessage=Date.now();try{const credential=getToken?await getToken():token;if(stopped||socket!==ws)return;ws.send(JSON.stringify({type:'authenticate',token:credential}));}catch(err){if(err.status===401){stop();onUnauthorized?.();}else ws.close();}};
      ws.onmessage=event=>{
        if(stopped||socket!==ws)return;
        let message;try{message=JSON.parse(event.data);}catch{return;}
        lastMessage=Date.now();
        if(message.type==='ready'){
          root.clearTimeout(watchdog);watchdog=null;attempt=0;status('connected');onReady?.();
          root.clearInterval(heartbeat);
          heartbeat=root.setInterval(()=>{if(Date.now()-lastMessage>60000){ws.close();return;}if(ws.readyState===1)ws.send(JSON.stringify({type:'ping'}));},25000);
        }else if(message.type==='changed')onChange?.();
      };
      ws.onerror=()=>{if(socket===ws)ws.close();};
      ws.onclose=event=>{
        if(socket!==ws)return;socket=null;clearConnection();
        if(stopped)return;
        if(event.code===4401){stop();onUnauthorized?.();return;}
        schedule();
      };
    }
    function resume(){
      if(stopped||root.document?.visibilityState==='hidden')return;
      if(socket&&Date.now()-lastMessage>45000){socket.close();return;}
      if(!socket){root.clearTimeout(retry);retry=null;connect();}
    }
    function stop(){
      if(stopped)return;stopped=true;root.clearTimeout(retry);retry=null;clearConnection();
      root.removeEventListener?.('online',resume);root.document?.removeEventListener?.('visibilitychange',resume);
      const ws=socket;socket=null;if(ws)ws.close();status('disconnected');
    }
    root.addEventListener?.('online',resume);root.document?.addEventListener?.('visibilitychange',resume);
    connect();return {close:stop};
  };
})(window);
