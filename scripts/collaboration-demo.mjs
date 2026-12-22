// Reproducible synthetic example, independent of browser installation.
import {assess} from '../extension/agent.js';
import {buildAudit} from '../extension/audit-report.js';
import {assessSupplementalEvidence} from '../extension/evidence.js';
import {sealAudit} from '../extension/audit-integrity.js';
import {startReview,setReviewDecision,withReview} from '../extension/review.js';
import {runCollaboration} from '../extension/collaboration.js';
import {makeSnapshot} from '../tests/support/corpus.js';
import {EVIDENCE_FIXTURES} from '../demo/evidence-fixtures.js';
const snapshot=makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1}});
const evidence=assessSupplementalEvidence(EVIDENCE_FIXTURES.risky,{userAuthorized:true,scheme:'https:',provenance:'synthetic-lab'});
const audit=await sealAudit(buildAudit(assess(snapshot),evidence));
const review=setReviewDecision(audit,startReview(audit),'IM-003','keep');
const result=await runCollaboration(withReview(audit,review));
process.stdout.write(JSON.stringify(result,null,2)+'\n');
