import { assess } from './agent.js';
import { BUNDLED_PACKS } from './bundled-packs.js';
import { catalogEntry, indicatorScore } from './audit-report.js';

const severityRank={high:0,medium:1,low:2,info:3};
const categories=['dom','headers','cookies','tls'];
const sorted = a=>[...a].sort();
const equalIds=(a,b)=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b));
const staticVerification={
  dom:'Reinspect the authorized page after the owner makes and tests the change.',
  headers:'Review a complete authorized response-header sample after the change.',
  cookies:'Obtain a new redacted cookie-attribute sample; never include cookie values.',
  tls:'Obtain fresh verified transport metadata from an authorized diagnostic source.'
};

// Validation agent: structural integrity, known indicator IDs, internally
// consistent summary, coverage, and recomputed DOM findings. Supplemental
// evidence remains unverified; the source JSON is intentionally not retained.
export function validateReasoningInput(audit) {
  if (!audit || audit.schemaVersion!==2 || audit.mode!=='passive' ||
      !Array.isArray(audit.findings) || audit.findings.length>27) throw new TypeError('Invalid audit schema.');
  const dom=assess(audit.snapshot);
  const coverage=audit.coverage;
  if (!coverage || coverage.dom!==(dom.snapshot.truncated?'partial':'observed') ||
      !['supplied','not-assessed'].includes(coverage.headers) ||
      !['sampled','not-assessed'].includes(coverage.cookies) ||
      !['supplied','not-assessed'].includes(coverage.tls) ||
      !Number.isSafeInteger(coverage.cookieSamples) || coverage.cookieSamples<0 || coverage.cookieSamples>100 ||
      (coverage.cookies==='not-assessed'&&coverage.cookieSamples!==0) ||
      (coverage.tls==='supplied'&&dom.snapshot.scheme!=='https:')) throw new TypeError('Invalid audit coverage.');
  const hasExtra=['headers','cookies','tls'].some(k=>coverage[k]!=='not-assessed');
  if (hasExtra ? !['user-provided','synthetic-lab'].includes(coverage.supplementalProvenance) : coverage.supplementalProvenance!==null) throw new TypeError('Invalid evidence provenance.');
  let enabled=null;
  if (audit.rulePack!==null) {
    const p=audit.rulePack;
    const known=p&&Object.hasOwn(BUNDLED_PACKS,p.packId)?BUNDLED_PACKS[p.packId]:null;
    if (!known || p.verified!==true || p.version!==known.version || p.keyId!==known.keyId ||
        p.enabledRules!==known.ruleIds.length || p.totalRules!==10) throw new TypeError('Unrecognized rule profile.');
    enabled=known.ruleIds;
  }
  const expected=dom.findings.filter(f=>!enabled||enabled.includes(f.id)).map(f=>f.id);
  const seen=new Set();
  const summary={high:0,medium:0,low:0,info:0};
  const candidates=audit.findings.map(f=>{
    const r=catalogEntry(f?.id);
    if (!r || seen.has(r.id) || f.source!==r.source || f.severity!==r.severity ||
        coverage[r.source]==='not-assessed' ||
        (r.source==='cookies'&&coverage.cookieSamples===0) ||
        f.provenance!==(r.source==='dom'?'observed-structure':coverage.supplementalProvenance)) throw new TypeError('Inconsistent finding reference.');
    seen.add(r.id);summary[r.severity]++;
    // Only static trusted catalog fields; never copy input finding prose or URL.
    return Object.freeze({...r,provenance:f.provenance});
  });
  if (!equalIds(expected,candidates.filter(f=>f.source==='dom').map(f=>f.id))) throw new TypeError('DOM findings disagree with the aggregate observation.');
  if (!audit.summary || Object.keys(summary).some(k=>audit.summary[k]!==summary[k]) ||
      audit.triage?.score!==indicatorScore(candidates)) throw new TypeError('Inconsistent finding summary.');
  return Object.freeze({
    candidates:Object.freeze(candidates),
    coverage:Object.freeze(Object.fromEntries(categories.map(k=>[k,coverage[k]]))),
    summary:Object.freeze(summary),
    enabledDomRules:enabled?.length??10, supplementalSupplied:hasExtra
  });
}

