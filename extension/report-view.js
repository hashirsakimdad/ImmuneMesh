import { explainFindings } from './explanations.js';
import { groundRecommendations } from './knowledge.js';
import { specialistReports, coordinateHandoffs } from './collaboration.js';
import { exportJSON, exportHTML } from './audit-report.js';
import { startReview, setReviewDecision, withReview, REVIEW_STATUSES, REVIEW_LABELS } from './review.js';

const labels={high:'High',medium:'Medium',low:'Low',info:'Info'};
function element(tag,className,text) {
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(text!==undefined)node.textContent=text;
  return node;
}
function selectControl(id,label,options) {
  const wrap=element('div','filter-control');
  const caption=element('label',null,label);caption.htmlFor=id;
  const select=element('select','report-select');select.id=id;
  for(const [value,title] of options){const option=element('option',null,title);option.value=value;select.append(option);}
  wrap.append(caption,select);return {wrap,select};
}
function evidenceLabel(f) {
  return f.source==='dom'?'Aggregate-consistent DOM signal':f.provenance==='synthetic-lab'?'Synthetic metadata · not verified':'User-supplied metadata · not verified';
}
export function renderReport(container,report) {
  container.replaceChildren();
  let review=report.integrity?startReview(report):null;
  const metrics=element('div','metrics');
  for(const key of Object.keys(labels)){
    const tile=element('div','metric '+key);
    tile.append(element('strong',null,String(report.summary[key])),element('span',null,labels[key]));metrics.append(tile);
  }
  const ids=new Set(report.findings.map(f=>f.id)),total=report.findings.length;
  const danger=ids.has('IM-002')||ids.has('IM-003');
  container.append(element('h2','verdict'+(danger?' danger':total?'':' clear'),danger?'This page can expose the password':
    total?`${total} ${total===1?'hole':'holes'} to look at`:'No holes found in these checks'));
  container.append(metrics,element('p','muted',`${report.snapshot.counts.forms} forms inspected · ${report.snapshot.counts.externalScripts} cross-origin scripts · ${report.snapshot.counts.iframes} frames`));
  if(report.rulePack){
    const pack=report.rulePack;
    container.append(element('p','pack-provenance',`Verified rule pack: ${pack.packId} v${pack.version} · ${pack.enabledRules}/${pack.totalRules} rules enabled`));
  }
  if(report.coverage){
    const coverage=report.coverage,triage=element('div','triage');
    triage.append(element('strong',null,`${report.triage.score}/100`),element('p','muted',report.triage.label));
    const list=element('div','coverage');
    for(const name of ['dom','headers','cookies','tls'])list.append(element('span','coverage-item',`${name.toUpperCase()}: ${coverage[name]}`));
    container.append(triage,list);
    if(coverage.supplementalProvenance)container.append(element('p','muted',`Supplemental source: ${coverage.supplementalProvenance}; not independently verified.`));
    if(report.integrity)container.append(element('p','audit-integrity',`Structured audit fingerprint: ${report.integrity.digest.slice(0,12)}… · consistency check only`));
    const team=element('details','specialist-team');
    team.append(element('summary',null,'Specialist review'));
    const states={'not-assessed':'Not assessed','partial':'Partial coverage','empty-sample':'Empty sample','aggregate-consistent':'Aggregate-consistent','supplied-unverified':'Supplied · not independently verified'};
    const specialists=specialistReports(report);
    for(const member of specialists){
      const row=element('div','specialist-row');
      row.append(element('h3',null,member.name),element('p','muted',states[member.status]+' · '+member.findingIds.length+' indicators'),
        element('p','muted',member.nextReview));
      team.append(row);
    }
    for(const handoff of coordinateHandoffs(specialists))team.append(element('p','muted',handoff.label+' · '+handoff.sources.join(' + ')));
    team.append(element('p','muted','Shared audit only. No independent confirmation or automated changes.'));
    container.append(team);
    const toolbar=element('div','export-actions');
    for(const [ext,serialize,mime] of [['json',exportJSON,'application/json'],['html',exportHTML,'text/html']]){
      const btn=element('button','secondary',`Export ${ext.toUpperCase()}`);btn.type='button';
      btn.addEventListener('click',()=>{
        const current=review?withReview(report,review):report;
        const url=URL.createObjectURL(new Blob([serialize(current)],{type:mime}));
        const link=document.createElement('a');link.href=url;link.download=`immunemesh-report.${ext}`;
        document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      });toolbar.append(btn);
    }container.append(toolbar);
  }

  const cards=new Map(), actionRows=new Map();
  const findings=element('div','finding-results');
  const severity=selectControl('filter-severity','Severity',[['all','All severities'],...Object.entries(labels)]);
  const reviewFilter=selectControl('filter-review','Review status',[['all','All statuses'],...REVIEW_STATUSES.map(s=>[s,REVIEW_LABELS[s]])]);
  const filters=element('div','report-filters');
  const status=element('p','muted review-counts');
  const visible=element('p','muted result-count');
  const reviewNote=element('p','muted','Review decisions are local advisory choices, not verified vulnerabilities or automatic fixes. They do not alter evidence or the score.');
  const filterEmpty=element('p','muted','No findings match these filters.');filterEmpty.hidden=true;
  function refresh(){
    const decisions=new Map(review?.decisions.map(d=>[d.findingId,d.status])??[]);
    if(review)status.textContent=`${review.counts.pending} pending · ${review.counts.keep} kept · ${review.counts.defer} deferred · ${review.counts.dismiss} dismissed`;
    let count=0;
    for(const f of report.findings){
      const state=decisions.get(f.id)??'pending';
      const match=(severity.select.value==='all'||severity.select.value===f.severity)&&
        (reviewFilter.select.value==='all'||reviewFilter.select.value===state);
      cards.get(f.id).hidden=!match;
      if(match)count++;
      const action=actionRows.get(f.id);
      if(action)action.status.textContent=REVIEW_LABELS[state];
    }
    visible.textContent=`Showing ${count} of ${report.findings.length} findings`;
    filterEmpty.hidden=count!==0||report.findings.length===0;
  }
  if(report.findings.length){
    if(review)container.append(status,reviewNote);
    filters.append(severity.wrap);if(review)filters.append(reviewFilter.wrap);
    container.append(filters,visible);
  }else container.append(element('p','empty','No configured indicators found. This does not establish that a page is secure.'));
  severity.select.addEventListener('change',refresh);reviewFilter.select.addEventListener('change',refresh);
  const explanations=explainFindings([...ids]);
  for(const finding of report.findings){
    const card=element('article','finding');
    const heading=element('div','finding-heading');
    heading.append(element('span','severity '+finding.severity,labels[finding.severity]),element('code','muted',finding.source?`${finding.id} · ${finding.source}`:finding.id));
    card.append(heading,element('h3',null,finding.title),element('p','evidence',finding.evidence),
      element('p','recommendation',finding.recommendation),element('p','muted evidence-assurance',evidenceLabel(finding)));
    const note=explanations.find(entry=>entry.id===finding.id);
    const coach=element('details','finding-coach');
    coach.append(element('summary',null,'Why this matters & how to check'),element('p',null,note.why));
    if(note.context)coach.append(element('strong',null,note.context.codes.join(' · ')),element('p',null,note.context.advice));
    coach.append(element('strong',null,'Check the fix'),element('p',null,note.verify));
    card.append(coach);
    if(review){
      const control=selectControl(`review-${finding.id}`,'Review decision',REVIEW_STATUSES.map(s=>[s,REVIEW_LABELS[s]]));
      control.select.value='pending';
      control.select.addEventListener('change',()=>{
        review=setReviewDecision(report,review,finding.id,control.select.value);refresh();
      });card.append(control.wrap);
    }
    cards.set(finding.id,card);findings.append(card);
  }
  findings.append(filterEmpty);container.append(findings);
  if(report.reasoning){
    const plan=report.reasoning,details=element('details','reasoning-plan');details.open=true;
    details.append(element('summary',null,'Prioritized remediation plan'),element('p','muted',`${plan.validatedFindings} indicator references checked · ${plan.mode}`));
    const list=element('ol','remediation-list');
    for(const action of plan.actions){
      const item=element('li'),decision=element('p','muted review-decision');
      item.append(element('strong',null,`${action.findingId} · ${action.title}`),element('p',null,action.recommendation),element('p','muted',action.verification));
      if(review)item.append(decision);
      actionRows.set(action.findingId,{status:decision});list.append(item);
    }
    if(plan.actions.length)details.append(list);else details.append(element('p','muted','No configured indicators to prioritize.'));
    for(const warning of plan.warnings)details.append(element('p','muted',warning));
    container.append(details);
  }
  if(report.coverage){
    const knowledge=groundRecommendations(report),details=element('details','knowledge-panel');
    details.append(element('summary',null,'Local knowledge references'),element('p','muted',knowledge.notice));
    for(const item of knowledge.entries){
      const row=element('div','specialist-row');
      row.append(element('h3',null,item.findingId+' · '+item.evidenceStatus));
      for(const ref of item.references)row.append(element('p',null,ref.knowledgeId+' · '+ref.title),element('p','muted',ref.guidance));
      details.append(row);
    }
    if(!knowledge.entries.length)details.append(element('p','muted','No existing finding references to retrieve.'));
    container.append(details);
  }
  container.append(element('p','muted disclaimer',report.disclaimer));
  refresh();
}
