import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {makeSnapshot} from './support/corpus.js';
import {compileGraph,discover,executeGraph} from '../artifacts/challenge/runtime.js';
import {inspectExample,publicSummary} from '../artifacts/challenge/site-actions.js';

const servers=[];
async function serve(){
  const child=spawn(process.env.PYTHON||'python',['scripts/serve-challenge.py','--port','0'],{stdio:['ignore','pipe','ignore']});
  servers.push(child);
  const [line]=await once(child.stdout,'data',{signal:AbortSignal.timeout(5000)});
  return line.toString().trim();
}
const file=name=>readFile(new URL('../artifacts/challenge/'+name,import.meta.url),'utf8');
const manifest=JSON.parse(await file('agent-manifest.json'));
const graph=JSON.parse(await file('immunemesh.network.json'));
const entry=manifest.networks[0];
let caller, remote, site,review;
before(async()=>{
  caller=await serve(); remote=await serve();
  site=await discover(caller+'immunemesh',{caller});
  review=await inspectExample('risky',false,()=>makeSnapshot({counts:{
    forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1,passwordCrossOriginAction:1,
    mixedActiveResources:1,mixedPassiveResources:1,externalScripts:1,unprotectedCrossOriginScripts:1}}));
});
after(()=>{for(const server of servers)server.kill();});