// Reasoning agent: severity cannot be downgraded by a model. A proposed
// order must be an exact permutation of existing IDs, ordered by severity.
export function validateProposedOrder(proposal,candidates) {
  if (!proposal || typeof proposal!=='object' || Array.isArray(proposal) ||
      Object.keys(proposal).length!==1 || !Object.hasOwn(proposal,'orderedIds') ||
      !Array.isArray(proposal.orderedIds) ||
      proposal.orderedIds.length!==candidates.length ||
      proposal.orderedIds.some(id=>typeof id!=='string') ||
      new Set(proposal.orderedIds).size!==candidates.length ||
      !equalIds(proposal.orderedIds,candidates.map(f=>f.id))) throw new TypeError('Model proposal is not an exact finding permutation.');
  const map=new Map(candidates.map(f=>[f.id,f]));
  const ordered=proposal.orderedIds.map(id=>map.get(id));
  if (ordered.some((f,i)=>i>0&&severityRank[f.severity]<severityRank[ordered[i-1].severity])) throw new TypeError('Model proposal violates severity ordering.');
  return ordered;
}

// Remediation agent: no untrusted free-text output, commands, tool calls or
// automatic changes. All recommendations are static and linked to evidence IDs.
function remediation(ordered) {
  return ordered.map((f,index)=>Object.freeze({
    rank:index+1,findingId:f.id,severity:f.severity,source:f.source,title:f.title,
    recommendation:f.recommendation,verification:staticVerification[f.source],
    evidenceStatus:f.source==='dom'?'aggregate-consistent':'supplied-not-independently-verified'
  }));
}

// Orchestrator: explicit bounded state transitions, optional advisory model,
// strict validator, deterministic fallback, final review.
export async function runReasoningPipeline(audit,{ proposeOrder=null,localModelAuthorized=false,onStage=()=>{} }={}) {
  onStage('validate');
  const input=validateReasoningInput(audit);
  if (proposeOrder!==null && (typeof proposeOrder!=='function'||localModelAuthorized!==true)) throw new Error('Separate local-model authorization required.');
  const deterministic=[...input.candidates].sort((a,b)=>severityRank[a.severity]-severityRank[b.severity]||a.id.localeCompare(b.id));
  onStage('prioritize');
  let ordered=deterministic,mode='deterministic';
  if(proposeOrder&&deterministic.length) {
    try {
      // Advisory adapter receives only known IDs and catalogue descriptions.
      const packet=Object.freeze({findings:Object.freeze(deterministic.map(({id,severity,source,title})=>Object.freeze({id,severity,source,title})))});
      const proposal=await proposeOrder(packet);
      ordered=validateProposedOrder(proposal,deterministic);
      mode='local-model-assisted';
    } catch { ordered=deterministic;mode='deterministic-fallback'; }
  }
  onStage('remediate');
  const actions=remediation(ordered);
  onStage('review');
  const gaps=categories.filter(k=>input.coverage[k]==='not-assessed'||input.coverage[k]==='partial');
  const sourceWarnings=[];
  if(gaps.length) sourceWarnings.push('Coverage gaps: '+gaps.join(', ')+'.');
  if(input.enabledDomRules<10) sourceWarnings.push(`Focused DOM profile enabled ${input.enabledDomRules}/10 rules.`);
  if(input.supplementalSupplied) sourceWarnings.push('Supplemental indicators are based on supplied evidence, not independently confirmed.');
  sourceWarnings.push('This plan is advisory. It does not execute changes or prove exploitability.');
  return Object.freeze({schemaVersion:1,mode,validatedFindings:input.candidates.length,
    coverageGaps:Object.freeze(gaps),actions:Object.freeze(actions),warnings:Object.freeze(sourceWarnings)});
}
