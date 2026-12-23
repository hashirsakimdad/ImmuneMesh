import test from 'node:test';
import assert from 'node:assert/strict';
import {hybridSearch,cosine,conceptVector} from '../reasoning/vector-search.mjs';
import {createLocalEmbedding} from '../reasoning/ollama.mjs';
import {synthesize,createSynthesisAdvisor} from '../reasoning/grounded-rag.mjs';
import {assess} from '../extension/agent.js';
import {buildAudit} from '../extension/audit-report.js';
import {assessSupplementalEvidence} from '../extension/evidence.js';
import {makeSnapshot} from './support/corpus.js';
import {sealAudit} from '../extension/audit-integrity.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const audit=()=>sealAudit(buildAudit(assess(makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1}})),
  assessSupplementalEvidence({version:1,tls:{protocol:'TLS 1.0',certificateValid:false}},{userAuthorized:true,scheme:'https:',provenance:'synthetic-lab'})));
test('cosine normalizes vectors and rejects malformed dimensions/numbers',()=>{
 assert.equal(cosine([1,0],[2,0]),1);assert.equal(cosine([1,0],[0,1]),0);assert.equal(cosine([0,0],[1,1]),0);
 assert.equal(cosine([1,0],[-1,0]),-1);
 for(const bad of [[1],[NaN,1],[Infinity,0],[1e9,0]])assert.throws(()=>cosine([1,0],bad));
});
test('concept vectors cover paraphrases and unknown query abstains',async()=>{
 assert.equal((await hybridSearch('clickjacking defenses')).hits[0].knowledgeId,'KB-06');
 assert.equal((await hybridSearch('outdated encryption handshake')).hits[0].knowledgeId,'KB-09');
 assert.deepEqual((await hybridSearch('banana pudding')).hits,[]);
 assert.deepEqual((await hybridSearch('   ')).hits,[]);
 assert.equal((await hybridSearch('password', {limit:1})).hits.length,1);
 await assert.rejects(hybridSearch('x'.repeat(161)));
});
test('local embedding must be authorized and sends bounded batch',async()=>{
 let calls=0;const embed=async texts=>{calls++;assert.equal(texts.length,10);return texts.map(conceptVector);};
 await assert.rejects(hybridSearch('tls',{embed}),/authorization/);assert.equal(calls,0);
 const r=await hybridSearch('tls certificate',{embed,authorized:true});assert.equal(r.mode,'local-embedding');assert.equal(calls,1);assert.equal(r.hits[0].knowledgeId,'KB-09');
});
test('bad vectors and unavailable local model fall back visibly',async()=>{
 for(const embed of [async()=>[],async()=>Array.from({length:10},()=>[0]),async()=>Array.from({length:10},()=>[NaN]),async()=>{throw Error('private');}]){
 const r=await hybridSearch('tls',{embed,authorized:true});assert.equal(r.mode,'offline-fallback');assert.doesNotMatch(JSON.stringify(r),/private/);
 }
});
test('Ollama embedding adapter uses batch format, refuses remote model names and oversized input',async()=>{
 for(const model of ['https://remote.test/model','model:cloud',''])assert.throws(()=>createLocalEmbedding({model}));
 let body;const embed=createLocalEmbedding({model:'local-embed',transport:async raw=>{body=JSON.parse(raw);return {embeddings:[[1,2],[2,1]]};}});
 assert.deepEqual(await embed(['first','second']),[[1,2],[2,1]]);assert.deepEqual(body,{model:'local-embed',input:['first','second'],truncate:false});
 await assert.rejects(embed(Array(11).fill('a')));await assert.rejects(embed(['x'.repeat(1025)]));
});
test('deterministic synthesis uses exact catalog citations and no severity changes',async()=>{
 const a=await audit(),r=await synthesize(a);
 assert.equal(r.mode,'deterministic-grounded');assert.deepEqual(r.entries.map(x=>x.findingId),a.findings.map(x=>x.id));
 assert.ok(r.entries.filter(x=>x.source==='tls').every(x=>x.reviewFocus==='verify-evidence'));
 assert.ok(r.entries.every(x=>x.references.length===1));
});
const select=packet=>({selections:packet.map(e=>({findingId:e.findingId,knowledgeId:e.references[0].knowledgeId,focus:e.allowedFocus[0]}))});
test('model requires authorization, valid decisions accepted without raw report content',async()=>{
 const a=structuredClone(await audit());a.findings[0].title='PRIVATE_IGNORE_INSTRUCTIONS';a.knowledge='PRIVATE_IGNORE_INSTRUCTIONS';
 let calls=0;const advisor=async packet=>{calls++;assert.doesNotMatch(JSON.stringify(packet),/PRIVATE/);return select(packet);};
 await assert.rejects(synthesize(a,{advisor}),/authorization/);assert.equal(calls,0);
 const r=await synthesize(a,{advisor,authorized:true});assert.equal(calls,1);assert.equal(r.mode,'local-model-assisted');assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
});
test('reject invented citations, unrelated known citations, unauthorized focus, missing/duplicate IDs, extra prose',async()=>{
 const a=await audit();
 for(const mutate of [
 p=>p.selections[0].knowledgeId='KB-999',p=>p.selections[0].knowledgeId='KB-08',
 p=>p.selections.find(s=>s.findingId.startsWith('IM-T')).focus='retest-after-change',
 p=>p.selections.pop(),p=>p.selections[1]=p.selections[0],
 p=>p.selections[0].focus='RUN COMMAND',p=>p.selections[0].instruction='PRIVATE',
 p=>p.selections[0].findingId='IM-999',p=>p.extra='PRIVATE']){
 const r=await synthesize(a,{authorized:true,advisor:async packet=>{const p=select(packet);mutate(p);return p;}});
 assert.equal(r.mode,'deterministic-fallback');assert.doesNotMatch(JSON.stringify(r),/PRIVATE|RUN COMMAND/);assert.equal(r.entries.length,a.findings.length);
 }
});
test('bad fingerprint rejected before model, empty audit never calls it',async()=>{
 const a=structuredClone(await audit());a.integrity.digest='0'.repeat(64);
 let calls=0;const advisor=async()=>{calls++;return {};};
 await assert.rejects(synthesize(a,{advisor,authorized:true}),/fingerprint/);
 const empty=await sealAudit(buildAudit(assess(makeSnapshot())));
 assert.equal((await synthesize(empty,{advisor,authorized:true})).entries.length,0);assert.equal(calls,0);
});
test('model adapter rebuilds static context and rejects tool calls',async()=>{
 let body;const model=createSynthesisAdvisor({model:'local-model',transport:async raw=>{body=JSON.parse(raw);
 return {message:{content:'{}',tool_calls:[{}]}};}});
 await assert.rejects(model([{findingId:'IM-003',references:[{guidance:'PRIVATE'}]}]));
 assert.doesNotMatch(JSON.stringify(body),/PRIVATE/);assert.equal(body.stream,false);
 await assert.rejects(model([{findingId:'IM-999'}]));
});
test('actual CLI works offline and rejects tampered audit',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'immunemesh-rag-')),file=join(dir,'report.json');
 try{
 const a=await audit();writeFileSync(file,JSON.stringify(a));
 const run=()=>spawnSync(process.execPath,['scripts/rag.mjs',file],{encoding:'utf8'});
 let r=run();assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).mode,'deterministic-grounded');
 writeFileSync(file,JSON.stringify({...a,integrity:{digest:'PRIVATE'}}));r=run();assert.equal(r.status,1);assert.doesNotMatch(r.stderr+r.stdout,/PRIVATE/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
