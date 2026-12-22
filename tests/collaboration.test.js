import test from 'node:test';
import assert from 'node:assert/strict';
import {assess,runAgent} from '../extension/agent.js';
import {buildAudit} from '../extension/audit-report.js';
import {assessSupplementalEvidence} from '../extension/evidence.js';
import {sealAudit} from '../extension/audit-integrity.js';
import {startReview,setReviewDecision,withReview} from '../extension/review.js';
import {specialistReports,runCollaboration} from '../extension/collaboration.js';
import {makeSnapshot} from './support/corpus.js';
import {BUNDLED_PACKS} from '../extension/bundled-packs.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const snapshot=makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1}});
const extra=raw=>assessSupplementalEvidence({version:1,...raw},{userAuthorized:true,scheme:'https:',provenance:'synthetic-lab'});
const audit=()=>sealAudit(buildAudit(assess(snapshot),extra({headers:{},cookies:[{sensitive:true,secure:false,httpOnly:false,sameSite:'none'}],tls:{protocol:'TLS 1.0',certificateValid:false}})));

test('four specialists partition all validated findings exactly once and handoffs have multiple sources',async()=>{
 const a=await audit(),p=await runCollaboration(a);
 assert.equal(p.specialists.length,4);
 assert.deepEqual(p.specialists.flatMap(s=>s.findingIds).sort(),a.findings.map(f=>f.id).sort());
 assert.deepEqual(p.queue.map(q=>q.findingId).sort(),a.findings.map(f=>f.id).sort());
 assert.equal(p.handoffs.length,2);
 for(const h of p.handoffs)assert.ok(h.sources.length>=2);
 assert.deepEqual(p.queue.map(q=>q.severity),a.findings.map(f=>f.severity));
 assert.ok(p.queue.every(q=>q.execution==='owner-review-only'&&q.reviewStatus==='pending'));
});
test('coverage gaps and empty sample never imply assurance',async()=>{
 const a=await sealAudit(buildAudit(assess(makeSnapshot()),extra({cookies:[]})));
 const p=await runCollaboration(a);
 assert.deepEqual(p.specialists.map(s=>s.status),['aggregate-consistent','not-assessed','empty-sample','not-assessed']);
 assert.equal(p.queue.length,0);assert.equal(p.handoffs.length,0);
});
test('focused profile and truncated observation are partial',async()=>{
 const {report}=await runAgent({pageUrl:'https://example.test',userInitiated:true,rulePack:BUNDLED_PACKS.authentication,observe:()=>snapshot});
 assert.equal(specialistReports(buildAudit(report))[0].status,'partial');
 assert.equal(specialistReports(buildAudit(assess(makeSnapshot({truncated:true}))))[0].status,'partial');
});
test('human disposition retains findings and severity',async()=>{
 const a=await audit();const r=setReviewDecision(a,startReview(a),'IM-003','dismiss');
 const p=await runCollaboration(withReview(a,r));
 assert.equal(p.queue.find(q=>q.findingId==='IM-003').reviewStatus,'dismiss');
 assert.equal(p.queue.find(q=>q.findingId==='IM-003').severity,'high');
 assert.equal(p.reviewCounts.dismiss,1);assert.equal(p.queue.length,a.findings.length);
});
test('reject legacy or mismatched fingerprint and mismatched review before advisor',async()=>{
 const a=await audit();const legacy={...a};delete legacy.integrity;
 const bad=structuredClone(a);bad.integrity.digest='0'.repeat(64);
 const review=structuredClone(startReview(a));review.auditDigest='0'.repeat(64);
 let calls=0;
 for(const input of [legacy,bad,{...a,review}])await assert.rejects(runCollaboration(input,{localModelAuthorized:true,proposeOrder:()=>{calls++}}));
 assert.equal(calls,0);
});
test('ignored untrusted prose and precomputed collaboration cannot reach output or advisor',async()=>{
 const a=structuredClone(await audit());a.findings[0].title='PRIVATE_TOKEN';a.collaboration={unsafe:'PRIVATE_TOKEN'};
 let packet;
 const p=await runCollaboration(a,{localModelAuthorized:true,proposeOrder:x=>{packet=x;return {orderedIds:x.findings.map(f=>f.id)}}});
 assert.doesNotMatch(JSON.stringify(p)+JSON.stringify(packet),/PRIVATE_TOKEN/);
 assert.equal(p.mode,'local-model-assisted');
});
test('advisor requires consent and rejects fabricated ordering',async()=>{
 const a=await audit();
 await assert.rejects(runCollaboration(a,{proposeOrder:()=>({})}),/authorization/);
 const p=await runCollaboration(a,{localModelAuthorized:true,proposeOrder:()=>({orderedIds:['FAKE']})});
 assert.equal(p.mode,'deterministic-fallback');
 assert.equal(p.queue.length,a.findings.length);
});
test('output reproducible and input unchanged',async()=>{
 const a=await audit(),before=JSON.stringify(a);
 assert.deepEqual(await runCollaboration(a),await runCollaboration(a));assert.equal(JSON.stringify(a),before);
});
test('CLI accepts exported report, rejects invalid fingerprint without echoing input',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'immunemesh-team-')),file=join(temp,'report.json');
 try{
 const a=await audit();writeFileSync(file,JSON.stringify(a));
 let r=spawnSync(process.execPath,['scripts/collaborate.mjs',file],{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).queue.length,a.findings.length);
 writeFileSync(file,JSON.stringify({...a,integrity:{digest:'PRIVATE_TOKEN'}}));
 r=spawnSync(process.execPath,['scripts/collaborate.mjs',file],{encoding:'utf8'});
 assert.equal(r.status,1);assert.doesNotMatch(r.stderr+r.stdout,/PRIVATE_TOKEN/);
 }finally{rmSync(temp,{recursive:true,force:true});}
});
