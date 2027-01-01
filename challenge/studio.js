// Stage 12. Join local specialist output to the recorded network trace.
// Only the local catalog supplies facts, including when a model plans an answer.
import {PLAYBOOK} from '../extension/knowledge.js';

const labels={coordinator:'Coordinator',evidence_review:'Evidence',guidance_review:'Guidance'};
const requireMatch=ok=>{if(!ok) throw Error('Review data disagree');};
export function reconcile(review,result){
  const {audit,team,guidance,explanations}=review;
  const ids=team.queue.map(row=>row.findingId);
  const expected=new Set(ids);
  requireMatch(ids.length===expected.size);
  const owners=team.specialists.flatMap(s=>s.findingIds.map(id=>({id,source:s.source})));
  for(const keys of [owners.map(o=>o.id),audit.findings.map(f=>f.id),
    guidance.entries.map(g=>g.findingId),explanations.map(e=>e.id)]){
    requireMatch(keys.length===ids.length && new Set(keys).size===ids.length && keys.every(id=>expected.has(id)));
  }
  const counts={high:0,medium:0,low:0,info:0};
  const cards=team.queue.map(row=>{
    const id=row.findingId;
    const f=audit.findings.find(item=>item.id===id);
    const g=guidance.entries.find(item=>item.findingId===id);
    const note=explanations.find(item=>item.id===id);
    requireMatch(f.source===row.specialist && g.source===f.source && owners.find(o=>o.id===id).source===f.source);
    requireMatch(Object.hasOwn(counts,f.severity) && f.severity===row.severity && f.severity===g.severity);
    requireMatch(g.recommendation===row.recommendation && note.why && note.verify);
    const refs=g.references.map(ref=>ref.knowledgeId);
    requireMatch(refs.length && refs.every(key=>PLAYBOOK.some(k=>k.id===key && k.indicatorIds.includes(id))));
    counts[f.severity]++;
    return {id,title:row.title,severity:f.severity,evidence:f.evidence.replace(/^1 password form\(s\) have /,'One password form has '),why:note.why,fix:g.recommendation,
      verify:note.verify,related:note.context,refs};
  });
  requireMatch(Object.entries(counts).every(([key,n])=>audit.summary[key]===n));
  const agents=result.steps.filter(s=>s.kind==='agent').map(s=>s.name);
  const reads=result.steps.filter(s=>s.kind==='tool' && s.name==='website_read_review').length;
  const coverage=team.specialists.map(s=>s.name+' · '+(s.status==='not-assessed'?'outside scope':s.findingIds.length)).join('   /   ');
  const summary=ids.length+(ids.length===1?' indicator · ':' indicators · ')+counts.high+' high · '+counts.medium+' medium · '+counts.low+' low · '+counts.info+' informational';
  const scope=review.extra?'Page structure and sample headers, cookies and TLS':'Page structure only';
  const links=team.handoffs.map(h=>h.label+' · '+h.findingIds.join(', '));
  const phases=[
    ['coordinator','Route the review',scope+'.',agents.map(a=>labels[a]||a).join(' → ')],
    ['evidence_review','Read the evidence',summary,coverage],
    ['guidance_review','Match the playbook',cards.length?'First up · '+cards[0].title:'No findings need a playbook.',
      cards.slice(0,3).map(c=>c.id+' → '+c.refs.join(', ')).join('   /   ')],
    ['local','Check the handoff',ids.length+' of '+ids.length+' findings match across the audit, specialist queue and playbook.',
      links.join(' · ')||'The checks share a single audit. A human still needs to verify any changes.']
  ].map(([key,title,body,detail])=>({name:labels[key]||'Cross-check',title,body,detail,
    state:key==='local'?'Local check':agents.includes(key)?'Invoked':'No invocation recorded'}));
  return {cards,phases,summary,scope,coverage,links,scenario:review.id,reads,
    mode:result.mode==='provider'?'Provider router':'Browser mock',agents,steps:result.steps};
}

