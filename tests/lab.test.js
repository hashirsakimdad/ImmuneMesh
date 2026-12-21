import test from 'node:test';
import assert from 'node:assert/strict';
import { createLabServer } from '../lab/server.mjs';
import { assessSupplementalEvidence } from '../extension/evidence.js';

test('actual loopback HTTP responses can be inspected from an allowlisted header set',async t=>{
  const server=createLabServer();
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const collect=async path=>{
    const response=await fetch(origin+path,{redirect:'error'});
    assert.equal(response.status,200);
    const headers={};
    for(const key of ['content-security-policy','content-security-policy-report-only','x-content-type-options','x-frame-options','referrer-policy','strict-transport-security']){
      if(response.headers.has(key)) headers[key]=response.headers.get(key);
    }
    await response.text();
    return assessSupplementalEvidence({version:1,headers},{userAuthorized:true,scheme:'http:',provenance:'synthetic-lab'});
  };
  assert.deepEqual((await collect('/healthy')).findings,[]);
  assert.deepEqual((await collect('/review')).findings.map(f=>f.id).sort(),['IM-H001','IM-H003','IM-H004','IM-H005','IM-H010']);
  assert.equal((await fetch(origin+'/login',{method:'POST'})).status,404);
});
