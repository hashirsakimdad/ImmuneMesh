import { validateReasoningInput } from './reasoning.js';

export const REVIEW_STATUSES=Object.freeze(['pending','keep','defer','dismiss']);
export const REVIEW_LABELS=Object.freeze({pending:'Pending review',keep:'Keep for owner review',defer:'Defer',dismiss:'Dismiss recommendation'});
function findingIds(audit) {
  return validateReasoningInput(audit).candidates.map(f=>f.id).sort();
}
function boundDigest(audit) {
  const stamp=audit.integrity,digest=stamp?.digest;
  if(stamp?.schemaVersion!==1||stamp.algorithm!=='SHA-256'||stamp.scope!=='structured-audit-core-v1'||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest)) throw new TypeError('Review requires a fingerprinted audit.');
  return digest;
}
function buildReview(digest,decisions) {
  const counts={pending:0,keep:0,defer:0,dismiss:0};
  for(const d of decisions) counts[d.status]++;
  return Object.freeze({schemaVersion:1,auditDigest:digest,
    decisions:Object.freeze(decisions.map(d=>Object.freeze({findingId:d.findingId,status:d.status}))),
    counts:Object.freeze(counts)});
}
export function startReview(audit) {
  return buildReview(boundDigest(audit),findingIds(audit).map(findingId=>({findingId,status:'pending'})));
}
export function validateReview(audit,review) {
  const digest=boundDigest(audit),ids=findingIds(audit);
  if(!review||review.schemaVersion!==1||review.auditDigest!==digest||!Array.isArray(review.decisions)||
     review.decisions.length!==ids.length) throw new TypeError('Review does not belong to this audit.');
  const seen=new Set();
  for(const d of review.decisions) {
    if(!d||typeof d!=='object'||Object.keys(d).sort().join(',')!=='findingId,status'||
       !ids.includes(d.findingId)||seen.has(d.findingId)||!REVIEW_STATUSES.includes(d.status)) throw new TypeError('Invalid review decision.');
    seen.add(d.findingId);
  }
  // Derived counts are recomputed, not trusted from imported review metadata.
  return buildReview(digest,[...review.decisions].sort((a,b)=>a.findingId.localeCompare(b.findingId)));
}
export function setReviewDecision(audit,review,findingId,status) {
  if(!REVIEW_STATUSES.includes(status)) throw new TypeError('Invalid review status.');
  const current=validateReview(audit,review);
  if(!current.decisions.some(d=>d.findingId===findingId)) throw new TypeError('Unknown finding reference.');
  return buildReview(current.auditDigest,current.decisions.map(d=>d.findingId===findingId?{findingId,status}:d));
}
export function withReview(audit,review) {
  return Object.freeze({...audit,review:validateReview(audit,review)});
}
