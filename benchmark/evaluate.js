import { BENCHMARK_CASES } from './cases.js';
import { runAgent } from '../extension/agent.js';
import { BUNDLED_PACKS } from '../extension/bundled-packs.js';
import { assessSupplementalEvidence,EVIDENCE_RULES } from '../extension/evidence.js';
import { buildAudit,catalogEntry } from '../extension/audit-report.js';
import { sealAudit,verifyAuditIntegrity } from '../extension/audit-integrity.js';
import { runReasoningPipeline } from '../extension/reasoning.js';

const ranks={high:0,medium:1,low:2,info:3};
const ratio=(n,d)=>d?n/d:null;
function opportunities(c) {
  // Count only configured, in-scope rules (not unassessed evidence categories).
  const enabled=[...BUNDLED_PACKS[c.profile].ruleIds];
  if(c.extra)for(const rule of EVIDENCE_RULES) {
    if(Object.hasOwn(c.extra,rule.category)&&!(rule.id==='IM-H002'&&c.snapshot.scheme==='http:'))enabled.push(rule.id);
  }
  return enabled;
}
export async function runBenchmark({cases=BENCHMARK_CASES,advisor=null,localModelAuthorized=false}={}) {
  const metrics={tp:0,fp:0,fn:0,tn:0},outcomes=[];
  for(const c of cases){
    const applicable=opportunities(c);
    if(!Array.isArray(c.expected)||c.expected.some(id=>!applicable.includes(id))||new Set(c.expected).size!==c.expected.length)
      throw new TypeError('Invalid benchmark case labels.');
    const started=performance.now();
    const {report}=await runAgent({pageUrl:c.snapshot.scheme+'//example.test/',userInitiated:true,
      rulePack:BUNDLED_PACKS[c.profile],observe:()=>c.snapshot});
    const extra=c.extra?assessSupplementalEvidence(c.extra,{userAuthorized:true,scheme:c.snapshot.scheme,provenance:'synthetic-lab'}):null;
    const audit=await sealAudit(buildAudit(report,extra));
    // Measure complete validation and prioritization including optional advisor.
    const plan=await runReasoningPipeline(audit,{proposeOrder:advisor,localModelAuthorized});
    const actual=audit.findings.map(f=>f.id),expected=c.expected;
    const missing=expected.filter(id=>!actual.includes(id)),unexpected=actual.filter(id=>!expected.includes(id));
    const tp=actual.filter(id=>expected.includes(id)).length;
    const tn=applicable.filter(id=>!expected.includes(id)&&!actual.includes(id)).length;
    metrics.tp+=tp;metrics.fn+=missing.length;metrics.fp+=unexpected.length;metrics.tn+=tn;
    const ids=plan.actions.map(a=>a.findingId);
    const exactPlan=ids.length===actual.length&&new Set(ids).size===ids.length&&actual.every(id=>ids.includes(id));
    const ordered=ids.every((id,i)=>i===0||ranks[catalogEntry(ids[i-1]).severity]<=ranks[catalogEntry(id).severity]);
    const integrity=(await verifyAuditIntegrity(audit)).status;
    outcomes.push({id:c.id,description:c.description,expected:[...expected].sort(),actual:[...actual].sort(),
      missing,unexpected,caseMatched:missing.length===0&&unexpected.length===0,
      planValid:exactPlan&&ordered,integrity,mode:plan.mode,elapsedMs:Math.round((performance.now()-started)*100)/100});
  }
  const {tp,fp,fn,tn}=metrics;
  const durations=outcomes.map(o=>o.elapsedMs).sort((a,b)=>a-b);
  const percentile=p=>durations.length?durations[Math.ceil(durations.length*p)-1]:null;
  return {schemaVersion:1,scope:'Hand-labelled synthetic configured-indicator agreement; not real-world vulnerability accuracy. TN opportunities are only configured in-scope rules.',
    cases:outcomes.length,exactMatches:outcomes.filter(o=>o.caseMatched).length,validPlans:outcomes.filter(o=>o.planValid).length,
    matchedFingerprints:outcomes.filter(o=>o.integrity==='matched').length,
    ...metrics,precision:ratio(tp,tp+fp),recall:ratio(tp,tp+fn),f1:ratio(2*tp,2*tp+fp+fn),falsePositiveRate:ratio(fp,fp+tn),
    modes:Object.fromEntries(['deterministic','local-model-assisted','deterministic-fallback'].map(mode=>[mode,outcomes.filter(o=>o.mode===mode).length])),
    timingMs:{p50:percentile(.5),p95:percentile(.95)},outcomes};
}
