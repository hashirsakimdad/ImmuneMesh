// Versioned, locally authored review playbook. No fetched documents or
// untrusted page text. Recommendations are advisory, not vulnerability proof.
import {catalogEntry} from './audit-report.js';
import {validateReasoningInput} from './reasoning.js';

export const KNOWLEDGE_VERSION='1.0';
export const PLAYBOOK=Object.freeze([
  ['KB-01','Secure credential transport',['IM-001','IM-002','IM-003','IM-004','IM-008'],
    'password form login get post http https identity provider destination credential submission',
    'Review the intended sign-in route with the application owner, including authorized identity providers. Test the configured submission method and destination in a controlled environment.'],
  ['KB-02','External resource integrity',['IM-005','IM-006','IM-007','IM-009'],
    'mixed content insecure scripts media resources integrity sri base url third party',
    'Inventory required external assets and their expected origins. Review transport and integrity metadata before changing references; retest rendering and application behavior.'],
  ['KB-03','Observation coverage',['IM-010'],
    'truncated cap observation limits incomplete partial coverage',
    'Record the coverage limitation and arrange a separate authorized review. Do not treat missing observations as evidence of safety.'],
  ['KB-04','Content security policy review',['IM-H001','IM-H006','IM-H007','IM-H008','IM-H009','IM-H010'],
    'csp content security policy nonce hash unsafe inline eval report only script',
    'Review the complete authorized policy with the owner, including application script requirements and report-only diagnostics. Test any proposed policy before enforcement.'],
  ['KB-05','HTTPS header configuration',['IM-H002'],
    'hsts strict transport security max age https header',
    'Review domain HTTPS readiness and the intended header policy with the owner. Verify changes in a fresh authorized response-header sample.'],
  ['KB-06','Content type and frame controls',['IM-H003','IM-H004'],
    'nosniff mime framing frame ancestors embedding x frame options content type',
    'Review expected content types and legitimate embedding behavior. Test proposed response-header changes against application requirements.'],
  ['KB-07','Referrer privacy',['IM-H005'],
    'referrer policy privacy revealing navigation',
    'Review the data disclosed by the configured referrer policy and application navigation requirements. Verify a proposed policy with an authorized sample.'],
  ['KB-08','Session cookie attributes',['IM-C001','IM-C002','IM-C003','IM-C004'],
    'cookie secure httponly samesite session sensitive attributes',
    'Review the intended session lifecycle and cookie-attribute configuration with the owner. Test sign-in and cross-site flows using redacted attribute-only samples; never collect cookie values.'],
  ['KB-09','Transport metadata verification',['IM-T001','IM-T002','IM-T003'],
    'tls ssl certificate validity trust chain legacy protocol unknown transport metadata',
    'Ask the authorized owner to verify protocol and certificate metadata using a trusted diagnostic source. Review compatibility before changes and obtain fresh verification afterward.']
].map(([id,title,ids,keywords,guidance])=>Object.freeze({id,title,indicatorIds:Object.freeze(ids),keywords,guidance,source:'ImmuneMesh local review playbook v1.0'})));

const tokens=s=>new Set(s.toLowerCase().match(/[a-z0-9]+/g)??[]);
export function searchPlaybook(query,{limit=3}={}){
  if(typeof query!=='string'||query.length>160||!Number.isInteger(limit)||limit<1||limit>3)throw new TypeError('Invalid bounded knowledge query.');
  const words=tokens(query);
  return Object.freeze(PLAYBOOK.map(card=>{
    const terms=tokens(card.title+' '+card.keywords);
    const matches=[...words].filter(w=>terms.has(w)).length;
    return {card,matches};
  }).filter(x=>x.matches>0).sort((a,b)=>b.matches-a.matches||a.card.id.localeCompare(b.card.id))
    .slice(0,limit).map(({card,matches})=>Object.freeze({knowledgeId:card.id,title:card.title,source:card.source,guidance:card.guidance,matchedTerms:matches})));
}

// Deterministic generation: only existing catalog findings can retrieve a
// playbook entry, by exact ID. Never infer additional indicators from text.
export function groundRecommendations(audit){
  const {candidates}=validateReasoningInput(audit);
  const entries=candidates.map(f=>{
    const cards=PLAYBOOK.filter(c=>c.indicatorIds.includes(f.id));
    return Object.freeze({findingId:f.id,severity:f.severity,source:f.source,
      evidenceStatus:f.source==='dom'?'aggregate-consistent':'supplied-unverified',
      recommendation:catalogEntry(f.id).recommendation,
      references:Object.freeze(cards.map(c=>Object.freeze({knowledgeId:c.id,title:c.title,source:c.source,guidance:c.guidance})))});
  });
  return Object.freeze({knowledgeVersion:KNOWLEDGE_VERSION,basis:'local-authored-playbook',entries:Object.freeze(entries),
    notice:'Review guidance only. References are not independent validation or proof of exploitability.'});
}
