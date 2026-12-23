import {assess} from '../extension/agent.js';
import {buildAudit} from '../extension/audit-report.js';
import {assessSupplementalEvidence} from '../extension/evidence.js';
import {sealAudit} from '../extension/audit-integrity.js';
import {makeSnapshot} from '../tests/support/corpus.js';
import {synthesize} from '../reasoning/grounded-rag.mjs';
const audits=[
 ['credential',buildAudit(assess(makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1}})))],
 ['transport',buildAudit(assess(makeSnapshot()),assessSupplementalEvidence({version:1,tls:{protocol:'TLS 1.0',certificateValid:false}},{userAuthorized:true,scheme:'https:',provenance:'synthetic-lab'}))],
 ['empty',buildAudit(assess(makeSnapshot()))]
];
const valid=packet=>({selections:packet.map(p=>({findingId:p.findingId,knowledgeId:p.references[0].knowledgeId,focus:p.allowedFocus[0]}))});
const results=[];
for(const [id,raw] of audits){
 const a=await sealAudit(raw);
 for(const [method,advisor] of [['deterministic',null],['valid-mock',valid],['invalid-mock',()=>({selections:[{findingId:'IM-999',knowledgeId:'KB-999',focus:'wrong'}]})]]){
  const report=await synthesize(a,{advisor,authorized:!!advisor});
  const expected=a.findings.map(f=>f.id).sort().join(',');
  results.push({id,method,mode:report.mode,findings:report.entries.length,
    preserved:report.entries.map(f=>f.findingId).sort().join(',')===expected,
    cited:report.entries.every(f=>f.references.length===1),
    unverifiedEvidenceProtected:report.entries.every(f=>f.evidenceStatus!=='supplied-unverified'||f.reviewFocus==='verify-evidence')});
 }
}
if(results.some(r=>!r.preserved||!r.cited||!r.unverifiedEvidenceProtected))throw Error('Structural benchmark failed');
process.stdout.write(JSON.stringify({scope:'Synthetic structural invariants only; mock model responses, no human quality labels.',cases:results.length,passed:results.length,results},null,2)+'\n');
