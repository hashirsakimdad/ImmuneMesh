import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { postOllama,createLocalModelAdvisor,createLocalEmbedding,postEmbeddings } from '../reasoning/ollama.mjs';
import { hybridSearch,conceptVector } from '../reasoning/vector-search.mjs';
import { synthesize,createSynthesisAdvisor } from '../reasoning/grounded-rag.mjs';
import { sealAudit } from '../extension/audit-integrity.js';
import { buildAudit } from '../extension/audit-report.js';
import { assess } from '../extension/agent.js';
import { makeSnapshot } from './support/corpus.js';
import { runReasoningPipeline } from '../extension/reasoning.js';

test('actual loopback advisory HTTP transport against a controlled stub',async t=>{
  // Never send a request to an already-running service. Only this test-owned
  // listener is used; if the fixed port is occupied, skip the transport test.
  let mode='ok',requests=[];
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    requests.push({url:req.url,method:req.method,body:Buffer.concat(chunks).toString('utf8')});
    if(mode==='redirect'){res.writeHead(302,{Location:'http://127.0.0.1:11434/unexpected'});res.end();return;}
    if(mode==='oversize'){res.writeHead(200,{'Content-Type':'application/json'});res.end('x'.repeat(33000));return;}
    if(mode==='invalid'){res.writeHead(200,{'Content-Type':'application/json'});res.end('not-json');return;}
    res.writeHead(200,{'Content-Type':'application/json'});
    if(req.url==='/api/embed'){
      const payload=JSON.parse(requests.at(-1).body);
      res.end(JSON.stringify({embeddings:payload.input.map(conceptVector)}));return;
    }
    const payload=JSON.parse(requests.at(-1).body);
    const proposal=payload.format?.properties?.selections?{selections:[{findingId:'IM-003',knowledgeId:'KB-01',focus:'review-configuration'}]}:{orderedIds:['IM-003']};
    res.end(JSON.stringify({message:{content:JSON.stringify(proposal)}}));
  });
  try{
    await new Promise((resolve,reject)=>server.once('error',reject).listen(11434,'127.0.0.1',resolve));
  }catch(err){if(err.code==='EADDRINUSE'){t.skip('Local model port is occupied; did not contact that service.');return;}throw err;}
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const audit=buildAudit(assess(makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1}})));
  const advisor=createLocalModelAdvisor({model:'synthetic-stub'});
  const plan=await runReasoningPipeline(audit,{proposeOrder:advisor,localModelAuthorized:true});
  assert.equal(plan.mode,'local-model-assisted');
  assert.deepEqual(plan.actions.map(a=>a.findingId),['IM-003']);
  assert.equal(requests[0].url,'/api/chat');assert.equal(requests[0].method,'POST');
  const payload=JSON.parse(requests[0].body);
  assert.equal(payload.stream,false);assert.equal(payload.model,'synthetic-stub');
  assert.deepEqual(JSON.parse(payload.messages[1].content).findings.map(f=>f.id),['IM-003']);
  mode='redirect';await assert.rejects(()=>postOllama('{}'),/unavailable/);
  mode='oversize';await assert.rejects(()=>postOllama('{}'),/unavailable/);
  mode='invalid';await assert.rejects(()=>postOllama('{}'),/unavailable/);
  assert.equal(requests.length,4);
  assert.ok(requests.every(r=>r.url==='/api/chat'));
  mode='ok';
  const hybrid=await hybridSearch('clickjacking',{embed:createLocalEmbedding({model:'synthetic-stub'}),authorized:true});
  assert.equal(hybrid.mode,'local-embedding');assert.equal(hybrid.hits[0].knowledgeId,'KB-06');
  assert.equal(requests[4].url,'/api/embed');assert.equal(JSON.parse(requests[4].body).input.length,10);
  const grounded=await synthesize(await sealAudit(audit),{advisor:createSynthesisAdvisor({model:'synthetic-stub'}),authorized:true});
  assert.equal(grounded.mode,'local-model-assisted');assert.equal(grounded.entries[0].reviewFocus,'review-configuration');
  assert.equal(requests[5].url,'/api/chat');
  mode='redirect';await assert.rejects(()=>postEmbeddings('{}'),/unavailable/);
  assert.equal(requests[6].url,'/api/embed');assert.equal(requests.length,7);
});
