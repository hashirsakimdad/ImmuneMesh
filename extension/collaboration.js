// Phase 5: isolated deterministic specialists, coordinator, and human review.
// No peer/network access, mutation, command execution, or new findings.
import { validateReasoningInput, runReasoningPipeline } from './reasoning.js';
import { verifyAuditIntegrity } from './audit-integrity.js';
import { startReview, validateReview } from './review.js';

const SPECIALISTS=Object.freeze([
  {source:'dom',name:'Page structure',next:'Review the authorized page structure and enabled inspection profile.'},
  {source:'headers',name:'Response headers',next:'Request a redacted authorized header sample from the owner.'},
  {source:'cookies',name:'Cookie attributes',next:'Request a redacted attribute-only sample; exclude cookie values.'},
  {source:'tls',name:'Transport',next:'Request verified transport metadata from an authorized source.'}
].map(Object.freeze));
const rank={high:0,medium:1,low:2,info:3};

export function specialistReports(audit) {
  const input=validateReasoningInput(audit);
  return Object.freeze(SPECIALISTS.map(({source,name,next})=>{
    const findings=input.candidates.filter(f=>f.source===source)
      .sort((a,b)=>rank[a.severity]-rank[b.severity]||a.id.localeCompare(b.id));
    const coverage=input.coverage[source];
    const partial=source==='dom'&&(coverage==='partial'||input.enabledDomRules<10);
    const empty=source==='cookies'&&coverage==='sampled'&&audit.coverage.cookieSamples===0;
    const status=coverage==='not-assessed'?'not-assessed':partial?'partial':empty?'empty-sample':
      source==='dom'?'aggregate-consistent':'supplied-unverified';
    return Object.freeze({source,name,status,coverage,
      findingIds:Object.freeze(findings.map(f=>f.id)),
      nextReview:next});
  }));
}

// Cross-specialist handoffs group owner review topics, not corroboration.
const WORKSTREAMS=Object.freeze([
  {id:'transport-review',label:'Transport configuration review',ids:['IM-001','IM-002','IM-005','IM-006','IM-H002','IM-T001','IM-T002']},
  {id:'session-review',label:'Authentication and session configuration review',ids:['IM-002','IM-003','IM-004','IM-C001','IM-C002','IM-C003','IM-C004']}
]);
export function coordinateHandoffs(team) {
  return Object.freeze(WORKSTREAMS.flatMap(({id,label,ids})=>{
    const members=team.flatMap(s=>s.findingIds.filter(f=>ids.includes(f)).map(f=>({source:s.source,findingId:f})));
    const sources=[...new Set(members.map(m=>m.source))];
    return sources.length<2?[]:[Object.freeze({id,label,sources:Object.freeze(sources),
      findingIds:Object.freeze(members.map(m=>m.findingId)),
      interpretation:'Shared owner review topic; not independent evidence.'})];
  }));
}

export async function runCollaboration(audit,options={}) {
  // Imported report metadata is untrusted. Recompute the core and ignore any
  // supplied plan/team/queue. Snapshot before awaiting an optional advisor.
  const snapshot=structuredClone(audit);
  const integrity=await verifyAuditIntegrity(snapshot);
  if(integrity.status!=='matched') throw new TypeError('A matching structured audit fingerprint is required.');
  const team=specialistReports(snapshot);
  const review=Object.hasOwn(snapshot,'review')?validateReview(snapshot,snapshot.review):startReview(snapshot);
  const plan=await runReasoningPipeline(snapshot,options);
  const owner=new Map(team.flatMap(s=>s.findingIds.map(id=>[id,s.source])));
  const statuses=new Map(review.decisions.map(d=>[d.findingId,d.status]));
  const queue=plan.actions.map(action=>Object.freeze({...action,
    specialist:owner.get(action.findingId),reviewStatus:statuses.get(action.findingId),
    execution:'owner-review-only'}));
  return Object.freeze({schemaVersion:1,basis:'validated-local-audit',auditDigest:integrity.digest,
    integrity:'matched-not-authenticated',mode:plan.mode,specialists:team,handoffs:coordinateHandoffs(team),
    queue:Object.freeze(queue),reviewCounts:review.counts,
    warnings:Object.freeze([...plan.warnings,'Specialists share the same audit; their agreement is not independent evidence.',
      'Review decisions do not change severity, remove findings, or authorize execution.'])});
}
