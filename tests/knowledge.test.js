import test from 'node:test';
import assert from 'node:assert/strict';
import {PLAYBOOK,searchPlaybook,groundRecommendations} from '../extension/knowledge.js';
import {RULES,assess} from '../extension/agent.js';
import {EVIDENCE_RULES} from '../extension/evidence.js';
import {buildAudit} from '../extension/audit-report.js';
import {makeSnapshot} from './support/corpus.js';
import {sealAudit} from '../extension/audit-integrity.js';
import {createReviewMemory,readFeedbackFile} from '../extension/review-memory.js';
import {SYNTHETIC_HISTORY} from '../demo/feedback-fixture.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const makeAudit=()=>sealAudit(buildAudit(assess(makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1}}))));
test('every known catalog indicator has exactly one immutable playbook mapping',()=>{
 assert.deepEqual(PLAYBOOK.flatMap(c=>c.indicatorIds).sort(),[...RULES,...EVIDENCE_RULES].map(r=>r.id).sort());
 assert.ok(Object.isFrozen(PLAYBOOK)&&PLAYBOOK.every(c=>Object.isFrozen(c)&&Object.isFrozen(c.indicatorIds)));
});
test('bounded lexical retrieval relevant for authored queries, unknown abstains',()=>{
 assert.equal(searchPlaybook('tls certificate trust chain')[0].knowledgeId,'KB-09');
 assert.equal(searchPlaybook('cookie httponly samesite')[0].knowledgeId,'KB-08');
 assert.deepEqual(searchPlaybook('banana pudding'),[]);
 assert.equal(searchPlaybook('password cookie',{limit:1}).length,1);
 assert.throws(()=>searchPlaybook('a'.repeat(161)));
 assert.throws(()=>searchPlaybook('tls',{limit:4}));
});
test('grounding only returns actual catalog findings and suppresses untrusted prose',async()=>{
 const a=structuredClone(await makeAudit());a.findings[0].title='PRIVATE_TOKEN';a.findings[0].evidence='PRIVATE_TOKEN';a.knowledge={fake:'PRIVATE_TOKEN'};
 const result=groundRecommendations(a);
 assert.deepEqual(result.entries.map(x=>x.findingId).sort(),a.findings.map(x=>x.id).sort());
 assert.ok(result.entries.every(x=>x.references.length===1&&x.references[0].knowledgeId==='KB-01'));
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_TOKEN/);
 assert.deepEqual(groundRecommendations(buildAudit(assess(makeSnapshot()))).entries,[]);
});
test('fabricated or inconsistent audited finding rejected',async()=>{
 const a=structuredClone(await makeAudit());a.findings[0].id='IM-999';assert.throws(()=>groundRecommendations(a));
});
test('memory explicit consent, unique cases, atomic failure, clear',async()=>{
 const m=createReviewMemory();assert.throws(()=>m.importLabels(SYNTHETIC_HISTORY));
 assert.deepEqual(m.importLabels(SYNTHETIC_HISTORY,{authorized:true}),{basis:'synthetic-lab',cases:4});
 assert.throws(()=>m.importLabels(SYNTHETIC_HISTORY,{authorized:true}));
 assert.equal(m.summary().cases,4);
 const owner=structuredClone(SYNTHETIC_HISTORY);owner.basis='owner-labelled';owner.cases.forEach((c,i)=>c.caseId='C-'+(900+i));
 assert.throws(()=>m.importLabels(owner,{authorized:true}));
 assert.equal(m.summary().cases,4);
 assert.throws(()=>m.rank({}));m.clear();assert.equal(m.summary().cases,0);
 assert.throws(()=>m.rank({}, {authorized:true}));
});
test('memory appends authorized cases, ranks locally, avoids input mutation',async()=>{
 const m=createReviewMemory(),a=await makeAudit(),before=JSON.stringify(a);
 m.importLabels(SYNTHETIC_HISTORY,{authorized:true});
 const d=structuredClone(SYNTHETIC_HISTORY);d.cases.forEach((c,i)=>c.caseId='C-'+(900+i));m.importLabels(d,{authorized:true});
 d.cases[0].labels[0].useful=true;
 const report=await m.rank(a,{authorized:true});
 assert.equal(report.trainingCases,8);assert.equal(report.queue[0].findingId,'IM-003');assert.equal(JSON.stringify(a),before);
 assert.ok(report.queue.every(q=>q.execution==='owner-review-only'));
});
test('memory capacity rejection leaves previous data untouched',()=>{
 const m=createReviewMemory(),d=structuredClone(SYNTHETIC_HISTORY);
 d.cases=Array.from({length:128},(_,i)=>({...d.cases[0],caseId:'C-'+(1000+i)}));
 m.importLabels(d,{authorized:true});
 assert.throws(()=>m.importLabels(SYNTHETIC_HISTORY,{authorized:true}));assert.equal(m.summary().cases,128);
});
test('file reader bounds bytes and rejects invalid labels',async()=>{
 const data=JSON.stringify(SYNTHETIC_HISTORY);
 assert.equal((await readFeedbackFile({size:data.length,text:async()=>data})).cases.length,4);
 await assert.rejects(readFeedbackFile({size:131073,text:async()=>{throw Error('must not read');}}),/Invalid feedback file/);
 await assert.rejects(readFeedbackFile({size:1,text:async()=>'x'.repeat(131073)}));
 await assert.rejects(readFeedbackFile({size:2,text:async()=>'{}'}));
});
test('actual CLI returns grounded references and rejects tampered fingerprint',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'immunemesh-knowledge-')),f=join(temp,'audit.json');
 try{
 const a=await makeAudit();writeFileSync(f,JSON.stringify(a));
 const run=()=>spawnSync(process.execPath,['scripts/knowledge.mjs',f],{encoding:'utf8'});
 let r=run();assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).entries.length,2);
 writeFileSync(f,JSON.stringify({...a,integrity:{digest:'PRIVATE_TOKEN'}}));r=run();assert.equal(r.status,1);assert.doesNotMatch(r.stderr+r.stdout,/PRIVATE_TOKEN/);
 }finally{rmSync(temp,{recursive:true,force:true});}
});

test('authorized snapshot and replacement support persistence without implicit ranking or mutation',async()=>{
 const m=createReviewMemory(),a=await makeAudit(),before=JSON.stringify(a);
 m.importLabels(SYNTHETIC_HISTORY,{authorized:true});
 assert.throws(()=>m.snapshot(),/authorization|authorize/i);
 const snapshot=m.snapshot({authorized:true});
 assert.equal(snapshot.cases.length,4);
 assert.ok(Object.isFrozen(snapshot));
 const restored=createReviewMemory();
 assert.throws(()=>restored.replace(snapshot),/authorization/i);
 restored.replace(JSON.parse(JSON.stringify(snapshot)),{authorized:true});
 assert.deepEqual(restored.summary(),m.summary());
 assert.throws(()=>restored.replace({...snapshot,unknown:true},{authorized:true}));
 assert.deepEqual(restored.summary(),m.summary());
 assert.deepEqual(await restored.rank(a,{authorized:true}),await m.rank(a,{authorized:true}));
 assert.equal(JSON.stringify(a),before);
 restored.clear();
 assert.throws(()=>restored.snapshot({authorized:true}));
});
