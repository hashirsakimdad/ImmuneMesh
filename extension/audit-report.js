import { RULES, validateSnapshot } from './agent.js';
import { EVIDENCE_RULES } from './evidence.js';

const WEIGHTS=Object.freeze({high:15,medium:8,low:3,info:0});
const ORDER={high:0,medium:1,low:2,info:3};
const CATALOG=new Map([...RULES,...EVIDENCE_RULES].map(r=>[r.id,r]));
export function catalogEntry(id) {
  const rule=CATALOG.get(id);
  return rule ? Object.freeze({id:rule.id,severity:rule.severity,title:rule.title,recommendation:rule.recommendation,source:rule.category??'dom'}) : null;
}
export function indicatorScore(findings) {
  return Math.min(100,[...new Set(findings.map(f=>f.id))].reduce((sum,id)=>sum+(WEIGHTS[CATALOG.get(id)?.severity]??0),0));
}
export function buildAudit(domReport,extra=null) {
  const snapshot=validateSnapshot(domReport.snapshot);
  const findings=[
    ...domReport.findings.map(f=>Object.freeze({...f,source:'dom',provenance:'observed-structure'})),
    ...(extra?.findings??[])
  ].sort((a,b)=>ORDER[a.severity]-ORDER[b.severity]||a.id.localeCompare(b.id));
  const summary={high:0,medium:0,low:0,info:0};
  for(const f of findings) summary[f.severity]++;
  return Object.freeze({schemaVersion:2,mode:'passive',snapshot,rulePack:domReport.rulePack??null,
    coverage:Object.freeze({dom:snapshot.truncated?'partial':'observed',headers:extra?.coverage.headers??'not-assessed',
      cookies:extra?.coverage.cookies??'not-assessed',tls:extra?.coverage.tls??'not-assessed',
      cookieSamples:extra?.coverage.cookieSamples??0,supplementalProvenance:extra?.provenance??null}),
    summary:Object.freeze(summary),
    triage:Object.freeze({score:indicatorScore(findings),maximum:100,label:'Indicator triage score, not a security assurance score'}),
    findings:Object.freeze(findings),
    disclaimer:'Passive indicators only, not proof of exploitability or security certification. Supplemental evidence is not independently verified. Missing categories are not assessed.'
  });
}
// Exports are built from the local audit: do not include raw evidence, document
// URLs, headers, cookie names/values, tokens, or arbitrary user text.
export function exportJSON(audit) {
  return JSON.stringify(audit,null,2)+'\n';
}
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function exportHTML(audit) {
  const rows=audit.findings.map(f=>`<tr><td>${esc(f.severity)}</td><td>${esc(f.id)} · ${esc(f.title)}</td><td>${esc(f.source)}</td><td>${esc(f.evidence)}</td><td>${esc(f.recommendation)}</td></tr>`).join('');
  const coverage=Object.entries(audit.coverage).map(([k,v])=>`<li>${esc(k)}: ${esc(v??'none')}</li>`).join('');
  const plan=audit.reasoning ? `<h2>Prioritized remediation plan</h2><p>Mode: ${esc(audit.reasoning.mode)}</p><ol>${audit.reasoning.actions.map(a=>`<li><strong>${esc(a.findingId)} · ${esc(a.title)}</strong><p>${esc(a.recommendation)}</p><p>${esc(a.verification)}</p></li>`).join('')}</ol>${audit.reasoning.warnings.map(w=>`<p>${esc(w)}</p>`).join('')}` : '';
  const integrity=audit.integrity ? `<p>Structured audit fingerprint (not a signature): <code>${esc(audit.integrity.digest)}</code></p>`: '';
  const review=audit.review ? `<h2>Human review decisions</h2><p>Review is advisory and does not remove findings or change the indicator score.</p><ul>${audit.review.decisions.map(d=>`<li>${esc(d.findingId)}: ${esc(d.status)}</li>`).join('')}</ul>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>ImmuneMesh audit report</title><style>body{font:15px system-ui;max-width:1000px;margin:32px auto;padding:0 16px;color:#193b34}table{border-collapse:collapse;width:100%}th,td{border:1px solid #b8d0c7;padding:10px;text-align:left;vertical-align:top}th{background:#e4f0ec}</style></head><body><h1>ImmuneMesh audit report</h1><p>Indicator triage: ${esc(audit.triage.score)}/100 · ${esc(audit.triage.label)}</p><p>Rule profile: ${esc(audit.rulePack?.packId??'local')} · ${esc(audit.rulePack?.enabledRules??10)} DOM rules</p>${integrity}<h2>Evidence coverage</h2><ul>${coverage}</ul><h2>Findings</h2><table><thead><tr><th>Severity</th><th>Indicator</th><th>Source</th><th>Evidence</th><th>Recommendation</th></tr></thead><tbody>${rows}</tbody></table>${plan}${review}<p>${esc(audit.disclaimer)}</p></body></html>`;
}