const intents=['why','fix','verify','evidence','summary','priority','limits','unknown'];
export function classify(question){
  const q=question.toLowerCase();
  for(const [intent,re] of [
    ['limits',/\b(scope|limits?|safe|secure|prove|coverage)\b/],
    ['priority',/\b(priority|priorities|first|urgent|highest|start)\b/],
    ['summary',/\b(summar\w+|overview|report|how many|counts?)\b/],
    ['verify',/\b(test\w*|check\w*|verify|validate|confirm|verification)\b/],
    ['why',/\b(why|explain|meaning|mean|matter\w*|impact|risk\w*)\b/],
    ['fix',/\b(remedi\w+|fix\w*|patch\w*|chang\w+|solve|repair|recommend\w*|how)\b/],
    ['evidence',/\b(evidence|observ\w*|see|found|detect\w*|show)\b/]
  ]) if(re.test(q))return intent;
  return 'unknown';
}
export function validatePlan(plan){
  if(!plan || Object.keys(plan).sort().join(',')!=='also,intent' ||
    !intents.includes(plan.intent)||!['why','fix','verify','evidence','none'].includes(plan.also))
    throw Error('Invalid model plan');
  return plan;
}
const limits='Only the selected sample was reviewed. These checks cannot establish that a site is secure.';
export function answerQuestion(run,question,focus,plan){
  const fallback=classify(question);
  const ids=[...new Set(question.toUpperCase().match(/\bIM-[A-Z0-9-]+/g)||[])];
  const card=run.cards.find(c=>c.id===(ids[0]||focus));
  let source='Browser guide';
  let intent=fallback,also='none';
  if(plan){
    validatePlan(plan);
    if(plan.intent===fallback || (fallback==='unknown' && /\b(sign.in|password|forms?|headers?|cookies?|tls|https?|page|login|credential|destination|script|indicator|findings?|IM-\w+)\b/i.test(question))){
      intent=plan.intent;also=plan.also;source='Local model';
    }else source='Browser guide · model disagreed';
  }
  const reply=(text,ref)=>({text,ref,source,intent,also});
  if(ids.length>1||ids.length&&!card) return reply('Choose one finding from this review. I cannot cite that selection.');
  if(intent==='unknown')return reply('Ask about the evidence, impact, fix, verification or scope of this example.');
  if(intent==='limits')return reply(run.scope+'. '+limits);
  if(intent==='summary'){
    const first=run.cards[0];
    const lead=first ? '\nFirst review · '+first.id+' · '+first.title+'\n'+first[also==='none'?'fix':also] : '\n'+limits;
    return reply(run.summary+'. '+run.scope+'.'+lead);
  }
  const target=intent==='priority'?run.cards[0]:card;
  if(!target)return reply(run.cards.length?'Select a finding first.':'No indicators appeared in this scope. '+limits);
  const fields={why:'Impact',fix:'Suggested change',verify:'Verify',evidence:'Observed'};
  const parts=new Set(intent==='priority'?['why','fix']:[intent]);
  if(also!=='none')parts.add(also);
  const lines=[target.id+' · '+target.title+' · '+target.severity];
  for(const key of parts)lines.push(fields[key]+' — '+target[key]);
  if(parts.has('fix')&&target.related)lines.push('Review together · '+target.related.codes.join(', ')+' — '+target.related.advice);
  lines.push('Playbook · '+target.refs.join(', '));
  return reply(lines.join('\n'),target.id);
}
export function reportText(run,patched,answer){
  const lines=['# ImmuneMesh · '+run.scenario,'Synthetic example · '+run.scope,run.summary,limits,
    '','## Agent handoff',run.mode+' · '+run.reads+' site reads',run.coverage,
    ...run.steps.map(s=>'- '+s.kind+' · '+s.name),...run.links,
    'Cross-check passed for all listed IDs, severities, owners and playbook links.'];
  if(answer)lines.push('','## Latest answer',answer.source,answer.text);
  lines.push('','## Owner review','Marking a sample as patched does not change the page or verify a fix.');
  for(const c of run.cards)lines.push('', '### '+c.id+' · '+c.title+' · '+c.severity,
    patched.has(c.id)?'Marked in simulation':'Pending review',c.evidence,c.why,
    '- Suggested change — '+c.fix,'- Verify — '+c.verify,'- Playbook · '+c.refs.join(', '));
  return lines.join('\n\n')+'\n';
}
