// Exercise the packaged popup, operator desk and reports with a disposable
// SQLite process. The browser tab and DOM are doubles. HTTP and WS are real.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
import {Element} from './support/console-dom.js';
import {explainFindings} from '../extension/explanations.js';
import {createDesk} from '../mesh/dashboard/incidents.js';
import {guidance} from '../mesh/dashboard/decisions.js';
import {summarize,incidentCSV} from '../mesh/dashboard/reports.js';
import {attachHandoff,sendOnce} from '../artifacts/connected-extension/handoff.js';
import {buildAudit} from '../artifacts/connected-extension/audit-report.js';
import {inspectActiveTab} from '../artifacts/connected-extension/browser-adapter.js';

const temp=await mkdtemp(join(tmpdir(),'immunemesh-acceptance-'));
const database=join(temp,'test.sqlite3');
const token=randomBytes(32).toString('hex');
let server,port,base;

async function start(){
  server=spawn('python',['-m','mesh.server'],{
    env:{...process.env,IMMUNEMESH_ADMIN_TOKEN:token,IMMUNEMESH_PORT:'0',IMMUNEMESH_DB:database},
    stdio:['ignore','pipe','inherit'],timeout:45000
  });
  const lines=createInterface({input:server.stdout});
  const first=await lines[Symbol.asyncIterator]().next();
  assert.match(first.value,/^MESH_PORT=\d+$/);
  port=Number(first.value.slice(10));
  base='http://127.0.0.1:'+port;
  for(let n=0;n<60;n++){
    try{if((await fetch(base+'/v1/info',{redirect:'error'})).ok)return;}catch{}
    await delay(50);
  }
  throw new Error('Local test server did not become ready');
}
async function stop(){
  if(server && server.exitCode===null && server.signalCode===null){
    const ended=once(server,'exit');
    server.kill();
    await ended;
  }
}
async function request(path,method='GET',data,credential=token,status=200){
  const result=await fetch(base+path,{method,redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{Origin:base,'X-Admin-Token':credential,'Content-Type':'application/json'},
    body:JSON.stringify(data)});
  assert.equal(result.status,status);
  return result.json();
}
const sent=[];
class TestSocket{
  constructor(url){
    assert.equal(url,'ws://127.0.0.1:8767/console/handoff');
    const child=spawn('python',['tests/support/handoff_wire.py',String(port)],
      {stdio:['pipe','pipe','inherit'],timeout:10000});
    this.child=child;
    child.on('error',()=>this.onerror());
    child.on('close',()=>this.onclose());
    createInterface({input:child.stdout}).on('line',data=>{
      if(data==='connected')this.onopen();
      else if(data==='denied')this.onclose();
      else this.onmessage({data});
    });
  }
  send(raw){sent.push(JSON.parse(raw));this.child.stdin.write(raw+'\n');}
  close(){this.child.stdin.end();}
}
function fixture(){
  const tab={id:4,url:'https://fixture.invalid/?source=PRIVATE'};
  const password={tagName:'INPUT',getAttribute:name=>name==='type'?'password':null};
  const form={elements:[password],getAttribute:name=>name==='method'?'get':null};
  const doc={querySelector:()=>null,querySelectorAll:q=>q==='form'?[form]:[]};
  return {tabs:{query:async()=>[tab],get:async()=>tab},
    scripting:{executeScript:async({func,args})=>[{result:func(doc,tab.url,args[2])}]}};
}
try{
  await start();
  const elements=new Map();
  const $=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
  const doc={createElement:tag=>new Element(tag),getElementById:$};
  const snapshot=()=>request('/console/api/snapshot');
  const analyst=(await request('/console/api/access','POST',{action:'issue',role:'analyst'})).token;
  const desk=createDesk(doc,{guidance,explainFindings,operate:async(path,method,data)=>{
    if(path==='/console/api/pair')desk.pairing(await request(path,method,data));
    else desk.render(await request(path,method,data,analyst));
  }});
  desk.render(await snapshot());desk.controls(true);
  await $('pair').onclick();
  const key=$('pair-code').value;
  assert.equal(key.length,32);
  const report=await inspectActiveTab(fixture(),{userInitiated:true});
  assert.equal(report.status,'complete');
  const panel=new Element();
  panel.prepend=child=>panel.children.unshift(child);
  globalThis.document=doc;
  globalThis.WebSocket=TestSocket;
  attachHandoff(panel,buildAudit(report.report));
  const field=panel.querySelectorAll('input')[0],button=panel.querySelectorAll('button')[0];
  assert.equal(sent.length,0);
  field.value=key;
  await button.onclick();
  assert.equal(field.value,'');
  assert.equal(button.disabled,true);
  assert.match(panel.querySelectorAll('p').at(-1).textContent,/Incident accepted/);
  assert.deepEqual(sent,[{code:key},{authorized:true,codes:['IM-003']}]);
  await assert.rejects(sendOnce(key,['IM-003'],TestSocket));
  assert.equal(sent.length,3);
  const first=await snapshot();
  assert.equal(first.incidents.length,1);
  assert.equal(first.registeredAgents,0);
  desk.render(first);
  assert.equal($('desk-alert').hidden,false);
  $('desk-alert').onclick();
  await $('advance').onclick();
  assert.equal($('advance').textContent,'Resolve');
  await $('advance').onclick();
  assert.equal($('advance').textContent,'Reopen');
  desk.clear();
  await stop();
  const bytes=await readFile(database);
  for(const value of [key,token,analyst,'PRIVATE','fixture.invalid'])assert.ok(!bytes.includes(value));
  await start();
  const restored=await snapshot();
  assert.notEqual(restored.meshId,first.meshId);
  await request('/console/api/snapshot','GET',undefined,analyst,403);
  assert.deepEqual(restored.incidents[0].history.map(e=>e.role),['browser','analyst','analyst']);
  const reportData=summarize(restored,7);
  assert.equal(reportData.counts.resolved,1);
  assert.match(incidentCSV(reportData),/"resolved","IM-003"/);
  assert.doesNotMatch(JSON.stringify(reportData),/PRIVATE|fixture\.invalid/);
  console.log('PASS: packaged handoff, real loopback WebSocket and HTTP, replay rejection, analyst review, SQLite restart and export. Tab and DOM simulated.');
}finally{
  await stop();
  await rm(temp,{recursive:true,force:true});
}