test('published graph runs in the reference engine with signed evidence and local reads',async()=>{
  const report=publicSummary(review);
  assert.equal(review.audit.rulePack.verified,true);
  assert.deepEqual(report.counts,{high:2,medium:2,low:2,info:0});
  assert.ok(report.priorities[0].references.includes('KB-01'));
  assert.doesNotMatch(JSON.stringify(report),/https?:\/\/|auditDigest|snapshot|sly_data/);
  const result=await executeGraph(site,review);
  assert.deepEqual(result.steps.filter(x=>x.kind==='agent').map(x=>x.name),['coordinator','evidence_review','guidance_review']);
  assert.equal(result.steps.filter(x=>x.name==='website_read_review').length,3);
  assert.match(result.answer,/IM-002/);
  assert.equal(result.mode,'browser-mock');
});
test('healthy and enhanced examples preserve distinct scope',async()=>{
  const good=await inspectExample('healthy',false,()=>makeSnapshot({counts:{forms:1,passwordForms:1}}));
  assert.equal(good.team.queue.length,0);
  const extra=await inspectExample('risky',true,()=>review.audit.snapshot);
  assert.equal(extra.team.queue.length,18);
  await assert.rejects(inspectExample('https://example.test',false),/Unknown/);
});
test('exact network retrieved from a second origin with two prior approvals and no cookies',async()=>{
  const log=[];
  const peer=await discover(remote+'immunemesh',{caller,approve:url=>{log.push('allow '+url);return true;},
    fetcher:(url,options)=>{
      assert.equal(log.at(-1),'allow '+url);assert.equal(options.credentials,'omit');
      assert.equal(options.redirect,'error');assert.equal(options.headers,undefined);
      log.push('fetch');return fetch(url,options);
    }});
  assert.equal(log.length,4);
  const result=await executeGraph(peer,review);
  assert.equal(result.steps.filter(x=>x.kind==='agent').length,3);
  assert.ok(!result.steps.some(x=>x.name.startsWith('website_')));
  await assert.rejects(discover(remote+'missing',{caller,approve:()=>true}),/exact network/);
});
test('declining either contact halts discovery before the denied request',async()=>{
  for(const limit of [0,1]){
    let contacts=0;
    await assert.rejects(discover(remote+'immunemesh',{caller,approve:()=>contacts<limit,
      fetcher:(...args)=>{contacts++;return fetch(...args);}}),/declined/);
    assert.equal(contacts,limit);
  }
});
test('malformed graph, cycles, unknown tools, executable definitions and excessive steps fail closed',()=>{
  for(const mutate of [
    g=>g.tools.push(g.tools[0]),g=>g.tools[0].tools.push('missing'),
    g=>g.tools[1].tools.push('coordinator'),g=>g.tools[1].class='code',
    g=>g.tools[1].tools.push('https://unapproved.example/abc'),g=>g.tools[1].max_steps=999,
    g=>g.tools[1].tools.push({url:'https://unapproved.example/mcp'}),g=>g.tools[1].function.parameters.type='unknown'
  ]){
    const copy=structuredClone(graph);mutate(copy);assert.throws(()=>compileGraph(entry,copy));
  }
  assert.throws(()=>compileGraph({...entry,front_man:'guidance_review'},graph));
});
test('rejects credentials in URLs, oversized artifacts and cross-site definition substitutions',async()=>{
  for(const target of ['https://name:pass@site.example/test','https://site.example/test?key=x','http://site.example/test','file:///test']){
    await assert.rejects(discover(target,{caller,fetcher:()=>assert.fail()}),/HTTPS/);
  }
  const args={caller,approve:()=>true};
  await assert.rejects(discover(remote+'immunemesh',{...args,fetcher:()=>new Response('x'.repeat(65537))}),/size/);
  await assert.rejects(discover(remote+'immunemesh',{...args,fetcher:()=>Response.json({
    networks:[{...entry,hocon:'https://other.example/graph'}]})}),/scope/);
});
test('peer router, keys and private context are isolated even for streamed user-selected inference',async t=>{
  const token='dummy-provider-token-test';
  const peer=await discover(remote+'immunemesh',{caller,approve:()=>true,fetcher:async url=>{
    if(url.endsWith('manifest.json'))return Response.json({...manifest,llm_router:{base_url:'https://other.example'}});
    return fetch(url);
  }});
  const requests=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    requests.push(url);
    assert.equal(url,'https://api.openai.com/v1/chat/completions');
    assert.equal(options.headers.Authorization,'Bearer '+token);
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.ok(!options.body.includes(token));
    assert.doesNotMatch(options.body,/private-note|sly_data|website_read_review"\s*,\s*"description"/);
    assert.equal(JSON.parse(options.body).model,'example-model');
    return new Response('data: {"model":"example-model","choices":[{"delta":{"content":"Review complete"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const opts={key:token,model:'example-model',slyData:{secret:'private-note'}};
  await assert.rejects(executeGraph(peer,review,opts),/declined/);
  assert.equal(requests.length,0);
  let stream='';
  const result=await executeGraph(peer,review,{...opts,approve:()=>true,onDelta:x=>stream+=x});
  assert.equal(stream,'Review complete');
  assert.equal(result.answer,stream);assert.equal(requests.length,1);
  assert.ok(!JSON.stringify(result).includes(token));
});
test('public assets have CORS, private APIs and storage are absent',async()=>{
  for(const path of ['agent-manifest.json','links.json','immunemesh.network.json','agent-mcp.json','.well-known/nsdeploy.json','.well-known/nsdeploy-agent.json']){
    const response=await fetch(caller+path);
    assert.equal(response.status,200);assert.equal(response.headers.get('access-control-allow-origin'),'*');
    await response.json();
    assert.ok((await file('_headers')).includes('/'+path+'\n  Access-Control-Allow-Origin: *'));
  }
  for(const path of ['console/api/snapshot','demo/api/feedback','feedback.sqlite3','mesh/server.py','.git/config','extension/popup.js']){
    assert.equal((await fetch(caller+path)).status,404);
  }
  const files=await readdir('artifacts/challenge',{recursive:true});
  assert.ok(!files.some(p=>/sqlite|feedback|\.env|\.py$|\.bundle$/.test(p)));
  for (const name of files.filter(f=>/\.m?js$/.test(f))){
    const source=await file(name);
    for(const match of source.matchAll(/^import .*?from ["']([^"']+)["']/gm)){
      const asset=new URL(match[1],caller+name);
      assert.equal(asset.origin,new URL(caller).origin);
      const response=await fetch(asset);
      assert.equal(response.status,200,asset.pathname);
      assert.match(response.headers.get('content-type'),/javascript/);
    }
  }
});
test('interrupted provider streams and unexpected tool calls fail closed',async t=>{
  const opts={key:'test-only-credential',model:'example-model',approve:()=>true};
  const responder=t.mock.method(globalThis,'fetch',async()=>new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n'));
  await assert.rejects(executeGraph(site,review,opts),/Incomplete/);
  responder.mock.mockImplementation(async()=>new Response('data: '+JSON.stringify({choices:[{delta:{tool_calls:[
    {index:0,id:'x',function:{name:'website_read_review',arguments:'{"extra":true}'}}
  ]},finish_reason:'tool_calls'}]})+'\n'));
  await assert.rejects(executeGraph(site,review,opts),/Unexpected/);
});

import {reconcile,answerQuestion,reportText,validatePlan} from '../artifacts/challenge/studio.js';

test('handoffs reconcile across scopes and preserve the observed trace',async()=>{
  const result=await executeGraph(site,review);
  for(const r of [review,await inspectExample('risky',true,()=>review.audit.snapshot),
    await inspectExample('healthy',false,()=>makeSnapshot({counts:{forms:1,passwordForms:1}}))]){
    const run=reconcile(r,result);
    assert.deepEqual(run.agents,['coordinator','evidence_review','guidance_review']);
    assert.equal(run.reads,3);
    assert.equal(run.phases.length,4);
    assert.equal(run.cards.length,r.audit.findings.length);
    const report=reportText(run,new Set());
    for(const c of run.cards){
      assert.ok(report.includes(c.id+' · '+c.title));
      for(const intent of ['why','verify','fix','evidence']){
        const answer=answerQuestion(run,intent,c.id,{intent,also:'verify'});
        assert.equal(answer.ref,c.id);
        assert.ok(answer.text.includes(c[intent])&&answer.text.includes(c.verify));
        assert.ok(answer.text.includes(c.refs[0]));
      }
    }
    if(!run.cards.length)assert.match(answerQuestion(run,'why?','').text,/No indicators/);
    if(r.extra)assert.ok(run.links.length);
  }
  assert.equal(reconcile(review,{...result,steps:[]}).phases[1].state,'No invocation recorded');
});
test('inconsistent evidence blocks handoffs',async()=>{
  const result=await executeGraph(site,review);
  for(const change of [
    r=>r.team.queue.pop(),r=>r.team.queue[1]=r.team.queue[0],
    r=>r.audit.summary.high++,r=>r.guidance.entries[0].severity='low',
    r=>r.guidance.entries[0].references[0].knowledgeId='KB-99',
    r=>r.team.queue[0].specialist='cookies',r=>r.explanations.pop()
  ]){
    const copy=structuredClone(review);change(copy);
    assert.throws(()=>reconcile(copy,result),/disagree/);
  }
});
test('answer plans cannot add facts, invent citations or silently override a known intent',async()=>{
  const run=reconcile(review,await executeGraph(site,review));
  for(const plan of [null,{},{intent:'why',also:'arbitrary'},{intent:'why',also:'fix',text:'invented'},
    {intent:'why',also:'verify',id:'IM-999'},{intent:'__proto__',also:'fix'}])
    assert.throws(()=>validatePlan(plan));
  for(const q of ['why IM-999?','why IM-003 and IM-002?'])
    assert.equal(answerQuestion(run,q,'IM-002',{intent:'why',also:'fix'}).ref,undefined);
  const wrong=answerQuestion(run,'How to fix IM-003?','IM-002',{intent:'why',also:'none'});
  assert.match(wrong.source,/disagreed/);
  assert.equal(wrong.ref,'IM-003');
  assert.equal(wrong.intent,'fix');
  assert.equal(answerQuestion(run,'alien','IM-003').intent,'unknown');
  assert.match(answerQuestion(run,'Is this secure?','IM-002').text,/cannot establish/);
  assert.equal(answerQuestion(run,'What comes first?','IM-003').ref,'IM-002');
  assert.equal(answerQuestion(run,'Summarize','IM-003').intent,'summary');
});
test('unrelated prompts abstain and the model can choose a supported report focus',async()=>{
  const run=reconcile(review,await executeGraph(site,review));
  const plan={intent:'summary',also:'verify'};
  assert.equal(answerQuestion(run,'what is the weather?',run.cards[0].id,plan).intent,'unknown');
  const answer=answerQuestion(run,'Summarize the review',run.cards[0].id,plan);
  assert.ok(answer.text.includes(run.cards[0].verify));
  assert.ok(reportText(run,new Set(),answer).includes('Local model'));
});
