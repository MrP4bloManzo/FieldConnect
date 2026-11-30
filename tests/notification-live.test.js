const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {attachNotificationSocket,createNotificationSubscription}=require('../src/notification-live');
const settle=async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve));};
class Socket extends EventTarget{
  constructor(){super();this.readyState=1;this.messages=[];}
  send(value){this.messages.push(JSON.parse(value));}
  close(code){this.code=code;this.readyState=3;this.dispatchEvent(new Event('close'));}
  receive(value){const event=new Event('message');event.data=JSON.stringify(value);this.dispatchEvent(event);}
}
test('live transport authenticates the current account and sends only invalidations',async()=>{
  const socket=new Socket();let recipient,change,stops=0;
  const close=attachNotificationSocket(socket,{authenticate:async token=>token==='valid'?{id:42}:null,subscribe:async(id,onChange)=>{recipient=id;change=onChange;return ()=>{stops++;};}});
  socket.receive({type:'authenticate',token:'valid',user_id:999});await settle();
  assert.equal(recipient,'42');assert.deepEqual(socket.messages,[{type:'ready'}]);
  change({private:'must not leak'});assert.deepEqual(socket.messages[1],{type:'changed'});
  socket.receive({type:'ping'});await settle();assert.deepEqual(socket.messages.at(-1),{type:'pong'});
  close();change();assert.equal(socket.messages.length,3);assert.equal(stops,1);
});
test('invalid authentication closes without subscribing; temporary errors remain retryable',async()=>{
  for(const failure of ['invalid','temporary']){
    const socket=new Socket();let subscribed=false;
    attachNotificationSocket(socket,{authenticate:async()=>{if(failure==='temporary')throw Error('database offline');return null;},subscribe:async()=>{subscribed=true;}});
    socket.receive({type:'authenticate',token:'token'});await settle();
    assert.equal(subscribed,false);assert.equal(socket.code,failure==='invalid'?4401:1013);assert.deepEqual(socket.messages,[]);
  }
});
test('a disconnect during subscription releases the late subscription',async()=>{
  const socket=new Socket();let resolveSubscribe,stops=0;
  attachNotificationSocket(socket,{authenticate:async()=>({id:1}),subscribe:()=>new Promise(resolve=>{resolveSubscribe=resolve;})});
  socket.receive({type:'authenticate',token:'token'});await settle();socket.close(1000);
  resolveSubscribe(()=>{stops++;});await settle();assert.equal(stops,1);assert.deepEqual(socket.messages,[]);
});
test('broker subscribes privately to only the server-selected account topic',async()=>{
  let topic,config,emit,status,removed=0,disconnected=0,changes=0;
  const channel={on(type,filter,fn){assert.equal(type,'broadcast');assert.equal(filter.event,'changed');emit=fn;return this;},subscribe(fn){status=fn;queueMicrotask(()=>fn('SUBSCRIBED'));return this;}};
  const client={channel(name,options){topic=name;config=options;return channel;},async removeChannel(){removed++;status('CLOSED');},realtime:{disconnect(){disconnected++;}}};
  const subscribe=createNotificationSubscription(()=>client,'https://example.test','server-only');
  const stop=await subscribe('42',()=>changes++,()=>assert.fail('Unexpected error'));
  assert.equal(topic,'fieldconnect:notifications:42');assert.equal(config.config.private,true);emit();assert.equal(changes,1);
  await stop();await stop();emit();assert.equal(changes,1);assert.equal(removed,1);assert.equal(disconnected,1);
});
function browserStream(){
  const timeouts=new Map(),intervals=new Map(),sockets=[],received=[];let sequence=0;
  class WebSocket{
    constructor(url){this.url=url;this.readyState=0;this.sent=[];sockets.push(this);}
    send(value){this.sent.push(JSON.parse(value));}
    close(){this.readyState=3;this.onclose?.({code:1006});}
    open(){this.readyState=1;this.onopen?.();}
    message(type){this.onmessage?.({data:JSON.stringify({type})});}
  }
  const root={WebSocket,setTimeout:(fn,delay)=>{const id=++sequence;timeouts.set(id,{fn,delay});return id;},clearTimeout:id=>timeouts.delete(id),setInterval:(fn,delay)=>{const id=++sequence;intervals.set(id,{fn,delay});return id;},clearInterval:id=>intervals.delete(id)};
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../public/notification-stream.js'),'utf8'),{window:root});
  const stream=root.createNotificationStream({url:'wss://example.test/api/notifications/live',token:'private-token',onReady:()=>received.push('ready'),onChange:()=>received.push('changed'),onUnauthorized:()=>received.push('unauthorized')});
  return {stream,timeouts,intervals,sockets,received};
}
test('browser gets push events without polling and reconnects with credentials outside the URL',()=>{
  const {stream,timeouts,intervals,sockets,received}=browserStream(),first=sockets[0];
  assert.ok(!first.url.includes('private-token'));first.open();assert.deepEqual(JSON.parse(JSON.stringify(first.sent)),[{type:'authenticate',token:'private-token'}]);
  first.message('ready');first.message('changed');assert.deepEqual(received,['ready','changed']);
  assert.equal(timeouts.size,0);assert.equal(intervals.size,1);
  first.close();assert.equal(intervals.size,0);const reconnect=[...timeouts.values()][0];assert.ok(reconnect.delay<1500);reconnect.fn();
  const second=sockets[1];second.open();second.message('ready');assert.deepEqual(received,['ready','changed','ready']);
  first.message('changed');assert.equal(received.length,3);
  stream.close();second.message('changed');assert.equal(received.length,3);assert.equal(intervals.size,0);
});
test('unauthorized sockets stop reconnecting and report authentication failure',()=>{
  const {stream,timeouts,sockets,received}=browserStream();sockets[0].onclose({code:4401});assert.deepEqual(received,['unauthorized']);assert.equal(timeouts.size,0);stream.close();
});
