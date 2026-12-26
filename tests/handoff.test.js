import assert from 'node:assert/strict';
import {test} from 'node:test';
import {browserCodes, sendOnce} from '../scripts/handoff.js';

test('local edition shares only unique DOM indicator codes after pairing',async()=>{
  const codes=browserCodes({url:'private',findings:[
    {id:'IM-001',source:'dom',evidence:'private'},{id:'IM-001',source:'dom'},
    {id:'IM-H003',source:'headers'},{id:'IM-002',source:'other'},{id:'private',source:'dom'}]});
  assert.deepEqual(codes,['IM-001']);
  const messages=[];
  let ws;
  class Socket{
    constructor(url){assert.equal(url,'ws://127.0.0.1:8767/console/handoff');ws=this;}
    send(raw){messages.push(JSON.parse(raw));}
    close(){}
  }
  const code='d'.repeat(32);
  await assert.rejects(sendOnce('short',codes,Socket));
  assert.equal(ws,undefined);
  const pending=sendOnce(code,codes,Socket);
  ws.onopen();
  assert.deepEqual(messages,[{code}]);
  ws.onmessage({data:'{"ready":true}'});
  ws.onmessage({data:'{"accepted":true}'});
  await pending;
  assert.deepEqual(messages,[{code},{authorized:true,codes}]);
});

function transport(){
  const log=[];
  let socket;
  class Socket{
    constructor(){socket=this;}
    send(text){log.push(JSON.parse(text));}
    close(){this.closed=true;}
  }
  return {Socket,log,get ws(){return socket;}};
}
const key='a'.repeat(32);
test('handoff rejects invalid inputs before opening a connection',async()=>{
  const t=transport();
  for(const codes of [[],['IM-001','IM-001'],['IM-H001'],['IM-011'],['IM-000'],[{}],[['IM-003']],null]){
    await assert.rejects(sendOnce(key,codes,t.Socket));
  }
  await assert.rejects(sendOnce('f'.repeat(64),['IM-003'],t.Socket));
  assert.equal(t.ws,undefined);
});
test('approval is immutable while awaiting the local acknowledgement',async()=>{
  const t=transport(),codes=['IM-003'];
  const sent=sendOnce(key,codes,t.Socket);
  codes.push('PRIVATE');
  t.ws.onopen();
  t.ws.onmessage({data:'{ "ready" : true }'});
  t.ws.onmessage({data:'{ "accepted": true }'});
  await sent;
  assert.deepEqual(t.log,[{code:key},{authorized:true,codes:['IM-003']}]);
});
test('failed, late or out-of-order acknowledgements never release more evidence',async()=>{
  for(const bad of ['{"accepted":true}','{"ready":true,"extra":42}','null','oops']){
    const t=transport();
    const sent=sendOnce(key,['IM-001'],t.Socket);
    t.ws.onopen();
    t.ws.onmessage({data:bad});
    await assert.rejects(sent);
    t.ws.onmessage({data:'{"ready":true}'});
    assert.equal(t.ws.closed,true);
    assert.deepEqual(t.log,[{code:key}]);
  }
});
test('duplicate readiness cannot send a second report',async()=>{
  const t=transport();
  const sent=sendOnce(key,['IM-010'],t.Socket);
  t.ws.onopen();
  t.ws.onmessage({data:'{"ready":true}'});
  t.ws.onmessage({data:'{"ready":true}'});
  await assert.rejects(sent);
  assert.equal(t.log.length,2);
});
