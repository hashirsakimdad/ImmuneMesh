import { exportJSON, exportHTML } from './audit-report.js';
const labels = { high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderReport(container, report) {
  container.replaceChildren();
  const metrics = element('div', 'metrics');
  for (const key of Object.keys(labels)) {
    const tile = element('div', 'metric ' + key);
    tile.append(element('strong', null, String(report.summary[key])), element('span', null, labels[key]));
    metrics.append(tile);
  }
  container.append(metrics, element('p', 'muted', `${report.snapshot.counts.forms} forms inspected · ${report.snapshot.counts.externalScripts} cross-origin scripts · ${report.snapshot.counts.iframes} frames`));
  if (report.rulePack) {
    const pack = report.rulePack;
    container.append(element('p', 'pack-provenance', `Verified rule pack: ${pack.packId} v${pack.version} · ${pack.enabledRules}/${pack.totalRules} rules enabled`));
  }
  if (report.coverage) {
    const coverage=report.coverage;
    const triage=element('div','triage');
    triage.append(element('strong',null,`${report.triage.score}/100`),element('p','muted',report.triage.label));
    const list=element('div','coverage');
    for (const name of ['dom','headers','cookies','tls']) list.append(element('span','coverage-item',`${name.toUpperCase()}: ${coverage[name]}`));
    container.append(triage,list);
    if (coverage.supplementalProvenance) container.append(element('p','muted',`Supplemental source: ${coverage.supplementalProvenance}; not independently verified.`));
    const toolbar=element('div','export-actions');
    for (const [ext,serialize,mime] of [['json',exportJSON,'application/json'],['html',exportHTML,'text/html']]) {
      const btn=element('button','secondary',`Export ${ext.toUpperCase()}`);
      btn.type='button';
      btn.addEventListener('click',()=>{
        const url=URL.createObjectURL(new Blob([serialize(report)],{type:mime}));
        const link=document.createElement('a');
        link.href=url; link.download=`immunemesh-report.${ext}`;
        document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      });
      toolbar.append(btn);
    }
    container.append(toolbar);
  }
  if (!report.findings.length) container.append(element('p', 'empty', 'No configured indicators found. This does not establish that a page is secure.'));
  for (const finding of report.findings) {
    const card = element('article', 'finding');
    const heading = element('div', 'finding-heading');
    heading.append(element('span', 'severity ' + finding.severity, labels[finding.severity]), element('code', 'muted', finding.source ? `${finding.id} · ${finding.source}` : finding.id));
    card.append(heading, element('h3', null, finding.title), element('p', 'evidence', finding.evidence),
      element('p', 'recommendation', finding.recommendation));
    container.append(card);
  }
  if (report.reasoning) {
    const plan=report.reasoning;
    const details=element('details','reasoning-plan');
    details.open=true;
    details.append(element('summary',null,'Prioritized remediation plan'));
    details.append(element('p','muted',`${plan.validatedFindings} indicator references checked · ${plan.mode}`));
    const list=element('ol','remediation-list');
    for (const action of plan.actions) {
      const item=element('li');
      item.append(element('strong',null,`${action.findingId} · ${action.title}`),
        element('p',null,action.recommendation),element('p','muted',action.verification));
      list.append(item);
    }
    if(plan.actions.length) details.append(list);
    else details.append(element('p','muted','No configured indicators to prioritize.'));
    for(const warning of plan.warnings) details.append(element('p','muted',warning));
    container.append(details);
  }
  container.append(element('p', 'muted disclaimer', report.disclaimer));
}
